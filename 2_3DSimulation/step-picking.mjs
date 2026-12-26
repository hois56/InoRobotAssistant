import * as THREE from 'three';

// STEP exporters generally keep a face's triangles adjacent. Reject spans
// in local space without reordering any triangles or changing B-rep indices.
// The exact intersection, sidedness, normals and tie order stay with Three.
const span = 64 * 3;
const indexes = new WeakMap();
const sphere = new THREE.Sphere();
const localRay = new THREE.Ray();
const inverse = new THREE.Matrix4();
const point = new THREE.Vector3();

function buildIndex(source) {
    const { index, attributes: { position } } = source;
    const count = index?.count ?? position.count;
    const boxes = [];
    for (let start = 0; start < count; start += span) {
        const end = Math.min(start + span, count);
        const bounds = new THREE.Box3();
        for (let i = start; i < end; ++i) {
            point.fromBufferAttribute(position, index ? index.getX(i) : i);
            bounds.expandByPoint(point);
        }
        boxes.push(bounds);
    }
    // A private draw range allows concurrent users of the original geometry
    // (including the renderer and recording) to keep its full draw range.
    const geometry = new THREE.BufferGeometry();
    geometry.attributes = source.attributes;
    geometry.index = source.index;
    geometry.groups = source.groups;
    geometry.boundingBox = source.boundingBox;
    geometry.boundingSphere = source.boundingSphere;
    const query = new THREE.Mesh(geometry, null);
    const entry = { boxes, query, position, index, vertices: position.version, indices: index?.version };
    indexes.set(source, entry);
    return entry;
}

export function raycastStepMesh(raycaster, hits) {
    const source = this.geometry;
    const { index, attributes: { position } } = source;
    if ((index?.count ?? position.count) < span * 4 || source.drawRange.start !== 0 || source.drawRange.count !== Infinity) {
        return THREE.Mesh.prototype.raycast.call(this, raycaster, hits);
    }
    if (!source.boundingSphere) source.computeBoundingSphere();
    sphere.copy(source.boundingSphere).applyMatrix4(this.matrixWorld);
    if (!raycaster.ray.intersectsSphere(sphere)) return;
    localRay.copy(raycaster.ray).applyMatrix4(inverse.copy(this.matrixWorld).invert());
    if (source.boundingBox && !localRay.intersectsBox(source.boundingBox)) return;
    let cached = indexes.get(source);
    if (cached?.position !== position || cached.index !== index || cached.vertices !== position.version
        || cached.indices !== index?.version) cached = buildIndex(source);
    const { boxes, query } = cached;
    query.geometry.groups = source.groups;
    query.matrixWorld.copy(this.matrixWorld);
    query.material = this.material;
    const first = hits.length;
    try {
        for (let i = 0; i < boxes.length;) {
            if (!localRay.intersectsBox(boxes[i])) { ++i; continue; }
            const begin = i++;
            while (i < boxes.length && localRay.intersectsBox(boxes[i])) ++i;
            query.geometry.setDrawRange(begin * span, (i - begin) * span);
            query.raycast(raycaster, hits);
        }
        for (let i = first; i < hits.length; ++i) hits[i].object = this;
    } finally {
        query.material = null;
    }
}

// Camera queries only need the nearest distance. Reuse the STEP spatial
// index for ordinary static meshes (including unindexed STL robot links),
// leaving custom picking, deformed vertices and instance transforms intact.
export function nearestSurfaceDistance(raycaster, meshes) {
    let nearest;
    const hits = [];
    for (const mesh of meshes) {
        if (!mesh.layers.test(raycaster.layers)) continue;
        const position = mesh.geometry.attributes.position;
        if (mesh.raycast === THREE.Mesh.prototype.raycast && !mesh.isSkinnedMesh && !mesh.isInstancedMesh
            && !mesh.morphTargetInfluences && !position.isInterleavedBufferAttribute) {
            raycastStepMesh.call(mesh, raycaster, hits);
        } else mesh.raycast(raycaster, hits);
        for (const hit of hits) {
            if (nearest === undefined || hit.distance < nearest) nearest = hit.distance;
        }
        hits.length = 0;
    }
    return nearest;
}
