import { engine } from './wasm/engine.mjs';

// A replacement STL can have the same number of faces at a different datum.
// Compare the original vertex stream before applying a baked display part.
export function positionFingerprint(positions) {
    const bits = new Uint32Array(positions.buffer, positions.byteOffset, positions.length);
    let hash = 2166136261;
    for (let i = 0; i < bits.length; ++i) hash = Math.imul(hash ^ bits[i], 16777619);
    return hash >>> 0;
}

// The simulator uses millimetres. Refine large arcs more than details that
// already have sub-pixel chord error. Bound scratch memory on large imports.
export function refineCadSurface(positions, indices, normals, colors, maxFaces, spindleX = NaN, scaraArmLength = 0, robotPart = false) {
    const count = indices?.length ?? positions.length / 3;
    // The offline STEP builder supplies CAD normals and the casting size.
    // Keep the lower scratch limit for interactive imports.
    const casting = normals && scaraArmLength > 0;
    if (!engine.studio_refine || count < 6 || count % 3 || count > (casting ? 1_200_000 : 540_000) || count > maxFaces * 3
        || positions.length % 3 || positions.length > 1_620_000
        || (normals && normals.length !== positions.length) || (colors && colors.length !== positions.length)) return null;
    const field = (key, length, writing = false) => {
        const integers = key >= 3;
        const ptr = engine.studio_buffer(key, writing ? length / (integers ? 1 : 3) : 0);
        const Type = integers ? Uint32Array : Float32Array;
        return new Type(engine.memory.buffer, ptr, length);
    };
    try {
        field(0, positions.length, true).set(positions);
        if (normals) field(1, normals.length, true).set(normals);
        if (colors) field(2, colors.length, true).set(colors);
        if (indices) field(3, count, true).set(indices);
        // Reserve faces for the wrist on large robots, even after refining
        // the base and upper arms. Small flanges get finer chords.
        const tolerance = !robotPart || count >= 90_000 ? 0.025 : count < 45_000 ? 0.012 : 0.018;
        const vertices = engine.studio_refine(tolerance, maxFaces, spindleX, scaraArmLength, robotPart);
        if (!vertices) return null;
        const offsets = field(4, count / 3 + 1).slice();
        const triangles = field(3, offsets.at(-1));
        return {
            positions: field(0, vertices * 3).slice(),
            normals: field(1, vertices * 3).slice(),
            colors: colors && field(2, vertices * 3).slice(),
            indices: vertices < 65536 ? new Uint16Array(triangles) : triangles.slice(),
            offsets
        };
    } finally {
        engine.studio_release();
    }
}

