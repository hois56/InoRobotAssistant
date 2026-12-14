import { appendClippedFace } from './robot-joint-accent.mjs?v=20261213-spline-1';

// Radii and exposed spans between the retaining collars, in the STL frame
// (mm). S25 and S35-120 already have unobstructed races in the supplied CAD.
// On two S35s and the S60 the translating J3 mesh duplicates the J4 wall.
const shafts = {
    S4:   { radius: 8,    low: 35.7, high: 329.2, J4: 1118 },
    S7:   { radius: 10,   low: 39.5, high: 390.5, J4: 1504 },
    TS4:  { radius: 8,    low: 39,   high: 312.5, J4: 1490 },
    TS5:  { radius: 10,   low: 39.5, high: 321.5, J4: 1510 },
    S35:  { radius: 12.5, low: 67.5, high: 743.5, J4: 4268, J3: 32224, starts: 2 },
    S60:  { radius: 13.6, low: 79,   high: 672,   J4: 4268, J3: 40368 },
    GS60: { radius: 13.6, low: 79,   high: 672,   J4: 1114 }
};

const tau = 2 * Math.PI;
const sides = 192;

function ramp(distance, length) {
    const t = Math.min(1, Math.max(0, distance / length));
    return t * t * (3 - 2 * t);
}

// Sweep the round-bottomed race along the screw. Sample across its lips
// more densely than on the cylindrical land between consecutive turns.
function raceProfile(pitch, halfWidth) {
    const profile = [];
    for (let i = -6; i <= 6; i++) {
        const angle = Math.PI * i / 6;
        profile.push({ offset: halfWidth * i / 6, cut: (1 + Math.cos(angle)) / 2,
            slope: -Math.PI * Math.sin(angle) / (2 * halfWidth) });
    }
    for (let i = 1; i < 4; i++) profile.push({ offset: pitch * i / 4, cut: 0, slope: 0 });
    return profile;
}

function cutRaces(out, x, lead, { radius, low, high, starts = 1 }) {
    const pitch = lead / starts;
    // Match the double-start S35 section. The narrower single-start
    // profiles and the runouts near the clamps are visual approximations.
    const profile = raceProfile(pitch, starts === 2 ? 2.7 : radius * 0.16);
    const depth = starts === 2 ? 1.54 : radius * 0.1;
    const start = starts === 2 ? 210 : low + 2.1 * lead;
    const end = high - 2 * pitch;
    const first = Math.floor(low / pitch) - starts - 1;
    const last = Math.ceil(high / pitch) + 1;
    const section = (i, u, sign) => {
        const angle = tau * i / sides, c = Math.cos(angle), s = Math.sin(angle);
        const along = Math.abs(u) < 1 ? 0.022 * radius * (1 + Math.cos(Math.PI * u)) : 0;
        const slope = along ? -0.022 * radius * Math.sin(Math.PI * u) * sign * sides / 6 : 0;
        const column = [];
        let bottom, top;
        for (let k = first; k <= last; k++) {
            const center = k * pitch + lead * i / sides;
            for (const sample of profile) {
                const z = Math.max(low, Math.min(high, center + sample.offset));
                const edge = z === low ? bottom : z === high ? top : undefined;
                if (edge !== undefined) {
                    column.push(edge);
                    continue;
                }
                const index = out.base + out.positions.length / 3;
                if (z === low) bottom = index;
                if (z === high) top = index;
                column.push(index);
                const run = ramp(z - start, 6) * ramp(high - z, 4);
                const straight = ramp(z - low, 4) * ramp(end - z, 8);
                const groove = run * sample.cut;
                // Blend at crossings rather than adding depths. Derive
                // the normal from the axial and angular slopes of the cut.
                const cut = along * straight;
                const r = radius - cut - (depth - cut) * groove;
                const dz = (depth - cut) * run * sample.slope;
                const tangent = (slope * straight * (1 - groove) - dz * lead / tau) / r;
                const scale = 1 / Math.hypot(1, tangent, dz);
                out.positions.push(x + r * c, r * s, z);
                out.normals.push((c - tangent * s) * scale, (s + tangent * c) * scale, dz * scale);
            }
        }
        return column;
    };
    let seam, previous;
    for (let i = 0; i <= sides; i++) {
        // Three pairs of straight tracks, 30 degrees apart within each
        // pair. Double the angular resolution only within the tracks.
        const local = (i + sides / 12) % (sides / 3) - sides / 6;
        const u = (Math.abs(local) - sides / 24) / 3;
        if (i % 2 && Math.abs(u) > 1) continue;
        // One revolution advances one lead, including both starts on S35.
        const column = i === sides ? seam.slice(starts * profile.length) : section(i, u, Math.sign(local));
        if (!i) seam = column;
        else for (let j = 1; j < column.length; j++) {
            const a = previous[j - 1], b = column[j - 1], c = column[j], d = previous[j];
            if (b !== c) out.indices.push(a, b, c);
            if (a !== d) out.indices.push(a, c, d);
        }
        previous = column;
    }
}

// Work only on the temporary studio mesh. Keep the bore, tool seat, end
// clamps, cross holes and the parallel guide rods in their original groups.
export function detailBallSpline(geometry, folder, part, faces, x, lead, budget) {
    const series = folder.split('-')[1];
    const layout = shafts[series === 'S10' ? 'S7' : series];
    if (!layout || layout[part] !== faces || !Number.isFinite(x) || !(lead >= 16 && lead <= 50)
        || geometry.attributes.color) return;
    const { low, high, radius } = layout;
    const { position, normal } = geometry.attributes;
    const order = geometry.index.array;
    const out = { base: position.count, positions: [], normals: [], indices: [] };
    const groups = [];
    const onWall = j => {
        const r = Math.hypot(position.getX(j) - x, position.getY(j));
        return r > Math.min(radius - 1.5, 9.8) && r < radius + 4;
    };
    let removed = 0;
    for (const group of geometry.groups.length ? geometry.groups : [{ start: 0, count: order.length, materialIndex: 0 }]) {
        const start = out.indices.length;
        for (let i = group.start; i < group.start + group.count; i += 3) {
            const a = order[i], b = order[i + 1], c = order[i + 2];
            const za = position.getZ(a), zb = position.getZ(b), zc = position.getZ(c);
            const min = Math.min(za, zb, zc), max = Math.max(za, zb, zc);
            if (max <= low + 0.02 || min >= high - 0.02 || !onWall(a) || !onWall(b) || !onWall(c)) {
                out.indices.push(a, b, c);
                continue;
            }
            removed++;
            const first = out.base + out.positions.length / 3;
            if (min < low - 0.02) appendClippedFace(out, geometry, i, 2, low, z => z <= low);
            if (max > high + 0.02) appendClippedFace(out, geometry, i, 2, high, z => z >= high);
            for (let j = first; j < out.base + out.positions.length / 3; j++) out.indices.push(j);
        }
        if (out.indices.length > start) groups.push({ start, count: out.indices.length - start, materialIndex: group.materialIndex });
    }
    if (!removed) return;
    if (part === 'J4') {
        const start = out.indices.length;
        cutRaces(out, x, lead, layout);
        groups.push({ start, count: out.indices.length - start, materialIndex: 0 });
    }
    if (out.indices.length > budget * 3) return;
    for (const attr of [position, normal]) {
        const values = attr === position ? out.positions : out.normals;
        const array = new Float32Array(attr.array.length + values.length);
        array.set(attr.array);
        array.set(values, attr.array.length);
        geometry.setAttribute(attr === position ? 'position' : 'normal', new attr.constructor(array, 3));
    }
    geometry.groups = groups;
    geometry.setIndex(out.indices);
}
