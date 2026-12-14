// Extract only socket heads with a concentric circular rim and a recessed
// six-sided opening. Work on the original STL so the result is independent
// of the triangle count of the display mesh.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseStl } from '../2_3DSimulation/stl-core.mjs';

const root = new URL('../2_3DSimulation/', import.meta.url);
const models = JSON.parse(readFileSync(new URL('models/models.json', root)));
const round = x => Math.round(1000 * x) / 1000;
const key = a => a.map(round).join('/');
const point = (p, i) => [p[i], p[i + 1], p[i + 2]];
const minus = (a, b) => a.map((x, k) => x - b[k]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = v => Math.sqrt(dot(v, v));

function circles({ vertices, edges }) {
    const links = new Map();
    for (const [a, b] of edges.values()) {
        if (!links.has(a)) links.set(a, []);
        if (!links.has(b)) links.set(b, []);
        links.get(a).push(b);
        links.get(b).push(a);
    }
    const seen = new Set(), rings = [];
    for (const first of links.keys()) {
        if (seen.has(first)) continue;
        const ids = [], pending = [first];
        while (pending.length) {
            const v = pending.pop();
            if (seen.has(v)) continue;
            seen.add(v);
            ids.push(v);
            pending.push(...links.get(v));
        }
        if (ids.length < 6 || ids.some(v => links.get(v).length !== 2)) continue;
        const center = [0, 1, 2].map(k => ids.reduce((s, v) => s + vertices[v][k], 0) / ids.length);
        const radii = ids.map(v => length(minus(vertices[v], center)));
        const r = Math.max(...radii);
        if (r < 1 || r > 16 || r - Math.min(...radii) > 0.25) continue;
        const hex = ids.length === 6 && ids.every(v => links.get(v).every(w =>
            Math.abs(length(minus(vertices[v], vertices[w])) - r) < 0.045));
        rings.push({ center, r, hex, ids });
    }
    return rings;
}

function detect(p) {
    const planes = new Map(), corners = new Map();
    for (let i = 0; i < p.length; i += 9) {
        const a = point(p, i), b = point(p, i + 3), c = point(p, i + 6);
        const vertices = [a, b, c];
        for (const v of vertices) {
            const k = key(v);
            if (!corners.has(k)) corners.set(k, []);
            corners.get(k).push(vertices);
        }
        const [x, y, z] = minus(b, a), [u, v, w] = minus(c, a);
        const cross = [y * w - z * v, z * u - x * w, x * v - y * u];
        const area = length(cross);
        if (area < 0.005) continue;
        const normal = cross.map(d => d / area);
        const axis = normal.findIndex(d => Math.abs(d) > 0.9999);
        if (axis < 0) continue;
        const direction = Math.sign(normal[axis]) * (axis + 1);
        const id = direction + ':' + Math.round(a[axis] * 50);
        if (!planes.has(id)) planes.set(id, { axis, direction, vertices: [], index: new Map(), edges: new Map() });
        const plane = planes.get(id);
        const ids = vertices.map(vertex => {
            const k = key(vertex);
            if (!plane.index.has(k)) plane.index.set(k, plane.vertices.push(vertex) - 1);
            return plane.index.get(k);
        });
        for (let j = 0; j < 3; ++j) {
            const x = ids[j], y = ids[(j + 1) % 3];
            const k = Math.min(x, y) * 1_000_000 + Math.max(x, y);
            if (!plane.edges.delete(k)) plane.edges.set(k, [x, y]);
        }
    }
    const result = [];
    for (const plane of planes.values()) {
        if (plane.edges.size < 14) continue;
        const { axis, direction } = plane;
        const loops = circles(plane);
        for (const hex of loops.filter(ring => ring.hex)) {
            const rim = loops.find(ring => ring.ids.length >= 8 && ring.r > hex.r * 1.36
                && ring.r < hex.r * 2.55 && length(minus(ring.center, hex.center)) < 0.15);
            if (!rim) continue;
            // A flat hexagon or nut has no inward-facing socket walls.
            const depths = hex.ids.map(v => {
                let far = 0;
                for (const triangle of corners.get(key(plane.vertices[v]))) {
                    for (const pt of triangle) {
                        const d = minus(pt, hex.center);
                        const depth = -Math.sign(direction) * d[axis];
                        d[axis] = 0;
                        if (length(d) <= hex.r + 0.08) far = Math.max(far, depth);
                    }
                }
                return far;
            });
            if (depths.filter(d => d > 0.15 && d <= rim.r * 2).length < 4) continue;
            result.push([...hex.center, direction, hex.r, rim.r].map(round));
        }
    }
    return result;
}

const lines = [];
let count = 0;
for (const { folder, robotType } of models) {
    if (robotType !== 'six-axis') continue;
    for (let j = 0; j <= 6; j++) {
        const file = new URL('models/' + folder + '/P' + j + '.stl', root);
        const { geometry } = parseStl(readFileSync(file));
        const screws = detect(geometry.attributes.position.array);
        if (!screws.length) continue;
        count += screws.length;
        const name = folder + '/' + (j === 0 ? 'P0' : 'J' + j);
        lines.push('    ' + JSON.stringify(name) + ': [\n        ' + screws.map(s => JSON.stringify(s)).join(',\n        ') + '\n    ]');
    }
}
writeFileSync(new URL('studio-parts/fasteners.mjs', root),
    '// Generated by tools/build-studio-fasteners.mjs. X, Y, Z, signed axis, socket and head radii (mm).\n'
    + 'export const socketHeads = {\n' + lines.join(',\n') + '\n};\n');
console.log(count, 'socket heads on', lines.length, 'robot parts');
