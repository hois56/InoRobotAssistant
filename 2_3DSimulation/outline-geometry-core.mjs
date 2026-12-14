import { engine, numbers } from './wasm/engine.mjs';

// Bundled robot lettering lies on the two local Y sides. Its painted faces do
// not include every embossed/recessed wall or the loop where it meets the body.
// Keep a shallow, separate region per side so internal body edges survive.
export function buildRobotLogoOutlineBounds(positions, indices, { faceRanges = [], projection = null } = {}) {
    const bounds = [];
    const sides = [null, null];
    for (const { start, count } of faceRanges) {
        for (let i = start; i < start + count; i++) {
            const offset = (indices ? indices[i] : i) * 3;
            const side = Number(positions[offset + 1] >= 0);
            const box = sides[side] ??= { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
            for (let axis = 0; axis < 3; axis++) {
                box.min[axis] = Math.min(box.min[axis], positions[offset + axis]);
                box.max[axis] = Math.max(box.max[axis], positions[offset + axis]);
            }
        }
    }
    // Letter bevels extend beyond the color mask; their depth can exceed 1 mm.
    for (const box of sides.filter(Boolean)) {
        bounds.push({ min: box.min.map((value, axis) => value - (axis === 1 ? 2 : 1)),
            max: box.max.map((value, axis) => value + (axis === 1 ? 2 : 1)) });
    }
    if (projection) {
        for (const side of ['negative', 'positive']) {
            const [x, z, width, height] = projection[side];
            bounds.push({
                min: [x - 1, side === 'negative' ? -Infinity : projection.minDepth, z - 1],
                max: [x + width + 1, side === 'negative' ? -projection.minDepth : Infinity, z + height + 1]
            });
        }
    }
    return bounds;
}

// Screen and recording passes must trace the geometry currently being drawn.
// Logo ranges refer to that geometry's index buffer, including after refinement.
export function buildRobotOutlinePositions(positions, geometry, userData, refined = false) {
    const index = geometry.index?.array;
    const excludedIndexRanges = userData.robotLogoMaterialIndex === 1
        ? geometry.groups.filter(group => group.materialIndex === 1) : [];
    const excludedBounds = buildRobotLogoOutlineBounds(positions, index, {
        faceRanges: excludedIndexRanges, projection: userData.robotLogoProjection
    });
    return buildCleanOutlinePositions(positions, index, {
        thresholdAngle: 55,
        pruneDanglingEdges: true,
        excludedIndexRanges,
        excludedBounds,
        minimumAspectRatio: refined ? 0.001 : 0.01
    });
}

// Extract CAD feature edges from triangle positions without changing the mesh.
// STL can duplicate faces, reverse winding, and leave small coordinate seams.
// The simulation engine (simulator-rust/src/outline.rs) computes the same
// segments; input it does not model uses the JavaScript path below.
export function buildCleanOutlinePositions(positions, indices = null, options = {}) {
    if (!positions?.length) return new Float32Array();
    return nativeOutlinePositions(positions, indices, options) ?? buildCleanOutlinePositionsInJs(positions, indices, options);
}

const INDEX_ARRAYS = [Uint8Array, Uint16Array, Uint32Array];

// The engine's result, or null for input left to the JavaScript path.
export function nativeOutlinePositions(positions, indices, {
    thresholdAngle = 40, weldTolerance = null, minimumAspectRatio = 0, pruneDanglingEdges = false,
    excludedIndexRanges = [], excludedBounds = []
} = {}) {
    if (!engine.outline_edges || positions.length % 3 || !Array.isArray(excludedIndexRanges) || !Array.isArray(excludedBounds)) return null;
    if (!ArrayBuffer.isView(positions) && !(Array.isArray(positions) && positions.every(value => typeof value === 'number'))) return null;
    if (weldTolerance != null && !(typeof weldTolerance === 'number' && weldTolerance > 0 && Number.isFinite(weldTolerance))) return null;
    if (indices && !INDEX_ARRAYS.some(type => indices instanceof type)
        && !(Array.isArray(indices) && indices.every(index => Number.isInteger(index) && index >= 0 && index < 2 ** 32))) return null;
    const ranges = [];
    for (const range of excludedIndexRanges) {
        if (typeof range?.start !== 'number' || typeof range.count !== 'number') return null;
        ranges.push(range.start, range.count);
    }
    const bounds = [];
    for (const box of excludedBounds) {
        const corners = [box?.min, box?.max];
        if (corners.some(corner => corner?.length !== 3 || [0, 1, 2].some(axis => typeof corner[axis] !== 'number'))) return null;
        corners.forEach(corner => bounds.push(corner[0], corner[1], corner[2]));
    }
    const input = numbers(positions.length + bounds.length + ranges.length);
    input.set(positions);
    input.set(bounds, positions.length);
    input.set(ranges, positions.length + bounds.length);
    if (indices) {
        // Reserving can grow the engine's memory, so read the buffer afterwards.
        const address = engine.outline_indices(indices.length);
        new Uint32Array(engine.memory.buffer, address, indices.length).set(indices);
    }
    try {
        const count = engine.outline_edges(positions.length, indices ? 1 : 0, bounds.length / 6, ranges.length / 2,
            weldTolerance ?? NaN, Math.cos(thresholdAngle * Math.PI / 180), +minimumAspectRatio, pruneDanglingEdges ? 1 : 0);
        return count < 0 ? null : new Float32Array(new Float64Array(engine.memory.buffer, engine.outline_lines(), count));
    } finally {
        engine.outline_release();
    }
}

// The reference implementation, also used for input the engine leaves to JavaScript.
export function buildCleanOutlinePositionsInJs(positions, indices = null, {
    thresholdAngle = 40, weldTolerance = null, minimumAspectRatio = 0, pruneDanglingEdges = false,
    excludedIndexRanges = [], excludedBounds = []
} = {}) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) {
        min[i % 3] = Math.min(min[i % 3], positions[i]);
        max[i % 3] = Math.max(max[i % 3], positions[i]);
    }
    const extent = Math.max(...max.map((value, axis) => value - min[axis]));
    const tolerance = weldTolerance ?? Math.max(1e-6, Math.min(0.02, extent * 1e-5));
    const vertices = [];
    const vertexIds = new Map();
    const edges = new Map();
    const faces = new Set();
    const degenerateEdges = new Set();
    const excludedEdges = new Set();
    const getVertex = index => {
        const point = [positions[index * 3], positions[index * 3 + 1], positions[index * 3 + 2]];
        const key = point.map(value => Math.round(value / tolerance)).join(',');
        if (!vertexIds.has(key)) {
            vertexIds.set(key, vertices.length);
            vertices.push(point);
        }
        return vertexIds.get(key);
    };
    const edgeKey = (a, b) => a < b ? `${a},${b}` : `${b},${a}`;
    const count = indices?.length ?? positions.length / 3;
    for (let i = 0; i + 2 < count; i += 3) {
        const ids = [0, 1, 2].map(offset => getVertex(indices ? indices[i + offset] : i + offset));
        if (new Set(ids).size < 3) continue;
        const pairs = [[ids[0], ids[1]], [ids[1], ids[2]], [ids[2], ids[0]]];
        // Suppress shared boundaries too, rather than creating an open border
        // where an excluded face meets the surrounding body.
        if (excludedIndexRanges.some(range => i >= range.start && i < range.start + range.count)) {
            pairs.forEach(([a, b]) => excludedEdges.add(edgeKey(a, b)));
        }
        const faceKey = [...ids].sort((a, b) => a - b).join(',');
        if (faces.has(faceKey)) continue;
        faces.add(faceKey);
        const [a, b, c] = ids.map(id => vertices[id]);
        const ab = b.map((value, axis) => value - a[axis]);
        const ac = c.map((value, axis) => value - a[axis]);
        const normal = [ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]];
        const area2 = Math.hypot(...normal);
        const longest = Math.max(Math.hypot(...ab), Math.hypot(...ac), Math.hypot(...c.map((value, axis) => value - b[axis])));
        if (area2 <= longest * tolerance || area2 < longest * longest * minimumAspectRatio) {
            pairs.forEach(([a, b]) => degenerateEdges.add(edgeKey(a, b)));
            continue;
        }
        const unitNormal = normal.map(value => value / area2);
        for (const [a, b] of pairs) {
            const key = edgeKey(a, b);
            if (!edges.has(key)) edges.set(key, { a, b, normals: [] });
            edges.get(key).normals.push({ normal: unitNormal, direction: a < b ? 1 : -1 });
        }
    }
    const featureEdges = [];
    const cosine = Math.cos(thresholdAngle * Math.PI / 180);
    for (const [key, { a, b, normals }] of edges) {
        if (excludedEdges.has(key)) continue;
        let feature = normals.length === 1 && !degenerateEdges.has(key);
        for (let i = 0; !feature && i < normals.length; i++) {
            for (let j = i + 1; j < normals.length; j++) {
                const dot = normals[i].normal.reduce((sum, value, axis) => sum + value * normals[j].normal[axis], 0)
                    * -normals[i].direction * normals[j].direction;
                if (dot < cosine) { feature = true; break; }
            }
        }
        if (feature) featureEdges.push([a, b]);
    }
    const removed = new Uint8Array(featureEdges.length);
    if (pruneDanglingEdges) {
        // CAD tessellation defects leave loose chains that do not bound a feature.
        const adjacent = new Map();
        featureEdges.forEach((edge, index) => {
            for (const vertex of edge) {
                if (!adjacent.has(vertex)) adjacent.set(vertex, new Set());
                adjacent.get(vertex).add(index);
            }
        });
        const pending = [...adjacent].filter(([, edges]) => edges.size === 1).map(([vertex]) => vertex);
        while (pending.length) {
            const edges = adjacent.get(pending.pop());
            if (edges.size !== 1) continue;
            const [index] = edges;
            removed[index] = 1;
            for (const vertex of featureEdges[index]) {
                const neighbours = adjacent.get(vertex);
                neighbours.delete(index);
                if (neighbours.size === 1) pending.push(vertex);
            }
        }
    }
    const result = [];
    featureEdges.forEach(([a, b], index) => {
        if (removed[index]) return;
        if (!excludedBounds.length) {
            result.push(...vertices[a], ...vertices[b]);
            return;
        }
        let segments = [[vertices[a], vertices[b]]];
        for (const bounds of excludedBounds) {
            segments = segments.flatMap(([start, end]) => clipOutlineOutsideBounds(start, end, bounds));
        }
        segments.forEach(([start, end]) => result.push(...start, ...end));
    });
    return new Float32Array(result);
}

function clipOutlineOutsideBounds(start, end, { min, max }) {
    const direction = end.map((value, axis) => value - start[axis]);
    let enter = 0, exit = 1;
    for (let axis = 0; axis < 3; axis++) {
        if (Math.abs(direction[axis]) < 1e-12) {
            if (start[axis] < min[axis] || start[axis] > max[axis]) return [[start, end]];
            continue;
        }
        const first = (min[axis] - start[axis]) / direction[axis];
        const last = (max[axis] - start[axis]) / direction[axis];
        enter = Math.max(enter, Math.min(first, last));
        exit = Math.min(exit, Math.max(first, last));
        if (enter >= exit) return [[start, end]];
    }
    const at = t => start.map((value, axis) => value + direction[axis] * t);
    const result = [];
    if (enter > 1e-9) result.push([start, at(enter)]);
    if (exit < 1 - 1e-9) result.push([at(exit), end]);
    return result;
}
