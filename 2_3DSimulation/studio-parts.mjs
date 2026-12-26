import { fetchCompressedMesh } from './compressed-mesh.mjs';
import { replacements } from './s7-finish-faces.mjs?v=20261226-s7-b12';
import { studioParts } from './studio-parts/catalog.mjs?v=20261213-detail-1';
import { positionFingerprint } from './studio-geometry.mjs?v=20261213-detail-1';

// These are display-only STEP surfaces. Keep them out of geometry.userData,
// undo snapshots, raycasts, collision meshes and project serialization.
// Recorded frames share the original static position and index attributes
// but own their BufferGeometry wrappers. Do not retain the live robot.
const sources = new WeakMap();
const pending = new Map();
const standalone = new WeakSet();

export function decodeStudioPart(buffer, dx, dz, materialCount) {
    if (buffer.byteLength < 28) return null;
    const header = new Uint32Array(buffer, 0, 7);
    const [signature, vertices, count] = header;
    if (signature !== 0x31505249 || !vertices || vertices > count || !count || count % 3 || count > 1_800_000
        || buffer.byteLength !== 28 + 18 * vertices + 4 * count) return null;
    const positions = new Float32Array(buffer, 28, 3 * vertices).slice();
    const delta = new Int32Array(buffer, 28 + 12 * vertices, count);
    const packed = new Int16Array(buffer, 28 + 12 * vertices + 4 * count);
    const normals = new Float32Array(packed.length);
    const indices = vertices < 65536 ? new Uint16Array(count) : new Uint32Array(count);
    for (let i = 0; i < positions.length; i += 3) {
        positions[i] += dx;
        positions[i + 2] += dz;
        const x = packed[i] / 32767, y = packed[i + 1] / 32767, z = packed[i + 2] / 32767;
        if (Math.abs(x * x + y * y + z * z - 1) > 0.001) return null;
        normals[i] = x;
        normals[i + 1] = y;
        normals[i + 2] = z;
    }
    if (!positions.every(Number.isFinite)) return null;
    let vertex = 0;
    for (let i = 0; i < count; ++i) {
        vertex += delta[i];
        if (vertex < 0 || vertex >= vertices) return null;
        indices[i] = vertex;
    }
    // Translating a shared casting to a longer arm can collapse a micron-wide
    // trim in float32. Check the final coordinates and orient thin CAD faces
    // against the supplied surface normals before building the outline.
    const groups = [], p = positions, n = normals;
    let start = 0, end = 0;
    for (let slot = 0; slot < 4; ++slot) {
        const size = header[3 + slot];
        if (start + size > count || size % 3 || (size && slot < 3 && slot >= materialCount)) return null;
        // S10-70/80 carry the stationary socket on the separate conduit.
        const begin = end;
        if (slot < materialCount) {
            for (let i = start; i < start + size; i += 3) {
                const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
                const u = p[b] - p[a], v = p[b + 1] - p[a + 1], w = p[b + 2] - p[a + 2];
                const r = p[c] - p[a], s = p[c + 1] - p[a + 1], t = p[c + 2] - p[a + 2];
                const x = v * t - w * s, y = w * r - u * t, z = u * s - v * r;
                if (x * x + y * y + z * z < 4e-24) continue;
                const reverse = x * (n[a] + n[b] + n[c]) + y * (n[a + 1] + n[b + 1] + n[c + 1])
                    + z * (n[a + 2] + n[b + 2] + n[c + 2]) < 0;
                indices[end++] = a / 3;
                indices[end++] = (reverse ? c : b) / 3;
                indices[end++] = (reverse ? b : c) / 3;
            }
        }
        if (end > begin) groups.push({ start: begin, count: end - begin, materialIndex: slot });
        start += size;
    }
    if (start !== count || !groups.length) return null;
    return { attributes: { position: { array: positions, count: vertices }, normal: { array: normals } },
        index: { array: indices.subarray(0, end), count: end }, groups };
}

function fetchPart(name, options) {
    return fetchCompressedMesh(new URL('./studio-parts/' + name + '.bin.gz?v=20261213-detail-1', import.meta.url), options);
}

// Unlike replacement surfaces, these two drives are missing from P1 in
// both display modes. Only fit them to the known empty cradle.
export async function loadR16Motor(cradle) {
    const positions = cradle.attributes.position.array;
    if (positions.length !== 69493 * 9 || positionFingerprint(positions) !== 4108738308) return null;
    try {
        const buffer = await fetchPart('r16-motor', { signal: AbortSignal.timeout(10000) });
        const data = buffer && decodeStudioPart(buffer, 0, 0, 1);
        if (!data) throw new Error('Missing or invalid R16 motor mesh');
        standalone.add(data.attributes.position.array);
        return data;
    } catch (error) {
        console.warn('R16 motor model unavailable, using the original STL.', error);
        return null;
    }
}

export async function loadS7Motors(folder, assets) {
    const layout = replacements[folder];
    if (!layout) return null;
    const result = {};
    await Promise.all(Object.entries(layout).map(async ([joint, [name, fingerprint, dx, dz]]) => {
        if (positionFingerprint(assets[joint].geometry.attributes.position.array) !== fingerprint) return;
        try {
            const buffer = await fetchPart(name, { signal: AbortSignal.timeout(10000) });
            const part = buffer && decodeStudioPart(buffer, dx, dz, 1);
            if (!part) throw new Error('Invalid servo surface');
            standalone.add(part.attributes.position.array);
            result[joint] = part;
        } catch (error) {
            console.warn(name + ' unavailable, using the original STL.', error);
        }
    }));
    return result;
}

// Static position buffers are shared by the live robot and recorded frames.
export function isStandaloneSurface(geometry) {
    return standalone.has(geometry.attributes.position.array);
}

export function registerStudioPart(mesh, originalGeometry) {
    const layout = studioParts[mesh.userData.robotAssetFolder]?.[mesh.name];
    if (!layout || typeof DecompressionStream !== 'function' || sources.has(mesh.geometry.attributes.position)) return;
    const [name, faces, dx, dz, fingerprint] = layout;
    const position = originalGeometry.attributes.position;
    if (position?.array.length !== faces * 9 || positionFingerprint(position.array) !== fingerprint) return;
    sources.set(mesh.geometry.attributes.position, { name, dx, dz });
}

export async function loadStudioParts(robot, onLateLoad) {
    const requests = [];
    for (const joint of robot.userData.joints ?? []) {
        for (const mesh of joint.group.children) {
            const entry = sources.get(mesh.geometry?.attributes.position);
            if (!entry || entry.data) continue;
            // The socket and lamp materials are assigned during assembly.
            // Capture the finished groups, not the original STL groups.
            const { name, dx, dz } = entry;
            const materialCount = Array.isArray(mesh.material) ? mesh.material.length : 1;
            entry.index = mesh.geometry.index;
            if (!pending.has(name)) pending.set(name, fetchPart(name).finally(() => pending.delete(name)));
            requests.push(pending.get(name).then(buffer => {
                if (buffer) entry.data = decodeStudioPart(buffer, dx, dz, materialCount);
            }).catch(() => {
                // Old offline bundles or an interrupted download use local STL refinement.
            }));
        }
    }
    if (!requests.length) return;
    const ready = Promise.all(requests);
    if (!onLateLoad) return ready;
    // Loading optional detail should never hold up the entire robot on
    // a slow connection. Render the locally refined shape in the meantime.
    let timer;
    const pendingDisplay = new Promise(resolve => {
        timer = setTimeout(() => {
            ready.then(() => onLateLoad());
            resolve();
        }, 750);
    });
    await Promise.race([ready, pendingDisplay]);
    clearTimeout(timer);
}

export function studioPart(source) {
    const entry = sources.get(source.attributes.position);
    if (!entry?.data || source.attributes.color || source.attributes.position.version
        || source.index !== entry.index || entry.index?.version) return null;
    return entry.data;
}
