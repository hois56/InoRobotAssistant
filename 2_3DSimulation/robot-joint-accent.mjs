import { ROBOT_JOINT_ACCENTS } from './robot-joint-accent-faces.mjs?v=20261226-s7-b12';
import { SCARA_LOWER_COVERS } from './scara-lower-cover-faces.mjs?v=20261031-r16-clean-10';
export const ROBOT_JOINT_ACCENT_COLOR = 0x009cde;
export const SCARA_LOWER_COVER_COLOR = 0xb6b6bb;
export const R4_JOINT_ACCENT = ROBOT_JOINT_ACCENTS['IR-R4-56'];
export const R4_JOINT_ACCENT_END_X = R4_JOINT_ACCENT.endX;

const uncut = new WeakMap();

function readVertex(positions, normals, index) {
    return [positions.getX(index), positions.getY(index), positions.getZ(index),
        normals.getX(index), normals.getY(index), normals.getZ(index)];
}

function clip(vertices, axis, boundary, inside, float32) {
    const polygon = [];
    for (let i = 0; i < vertices.length; i++) {
        const a = vertices[i], b = vertices[(i + 1) % vertices.length];
        const aInside = inside(a[axis]), bInside = inside(b[axis]);
        if (aInside) polygon.push(a);
        if (aInside !== bInside) {
            const t = (boundary - a[axis]) / (b[axis] - a[axis]);
            const point = a.map((value, component) => value + t * (b[component] - value));
            point[axis] = boundary;
            // Test the area at GPU precision when cutting the refined surface.
            // A very short edge can otherwise collapse on upload.
            polygon.push(float32 ? point.map(Math.fround) : point);
        }
    }
    return polygon;
}

function append(target, polygon, orient = false) {
    for (let i = 1; i + 1 < polygon.length; i++) {
        const triangle = [polygon[0], polygon[i], polygon[i + 1]];
        const [a, b, c] = triangle;
        const u = b.slice(0, 3).map((v, k) => v - a[k]);
        const v = c.slice(0, 3).map((v, k) => v - a[k]);
        const nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0];
        if (Math.hypot(nx, ny, nz) < 1e-9) continue;
        // Thin slivers at a cut through a curved wall can reverse at GPU
        // precision. Use the interpolated surface normals to orient them.
        if (orient && nx * (a[3] + b[3] + c[3]) + ny * (a[4] + b[4] + c[4])
            + nz * (a[5] + b[5] + c[5]) < 0) triangle.reverse();
        for (const vertex of triangle) {
            target.positions.push(...vertex.slice(0, 3));
            target.normals.push(...vertex.slice(3));
        }
    }
}

function splitBand(vertices, axis, boundary, accent, body, float32 = false) {
    append(accent, clip(vertices, axis, boundary, coordinate => coordinate <= boundary, float32));
    append(body, clip(vertices, axis, boundary, coordinate => coordinate > boundary, float32));
}

// Reuse the same clipping and float32 area check when replacing a section
// of a machined surface. The caller owns the temporary display buffers.
export function appendClippedFace(target, geometry, offset, axis, boundary, inside) {
    const { position, normal } = geometry.attributes;
    const triangle = [0, 1, 2].map(k => readVertex(position, normal, geometry.index.array[offset + k]));
    const polygon = clip(triangle, axis, boundary, inside, true);
    for (const p of polygon) {
        const length = Math.hypot(p[3], p[4], p[5]) || 1;
        for (let k = 3; k < 6; k++) p[k] /= length;
    }
    append(target, polygon, true);
}

export function applyRobotJointAccent(geometry, folder, meshName) {
    const mask = ROBOT_JOINT_ACCENTS[folder] || SCARA_LOWER_COVERS[folder];
    if (!mask || meshName !== (mask.mesh || 'P4.stl')
        || geometry.getAttribute('position').count !== mask.triangleCount * 3) return geometry;
    const axis = mask.axis ?? 0;
    const boundary = mask.endZ ?? mask.endX;
    const accentTriangles = new Set();
    for (const [start, count] of mask.ranges) {
        for (let triangle = start; triangle < start + count; triangle++) accentTriangles.add(triangle);
    }
    const result = geometry.clone();
    result.userData.robotJointAccentColor = mask.axis === 2 ? SCARA_LOWER_COVER_COLOR : ROBOT_JOINT_ACCENT_COLOR;
    const source = geometry.index;
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const vertexCount = positions.count;
    const groups = geometry.groups.length ? geometry.groups : [{ start: 0, count: vertexCount, materialIndex: 0 }];
    const body = { positions: [], normals: [] };
    const accent = { positions: [], normals: [] };
    let cutsBand = false;
    result.clearGroups();
    for (const group of groups) {
        const start = body.positions.length / 3;
        for (let offset = group.start; offset < group.start + group.count; offset += 3) {
            const first = source ? source.getX(offset) : offset;
            const vertices = [0, 1, 2].map(v => readVertex(positions, normals, source ? source.getX(offset + v) : offset + v));
            if (accentTriangles.has(first / 3)) {
                if (axis === 0 && vertices.some(p => p[0] < boundary) && vertices.some(p => p[0] > boundary)) cutsBand = true;
                splitBand(vertices, axis, boundary, accent, body);
            } else append(body, vertices);
        }
        result.addGroup(start, body.positions.length / 3 - start, group.materialIndex);
    }
    result.addGroup(body.positions.length / 3, accent.positions.length / 3, 2);
    result.setIndex(Array.from({ length: (body.positions.length + accent.positions.length) / 3 }, (_, index) => index));
    result.setAttribute('position', new positions.constructor(new Float32Array(body.positions.concat(accent.positions)), 3));
    result.setAttribute('normal', new normals.constructor(new Float32Array(body.normals.concat(accent.normals)), 3));
    if (cutsBand) uncut.set(result, {
        geometry, boundary, accentTriangles, index: result.index, position: result.attributes.position
    });
    return result;
}

// A colour cut across a coarse cylinder creates vertices inside the true arc.
// Recover the uncut faces for studio subdivision, keeping the logo separate.
export function studioBandSource(source) {
    const entry = uncut.get(source);
    if (!entry || source.index !== entry.index || source.index.version
        || source.attributes.position !== entry.position || entry.position.version || source.attributes.color) return null;
    const { geometry, boundary, accentTriangles } = entry;
    const count = geometry.attributes.position.count;
    const order = new Uint32Array(count);
    const original = geometry.index?.array;
    const groups = [];
    let cursor = 0;
    for (const group of geometry.groups.length ? geometry.groups : [{ start: 0, count, materialIndex: 0 }]) {
        const start = cursor;
        for (let i = group.start; i < group.start + group.count; i += 3) {
            if (accentTriangles.has((original?.[i] ?? i) / 3)) continue;
            for (let j = i; j < i + 3; ++j) order[cursor++] = original?.[j] ?? j;
        }
        groups.push({ start, count: cursor - start, materialIndex: group.materialIndex });
    }
    if (cursor + 3 * accentTriangles.size !== count) return null;
    groups.push({ start: cursor, count: count - cursor, materialIndex: 2 });
    for (const f of accentTriangles) {
        for (let j = 0; j < 3; ++j) order[cursor++] = 3 * f + j;
    }
    return { attributes: geometry.attributes, index: { array: order, count }, groups, boundary };
}

// Split only the triangles crossed by the paint boundary. Both colours retain
// the same position and interpolated normal at the seam.
export function clipStudioBand(result, boundary, budget, axis = 0, reverse = false) {
    const { position, normal } = result.attributes;
    const original = result.index.array;
    const group = result.groups.find(g => g.materialIndex === 2);
    if (!group || result.attributes.color) return false;
    const body = { positions: [], normals: [], indices: [] };
    const accent = { positions: [], normals: [], indices: [] };
    const lower = reverse ? body : accent, upper = reverse ? accent : body;
    for (let i = group.start; i < group.start + group.count; i += 3) {
        const a = original[i], b = original[i + 1], c = original[i + 2];
        const xa = position.array[a * 3 + axis], xb = position.array[b * 3 + axis], xc = position.array[c * 3 + axis];
        if (Math.max(xa, xb, xc) <= boundary) lower.indices.push(a, b, c);
        else if (Math.min(xa, xb, xc) >= boundary) upper.indices.push(a, b, c);
        else splitBand([a, b, c].map(j => readVertex(position, normal, j)), axis, boundary, lower, upper, true);
    }
    const extra = (body.positions.length + accent.positions.length) / 3;
    const count = original.length - group.count + body.indices.length + accent.indices.length + extra;
    if (count > budget * 3) return false;
    for (const name of ['position', 'normal']) {
        const attribute = result.attributes[name];
        const key = name + 's';
        const array = new Float32Array(attribute.array.length + extra * 3);
        array.set(attribute.array);
        array.set(body[key], attribute.array.length);
        array.set(accent[key], attribute.array.length + body[key].length);
        result.setAttribute(name, new attribute.constructor(array, 3));
    }
    const order = new Uint32Array(count);
    let cursor = 0;
    const groups = result.groups.slice();
    result.clearGroups();
    for (const { start, count, materialIndex } of groups) {
        const begin = cursor;
        if (materialIndex !== 2) {
            order.set(original.subarray(start, start + count), cursor);
            cursor += count;
        }
        const part = materialIndex === 0 ? body : materialIndex === 2 ? accent : null;
        if (part) {
            order.set(part.indices, cursor);
            cursor += part.indices.length;
            const first = position.count + (part === accent ? body.positions.length / 3 : 0);
            for (let j = 0; j < part.positions.length / 3; ++j) order[cursor++] = first + j;
        }
        result.addGroup(begin, cursor - begin, materialIndex);
    }
    result.setIndex(new result.index.constructor(order, 1));
    return cursor === count;
}
