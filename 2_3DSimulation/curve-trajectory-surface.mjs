import * as THREE from 'three';

// Use only triangles of the picked face. In particular, a cylinder's end caps
// must not contribute to the normal of its side, even at a shared vertex.
export function curveSurfaceNormals(curves, samples) {
    const face = curves[0]?.face;
    if (!face?.triangleRanges || curves.some(curve => curve.face !== face)) {
        throw new Error('한 면을 클릭하고 같은 면의 외곽선만 남기세요.');
    }
    const { geometry, matrixWorld } = face.object;
    const key = p => p.map(v => Math.round(v * 1e4)).join(',');
    const vertices = new Map();
    const edges = [];
    for (const curve of curves) {
        const path = curve.points.map(point => {
            const id = key(point);
            if (!vertices.has(id)) vertices.set(id, { point: new THREE.Vector3(...point), normal: new THREE.Vector3() });
            return vertices.get(id);
        });
        if (curve.closed) path.push(path[0]);
        for (let i = 1; i < path.length; i++) {
            const a = path[i-1], b = path[i];
            if (a !== b) edges.push({ a, b, line: new THREE.Line3(a.point, b.point) });
        }
    }
    const triangle = new THREE.Triangle();
    const corners = [triangle.a, triangle.b, triangle.c];
    const index = i => geometry.index ? geometry.index.getX(i) : i;
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrixWorld);
    const normal = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3();
    for (const { first, last } of face.triangleRanges) {
        for (let i = first * 3; i <= last * 3; i += 3) {
            triangle.setFromAttributeAndIndices(geometry.attributes.position, index(i), index(i+1), index(i+2));
            triangle.getNormal(normal);
            if (!normal.lengthSq()) continue;
            for (let j = 0; j < 3; j++) {
                const p = corners[j];
                const vertex = vertices.get(key(u.copy(p).applyMatrix4(matrixWorld).toArray()));
                if (!vertex) continue;
                // Angle weighting avoids a tilt toward whichever quad has a diagonal here.
                u.subVectors(corners[(j+1)%3], p);
                v.subVectors(corners[(j+2)%3], p);
                vertex.normal.addScaledVector(normal, u.angleTo(v));
            }
        }
    }
    const invalid = () => new Error('곡면 법선을 계산할 수 없습니다. 면과 포인트 간격을 확인하세요.');
    if (!edges.length) throw invalid();
    for (const vertex of vertices.values()) {
        if (vertex.normal.lengthSq() < 1e-16) throw invalid();
        vertex.normal.applyNormalMatrix(normalMatrix);
    }
    // Match before BASE offsets. Reversal, trimming and fitted arc resampling
    // can all change the order and number of samples along the original edges.
    const point = new THREE.Vector3(), closest = new THREE.Vector3();
    return samples.map(sample => {
        point.fromArray(sample);
        let best = Infinity;
        const result = new THREE.Vector3();
        for (const { a, b, line } of edges) {
            const t = line.closestPointToPointParameter(point, true);
            const distance = line.at(t, closest).distanceToSquared(point);
            if (distance < best) {
                best = distance;
                result.lerpVectors(a.normal, b.normal, t);
                if (distance < 1e-16) break;
            }
        }
        if (result.lengthSq() < 1e-12) throw invalid();
        return result.normalize();
    });
}
