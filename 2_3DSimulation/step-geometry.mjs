import { buildCleanOutlinePositions } from './outline-geometry-core.mjs?v=20261213-detail-1';
import { refineCadSurface } from './studio-geometry.mjs?v=20261213-detail-1';

// Only use this for the static, packed BufferGeometries created by the STEP
// importer, after optional dimension changes. Never pool materials or meshes.
const keys = new WeakMap();

function geometryKey(geometry) {
    if (keys.has(geometry)) return keys.get(geometry);
    const { position, normal, color } = geometry.attributes;
    const fields = [position, normal, color, geometry.index];
    const key = fields.map(attribute => {
        if (!attribute) return '-';
        const array = attribute.array;
        let hash = 2166136261;
        const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        // A quick bucket lookup only. Every byte is checked on a hit.
        const stride = Math.max(1, Math.floor(bytes.length / 64));
        for (let i = 0; i < bytes.length; i += stride) hash = Math.imul(hash ^ bytes[i], 16777619);
        return array.byteLength + ':' + hash;
    }).join('/');
    keys.set(geometry, key);
    return key;
}

function sameAttribute(a, b) {
    if (a === b) return true;
    if (!a || !b || a.itemSize !== b.itemSize || a.normalized !== b.normalized
        || a.array.constructor !== b.array.constructor || a.array.length !== b.array.length) return false;
    if (a.array === b.array) return true;
    // Compare the packed bits (including signed zeros and NaNs). Reading
    // whole words makes matching large position and normal arrays cheaper.
    const aligned = (a.array.byteOffset | b.array.byteOffset | a.array.byteLength) % 4 === 0;
    const Word = aligned ? Uint32Array : Uint8Array;
    const length = a.array.byteLength / Word.BYTES_PER_ELEMENT;
    const left = new Word(a.array.buffer, a.array.byteOffset, length);
    const right = new Word(b.array.buffer, b.array.byteOffset, length);
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
    return true;
}

function identical(a, b) {
    return a.groups.length === b.groups.length && a.groups.every(({ start, count, materialIndex }, i) =>
        start === b.groups[i].start && count === b.groups[i].count && materialIndex === b.groups[i].materialIndex)
        && a.drawRange.start === b.drawRange.start && a.drawRange.count === b.drawRange.count
        && sameAttribute(a.index, b.index)
        && sameAttribute(a.attributes.position, b.attributes.position)
        && sameAttribute(a.attributes.normal, b.attributes.normal)
        && sameAttribute(a.attributes.color, b.attributes.color);
}

export async function shareStepGeometry(content, models) {
    // Limit strong references to the current registration. Deleted models and
    // their undo history can be collected without expiring a global cache.
    const buckets = new Map();
    const add = geometry => {
        const key = geometryKey(geometry);
        let bucket = buckets.get(key);
        if (!bucket) buckets.set(key, bucket = new Set());
        return bucket;
    };
    for (const model of models) {
        if (!model.userData.uploaded) continue;
        model.traverse(child => {
            if (child.isMesh && keys.has(child.geometry)) add(child.geometry).add(child.geometry);
        });
    }
    const unique = new Set(), meshes = [];
    content.traverse(mesh => { if (mesh.isMesh) meshes.push(mesh); });
    let start = performance.now();
    for (const mesh of meshes) {
        const source = mesh.geometry;
        if (!source.index || Object.keys(source.attributes).some(key =>
            key !== 'position' && key !== 'normal' && key !== 'color')) continue;
        // Keep the pre-sharing identity for the studio's per-frame face budget.
        mesh.userData.stepShapeId = source.id + 1;
        const bucket = add(source);
        for (const candidate of bucket) {
            if (candidate === source) break;
            if (!identical(source, candidate)) continue;
            mesh.geometry = candidate;
            source.dispose(); // A streamed preview may already have uploaded it.
            break;
        }
        if (!bucket.has(mesh.geometry)) {
            bucket.add(mesh.geometry);
            unique.add(mesh.geometry);
        }
        // STEP is already split into bounded chunks. Yield between them to
        // keep the viewer responsive on repeated, multi-megabyte imports.
        if (performance.now() - start >= 6) {
            await new Promise(resolve => setTimeout(resolve, 0));
            start = performance.now();
        }
    }
    return unique;
}

const preparedSurfaces = new WeakMap();

export function takeStepSurface(source) {
    const result = preparedSurfaces.get(source);
    preparedSurfaces.delete(source);
    return result;
}

// STEP outline endpoints are normally original vertex positions. Remember
// their exact order as small indices when the lines are switched off. Match
// the float bits (including signed zero), never snap to a nearby vertex.
const outlineOrders = new WeakMap();

function encodeOutline(positions, edges) {
    if (!(positions instanceof Float32Array) || !(edges instanceof Float32Array)
        || !edges.length || positions.length > 3 * 262144) return null;
    const vertices = positions.length / 3;
    let capacity = 4;
    while (capacity < vertices * 2) capacity *= 2;
    const table = new Uint32Array(capacity), mask = capacity - 1;
    const bits = array => new Uint32Array(array.buffer, array.byteOffset, array.length);
    const input = bits(positions), output = bits(edges);
    function slot(data, i) {
        const x = data[i], y = data[i + 1], z = data[i + 2];
        let key = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
        key = Math.imul(key ^ (key >>> 16), 0x45d9f3b);
        let at = (key ^ (key >>> 16)) & mask;
        while (table[at]) {
            const j = table[at] - 1;
            if (x === input[j] && y === input[j + 1] && z === input[j + 2]) break;
            at = (at + 1) & mask;
        }
        return at;
    }
    for (let i = 0; i < input.length; i += 3) table[slot(input, i)] = i + 1;
    const Index = vertices <= 65536 ? Uint16Array : Uint32Array;
    const sequence = new Index(edges.length / 3);
    for (let i = 0; i < output.length; i += 3) {
        const offset = table[slot(output, i)] - 1;
        if (offset < 0) return null; // A clipped or generated endpoint.
        sequence[i / 3] = offset / 3;
    }
    return sequence;
}

function rememberOutline(source, order) {
    if (!order) return;
    const { position } = source.attributes, index = source.index;
    outlineOrders.set(source, { order, position, index, pv: position.version, iv: index?.version });
}

export function stepOutlinePositions(source, positions) {
    const { position } = source.attributes, index = source.index;
    const record = outlineOrders.get(source);
    if (record && record.position === position && record.index === index
        && record.pv === position.version && record.iv === index?.version) {
        const result = new Float32Array(record.order.length * 3);
        let offset = 0;
        for (const vertex of record.order) {
            const i = vertex * 3;
            result[offset++] = positions[i];
            result[offset++] = positions[i + 1];
            result[offset++] = positions[i + 2];
        }
        return result;
    }
    const edges = buildCleanOutlinePositions(positions, index?.array, { thresholdAngle: 40 });
    rememberOutline(source, encodeOutline(positions, edges));
    return edges;
}

export function buildStepDisplay({ positions, indices, normals, colors, outline, surface }) {
    const edges = outline ? buildCleanOutlinePositions(positions, indices, { thresholdAngle: 40 }) : null;
    return {
        edges, order: edges ? encodeOutline(positions, edges) : null,
        refined: surface ? refineCadSurface(positions, indices, normals, colors, 600_000) : undefined
    };
}

// Prepare display-only buffers before publishing a finished import. The
// original mesh stays available to the preview, collision and STEP face tools.
export async function prepareStepDisplay(geometries, remainingFaces, outline, cacheOutline) {
    if (!geometries.size || (!outline && !remainingFaces)) return;
    let total = 0;
    for (const geometry of geometries) total += geometry.index.count / 3;
    let worker;
    if (total >= 20_000 && typeof Worker === 'function') {
        try { worker = new Worker(new URL('./step-geometry-worker.mjs?v=20261216-large-2', import.meta.url), { type: 'module' }); }
        catch { /* The sliced main-thread path works without module workers. */ }
    }
    let start = performance.now();
    const accept = (source, { edges, refined, order }) => {
        if (edges) {
            rememberOutline(source, order);
            cacheOutline(source, edges);
        }
        if (refined !== undefined && remainingFaces > 0) {
            const count = refined ? refined.indices.length / 3 : 0;
            if (count <= remainingFaces) {
                preparedSurfaces.set(source, refined);
                remainingFaces -= count;
            }
        }
    };
    const process = async batch => {
        const inputs = batch.map(({ attributes, index }) => ({
            positions: attributes.position.array, indices: index.array, normals: attributes.normal?.array,
            colors: attributes.color?.array, outline, surface: index.count <= remainingFaces * 3
        }));
        if (worker) {
            try {
                let timer;
                const results = await new Promise((resolve, reject) => {
                    timer = setTimeout(reject, 15000);
                    worker.onmessage = ({ data }) => {
                        if (data.length === batch.length) resolve(data);
                        else reject(new Error(data.error || 'Incomplete STEP display data'));
                    };
                    worker.onerror = event => { event.preventDefault(); reject(event.error); };
                    worker.onmessageerror = reject;
                    worker.postMessage(inputs);
                }).finally(() => clearTimeout(timer));
                results.forEach((result, i) => accept(batch[i], result));
                return;
            } catch {
                worker.terminate();
                worker = null;
            }
        }
        for (let i = 0; i < batch.length; ++i) {
            accept(batch[i], buildStepDisplay(inputs[i]));
            if (performance.now() - start >= 7) {
                await new Promise(resolve => setTimeout(resolve, 0));
                start = performance.now();
            }
        }
    };
    try {
        let batch = [], faces = 0;
        for (const source of geometries) {
            batch.push(source);
            faces += source.index.count / 3;
            if (faces < 20_000 && batch.length < 256) continue;
            await process(batch);
            batch = [];
            faces = 0;
        }
        if (batch.length) await process(batch);
    } finally {
        worker?.terminate();
    }
}
