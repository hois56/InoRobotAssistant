// Run with node tools/build-studio-surfaces.mjs [part-name ...].
// Bake render meshes only. Never regenerate the STLs used by the simulator
// for picking, collision, snapping or measurements.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { Box3, Triangle, Vector3, BufferGeometry, BufferAttribute } from '../3_ToolSelector/vendor/three/three.module.js';
import { SCARA_LOWER_COVERS } from '../2_3DSimulation/scara-lower-cover-faces.mjs';
import { SCARA_CONDUIT_FITTINGS } from '../2_3DSimulation/scara-conduit.mjs';
import { ROBOT_LOGO_FACES } from '../2_3DSimulation/robot-logo-material-core.mjs';
import { clipStudioBand } from '../2_3DSimulation/robot-joint-accent.mjs';
import { parseStl } from '../2_3DSimulation/stl-core.mjs';
import { positionFingerprint, refineCadSurface } from '../2_3DSimulation/studio-geometry.mjs';

const simulation = new URL('../2_3DSimulation/', import.meta.url);
const destination = new URL('studio-parts/', simulation);
const catalog = JSON.parse(readFileSync(new URL('models/models.json', simulation)));
const cad = new URL('../6_Document/Robot_CAD/', import.meta.url);
const files = readdirSync(cad, { recursive: true });
const require = createRequire(import.meta.url);
const occt = await require('../3_ToolSelector/vendor/occt/occt-import-js.js')({
    wasmBinary: readFileSync(new URL('../3_ToolSelector/vendor/occt/occt-import-js.wasm', import.meta.url))
});
const meshing = { linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: 0.00021, angularDeflection: 0.16 };

// The STEP assemblies have different mounting coordinate systems. Each entry
// identifies a source part, its signed XYZ permutation and translation (mm),
// and other links which share that casting, translated by [x, z].
const parts = [
    ['s4-arm', 'S4-40Z15', 1, 1, [-3, -1, 2, 0, 0, 42]],
    ['s4-cover', 'S4-40Z15', 2, 2, [-3, -1, 2, 0, 0, 42]],
    ['s7-arm-225', 'S7-50Z20', 1, 6, [3, 1, 2, 0, 0, 16], [['S10-60Z20', 0, -0.5]]],
    ['s7-arm-325', 'S7-60Z20', 1, 6, [3, 1, 2, 0, 0, 16], [['S10-70Z20', 0, -0.5]]],
    ['s7-arm-425', 'S7-70Z20', 1, 6, [3, 1, 2, 0, 0, 16], [['S10-80Z20', 0, -0.5]]],
    ['s7-cover', 'S7-50Z20', 2, 7, [3, 1, 2, 0, 0, 16], [['S7-60Z20', 100], ['S7-70Z20', 200]]],
    ['s7-spindle', 'S7-50Z20', 4, 8, [3, 1, 2, 0, 0, 16], [['S7-60Z20', 100], ['S7-70Z20', 200]]],
    ['s10-cover', 'S10-60Z20', 2, 7, [3, 1, 2, 0, 0, 15.5], [['S10-70Z20', 100], ['S10-80Z20', 200]]],
    ['s10-spindle', 'S10-60Z20', 4, 8, [3, 1, 2, 0, 0, 15.5], [['S10-70Z20', 100], ['S10-80Z20', 200]]],
    ['s25-arm-350', 'S25-80Z42', 1, 0, [-1, -2, 3, -17, 0, -2.5], [['S35-80Z42', 0, 25]]],
    ['s25-arm-550', 'S25-100Z42', 1, 3, [-1, -2, 3, -17, 0, -2.5], [['S35-100Z42', 0, 25]]],
    ['s25-arm-750', 'S25-120Z42', 1, 18, [-1, -2, 3, -17, 0, -2.5], [['S35-120Z42', 0, 28]]],
    ['s25-cover', 'S25-80Z42', 2, 1, [-1, -2, 3, -17, 0, -2.5], [['S25-100Z42', 200], ['S25-120Z42', 400]]],
    ['s35-cover', 'S35-80Z42', 2, 2, [-1, -2, 3, -17, 0, 22.5], [['S35-100Z42', 200], ['S35-120Z42', 400, 3]]],
    ['s25-spindle', 'S25-80Z42', 4, 3, [-1, -2, 3, -17, 0, -2.5], [['S25-100Z42', 200]]],
    ['ts4-spindle', 'TS4-35Z15', 4, 3, [1, 3, -2, -41, 0, 499.2]],
    ['r7h-elbow', 'R7H-70', 3, 5, [-1, 3, 2, 0, 0, 0], [['R7H-90', 0, 110]]],
    ['r7h-flange', 'R7H-70', 6, 8, [-1, 3, 2, 0, 0, 0], [['R7H-90', 80, 110]]],
    ['r10-flange', 'R10-110', 6, 7, [-1, 3, 2, 0, 0, 0], [['R11-90', -95, -106.14]]],
    ['r15h-wrist', 'R15H-145', 5, 203, [-1, 3, 2, 0, 0, 0], [['R20H-120', -153, -85]]],
    ['r15h-flange', 'R15H-145', 6, 204, [-1, 3, 2, 0, 0, 0], [['R20H-120', -153, -85]]],
    ['r16-flange', 'R16-210', 6, 26, [3, 1, 2, -238, -456.44, 95], [['R25-178', -329.08, 0.62]]],
    // STEP occurrences 14 and 16 are the same motor. Bake one copy in
    // its flange frame (+Z out), separate from the STL replacement catalog.
    ['r16-motor', 'R16-210', null, 14, [3, 1, 2, -219.8553, -585.5485, -286]]
];

function readStl(folder, joint) {
    const raw = readFileSync(new URL('models/' + folder + '/P' + joint + '.stl', simulation));
    return parseStl(raw).geometry.attributes.position.array;
}

// Transfer the paint of the measured STL by voting on a whole CAD face.
// Nearest-triangle colouring per vertex would reproduce the stray triangle
// on the S7 cover, or bleed the blue letters into the surrounding panel.
function paintSampler(raw, folder, joint) {
    const mask = new Uint8Array(raw.length / 9);
    const mark = (input, slot) => {
        if (input?.triangleCount !== mask.length) throw new Error('Outdated paint mask for ' + folder);
        for (const [start, count] of input.ranges) mask.fill(slot, start, start + count);
    };
    mark(ROBOT_LOGO_FACES[folder + '/P' + joint + '.stl'], 1);
    mark(SCARA_LOWER_COVERS[folder], 2);
    const tmp = new Vector3();
    const triangles = Array.from(mask, (slot, i) => {
        const tri = new Triangle();
        tri.a.fromArray(raw, i * 9);
        tri.b.fromArray(raw, i * 9 + 3);
        tri.c.fromArray(raw, i * 9 + 6);
        return { tri, slot, center: tri.getMidpoint(new Vector3()), normal: tri.getNormal(new Vector3()) };
    });
    function build(items) {
        const box = new Box3();
        for (const { tri } of items) box.expandByPoint(tri.a).expandByPoint(tri.b).expandByPoint(tri.c);
        if (items.length <= 12) return { box, items };
        const { x, y, z } = box.getSize(tmp);
        const axis = x >= y && x >= z ? 'x' : y >= z ? 'y' : 'z';
        items.sort((a, b) => a.center[axis] - b.center[axis]);
        const mid = items.length >> 1;
        return { box, a: build(items.slice(0, mid)), b: build(items.slice(mid)) };
    }
    const root = build(triangles);
    return (point, normal) => {
        let best = Infinity, slot = 0;
        const dist = node => node.box.clampPoint(point, tmp).distanceToSquared(point);
        function visit(node) {
            if (node.items) {
                for (const item of node.items) {
                    const score = item.tri.closestPointToPoint(point, tmp).distanceToSquared(point)
                        + 0.15 * (1 - normal.dot(item.normal));
                    if (score < best) { best = score; slot = item.slot; }
                }
                return;
            }
            const a = dist(node.a), b = dist(node.b);
            if (Math.min(a, b) < best) visit(a < b ? node.a : node.b);
            if (Math.max(a, b) < best) visit(a < b ? node.b : node.a);
        }
        visit(root);
        return slot;
    };
}

function facePaint(positions, order, start, end, sample) {
    const triangle = new Triangle(), point = new Vector3(), normal = new Vector3();
    const read = i => {
        triangle.a.fromArray(positions, order[i * 3] * 3);
        triangle.b.fromArray(positions, order[i * 3 + 1] * 3);
        triangle.c.fromArray(positions, order[i * 3 + 2] * 3);
    };
    let area = 0;
    const sums = [];
    for (let i = start; i < end; ++i) {
        read(i);
        area += triangle.getArea();
        sums.push(area);
    }
    const votes = [0, 0, 0];
    // Equal-area samples keep triangulation density out of the vote.
    const count = Math.min(33, end - start);
    let cursor = 0;
    for (let i = 0; i < count; ++i) {
        while (cursor + 1 < sums.length && sums[cursor] < (i + 0.5) * area / count) ++cursor;
        read(start + cursor);
        votes[sample(triangle.getMidpoint(point), triangle.getNormal(normal))]++;
    }
    return votes.indexOf(Math.max(...votes));
}

function transform(array, axes, point) {
    const result = new Float32Array(array.length);
    for (let i = 0; i < result.length; i += 3) {
        for (let k = 0; k < 3; ++k) {
            const axis = axes[k];
            result[i + k] = Math.fround(array[i + Math.abs(axis) - 1]) * Math.sign(axis)
                + (point ? axes[k + 3] : 0);
        }
    }
    return result;
}

function prepare(part, folder, joint, axes, motor = false) {
    const p = transform(part.attributes.position.array, axes, true);
    const n = transform(part.attributes.normal.array, axes, false);
    const indices = part.index.array;
    if (p.length !== n.length || !p.every(Number.isFinite) || !n.every(Number.isFinite)) throw new Error(folder);
    const cover = joint === 2 && SCARA_LOWER_COVERS[folder];
    const sampler = cover && paintSampler(readStl(folder, joint), folder, joint);
    const model = catalog.find(model => model.folder === folder);
    const pivot = model.structure[0];
    const fitting = cover && SCARA_CONDUIT_FITTINGS[folder];
    const groups = cover ? [[], [], [], []] : [[]];
    const radius = i => Math.hypot(p[i * 3] - pivot, p[i * 3 + 1]);
    const height = i => p[i * 3 + 2];
    const triangle = new Triangle();
    for (const { first, last } of part.brep_faces) {
        const paint = sampler ? facePaint(p, indices, first, last + 1, sampler) : 0;
        for (let i = first * 3; i < (last + 1) * 3; i += 3) {
            const a = indices[i], b = indices[i + 1], c = indices[i + 2];
            // The shaft and the coplanar underside are buried in the P1 casting.
            if (motor && Math.max(height(a), height(b), height(c)) <= 0.001) continue;
            let slot = paint;
            if (fitting && Math.max(height(a), height(b), height(c)) > fitting.seam - 17) {
                const minZ = Math.min(height(a), height(b), height(c));
                const maxZ = Math.max(height(a), height(b), height(c));
                const r = Math.max(radius(a), radius(b), radius(c));
                // The rotating gland remains a separate animated object.
                if (minZ >= fitting.seam - 0.1 && maxZ > fitting.seam + 0.1 && r <= fitting.radius) continue;
                const seat = fitting.seam - fitting.mounts.footHeight;
                if (r <= fitting.mounts.footRadius && minZ >= seat - 0.05 && maxZ > seat + 0.05) slot = 3;
            }
            triangle.a.fromArray(p, a * 3);
            triangle.b.fromArray(p, b * 3);
            triangle.c.fromArray(p, c * 3);
            if (triangle.getArea() > 1e-12) groups[slot].push(a, b, c);
        }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(p, 3));
    geometry.setAttribute('normal', new BufferAttribute(n, 3));
    const flat = new Uint32Array(groups.reduce((count, g) => count + g.length, 0));
    let start = 0;
    groups.forEach((g, slot) => {
        geometry.addGroup(start, g.length, slot);
        flat.set(g, start);
        start += g.length;
    });
    geometry.setIndex(new BufferAttribute(flat, 1));
    if (cover && !clipStudioBand(geometry, cover.endZ, 600_000, 2)) throw new Error('Cover split failed ' + folder);
    if (cover || (joint === 1 && /^IR-S(4|7)-/.test(folder))) {
        // Retain the analytic profiles and interpolate only the highlights
        // across broad castings. Apply the same weld and fold checks as the
        // interactive renderer, once at asset build time.
        const length = Math.max(195, Math.min(440, model.structure[1]));
        const surface = refineCadSurface(geometry.attributes.position.array, geometry.index.array,
            geometry.attributes.normal.array, null, 600_000, NaN, length);
        if (!surface) throw new Error('Cannot refine casting ' + folder);
        for (const group of geometry.groups) {
            const { start, count } = group;
            group.start = surface.offsets[start / 3];
            group.count = surface.offsets[(start + count) / 3] - group.start;
        }
        geometry.setAttribute('position', new BufferAttribute(surface.positions, 3));
        geometry.setAttribute('normal', new BufferAttribute(surface.normals, 3));
        geometry.setIndex(new BufferAttribute(surface.indices, 1));
    }
    return geometry;
}

// Keep the exact float32 positions of shared seams. Delta coding the index
// stream and storing unit normals as signed 16-bit values reduces transfers.
function pack(geometry) {
    const p = geometry.attributes.position.array, n = geometry.attributes.normal.array;
    const order = geometry.index.array;
    const remap = new Int32Array(p.length / 3).fill(-1);
    let vertices = 0;
    for (const i of order) if (remap[i] < 0) remap[i] = vertices++;
    const positions = new Float32Array(vertices * 3);
    const normals = new Int16Array(vertices * 3);
    for (let i = 0; i < remap.length; i++) {
        const v = remap[i];
        if (v < 0) continue;
        for (let k = 0; k < 3; k++) {
            positions[3 * v + k] = p[3 * i + k];
            normals[3 * v + k] = Math.round(32767 * Math.max(-1, Math.min(1, n[3 * i + k])));
        }
    }
    let last = 0;
    const indices = Int32Array.from(order, i => {
        const delta = remap[i] - last;
        last = remap[i];
        return delta;
    });
    const header = new Uint32Array([0x31505249, vertices, order.length, 0, 0, 0, 0]);
    for (const { materialIndex, count } of geometry.groups) header[3 + materialIndex] = count;
    const data = [header, positions, indices, normals].map(a => Buffer.from(a.buffer));
    return gzipSync(Buffer.concat(data), { level: 9 });
}

mkdirSync(destination, { recursive: true });
const requested = process.argv.slice(2);
for (const part of requested) {
    if (!parts.some(([name]) => name === part)) throw new Error('Unknown studio part: ' + part);
}
// A partial build must not bless a replaced STL for an untouched display
// mesh. The previous fingerprint keeps such a link on its local fallback.
const prior = requested.length ? (await import(new URL('catalog.mjs', destination))).studioParts : null;
const layouts = {};
let assembly, previous;
for (const [name, model, joint, index, axes, copies = []] of parts) {
    const folder = 'IR-' + model;
    const rebuild = !requested.length || requested.includes(name);
    for (const [target, dx = 0, dz = 0] of joint === null ? [] : [[model], ...copies]) {
        const key = 'IR-' + target;
        if (!rebuild) {
            const existing = prior[key]?.['J' + joint];
            if (existing?.[0] !== name) throw new Error('Full build required for ' + name);
            (layouts[key] ??= {})['J' + joint] = existing;
            continue;
        }
        const raw = readStl(key, joint);
        (layouts[key] ??= {})['J' + joint] = [name, raw.length / 9, dx, dz, positionFingerprint(raw)];
    }
    if (!rebuild) continue;
    if (previous !== folder) {
        const filesForModel = files.filter(path => path.includes(folder) && /\.stp$/i.test(path));
        if (filesForModel.length !== 1) throw new Error('Check STEP revision for ' + folder);
        assembly = occt.ReadStepFile(readFileSync(new URL(filesForModel[0].replaceAll('\\', '/'), cad)), meshing);
        if (!assembly.success) throw new Error('STEP import failed for ' + folder);
        previous = folder;
    }
    const motor = name === 'r16-motor';
    if (motor && ![index, 16].every(i => assembly.meshes[i]?.name === 'IR-R16-210S5-J2-5_2')) {
        throw new Error('Check R16 motor occurrences in the STEP assembly');
    }
    const geometry = prepare(assembly.meshes[index], folder, joint, axes, motor);
    const compressed = pack(geometry);
    writeFileSync(new URL(name + '.bin.gz', destination), compressed);
    console.log(name, geometry.index.count / 3, 'triangles,', compressed.length, 'bytes');
}
const entries = Object.entries(layouts).map(([key, value]) => '    ' + JSON.stringify(key) + ': ' + JSON.stringify(value));
writeFileSync(new URL('catalog.mjs', destination),
    '// Generated by tools/build-studio-surfaces.mjs. [part, STL triangle count, X offset, Z offset, positions hash]\n'
    + 'export const studioParts = {\n' + entries.join(',\n') + '\n};\n');
