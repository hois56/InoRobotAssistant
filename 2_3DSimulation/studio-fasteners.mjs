import { socketHeads } from './studio-parts/fasteners.mjs?v=20261213-detail-1';

// SCARA screws have cross drives and slightly tilted seats. Locations are
// relative to the J2 pivot. Match the measured heads, not the recess around them.
const rearHeads = {
    S4: [[-51.81, 10, 114.82], [-52.03, 9.5, 133.23], [-46, 5, 201.3]],
    S7: [[-59.31, 10, 117.2], [-60.29, 10, 147.65], [-54.92, 5, 202.7]],
    S10: [[-58.55, 10, 116.43], [-60.3, 10, 147.04], [-54.82, 5, 202.16]],
    S25: [[-94.8, 12.5, 203.5, 3.55], [-97.75, 15, 232.06, 3.45]],
    S60: [[-104.48, 15, 250.5], [-106.84, 26, 272], [-106.82, 26, 386.5]]
};

const cell = (x, y, z) => (Math.floor(x / 24) * 512 + Math.floor(y / 24)) * 512 + Math.floor(z / 24);

// The lower screws are centred on the spindle. Ceiling models reverse the
// direction of the link, and the GS60 socket pattern is rotated by 22.5°.
function lowerHeads(series, pivot, length, dz) {
    const sign = series.startsWith('TS') ? -1 : 1;
    const at = (x, y, z, socket, radius, depth) =>
        [pivot + sign * (length + x), y, z, -3, socket, radius, depth];
    const pair = (x, y, ...profile) => [-y, y].map(side => at(x, side, ...profile));
    if (series === 'S4' || series === 'TS4') {
        const z = series === 'S4' ? 53.14 : 56.34;
        return [...pair(-21.98, 16.56, z, 2.18, 4, 3.06), ...pair(5.72, 26.92, z, 2.18, 4, 3.06)];
    }
    if (series === 'S7' || series === 'S10' || series === 'TS5') {
        const z = series === 'S7' ? 66.44 : series === 'S10' ? 64.94 : 64.64;
        return [at(-35.5, 0, z, 2.18, 4, 3.06), ...pair(6.16, 34.96, z, 2.18, 4, 3.06)];
    }
    if (series === 'S25' || series === 'S35') {
        return [...pair(-94.91, 43, 122.19 + dz, 1.84, 4.4, 3.31), ...pair(40.59, 23, 122.19 + dz, 1.84, 4.4, 3.31)];
    }
    if (series === 'S60' || series === 'GS60') {
        return [0, 1, 2, 3].map(k => {
            const angle = (k + (series === 'GS60' ? 0.25 : 0)) * Math.PI / 2;
            return at(30 * Math.cos(angle), 30 * Math.sin(angle), 151, 2.89, 5, 6);
        });
    }
    return [];
}

export function robotFasteners(folder, part, pivot, armLength) {
    if (!folder) return null;
    let heads = socketHeads[folder + '/' + part];
    const series = folder.split('-')[1];
    if (part === 'J2' && armLength > 0) {
        const rear = rearHeads[series === 'S35' ? 'S25' : series === 'GS60' ? 'S60' : series];
        const dz = series !== 'S35' ? 0 : folder.startsWith('IR-S35-120') ? 28 : 25;
        heads = lowerHeads(series, pivot, armLength, dz);
        for (const [x, y, z, r = 4] of rear || []) {
            for (const side of [-y, y]) heads.push([pivot + x, side, z + dz, -1, 2.18, r, 3.6]);
        }
    }
    if (!heads?.length) return null;
    const grid = new Map();
    for (const head of heads) {
        const [x, y, z, , , radius] = head;
        const reach = radius * 1.5 + 0.5;
        for (let i = x - reach; i < x + reach + 24; i += 24) {
            for (let j = y - reach; j < y + reach + 24; j += 24) {
                for (let k = z - reach; k < z + reach + 24; k += 24) {
                    const key = cell(i, j, k);
                    if (!grid.has(key)) grid.set(key, []);
                    grid.get(key).push(head);
                }
            }
        }
    }
    return { grid, pivot, scara: armLength > 0, s7: series === 'S7' };
}

export function fastenerSurface(layout, p, a, b, c) {
    const candidates = layout.grid.get(cell(p[a], p[a + 1], p[a + 2]));
    if (!candidates) return;
    for (const head of candidates) {
        const axis = Math.abs(head[3]) - 1, u = (axis + 1) % 3, v = (axis + 2) % 3;
        const direction = Math.sign(head[3]), radius = head[5];
        let low = Infinity, high = -Infinity, radial = 0;
        for (const i of [a, b, c]) {
            const depth = (head[axis] - p[i + axis]) * direction;
            low = Math.min(low, depth);
            high = Math.max(high, depth);
            radial = Math.max(radial, (p[i + u] - head[u]) ** 2 + (p[i + v] - head[v]) ** 2);
        }
        const depth = head[6] ?? 1.45 * radius;
        if (low < -0.12 || high > depth + 0.08 || radial > (radius + 0.14) ** 2) continue;
        // On a domed Phillips head the metal between the arms of the cross
        // also lies inside this radius. Only the slot reaches the deeper seat.
        const domed = layout.scara && radius < 5;
        if (radial <= (head[4] + 0.1) ** 2 && high > (domed ? 0.85 : 0.12)) return 'recess';
        // Exclude the surrounding casting and the bottom of the counterbore.
        if (!domed && low > 0.25 && high - low < 0.03) continue;
        if (layout.scara && low > depth - 0.03) continue;
        return 'fastener';
    }
}

// On the S7 the STL paint mask stops inside a single casting face. The
// mounting bore crosses that same boundary. Keep its mouth in the grey
// casting and leave the seat of the screw and the parting line intact.
export function lowerCoverPatch(p, a, b, c, pivot) {
    const x = p[a] - pivot;
    if (x < -54) {
        for (const i of [a, b, c]) {
            if (p[i] - pivot < -58.01 || p[i] - pivot > -54 || p[i + 2] < 111.8 || p[i + 2] > 132.501
                || p[i + 1] < -0.01 || p[i + 1] > 26.5) return false;
        }
        return Math.max(p[a + 2], p[b + 2], p[c + 2]) >= 132.49;
    }
    if (x < 15 || x > 263) return false;
    const rear = x < 40;
    const cx = pivot + (rear ? 26.5 : 225), cy = rear ? 52.5 : 49;
    for (const i of [a, b, c]) {
        if (p[i + 2] < 76.5 || p[i + 2] > (rear ? 94 : 108.1)
            || (p[i] - cx) ** 2 + (Math.abs(p[i + 1]) - cy) ** 2 > 12 ** 2) return false;
    }
    return true;
}
