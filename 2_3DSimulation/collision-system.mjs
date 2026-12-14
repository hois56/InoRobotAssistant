import * as THREE from 'three';
import { engine, numbers } from './wasm/engine.mjs';

// Mesh collision for the simulator. Render meshes may provide a separate
// userData.collisionGeometry so high-resolution CAD can keep its visual detail
// without forcing the collision BVH to index every render triangle.

const DEFAULT_LEAF_SIZE = 16;
const DEFAULT_EPSILON = 1e-5;
const RAY_DIRECTION = new THREE.Vector3(1, 0.3713906763541037, 0.127000127000127);
RAY_DIRECTION.normalize();

function triangleCountForGeometry(geometry) {
    const position = geometry?.getAttribute?.('position');
    if (!position) return 0;
    return Math.floor((geometry.index?.count ?? position.count) / 3);
}

function readLocalVertex(geometry, vertexIndex, target, offset = 0) {
    const position = geometry.getAttribute('position');
    target[offset] = position.getX(vertexIndex);
    target[offset + 1] = position.getY(vertexIndex);
    target[offset + 2] = position.getZ(vertexIndex);
}

function getTriangleVertexIndex(geometry, triangleIndex, vertexOffset) {
    const index = triangleIndex * 3 + vertexOffset;
    return geometry.index ? geometry.index.getX(index) : index;
}

function readLocalTriangle(geometry, triangleIndex, target) {
    readLocalVertex(geometry, getTriangleVertexIndex(geometry, triangleIndex, 0), target, 0);
    readLocalVertex(geometry, getTriangleVertexIndex(geometry, triangleIndex, 1), target, 3);
    readLocalVertex(geometry, getTriangleVertexIndex(geometry, triangleIndex, 2), target, 6);
    return target;
}

function expandBoundsByTriangle(bounds, triangle) {
    bounds.expandByPoint(new THREE.Vector3(triangle[0], triangle[1], triangle[2]));
    bounds.expandByPoint(new THREE.Vector3(triangle[3], triangle[4], triangle[5]));
    bounds.expandByPoint(new THREE.Vector3(triangle[6], triangle[7], triangle[8]));
}

function triangleBounds(geometry, triangleIndex, target) {
    target.makeEmpty();
    const triangle = readLocalTriangle(geometry, triangleIndex, new Float64Array(9));
    expandBoundsByTriangle(target, triangle);
    return target;
}

function triangleCentroid(geometry, triangleIndex, target) {
    const triangle = readLocalTriangle(geometry, triangleIndex, new Float64Array(9));
    target.set(
        (triangle[0] + triangle[3] + triangle[6]) / 3,
        (triangle[1] + triangle[4] + triangle[7]) / 3,
        (triangle[2] + triangle[5] + triangle[8]) / 3
    );
    return target;
}

function boundsSurfaceArea(bounds) {
    if (bounds.isEmpty()) return 0;
    const sizeX = bounds.max.x - bounds.min.x;
    const sizeY = bounds.max.y - bounds.min.y;
    const sizeZ = bounds.max.z - bounds.min.z;
    return 2 * (sizeX * sizeY + sizeY * sizeZ + sizeZ * sizeX);
}

class GeometryBVH {
    constructor(geometry, leafSize = DEFAULT_LEAF_SIZE) {
        this.geometry = geometry;
        this.leafSize = leafSize;
        this.triangleCount = triangleCountForGeometry(geometry);
        this.localTriangleBounds = new Float64Array(this.triangleCount * 6);
        this.localTriangleCentroids = new Float64Array(this.triangleCount * 3);
        const localTriangle = new Float64Array(9);
        for (let triangleIndex = 0; triangleIndex < this.triangleCount; triangleIndex += 1) {
            readLocalTriangle(geometry, triangleIndex, localTriangle);
            const boundsOffset = triangleIndex * 6;
            this.localTriangleBounds[boundsOffset] = Math.min(localTriangle[0], localTriangle[3], localTriangle[6]);
            this.localTriangleBounds[boundsOffset + 1] = Math.min(localTriangle[1], localTriangle[4], localTriangle[7]);
            this.localTriangleBounds[boundsOffset + 2] = Math.min(localTriangle[2], localTriangle[5], localTriangle[8]);
            this.localTriangleBounds[boundsOffset + 3] = Math.max(localTriangle[0], localTriangle[3], localTriangle[6]);
            this.localTriangleBounds[boundsOffset + 4] = Math.max(localTriangle[1], localTriangle[4], localTriangle[7]);
            this.localTriangleBounds[boundsOffset + 5] = Math.max(localTriangle[2], localTriangle[5], localTriangle[8]);
            const centroidOffset = triangleIndex * 3;
            this.localTriangleCentroids[centroidOffset] = (localTriangle[0] + localTriangle[3] + localTriangle[6]) / 3;
            this.localTriangleCentroids[centroidOffset + 1] = (localTriangle[1] + localTriangle[4] + localTriangle[7]) / 3;
            this.localTriangleCentroids[centroidOffset + 2] = (localTriangle[2] + localTriangle[5] + localTriangle[8]) / 3;
        }
        this.root = this.triangleCount > 0
            ? this.#build(Array.from({ length: this.triangleCount }, (_, index) => index))
            : null;
    }

    #build(triangleIndices) {
        const bounds = new THREE.Box3();
        const centroidBounds = new THREE.Box3();
        triangleIndices.forEach((triangleIndex) => {
            const boundsOffset = triangleIndex * 6;
            bounds.min.x = Math.min(bounds.min.x, this.localTriangleBounds[boundsOffset]);
            bounds.min.y = Math.min(bounds.min.y, this.localTriangleBounds[boundsOffset + 1]);
            bounds.min.z = Math.min(bounds.min.z, this.localTriangleBounds[boundsOffset + 2]);
            bounds.max.x = Math.max(bounds.max.x, this.localTriangleBounds[boundsOffset + 3]);
            bounds.max.y = Math.max(bounds.max.y, this.localTriangleBounds[boundsOffset + 4]);
            bounds.max.z = Math.max(bounds.max.z, this.localTriangleBounds[boundsOffset + 5]);
            const centroidOffset = triangleIndex * 3;
            centroidBounds.min.x = Math.min(centroidBounds.min.x, this.localTriangleCentroids[centroidOffset]);
            centroidBounds.min.y = Math.min(centroidBounds.min.y, this.localTriangleCentroids[centroidOffset + 1]);
            centroidBounds.min.z = Math.min(centroidBounds.min.z, this.localTriangleCentroids[centroidOffset + 2]);
            centroidBounds.max.x = Math.max(centroidBounds.max.x, this.localTriangleCentroids[centroidOffset]);
            centroidBounds.max.y = Math.max(centroidBounds.max.y, this.localTriangleCentroids[centroidOffset + 1]);
            centroidBounds.max.z = Math.max(centroidBounds.max.z, this.localTriangleCentroids[centroidOffset + 2]);
        });

        const node = { bounds, left: null, right: null, triangles: null };
        if (triangleIndices.length <= this.leafSize) {
            node.triangles = triangleIndices;
            return node;
        }

        const centroidSize = centroidBounds.getSize(new THREE.Vector3());
        let axis = 0;
        if (centroidSize.y > centroidSize.x && centroidSize.y >= centroidSize.z) axis = 1;
        else if (centroidSize.z > centroidSize.x && centroidSize.z > centroidSize.y) axis = 2;

        triangleIndices.sort((left, right) => {
            return this.localTriangleCentroids[left * 3 + axis]
                - this.localTriangleCentroids[right * 3 + axis];
        });
        const middle = Math.floor(triangleIndices.length / 2);
        node.left = this.#build(triangleIndices.slice(0, middle));
        node.right = this.#build(triangleIndices.slice(middle));
        return node;
    }

    readTriangleWorld(mesh, triangleIndex, target, local = new Float64Array(9)) {
        return readTriangleWorld(this.geometry, mesh, triangleIndex, target, local);
    }
}

function readTriangleWorld(geometry, mesh, triangleIndex, target, local = new Float64Array(9)) {
    readLocalTriangle(geometry, triangleIndex, local);
    const matrix = mesh.matrixWorld.elements;
    for (let vertex = 0; vertex < 3; vertex += 1) {
        const source = vertex * 3;
        const x = local[source];
        const y = local[source + 1];
        const z = local[source + 2];
        const w = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15];
        const invW = Math.abs(w) > Number.EPSILON ? 1 / w : 1;
        target[source] = (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) * invW;
        target[source + 1] = (matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) * invW;
        target[source + 2] = (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) * invW;
    }
    return target;
}

// The same BVH built and traversed by the simulation engine
// (simulator-rust/src/collision_bvh.rs), which mirrors the JavaScript above and
// below step for step. `reference` builds the JavaScript BVH on demand for a
// pair that mixes it with a geometry the engine declined.
class NativeGeometryBVH {
    constructor(geometry, handle, triangleCount, leafSize) {
        this.geometry = geometry;
        this.handle = handle;
        this.triangleCount = triangleCount;
        this.leafSize = leafSize;
        this.root = true;
        this.native = true;
    }

    get reference() {
        this.javascript ??= new GeometryBVH(this.geometry, this.leafSize);
        return this.javascript;
    }

    readTriangleWorld(mesh, triangleIndex, target, local = new Float64Array(9)) {
        return readTriangleWorld(this.geometry, mesh, triangleIndex, target, local);
    }

    dispose() {
        if (this.handle >= 0) engine.collision_bvh_free(this.handle);
        this.handle = -1;
    }
}

function buildNativeBVH(geometry, leafSize) {
    if (!engine.collision_bvh_build) return null;
    const position = geometry.getAttribute('position');
    const triangleCount = triangleCountForGeometry(geometry);
    const count = position.count;
    const input = numbers(count * 3);
    if (!position.isInterleavedBufferAttribute && !position.normalized && position.itemSize === 3 && ArrayBuffer.isView(position.array)) {
        input.set(position.array.subarray(0, count * 3));
    } else {
        for (let vertex = 0; vertex < count; vertex += 1) {
            input[vertex * 3] = position.getX(vertex);
            input[vertex * 3 + 1] = position.getY(vertex);
            input[vertex * 3 + 2] = position.getZ(vertex);
        }
    }
    const index = geometry.index;
    if (index) {
        const length = triangleCount * 3;
        // Reserving can grow the engine's memory, so read the buffer afterwards.
        const address = engine.collision_indices(length);
        const target = new Uint32Array(engine.memory.buffer, address, length);
        for (let offset = 0; offset < length; offset += 1) {
            const value = index.getX(offset);
            if (!Number.isInteger(value) || value < 0) return null;
            target[offset] = value;
        }
    }
    const handle = engine.collision_bvh_build(count * 3, index ? 1 : 0, triangleCount, leafSize);
    return handle < 0 ? null : new NativeGeometryBVH(geometry, handle, triangleCount, leafSize);
}

function boundsValues(bounds) {
    return [bounds.min.x, bounds.min.y, bounds.min.z, bounds.max.x, bounds.max.y, bounds.max.z];
}

function nativeMeshPairIntersects(meshA, bvhA, rootA, meshB, bvhB, rootB, epsilon, stats, mount) {
    const input = numbers(50);
    input.set(meshA.matrixWorld.elements, 0);
    input.set(meshB.matrixWorld.elements, 16);
    input.set(boundsValues(rootA), 32);
    input.set(boundsValues(rootB), 38);
    if (mount) input.set([mount.x, mount.y, mount.z, mount.constant, mount.allowance, Number(mount.adapter)], 44);
    const kind = engine.collision_pair(bvhA.handle, bvhB.handle, epsilon, mount ? (mount.robotIsLeft ? 1 : 2) : 0);
    const [, triangleA, triangleB, x, y, z, tests] = numbers(7);
    if (stats) stats.triangleTests += tests;
    if (kind === 0) return null;
    return {
        meshA,
        meshB,
        triangleA,
        triangleB,
        point: new THREE.Vector3(x, y, z),
        kind: kind === 1 ? 'surface' : 'containment'
    };
}

function nativePointInside(mesh, bvh, point, epsilon) {
    const input = numbers(19);
    input.set(mesh.matrixWorld.elements, 0);
    input.set([Number(point.x), Number(point.y), Number(point.z)], 16);
    return engine.collision_point_inside(bvh.handle, epsilon, POINT_ON_SURFACE_TOLERANCE) === 1;
}

function nativeWithinDistance(left, a, right, b, limitSquared) {
    const input = numbers(32);
    input.set(left.mesh.matrixWorld.elements, 0);
    input.set(right.mesh.matrixWorld.elements, 16);
    return engine.collision_within_distance(a.handle, b.handle, limitSquared) === 1;
}

function dot(ax, ay, az, bx, by, bz) {
    return ax * bx + ay * by + az * bz;
}

function trianglesIntersect(left, right, epsilon = DEFAULT_EPSILON) {
    const data = numbers(18);
    data.set(left, 0);
    data.set(right, 9);
    return Boolean(engine.triangles_intersect(epsilon));
}

function rayBoxIntersection(origin, direction, bounds, epsilon) {
    let near = -Infinity;
    let far = Infinity;
    for (let axis = 0; axis < 3; axis += 1) {
        const originValue = origin[axis];
        const directionValue = direction[axis];
        const min = bounds.min.getComponent(axis);
        const max = bounds.max.getComponent(axis);
        if (Math.abs(directionValue) <= epsilon) {
            if (originValue < min - epsilon || originValue > max + epsilon) return false;
            continue;
        }
        const first = (min - originValue) / directionValue;
        const second = (max - originValue) / directionValue;
        near = Math.max(near, Math.min(first, second));
        far = Math.min(far, Math.max(first, second));
        if (near > far + epsilon) return false;
    }
    return far >= Math.max(near, 0) - epsilon;
}

function rayTriangleDistance(origin, direction, triangle, epsilon) {
    const start = [origin[0], origin[1], origin[2]];
    const directionX = direction[0];
    const directionY = direction[1];
    const directionZ = direction[2];
    const edge1X = triangle[3] - triangle[0];
    const edge1Y = triangle[4] - triangle[1];
    const edge1Z = triangle[5] - triangle[2];
    const edge2X = triangle[6] - triangle[0];
    const edge2Y = triangle[7] - triangle[1];
    const edge2Z = triangle[8] - triangle[2];
    const pX = directionY * edge2Z - directionZ * edge2Y;
    const pY = directionZ * edge2X - directionX * edge2Z;
    const pZ = directionX * edge2Y - directionY * edge2X;
    const determinant = dot(edge1X, edge1Y, edge1Z, pX, pY, pZ);
    if (Math.abs(determinant) <= epsilon) return null;
    const inverse = 1 / determinant;
    const tX = start[0] - triangle[0];
    const tY = start[1] - triangle[1];
    const tZ = start[2] - triangle[2];
    const u = dot(tX, tY, tZ, pX, pY, pZ) * inverse;
    if (u < -epsilon || u > 1 + epsilon) return null;
    const qX = tY * edge1Z - tZ * edge1Y;
    const qY = tZ * edge1X - tX * edge1Z;
    const qZ = tX * edge1Y - tY * edge1X;
    const v = dot(directionX, directionY, directionZ, qX, qY, qZ) * inverse;
    if (v < -epsilon || u + v > 1 + epsilon) return null;
    const distance = dot(edge2X, edge2Y, edge2Z, qX, qY, qZ) * inverse;
    return distance >= epsilon ? distance : null;
}

function pointInsideMesh(point, mesh, bvh, epsilon, getWorldBounds = null) {
    const origin = [point.x, point.y, point.z];
    const direction = [RAY_DIRECTION.x, RAY_DIRECTION.y, RAY_DIRECTION.z];
    const rootBounds = getWorldBounds?.(bvh.root) || bvh.root?.bounds.clone().applyMatrix4(mesh.matrixWorld);
    if (!rootBounds || !rayBoxIntersection(origin, direction, rootBounds, epsilon)) return false;
    const stack = [bvh.root];
    const triangle = new Float64Array(9);
    const localTriangle = new Float64Array(9);
    const hits = [];
    while (stack.length) {
        const node = stack.pop();
        const nodeBounds = getWorldBounds?.(node) || node.bounds.clone().applyMatrix4(mesh.matrixWorld);
        if (!rayBoxIntersection(origin, direction, nodeBounds, epsilon)) continue;
        if (node.triangles) {
            node.triangles.forEach((triangleIndex) => {
                bvh.readTriangleWorld(mesh, triangleIndex, triangle, localTriangle);
                const distance = rayTriangleDistance(origin, direction, triangle, epsilon);
                if (distance !== null) hits.push(distance);
            });
        } else {
            if (node.left) stack.push(node.left);
            if (node.right) stack.push(node.right);
        }
    }
    hits.sort((left, right) => left - right);
    let uniqueHitCount = 0;
    let previous = -Infinity;
    hits.forEach((distance) => {
        if (distance - previous > epsilon * 10) {
            uniqueHitCount += 1;
            previous = distance;
        }
    });
    return uniqueHitCount % 2 === 1;
}

function pointTriangleDistanceSquared(point, triangle) {
    const px = point.x;
    const py = point.y;
    const pz = point.z;
    const ax = triangle[0];
    const ay = triangle[1];
    const az = triangle[2];
    const abx = triangle[3] - ax;
    const aby = triangle[4] - ay;
    const abz = triangle[5] - az;
    const acx = triangle[6] - ax;
    const acy = triangle[7] - ay;
    const acz = triangle[8] - az;
    const apx = px - ax;
    const apy = py - ay;
    const apz = pz - az;
    const dotABAP = dot(abx, aby, abz, apx, apy, apz);
    const dotACAP = dot(acx, acy, acz, apx, apy, apz);
    if (dotABAP <= 0 && dotACAP <= 0) return apx * apx + apy * apy + apz * apz;

    const bpx = px - triangle[3];
    const bpy = py - triangle[4];
    const bpz = pz - triangle[5];
    const dotABBP = dot(abx, aby, abz, bpx, bpy, bpz);
    const dotACBP = dot(acx, acy, acz, bpx, bpy, bpz);
    if (dotABBP >= 0 && dotACBP <= dotABBP) {
        return bpx * bpx + bpy * bpy + bpz * bpz;
    }

    const cpx = px - triangle[6];
    const cpy = py - triangle[7];
    const cpz = pz - triangle[8];
    const dotABCP = dot(abx, aby, abz, cpx, cpy, cpz);
    const dotACCP = dot(acx, acy, acz, cpx, cpy, cpz);
    if (dotACCP >= 0 && dotABCP <= dotACCP) {
        return cpx * cpx + cpy * cpy + cpz * cpz;
    }

    const vc = dotABAP * dotACBP - dotABBP * dotACAP;
    if (vc <= 0 && dotABAP >= 0 && dotABBP <= 0) {
        const value = dotABAP / Math.max(dotABAP - dotABBP, Number.EPSILON);
        const closestX = ax + value * abx;
        const closestY = ay + value * aby;
        const closestZ = az + value * abz;
        return (px - closestX) ** 2 + (py - closestY) ** 2 + (pz - closestZ) ** 2;
    }

    const vb = dotABCP * dotACAP - dotABAP * dotACCP;
    if (vb <= 0 && dotACAP >= 0 && dotACCP <= 0) {
        const value = dotACAP / Math.max(dotACAP - dotACCP, Number.EPSILON);
        const closestX = ax + value * acx;
        const closestY = ay + value * acy;
        const closestZ = az + value * acz;
        return (px - closestX) ** 2 + (py - closestY) ** 2 + (pz - closestZ) ** 2;
    }

    const va = dotABBP * dotACCP - dotABCP * dotACBP;
    if (va <= 0 && dotACBP - dotABBP >= 0 && dotABCP - dotACCP >= 0) {
        const edgeX = triangle[6] - triangle[3];
        const edgeY = triangle[7] - triangle[4];
        const edgeZ = triangle[8] - triangle[5];
        const value = (dotACBP - dotABBP) / Math.max(
            (dotACBP - dotABBP) + (dotABCP - dotACCP),
            Number.EPSILON
        );
        const closestX = triangle[3] + value * edgeX;
        const closestY = triangle[4] + value * edgeY;
        const closestZ = triangle[5] + value * edgeZ;
        return (px - closestX) ** 2 + (py - closestY) ** 2 + (pz - closestZ) ** 2;
    }

    const denominator = Math.max(va + vb + vc, Number.EPSILON);
    const barycentricB = vb / denominator;
    const barycentricC = vc / denominator;
    const closestX = ax + abx * barycentricB + acx * barycentricC;
    const closestY = ay + aby * barycentricB + acy * barycentricC;
    const closestZ = az + abz * barycentricB + acz * barycentricC;
    return (px - closestX) ** 2 + (py - closestY) ** 2 + (pz - closestZ) ** 2;
}

function pointNearMeshSurface(point, mesh, bvh, getWorldBounds, tolerance) {
    const toleranceSquared = tolerance ** 2;
    const rootBounds = getWorldBounds?.(bvh.root) || bvh.root?.bounds.clone().applyMatrix4(mesh.matrixWorld);
    if (!rootBounds || rootBounds.distanceToPoint(point) > tolerance) return false;
    const stack = [bvh.root];
    const triangle = new Float64Array(9);
    const localTriangle = new Float64Array(9);
    while (stack.length) {
        const node = stack.pop();
        const nodeBounds = getWorldBounds?.(node) || node.bounds.clone().applyMatrix4(mesh.matrixWorld);
        if (!nodeBounds || nodeBounds.distanceToPoint(point) > tolerance) continue;
        if (node.triangles) {
            for (const triangleIndex of node.triangles) {
                bvh.readTriangleWorld(mesh, triangleIndex, triangle, localTriangle);
                if (pointTriangleDistanceSquared(point, triangle) <= toleranceSquared) return true;
            }
            continue;
        }
        if (node.left) stack.push(node.left);
        if (node.right) stack.push(node.right);
    }
    return false;
}

function boundsDistanceSquared(a, b) {
    return ['x', 'y', 'z'].reduce((sum, axis) => {
        const gap = Math.max(0, a.min[axis] - b.max[axis], b.min[axis] - a.max[axis]);
        return sum + gap * gap;
    }, 0);
}

function segmentDistanceSquared(a, ai, aj, b, bi, bj) {
    const p = new THREE.Vector3().fromArray(a, ai), q = new THREE.Vector3().fromArray(b, bi);
    const u = new THREE.Vector3().fromArray(a, aj).sub(p);
    const v = new THREE.Vector3().fromArray(b, bj).sub(q);
    const w = p.clone().sub(q);
    const aa = u.dot(u), bb = u.dot(v), cc = v.dot(v), dd = u.dot(w), ee = v.dot(w);
    const clamp = value => Math.max(0, Math.min(1, value));
    let s = 0, t = 0;
    if (aa <= Number.EPSILON) t = cc > Number.EPSILON ? clamp(ee / cc) : 0;
    else if (cc <= Number.EPSILON) s = clamp(-dd / aa);
    else {
        const denominator = aa * cc - bb * bb;
        s = denominator > Number.EPSILON ? clamp((bb * ee - cc * dd) / denominator) : 0;
        t = (bb * s + ee) / cc;
        if (t < 0) { t = 0; s = clamp(-dd / aa); }
        else if (t > 1) { t = 1; s = clamp((bb - dd) / aa); }
    }
    return w.addScaledVector(u, s).addScaledVector(v, -t).lengthSq();
}

function trianglesWithinDistance(a, b, distanceSquared) {
    const point = new THREE.Vector3();
    for (let offset = 0; offset < 9; offset += 3) {
        if (pointTriangleDistanceSquared(point.fromArray(a, offset), b) <= distanceSquared
            || pointTriangleDistanceSquared(point.fromArray(b, offset), a) <= distanceSquared) return true;
    }
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        if (segmentDistanceSquared(a, i * 3, ((i + 1) % 3) * 3, b, j * 3, ((j + 1) % 3) * 3) <= distanceSquared) return true;
    }
    return false;
}

const POINT_ON_SURFACE_TOLERANCE = 0.25;

function worldBoundsContain(outer, inner, epsilon) {
    return outer.min.x <= inner.min.x + epsilon
        && outer.min.y <= inner.min.y + epsilon
        && outer.min.z <= inner.min.z + epsilon
        && outer.max.x >= inner.max.x - epsilon
        && outer.max.y >= inner.max.y - epsilon
        && outer.max.z >= inner.max.z - epsilon;
}

function geometryVertexKey(geometry, vertexIndex) {
    const position = geometry.getAttribute('position');
    // STL geometry is normally non-indexed, so use quantized positions rather
    // than vertex indices when pairing the two sides of an edge.
    const precision = 1e6;
    return `${Math.round(position.getX(vertexIndex) * precision)},${Math.round(position.getY(vertexIndex) * precision)},${Math.round(position.getZ(vertexIndex) * precision)}`;
}

function geometryHasClosedSurface(bvh) {
    if (typeof bvh.hasClosedSurface === 'boolean') return bvh.hasClosedSurface;
    if (bvh.native) {
        bvh.hasClosedSurface = engine.collision_bvh_closed(bvh.handle) === 1;
        return bvh.hasClosedSurface;
    }
    const edgeCounts = new Map();
    const addEdge = (first, second) => {
        if (first === second) return false;
        const key = first < second ? `${first}|${second}` : `${second}|${first}`;
        const count = (edgeCounts.get(key) || 0) + 1;
        // A manifold closed surface has exactly two faces on every edge.
        if (count > 2) return false;
        edgeCounts.set(key, count);
        return true;
    };
    for (let triangleIndex = 0; triangleIndex < bvh.triangleCount; triangleIndex += 1) {
        const first = geometryVertexKey(bvh.geometry, getTriangleVertexIndex(bvh.geometry, triangleIndex, 0));
        const second = geometryVertexKey(bvh.geometry, getTriangleVertexIndex(bvh.geometry, triangleIndex, 1));
        const third = geometryVertexKey(bvh.geometry, getTriangleVertexIndex(bvh.geometry, triangleIndex, 2));
        if (!addEdge(first, second) || !addEdge(second, third) || !addEdge(third, first)) {
            bvh.hasClosedSurface = false;
            return false;
        }
    }
    bvh.hasClosedSurface = edgeCounts.size > 0 && [...edgeCounts.values()].every((count) => count === 2);
    return bvh.hasClosedSurface;
}

function getWorldNodeBounds(collider, bvh, node) {
    if (!node) return null;
    if (!collider.nodeBounds || collider.nodeBoundsBvh !== bvh) {
        collider.nodeBounds = new Map();
        collider.nodeBoundsBvh = bvh;
    }
    let entry = collider.nodeBounds.get(node);
    if (!entry) {
        entry = { bounds: new THREE.Box3(), transformVersion: -1 };
        collider.nodeBounds.set(node, entry);
    }
    const transformVersion = Number(collider.nodeBoundsTransformVersion) || 0;
    if (entry.transformVersion !== transformVersion) {
        entry.bounds.copy(node.bounds).applyMatrix4(collider.mesh.matrixWorld);
        entry.transformVersion = transformVersion;
    }
    return entry.bounds;
}

function hasMatrixWorldChanged(meshEntry) {
    const elements = meshEntry.mesh.matrixWorld.elements;
    if (!meshEntry.matrixWorldSnapshot) return true;
    for (let index = 0; index < 16; index += 1) {
        if (meshEntry.matrixWorldSnapshot[index] !== elements[index]) return true;
    }
    return false;
}

function meshPairIntersects(colliderA, colliderB, epsilon, stats, isMountContact) {
    const { mesh: meshA, collider: meshColliderA } = colliderA;
    const { mesh: meshB, collider: meshColliderB } = colliderB;
    let { bvh: bvhA } = colliderA;
    let { bvh: bvhB } = colliderB;
    if (!bvhA.root || !bvhB.root || !meshColliderA.worldBounds || !meshColliderB.worldBounds) return null;
    if (bvhA.native && bvhB.native && (!isMountContact || isMountContact.mount)) {
        if (!meshColliderA.worldBounds.intersectsBox(meshColliderB.worldBounds)) return null;
        return nativeMeshPairIntersects(meshA, bvhA, meshColliderA.worldBounds, meshB, bvhB, meshColliderB.worldBounds,
            epsilon, stats, isMountContact?.mount);
    }
    if (bvhA.native) bvhA = bvhA.reference;
    if (bvhB.native) bvhB = bvhB.reference;
    const getBoundsA = (node) => getWorldNodeBounds(meshColliderA, bvhA, node);
    const getBoundsB = (node) => getWorldNodeBounds(meshColliderB, bvhB, node);
    const rootA = meshColliderA.worldBounds;
    const rootB = meshColliderB.worldBounds;
    if (!rootA || !rootB) return null;
    if (!rootA.intersectsBox(rootB)) return null;

    let mountingContact = false;
    const stack = [[bvhA.root, bvhB.root]];
    const triangleA = new Float64Array(9);
    const triangleB = new Float64Array(9);
    const localTriangleA = new Float64Array(9);
    const localTriangleB = new Float64Array(9);
    while (stack.length) {
        const [nodeA, nodeB] = stack.pop();
        const boundsA = getBoundsA(nodeA);
        const boundsB = getBoundsB(nodeB);
        if (!boundsA || !boundsB) continue;
        if (!boundsA.intersectsBox(boundsB)) continue;
        if (nodeA.triangles && nodeB.triangles) {
            for (const indexA of nodeA.triangles) {
                bvhA.readTriangleWorld(meshA, indexA, triangleA, localTriangleA);
                for (const indexB of nodeB.triangles) {
                    stats.triangleTests += 1;
                    bvhB.readTriangleWorld(meshB, indexB, triangleB, localTriangleB);
                    if (trianglesIntersect(triangleA, triangleB, epsilon)) {
                        if (isMountContact?.(triangleA, triangleB)) {
                            mountingContact = true;
                            continue;
                        }
                        const point = new THREE.Vector3(
                            (triangleA[0] + triangleA[3] + triangleA[6]) / 3,
                            (triangleA[1] + triangleA[4] + triangleA[7]) / 3,
                            (triangleA[2] + triangleA[5] + triangleA[8]) / 3
                        );
                        return { meshA, meshB, triangleA: indexA, triangleB: indexB, point, kind: 'surface' };
                    }
                }
            }
            continue;
        }
        if (nodeA.triangles || (!nodeB.triangles && boundsSurfaceArea(boundsA) < boundsSurfaceArea(boundsB))) {
            if (nodeB.left) stack.push([nodeA, nodeB.left]);
            if (nodeB.right) stack.push([nodeA, nodeB.right]);
        } else {
            if (nodeA.left) stack.push([nodeA.left, nodeB]);
            if (nodeA.right) stack.push([nodeA.right, nodeB]);
        }
    }

    // Once surfaces cross at an allowed seat, one interior vertex cannot
    // establish complete containment. All other surface pairs were checked.
    if (mountingContact) return null;
    // Surface intersection alone misses a completely enclosed solid. Do not
    // use a ray-parity result for open/non-manifold STL shells: it can report
    // a false "inside" result while a Tool passes near J5. A containment
    // check is valid only when the *whole* other mesh is bounded by, and the
    // containing mesh is a closed, two-sided surface.
    if (worldBoundsContain(rootB, rootA, epsilon) && geometryHasClosedSurface(bvhB)) {
        const firstTriangleA = readLocalTriangle(bvhA.geometry, 0, localTriangleA);
        const pointA = new THREE.Vector3(firstTriangleA[0], firstTriangleA[1], firstTriangleA[2]).applyMatrix4(meshA.matrixWorld);
        if (pointInsideMesh(pointA, meshB, bvhB, epsilon, getBoundsB)) {
            return { meshA, meshB, triangleA: 0, triangleB: 0, point: pointA, kind: 'containment' };
        }
    }
    if (worldBoundsContain(rootA, rootB, epsilon) && geometryHasClosedSurface(bvhA)) {
        const firstTriangleB = readLocalTriangle(bvhB.geometry, 0, localTriangleB);
        const pointB = new THREE.Vector3(firstTriangleB[0], firstTriangleB[1], firstTriangleB[2]).applyMatrix4(meshB.matrixWorld);
        if (pointInsideMesh(pointB, meshA, bvhA, epsilon, getBoundsA)) {
            return { meshA, meshB, triangleA: 0, triangleB: 0, point: pointB, kind: 'containment' };
        }
    }
    return null;
}

function isVisibleInHierarchy(object) {
    let current = object;
    while (current) {
        if (current.visible === false) return false;
        current = current.parent;
    }
    return true;
}

function isDescendantOf(object, ancestor) {
    let current = object;
    while (current) {
        if (current === ancestor) return true;
        current = current.parent;
    }
    return false;
}

function isAttachedModelDescendant(object, root) {
    let current = object.parent;
    while (current && current !== root) {
        if (current.userData?.attachmentHost) return true;
        current = current.parent;
    }
    return false;
}

// Millimetres along the mounting normal. Imported SCARAs without a measured
// stop retain the original 12 mm adapter plate + 11 mm locating boss.
const MOUNT_ALLOWANCE = 2;
const SCARA_SEAT = 23;
const WRIST_BOSS = 11; // J6 locating boss projects outwards, away from the wrist.

function isNearFlangeAxis(root, frame) {
    const offset = new THREE.Vector3().setFromMatrixPosition(root.matrixWorld)
        .applyMatrix4(frame.matrixWorld.clone().invert());
    return Math.hypot(offset.x, offset.y) <= MOUNT_ALLOWANCE
        && Math.abs(offset.z) <= SCARA_SEAT + MOUNT_ALLOWANCE;
}

function createMountContactFilter(leftRoot, leftMesh, rightRoot, rightMesh) {
    let robotIsLeft, frame, localZ, inwardSign;
    let tolerance = MOUNT_ALLOWANCE, adapter = false;
    for (const [robotRoot, robotMesh, otherRoot, isLeft] of [
        [leftRoot, leftMesh, rightRoot, true],
        [rightRoot, rightMesh, leftRoot, false]
    ]) {
        // The catalog adapter and its tool are siblings on the same flange.
        const host = robotRoot?.userData?.attachmentHost;
        if (robotRoot?.userData?.testModelAssetId === 'scara-adapter'
            && host?.userData?.manifest?.robotType === 'scara' && host.userData.flangeFrame
            && otherRoot?.userData?.attachmentHost === host
            && robotRoot.userData.placement === 'tcp' && otherRoot.userData.placement === 'tcp'
            && otherRoot.userData.testModelAssetId !== 'scara-adapter') {
            robotIsLeft = isLeft;
            frame = host.userData.flangeFrame;
            localZ = 0;
            inwardSign = 1;
            if (!isNearFlangeAxis(robotRoot, frame) || !isNearFlangeAxis(otherRoot, frame)) return null;
            tolerance = SCARA_SEAT + MOUNT_ALLOWANCE;
            adapter = true;
            break;
        }
        if (!robotRoot?.userData?.tcpFrame) continue;
        const mount = robotMesh.userData?.collisionMountPlane;
        if (mount && Number.isFinite(mount.z)
            && (mount.inwardSign === 1 || mount.inwardSign === -1)
            && otherRoot?.userData?.placement === 'scene'
            && !otherRoot.userData.attachmentHost) {
            robotIsLeft = isLeft;
            frame = robotMesh;
            localZ = mount.z;
            inwardSign = mount.inwardSign;
            break;
        }
        const isTool = otherRoot?.userData?.attachmentHost === robotRoot
            && otherRoot.userData.placement === 'tcp';
        const jointIndex = robotMesh.userData?.robotJointIndex;
        const finalJointIndex = (robotRoot.userData.joints?.length || 0) - 1;
        if (isTool && robotRoot.userData.flangeFrame
            && (robotMesh.userData.collisionToolMountCarrier === true
                || (Number.isInteger(jointIndex) && jointIndex === finalJointIndex))) {
            robotIsLeft = isLeft;
            frame = robotRoot.userData.flangeFrame;
            const scara = robotRoot.userData.manifest?.robotType === 'scara';
            inwardSign = scara ? 1 : -1;
            // Only this tool's own spindle can use the gap up to the stop.
            // Keep the same 2 mm fit allowance beyond either end of the seat.
            const seat = scara && robotRoot.userData.scaraToolSeat;
            const tip = seat ? seat.tip : 0;
            const end = seat ? seat.stop : (scara ? SCARA_SEAT : WRIST_BOSS);
            localZ = (tip + end) / 2;
            tolerance = (end - tip) / 2 + MOUNT_ALLOWANCE + (seat ? DEFAULT_EPSILON : 0);
            break;
        }
    }
    if (!frame) return null;
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, inwardSign), -localZ * inwardSign)
        .applyMatrix4(frame.matrixWorld);
    const { x, y, z } = plane.normal;
    if (frame.userData.collisionMountPlane) {
        // A small obstacle entirely above the mounting plane is not a support.
        const support = robotIsLeft ? rightMesh : leftMesh;
        const bounds = (support.userData.collisionGeometry || support.geometry).boundingBox;
        const local = plane.clone().applyMatrix4(support.matrixWorld.clone().invert());
        const n = local.normal;
        if (local.constant + n.x * (n.x < 0 ? bounds.max.x : bounds.min.x)
            + n.y * (n.y < 0 ? bounds.max.y : bounds.min.y)
            + n.z * (n.z < 0 ? bounds.max.z : bounds.min.z) > DEFAULT_EPSILON) return null;
    }
    const filter = (triangleA, triangleB) => {
        const robot = robotIsLeft ? triangleA : triangleB;
        const other = robotIsLeft ? triangleB : triangleA;
        let minRobot = Infinity, maxOther = -Infinity;
        for (let i = 0; i < 9; i += 3) {
            const depth = x * robot[i] + y * robot[i + 1] + z * robot[i + 2] + plane.constant;
            if (adapter) {
                if (Math.abs(depth) > tolerance) return false;
                continue;
            }
            minRobot = Math.min(minRobot, depth);
            maxOther = Math.max(maxOther, x * other[i] + y * other[i + 1] + z * other[i + 2] + plane.constant);
        }
        if (adapter) return true;
        return minRobot >= -tolerance && minRobot <= tolerance
            && maxOther <= tolerance && maxOther >= -tolerance;
    };
    // The engine applies the same test to its candidate triangle pairs.
    filter.mount = { x, y, z, constant: plane.constant, robotIsLeft, allowance: tolerance, adapter };
    return filter;
}


function isAttachedArmLoadHostLinkContact(leftRoot, leftMesh, rightRoot, rightMesh) {
    const leftIsArmLoad = leftRoot?.userData?.placement === 'arm-load'
        && leftRoot?.userData?.attachmentHost === rightRoot;
    const rightIsArmLoad = rightRoot?.userData?.placement === 'arm-load'
        && rightRoot?.userData?.attachmentHost === leftRoot;
    if (!leftIsArmLoad && !rightIsArmLoad) return false;
    const armLoadRoot = leftIsArmLoad ? leftRoot : rightRoot;
    const robotMesh = leftIsArmLoad ? rightMesh : leftMesh;
    const jointIndex = Number(armLoadRoot.userData.attachmentJointIndex);
    return Number.isInteger(jointIndex)
        && robotMesh?.userData?.robotJointIndex === jointIndex;
}

export class MeshCollisionSystem {
    constructor({
        epsilon = DEFAULT_EPSILON,
        leafSize = DEFAULT_LEAF_SIZE,
        persistentHitGraceMs = 240,
        native = true
    } = {}) {
        this.epsilon = epsilon;
        this.leafSize = leafSize;
        // false keeps every BVH in JavaScript (the reference the engine is tested against).
        this.native = native;
        this.persistentHitGraceMs = persistentHitGraceMs;
        this.geometryCache = new Map();
        this.geometryBoundsCache = new Map();
        this.meshCache = new Map();
        // During a continuous JOG move, the same link usually continues to
        // touch the same obstacle mesh. Remember that exact pair so a frame
        // can confirm it first instead of searching every CAD sub-mesh again.
        this.hitMeshPairCache = new Map();
        // Most models are static while a robot is moving. Keep their last
        // root-pair result so continuous JOG checks only revisit pairs that
        // include the model whose pose changed.
        this.rootPairHitCache = new Map();
        this.cachedTriangleA = new Float64Array(9);
        this.cachedTriangleB = new Float64Array(9);
        this.cachedLocalTriangleA = new Float64Array(9);
        this.cachedLocalTriangleB = new Float64Array(9);
        this.lastStats = { modelPairs: 0, refreshedModelPairs: 0, warmHitReuses: 0, cachedTriangleRechecks: 0, meshPairs: 0, triangleTests: 0, bvhCount: 0, collisionCount: 0 };
    }

    getGeometryBVH(geometry) {
        if (!geometry || triangleCountForGeometry(geometry) <= 0) return null;
        const key = geometry.uuid || geometry;
        let bvh = this.geometryCache.get(key);
        if (!bvh || bvh.geometry !== geometry) {
            bvh?.dispose?.();
            bvh = (this.native && buildNativeBVH(geometry, this.leafSize)) || new GeometryBVH(geometry, this.leafSize);
            this.geometryCache.set(key, bvh);
        }
        return bvh;
    }

    getGeometryBounds(geometry) {
        if (!geometry || triangleCountForGeometry(geometry) <= 0) return null;
        const key = geometry.uuid || geometry;
        let bounds = this.geometryBoundsCache.get(key);
        if (!bounds || bounds.geometry !== geometry) {
            if (!geometry.boundingBox && typeof geometry.computeBoundingBox === 'function') {
                geometry.computeBoundingBox();
            }
            if (!geometry.boundingBox || typeof geometry.boundingBox.isEmpty !== 'function' || geometry.boundingBox.isEmpty()) return null;
            bounds = { geometry, bounds: geometry.boundingBox.clone() };
            this.geometryBoundsCache.set(key, bounds);
        }
        return bounds.bounds;
    }

    // Build exact geometry BVHs while the model-loading UI is already active,
    // instead of paying this synchronous cost on the first contact frame.
    prepare(objects) {
        const roots = Array.isArray(objects) ? objects.filter(Boolean) : [];
        const geometries = new Set();
        roots.forEach((root) => {
            this.collectMeshes(root).forEach(({ geometry }) => {
                if (geometry) geometries.add(geometry);
            });
        });

        let builtGeometryCount = 0;
        let triangleCount = 0;
        geometries.forEach((geometry) => {
            const key = geometry.uuid || geometry;
            const cached = this.geometryCache.get(key);
            triangleCount += triangleCountForGeometry(geometry);
            if (!cached || cached.geometry !== geometry) builtGeometryCount += 1;
            this.getGeometryBVH(geometry);
        });
        return {
            geometryCount: geometries.size,
            builtGeometryCount,
            triangleCount
        };
    }

    isPointInside(objects, point) {
        if (!point
            || !Number.isFinite(Number(point.x))
            || !Number.isFinite(Number(point.y))
            || !Number.isFinite(Number(point.z))) return false;

        const roots = Array.isArray(objects) ? objects.filter(Boolean) : [];
        for (const root of roots) {
            root.updateMatrixWorld(true);
            const colliders = this.collectMeshes(root);
            for (const collider of colliders) {
                if (!collider.worldBounds?.containsPoint(point)) continue;
                const bvh = this.getGeometryBVH(collider.geometry);
                // Only a closed, two-sided surface can define a solid volume.
                // This deliberately ignores open shells and the root AABB, so
                // a point in a frame or other hollow model remains available.
                if (!bvh?.root || !geometryHasClosedSurface(bvh)) continue;
                if (bvh.native) {
                    if (nativePointInside(collider.mesh, bvh, point, this.epsilon)) return true;
                    continue;
                }
                const getBounds = (node) => getWorldNodeBounds(collider, bvh, node);
                // A target on a CAD face is a valid contact point. Treat only
                // points meaningfully below the surface as being inside; this
                // also avoids classifying a tessellated circle center on its
                // top face as an interior point because of ray parity.
                if (pointNearMeshSurface(
                    point,
                    collider.mesh,
                    bvh,
                    getBounds,
                    POINT_ON_SURFACE_TOLERANCE
                )) continue;
                if (pointInsideMesh(point, collider.mesh, bvh, this.epsilon, getBounds)) return true;
            }
        }
        return false;
    }

    collectMeshes(root) {
        if (!root || root.userData?.collisionEnabled === false || !isVisibleInHierarchy(root)) return [];
        root.updateMatrixWorld(false);
        let cachedMeshes = this.meshCache.get(root);
        if (!cachedMeshes) {
            cachedMeshes = [];
            root.traverse((child) => {
                // Cache the stable mesh structure, not its mutable collision
                // state. Visibility, attachment and collision-disabled flags
                // can change later without rebuilding the model hierarchy.
                if (!child.isMesh) return;
                // Geometry bounds stay lazy so inactive decorative or attached
                // meshes do not add work to the collision-loading path.
                cachedMeshes.push({ mesh: child, geometry: null, localBounds: null });
            });
            this.meshCache.set(root, cachedMeshes);
        }
        return cachedMeshes
            .filter(({ mesh }) => (
                isDescendantOf(mesh, root)
                && !mesh.userData?.collisionDisabled
                && !isAttachedModelDescendant(mesh, root)
                && isVisibleInHierarchy(mesh)
            ))
            .map((collider) => {
                const collisionGeometry = collider.mesh.userData?.collisionGeometry || collider.mesh.geometry;
                if (collider.geometry !== collisionGeometry) {
                    collider.geometry = collisionGeometry;
                    collider.localBounds = this.getGeometryBounds(collider.geometry);
                    collider.nodeBounds = null;
                    collider.nodeBoundsBvh = null;
                    collider.nodeBoundsTransformVersion = 0;
                    collider.matrixWorldSnapshot = null;
                }
                if (!collider.localBounds) return null;
                if (hasMatrixWorldChanged(collider)) {
                    if (!collider.worldBounds) collider.worldBounds = new THREE.Box3();
                    collider.worldBounds.copy(collider.localBounds).applyMatrix4(collider.mesh.matrixWorld);
                    // Keep the allocated node boxes and lazily refresh their
                    // contents for this pose. Reusing them avoids a burst of
                    // Box3/Map allocation on every moving collision check.
                    collider.nodeBoundsTransformVersion = (Number(collider.nodeBoundsTransformVersion) || 0) + 1;
                    collider.matrixWorldSnapshot = collider.mesh.matrixWorld.elements.slice();
                }
                return collider;
            })
            .filter(Boolean);
    }

    meshPairCacheKey(leftRoot, leftMesh, rightRoot) {
        return `${leftRoot.uuid}|${leftMesh.uuid}|${rightRoot.uuid}`;
    }

    rootPairCacheKey(leftRoot, rightRoot) {
        return leftRoot.uuid < rightRoot.uuid
            ? `${leftRoot.uuid}|${rightRoot.uuid}`
            : `${rightRoot.uuid}|${leftRoot.uuid}`;
    }

    checkMeshPair(leftMesh, rightMesh, stats, isMountContact = null) {
        if (!leftMesh.worldBounds || !rightMesh.worldBounds) return null;
        if (!leftMesh.worldBounds.intersectsBox(rightMesh.worldBounds)) return null;
        const bvhA = this.getGeometryBVH(leftMesh.geometry);
        const bvhB = this.getGeometryBVH(rightMesh.geometry);
        if (!bvhA?.root || !bvhB?.root) return null;
        stats.bvhCount = this.geometryCache.size;
        stats.meshPairs += 1;
        return meshPairIntersects(
            { mesh: leftMesh.mesh, bvh: bvhA, collider: leftMesh },
            { mesh: rightMesh.mesh, bvh: bvhB, collider: rightMesh },
            this.epsilon,
            stats,
            isMountContact
        );
    }

    recheckCachedSurfaceHit(leftMesh, rightMesh, hit, stats, isMountContact = null) {
        if (hit?.kind !== 'surface'
            || hit.meshA !== leftMesh.mesh
            || hit.meshB !== rightMesh.mesh
            || !Number.isInteger(hit.triangleA)
            || !Number.isInteger(hit.triangleB)) return null;
        const bvhA = this.getGeometryBVH(leftMesh.geometry);
        const bvhB = this.getGeometryBVH(rightMesh.geometry);
        if (!bvhA?.root || !bvhB?.root
            || hit.triangleA < 0 || hit.triangleA >= bvhA.triangleCount
            || hit.triangleB < 0 || hit.triangleB >= bvhB.triangleCount) return null;

        bvhA.readTriangleWorld(
            leftMesh.mesh,
            hit.triangleA,
            this.cachedTriangleA,
            this.cachedLocalTriangleA
        );
        bvhB.readTriangleWorld(
            rightMesh.mesh,
            hit.triangleB,
            this.cachedTriangleB,
            this.cachedLocalTriangleB
        );
        stats.cachedTriangleRechecks += 1;
        stats.triangleTests += 1;
        return !isMountContact?.(this.cachedTriangleA, this.cachedTriangleB)
            && trianglesIntersect(this.cachedTriangleA, this.cachedTriangleB, this.epsilon)
            ? hit
            : null;
    }

    checkRootPair(left, right, includeSelf, stats, {
        now = performance.now(),
        allowWarmHitReuse = true,
        meshPairFilter = null
    } = {}) {
        // Robot links are separate moving bodies. A contact with a shaft must
        // not hide another contact with the other robot's arm. Static CAD
        // assemblies keep one representative hit per left mesh for performance.
        const reportAllContacts = Boolean(left.root.userData?.tcpFrame && right.root.userData?.tcpFrame);
        const hits = [];
        const reportedLeftMeshes = new Set();
        const rightMeshesByUuid = new Map(right.meshes.map((entry) => [entry.mesh.uuid, entry]));

        for (const leftMesh of left.meshes) {
            if (reportedLeftMeshes.has(leftMesh.mesh)) continue;
            const cacheKey = this.meshPairCacheKey(left.root, leftMesh.mesh, right.root);
            const cachedEntry = this.hitMeshPairCache.get(cacheKey);
            const cachedRightMesh = cachedEntry
                ? rightMeshesByUuid.get(cachedEntry.rightMeshUuid)
                : null;
            let confirmedCachedHit = false;
            if (cachedRightMesh
                && leftMesh.worldBounds?.intersectsBox(cachedRightMesh.worldBounds)
                && (!meshPairFilter || meshPairFilter(left.root, leftMesh.mesh, right.root, cachedRightMesh.mesh))
                && !isAttachedArmLoadHostLinkContact(left.root, leftMesh.mesh, right.root, cachedRightMesh.mesh)) {
                // AABB overlap is only a broad-phase result. It can remain
                // true after a moving link has already cleared the obstacle,
                // so never reuse a previous hit from the bounds alone. The
                // cached triangle test is constant-time and keeps the JOG
                // fast without enlarging the effective collision envelope.
                const isMountContact = createMountContactFilter(left.root, leftMesh.mesh, right.root, cachedRightMesh.mesh);
                const cachedSurfaceHit = allowWarmHitReuse
                    ? this.recheckCachedSurfaceHit(
                        leftMesh,
                        cachedRightMesh,
                        cachedEntry.hit,
                        stats,
                        isMountContact
                    )
                    : null;
                const cachedHit = cachedSurfaceHit || this.checkMeshPair(leftMesh, cachedRightMesh, stats, isMountContact);
                if (cachedHit) {
                    cachedEntry.hit = cachedHit;
                    cachedEntry.lastConfirmedAt = now;
                    hits.push({ ...cachedHit, objectA: left.root, objectB: right.root });
                    if (cachedSurfaceHit) stats.warmHitReuses += 1;
                    confirmedCachedHit = true;
                    reportedLeftMeshes.add(leftMesh.mesh);
                    if (!reportAllContacts) continue;
                }
            }
            if (!confirmedCachedHit) this.hitMeshPairCache.delete(cacheKey);
            for (const rightMesh of right.meshes) {
                if (rightMesh === cachedRightMesh) continue;
                // Most CAD parts are far from a moving link. Bounds are cheap;
                // resolve object/attachment policies only for nearby meshes.
                if (!leftMesh.worldBounds?.intersectsBox(rightMesh.worldBounds)) continue;
                if (meshPairFilter && !meshPairFilter(left.root, leftMesh.mesh, right.root, rightMesh.mesh)) continue;
                if (!includeSelf && left.root === right.root) continue;
                if (left.root === right.root
                    && (isDescendantOf(leftMesh.mesh, rightMesh.mesh) || isDescendantOf(rightMesh.mesh, leftMesh.mesh))) continue;
                if (isAttachedArmLoadHostLinkContact(left.root, leftMesh.mesh, right.root, rightMesh.mesh)) continue;
                const isMountContact = createMountContactFilter(left.root, leftMesh.mesh, right.root, rightMesh.mesh);
                const hit = this.checkMeshPair(leftMesh, rightMesh, stats, isMountContact);
                if (hit) {
                    hits.push({ ...hit, objectA: left.root, objectB: right.root });
                    this.hitMeshPairCache.set(cacheKey, {
                        leftRoot: left.root,
                        rightRoot: right.root,
                        rightMeshUuid: rightMesh.mesh.uuid,
                        hit,
                        lastConfirmedAt: now
                    });
                    reportedLeftMeshes.add(leftMesh.mesh);
                    if (!reportAllContacts) break;
                }
            }
        }
        return hits;
    }

    check(objects, options = {}) {
        return this.checkAll(objects, options)[0] || null;
    }

    // Exact world-space surface distance, used for vacuum acquisition only.
    // BVH bounds prune distant triangles without treating hollow AABBs as solids.
    isWithinDistance(leftRoot, rightRoot, distance) {
        if (!leftRoot || !rightRoot || !Number.isFinite(distance) || distance < 0) return false;
        leftRoot.updateWorldMatrix(true, true);
        rightRoot.updateWorldMatrix(true, true);
        const tolerance = 1e-9;
        const limitSquared = (distance + tolerance) ** 2;
        const triangleA = new Float64Array(9), triangleB = new Float64Array(9);
        const localA = new Float64Array(9), localB = new Float64Array(9);
        const rightMeshes = this.collectMeshes(rightRoot);
        for (const left of this.collectMeshes(leftRoot)) for (const right of rightMeshes) {
            if (!left.worldBounds || !right.worldBounds
                || boundsDistanceSquared(left.worldBounds, right.worldBounds) > limitSquared) continue;
            let a = this.getGeometryBVH(left.geometry), b = this.getGeometryBVH(right.geometry);
            if (!a?.root || !b?.root) continue;
            if (a.native && b.native) {
                if (nativeWithinDistance(left, a, right, b, limitSquared)) return true;
                // A triangle edge can pierce a face even if every vertex and edge pair is farther away.
                if (left.worldBounds.intersectsBox(right.worldBounds)
                    && nativeMeshPairIntersects(left.mesh, a, left.worldBounds, right.mesh, b, right.worldBounds, tolerance, null, null)?.kind === 'surface') return true;
                continue;
            }
            if (a.native) a = a.reference;
            if (b.native) b = b.reference;
            const stack = [[a.root, b.root]];
            while (stack.length) {
                const [nodeA, nodeB] = stack.pop();
                const boundsA = getWorldNodeBounds(left, a, nodeA), boundsB = getWorldNodeBounds(right, b, nodeB);
                if (!boundsA || !boundsB || boundsDistanceSquared(boundsA, boundsB) > limitSquared) continue;
                if (nodeA.triangles && nodeB.triangles) {
                    for (const indexA of nodeA.triangles) {
                        a.readTriangleWorld(left.mesh, indexA, triangleA, localA);
                        for (const indexB of nodeB.triangles) {
                            b.readTriangleWorld(right.mesh, indexB, triangleB, localB);
                            if (trianglesWithinDistance(triangleA, triangleB, limitSquared)
                                || trianglesIntersect(triangleA, triangleB, tolerance)) return true;
                        }
                    }
                } else if (nodeA.triangles) {
                    if (nodeB.left) stack.push([nodeA, nodeB.left]);
                    if (nodeB.right) stack.push([nodeA, nodeB.right]);
                } else {
                    if (nodeA.left) stack.push([nodeA.left, nodeB]);
                    if (nodeA.right) stack.push([nodeA.right, nodeB]);
                }
            }
        }
        return false;
    }

    checkAll(objects, {
        includeSelf = false,
        pairFilter = null,
        meshPairFilter = null,
        changedRoots = null,
        now = performance.now(),
        allowWarmHitReuse = true
    } = {}) {
        const roots = Array.isArray(objects) ? objects.filter(Boolean) : [];
        const activeRoots = new Set(roots);
        for (const root of this.meshCache.keys()) {
            if (!activeRoots.has(root)) this.meshCache.delete(root);
        }
        const colliders = roots.map((root) => {
            const meshes = this.collectMeshes(root);
            // Build once per model, rather than scanning all sub-mesh pairs
            // for assemblies that cannot touch at their current poses.
            const worldBounds = new THREE.Box3();
            for (const mesh of meshes) worldBounds.union(mesh.worldBounds);
            return { root, meshes, worldBounds };
        })
            .filter((collider) => collider.meshes.length);
        const activeColliderRoots = new Set(colliders.map(({ root }) => root));
        for (const [key, entry] of this.hitMeshPairCache) {
            if (!activeColliderRoots.has(entry.leftRoot) || !activeColliderRoots.has(entry.rightRoot)) {
                this.hitMeshPairCache.delete(key);
            }
        }
        for (const [key, entry] of this.rootPairHitCache) {
            if (!activeColliderRoots.has(entry.leftRoot) || !activeColliderRoots.has(entry.rightRoot)) {
                this.rootPairHitCache.delete(key);
            }
        }
        const activeGeometries = new Set(
            colliders.flatMap((collider) => collider.meshes.map(({ geometry }) => geometry))
        );
        for (const [key, bvh] of this.geometryCache) {
            if (!activeGeometries.has(bvh.geometry)) {
                bvh.dispose?.();
                this.geometryCache.delete(key);
            }
        }
        for (const [key, entry] of this.geometryBoundsCache) {
            if (!activeGeometries.has(entry.geometry)) this.geometryBoundsCache.delete(key);
        }
        const stats = {
            modelPairs: 0,
            refreshedModelPairs: 0,
            warmHitReuses: 0,
            cachedTriangleRechecks: 0,
            meshPairs: 0,
            triangleTests: 0,
            bvhCount: this.geometryCache.size,
            collisionCount: 0
        };
        const hits = [];
        const changed = changedRoots instanceof Set ? changedRoots : null;

        for (let leftIndex = 0; leftIndex < colliders.length; leftIndex += 1) {
            const left = colliders[leftIndex];
            const rightStart = includeSelf ? leftIndex : leftIndex + 1;
            for (let rightIndex = rightStart; rightIndex < colliders.length; rightIndex += 1) {
                const right = colliders[rightIndex];
                if (left === right) continue;
                if (pairFilter && !pairFilter(left.root, right.root)) continue;
                if (left.root.userData?.collisionGroup
                    && left.root.userData.collisionGroup === right.root.userData?.collisionGroup
                    && left.root.userData?.collisionGroup === 'ignore-self') continue;
                stats.modelPairs += 1;
                // A Tool is kept as its own collision root even when it is
                // parented to a robot flange. The host root excludes that
                // Tool's meshes in collectMeshes(), so this pair detects
                // Tool-to-robot-body contact without duplicating the Tool.
                const pairKey = this.rootPairCacheKey(left.root, right.root);
                const mustRefresh = !changed || changed.has(left.root) || changed.has(right.root);
                let pairHits = this.rootPairHitCache.get(pairKey)?.hits;
                if (mustRefresh || !pairHits) {
                    stats.refreshedModelPairs += 1;
                    pairHits = left.worldBounds.intersectsBox(right.worldBounds)
                        ? this.checkRootPair(left, right, includeSelf, stats, { now, allowWarmHitReuse, meshPairFilter })
                        : [];
                    this.rootPairHitCache.set(pairKey, {
                        leftRoot: left.root,
                        rightRoot: right.root,
                        hits: pairHits
                    });
                }
                pairHits.forEach((hit) => hits.push({ ...hit, stats }));
            }
        }
        stats.collisionCount = hits.length;
        stats.bvhCount = this.geometryCache.size;
        this.lastStats = stats;
        return hits;
    }

    clear() {
        this.geometryCache.forEach((bvh) => bvh.dispose?.());
        this.geometryCache.clear();
        this.geometryBoundsCache.clear();
        this.meshCache.clear();
        this.hitMeshPairCache.clear();
        this.rootPairHitCache.clear();
        this.lastStats = { modelPairs: 0, refreshedModelPairs: 0, warmHitReuses: 0, cachedTriangleRechecks: 0, meshPairs: 0, triangleTests: 0, bvhCount: 0, collisionCount: 0 };
    }
}

export { triangleCountForGeometry, trianglesIntersect };
