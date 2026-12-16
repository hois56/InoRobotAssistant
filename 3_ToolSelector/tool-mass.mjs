// The tool can also be imported independently by the geometry validators.
if (!globalThis.InoSite) await import('../shared/site-engine.js');

export function createCoordinateFrame(originMm, xDirection, yDirection) {
    const [x, y, z] = InoSite.axes(xDirection, yDirection);
    return { originMm: Array.from(originMm), x, y, z };
}
export function combineStepParts(parts, frame) { return InoSite.combineParts(parts, frame); }
export function pointInFrame(point, frame) { return InoSite.framePoint(point, frame); }

function flatten(value) {
    if (!value) return [];
    return Array.isArray(value[0]) ? value.flat() : value;
}

export function integrateStepMesh(mesh) {
    const rawPositions = flatten(mesh?.attributes?.position?.array);
    const positions = ArrayBuffer.isView(rawPositions) ? rawPositions
        : Array.from(rawPositions, value => typeof value === 'number' ? value : NaN);
    const indices = flatten(mesh?.index?.array);
    // Reject invalid indices before a plain JS array can wrap to uint32.
    if (!(indices instanceof Uint32Array || indices instanceof Uint16Array || indices instanceof Uint8Array)
        && Array.prototype.some.call(indices, n => !Number.isInteger(n) || n < 0 || n >= positions.length / 3)) {
        throw new Error('STEP mesh contains a non-finite coordinate.');
    }
    return InoSite.meshProperties(positions, indices);
}

// The small display reader cannot identify the boundaries of a solid with
// voids, or distinguish auxiliary sheets. Promote those files to XCAF even
// when the file size or the user's display quality would select that reader.
export function requiresStepTopology(buffer) {
    const bytes = new Uint8Array(buffer);
    const decoder = new TextDecoder('latin1');
    const block = 1024 * 1024;
    for (let i = 0; i < bytes.length; i += block) {
        const text = decoder.decode(bytes.subarray(Math.max(0, i - 64), i + block));
        if (/\b(?:OPEN_SHELL|BREP_WITH_VOIDS|SHELL_BASED_SURFACE_MODEL|FACE_BASED_SURFACE_MODEL)\b/i.test(text)) return true;
    }
    return false;
}

// Do not reuse a different model's mass when filename, size and timestamp
// happen to match (especially common with regenerated CAD exports).
export async function stepSourceDigest(buffer) {
    try {
        const digest = await globalThis.crypto.subtle.digest('SHA-256', buffer);
        return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
    } catch { return null; } // No secure context: bypass persistent reuse.
}

export function checkStepChunks(chunks) {
    const ordered = chunks.slice().sort((a, b) => a.chunkIndex - b.chunkIndex);
    if (!ordered.length || ordered.some((chunk, i) =>
        (chunk.chunkCount ?? 1) !== ordered.length || (chunk.chunkIndex ?? 0) !== i ||
        chunk.partId !== ordered[0].partId || (i && chunk.stepMass))) {
        throw new Error('Incomplete or duplicated STEP part.');
    }
    return ordered;
}

const axes = [0, 1, 2];
const matrix = entry => axes.map(i => axes.map(j => entry(i, j)));
const trace = a => a[0][0] + a[1][1] + a[2][2];

// Three.js column-major affine matrix, including the actual part pivot.
// A second-moment matrix Q, unlike inertia I, transforms as A Q Aᵀ, even
// for a reflection or nonuniform scaling. dV transforms by |det A|.
export function transformStepGeometry(geometry, elements) {
    const a = matrix((i, j) => elements[j * 4 + i]);
    const [x, y, z] = a;
    const scale = Math.abs(x[0] * (y[1] * z[2] - y[2] * z[1])
        - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]));
    if (!Number.isFinite(scale) || scale <= 0) throw new Error('Invalid STEP transform.');
    const centroidMm = a.map((row, i) =>
        row.reduce((s, value, j) => s + value * geometry.centroidMm[j], elements[12 + i]));
    const inertia = geometry.inertiaCentroidMm5;
    const q = matrix((i, j) => (i === j ? trace(inertia) / 2 : 0) - inertia[i][j]);
    const transformed = matrix((i, j) => {
        let value = 0;
        for (const u of axes) for (const v of axes) value += a[i][u] * q[u][v] * a[j][v];
        return value * scale;
    });
    return { ...geometry, volumeMm3: geometry.volumeMm3 * scale, centroidMm,
        inertiaCentroidMm5: matrix((i, j) => (i === j ? trace(transformed) : 0) - transformed[i][j]) };
}

// null is an explicitly identified surface, never permission to approximate
// its volume. When no native metadata exists, only integrate a complete,
// consistently oriented, watertight mesh. Never sum |V| per render chunk.
export function measureStepGeometry(chunks) {
    const ordered = checkStepChunks(chunks);
    const native = ordered[0].stepMass;
    if (native?.source === 'surface' && native.solidCount === 0) return null;
    if (native) {
        const { source, solidCount, volumeMm3, centroidMm, inertiaCentroidMm5: tensor } = native;
        if (source !== 'occt-solid' || !Number.isInteger(solidCount) || solidCount < 1 ||
            !(volumeMm3 > 0) || !Number.isFinite(volumeMm3) ||
            centroidMm?.length !== 3 || !centroidMm.every(Number.isFinite) ||
            tensor?.length !== 3 || !tensor.every((row, i) =>
                row.length === 3 && row.every(Number.isFinite) && row[i] >= 0)) {
            throw new Error('Invalid STEP solid mass properties.');
        }
        return native;
    }
    return integrateClosedStep(ordered);
}

function integrateClosedStep(chunks) {
    const count = chunks.reduce((n, c) => n + c.positions.length / 3, 0);
    const size = chunks.reduce((n, c) => n + c.indices.length, 0);
    if (!(count >= 4 && count <= 2 ** 26) || size < 12 || size % 3) throw new Error('Invalid STEP mesh.');
    const points = new Map(), edges = new Map();
    const positions = new Float64Array(count * 3), indices = new Uint32Array(size);
    const origin = chunks[0].positions.slice(0, 3);
    let offset = 0;
    for (const chunk of chunks) {
        const p = chunk.positions;
        if (p.length % 3 || chunk.indices.length % 3) throw new Error('Invalid STEP mesh.');
        // Weld identical positions across face/normal/material seams. Do
        // not bridge a gap in an open part with a model-size tolerance.
        const ids = new Uint32Array(p.length / 3);
        for (let i = 0; i < p.length; i += 3) {
            const key = [p[i], p[i + 1], p[i + 2]].join(',');
            let id = points.get(key);
            if (id === undefined) {
                id = points.size;
                points.set(key, id);
                for (const axis of axes) positions[id * 3 + axis] = p[i + axis] - origin[axis];
            }
            ids[i / 3] = id;
        }
        for (const index of chunk.indices) {
            if (!Number.isInteger(index) || index < 0 || index >= ids.length) throw new Error('Invalid STEP index.');
            indices[offset++] = ids[index];
        }
    }
    function edge(a, b) {
        const key = Math.min(a, b) * count + Math.max(a, b);
        const sign = a < b ? 1 : -1;
        const previous = edges.get(key);
        if (previous === undefined) edges.set(key, sign);
        else if (previous === -sign) edges.set(key, 0);
        else throw new Error('Non-manifold STEP mesh.');
    }
    for (let i = 0; i < size; i += 3) {
        const a = indices[i], b = indices[i + 1], c = indices[i + 2];
        if (a === b || b === c || c === a) continue;
        edge(a, b); edge(b, c); edge(c, a);
    }
    for (const winding of edges.values()) if (winding !== 0) throw new Error('Open STEP mesh.');
    const geometry = InoSite.meshProperties(positions.subarray(0, points.size * 3), indices);
    geometry.centroidMm = geometry.centroidMm.map((v, i) => v + origin[i]);
    return { ...geometry, source: 'closed-mesh' };
}
