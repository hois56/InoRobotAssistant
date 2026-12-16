// node tools/build-robot-workspaces.mjs [IR-S7-60Z20 ...]
// Bake the manufacturer's working volume, separate from all physical links.
// R35 and R50 already ship with a work_range.stl in controller coordinates.
import { createRequire } from 'node:module';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { packStudioPart } from './pack-studio-part.mjs';
import { decodeStudioPart } from '../2_3DSimulation/studio-parts.mjs';
import { gunzipSync } from 'node:zlib';

const models = new URL('../2_3DSimulation/models/', import.meta.url);
const cad = new URL('../6_Document/Robot_CAD/', import.meta.url);
const files = readdirSync(cad, { recursive: true });
const catalog = JSON.parse(readFileSync(new URL('models.json', models)));
const occt = await createRequire(import.meta.url)('../3_ToolSelector/vendor/occt/occt-import-js.js')({
    wasmBinary: readFileSync(new URL('../3_ToolSelector/vendor/occt/occt-import-js.wasm', import.meta.url))
});

// STEP mesh occurrence, signed axes of the controller BASE frame, and offset
// in mm. Several assemblies name the envelope after the robot or a part ID.
const sources = {
    'S4-40Z15': [4, -3, -1, 2, 0, 0, 42],
    'S7-50Z20': [9, 3, 1, 2, 0, 0, 16],
    'S7-60Z20': [10, 3, 1, 2, 0, 0, 16],
    'S7-70Z20': [9, 3, 1, 2, 0, 0, 16],
    'S10-60Z20': [9, 3, 1, 2, 0, 0, 15.5],
    'S10-70Z20': [9, 3, 1, 2, 0, 0, 15.5],
    'S10-80Z20': [9, 3, 1, 2, 0, 0, 15.5],
    'TS4-35Z15': [4, 1, 3, -2, -41, 0, 499.2],
    'TS5-55Z15': [4, 1, 3, -2, -41, 0, 516.2],
    'S25-80Z42': [4, -1, -2, 3, -17, 0, -2.5],
    'S25-100Z42': [2, -1, -2, 3, -17, 0, -2.5],
    'S25-120Z42': [23, -1, -2, 3, -17, 0, -2.5],
    'S35-80Z42': [5, -1, -2, 3, -17, 0, 22.5],
    'S35-100Z42': [5, -1, -2, 3, -17, 0, 22.5],
    'S35-120Z42': [22, -1, -2, 3, -17, 0, 25.5],
    'S60-120Z40': [6, 3, 1, 2, 0, 0, -355.5],
    'GS60-120Z40': [518, 1, -3, 2, 0, 0, -355.5],
    'R4-56': [17, 1, -2, -3, 0, 0, 0],
    'R4H-54': [16, 2, 3, 1, 0, 0, 0],
    'R7H-70': [9, -1, 3, 2, 0, 0, 0],
    'R7H-90': [10, -1, 3, 2, 0, 0, 0],
    'R10-110': [14, -1, 3, 2, 0, 0, 0],
    'R10H-120': [16, -1, 3, 2, 0, 0, 0],
    'R11-90': [51, -1, 3, 2, 0, 0, 0],
    'R10-140': [35, 3, 1, 2, 206.5, 0, 2670.019404239],
    'R15H-145': [205, -1, 3, 2, 0, 0, 0],
    'R16-210': [27, 3, 1, 2, -238, -456.44, 95],
    'R20H-120': [185, -1, 3, 2, 0, 0, 0],
    'R25-178': [28, 3, 1, 2, -238, -456.44, 95]
};

function transform(array, axes, point, oblique) {
    const out = new Float32Array(array.length);
    for (let i = 0; i < array.length; i += 3) {
        for (let k = 0; k < 3; ++k) {
            const axis = axes[k];
            out[i + k] = Math.sign(axis) * array[i + Math.abs(axis) - 1] + (point ? axes[k + 3] : 0);
        }
        if (oblique) {
            // R10-140 occurrence #693585 is rotated about the shoulder axis.
            const x = out[i], y = out[i + 1], c = 0.9776467301654, s = 0.210254300781;
            out[i] = c * x + s * y;
            out[i + 1] = c * y - s * x;
        }
    }
    return out;
}

const requested = process.argv.slice(2);
for (const key of requested) {
    if (!key.startsWith('IR-') || !sources[key.slice(3)]) throw new Error('Unknown STEP model ' + key);
}
for (const [name, [index, ...axes]] of Object.entries(sources)) {
    const folder = 'IR-' + name;
    if (requested.length && !requested.includes(folder)) continue;
    const matches = files.filter(file => file.includes(folder) && /\.stp$/i.test(file));
    if (matches.length !== 1) throw new Error('Check STEP revision for ' + folder);
    const { structure: [a, b, c, d], robotType } = catalog.find(model => model.folder === folder);
    const scara = robotType === 'scara';
    const reach = a + b + (scara ? 0 : Math.hypot(c, d));
    const bytes = readFileSync(new URL(matches[0].replaceAll('\\', '/'), cad));
    const assembly = occt.ReadStepFile(bytes, {
        linearUnit: 'millimeter', linearDeflectionType: 'absolute_value',
        linearDeflection: reach * (scara ? 0.00015 : 0.0007), angularDeflection: 0.22
    });
    const part = assembly.meshes?.[index];
    if (!part?.attributes.normal) throw new Error('Missing CAD workspace for ' + folder);
    const { position, normal } = part.attributes;
    position.array = transform(position.array, axes, true, name === 'R10-140');
    normal.array = transform(normal.array, axes, false, name === 'R10-140');
    const count = part.index.array.length;
    const packed = packStudioPart({ ...part, groups: [{ materialIndex: 0, count }] });
    const data = decodeStudioPart(new Uint8Array(gunzipSync(packed)).buffer, 0, 0, 1);
    if (!data) throw new Error('Invalid workspace data for ' + folder);
    const p = data.attributes.position.array;
    let maxR = 0, bottom = Infinity, top = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
        maxR = Math.max(maxR, Math.hypot(p[i], p[i + 1]));
        bottom = Math.min(bottom, p[i + 2]);
        top = Math.max(top, p[i + 2]);
    }
    if (Math.abs(maxR - reach) > 1 || (scara ? Math.abs(top) > 4 : top - bottom < reach)) {
        throw new Error('Check workspace alignment for ' + folder + ' ' + [maxR, bottom, top]);
    }
    writeFileSync(new URL(folder + '/work_range.bin.gz', models), packed);
    console.log(folder, part.name, count / 3, 'triangles,', packed.length, 'bytes, R/Z', maxR, bottom, top);
}
