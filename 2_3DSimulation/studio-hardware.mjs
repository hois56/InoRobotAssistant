import { circle, connectorRim, panHead, perforatedFace, turn } from './studio-panel-geometry.mjs?v=20261213-int-1';
import { addIntConnectors, slottedPlug } from './studio-int-connectors.mjs?v=20261213-fittings-2';
import { fastenerSurface, lowerCoverPatch } from './studio-fasteners.mjs?v=20261213-detail-1';

// Split the imported panel only on the temporary studio geometry. Work in
// the original triangle order, then use the Rust tessellator's offsets to
// give every child triangle the same finish as its parent.
export const panelFinishes = {
    panel: { color: 0xced0d4, metalness: 0.23, roughness: 0.46 },
    nickel: { color: 0xc7c9cc, metalness: 0.86, roughness: 0.29 },
    fastener: { color: 0xbac0c7, metalness: 0.78, roughness: 0.37 },
    oxide: { color: 0x545862, metalness: 0.76, roughness: 0.36 },
    steel: { color: 0xaeb3ba, metalness: 0.8, roughness: 0.38 },
    airBlue: { color: 0x006ecc, roughness: 0.37 },
    airGray: { color: 0x62666a, roughness: 0.41 },
    jack: { color: 0x212325, roughness: 0.55 },
    jackLining: { color: 0x0d0f11, roughness: 0.8, specularIntensity: 0.12 },
    socket: { color: 0x232830, metalness: 0.04, roughness: 0.41 },
    recess: { color: 0x11141a, metalness: 0.14, roughness: 0.53 },
    contact: { color: 0xf6bd60, metalness: 0.88, roughness: 0.26 },
    lens: { color: 0xff8200, roughness: 0.32, clearcoat: 0.57, clearcoatRoughness: 0.34 }
};

const square = x => x * x;
const replace = Symbol('turned surface');

function connectorFinish(face, x, y, pattern) {
    // Match each face to ONE contact on the measured terminal grid. Merely
    // checking triangle size also gilds the small flats between contacts.
    const staggered = pattern === 'staggered';
    const pitchU = staggered ? 3.5 : 4.5;
    const pitchV = staggered ? 4.75 : 4.5;
    const column = Math.floor((face.u - x) / pitchU) + 0.5;
    const row = pattern === 'socket' ? Math.floor((face.v - y) / pitchV) + 0.5 : Math.round((face.v - y) / pitchV);
    if (Math.abs(column) > (staggered ? 3.5 : 2.5)
        || Math.abs(row) > (pattern === 'socket' ? 5.5 : staggered ? 5 : 3)) return 'socket';
    const r = staggered ? 1.88 : 1.59;
    return face.every(([a, b]) => square(a - x - column * pitchU) + square(b - y - row * pitchV) <= r * r)
        ? 'contact' : 'socket';
}

function finishAt(panel, face, match, THREE) {
    const { u, v, low, high, minU, maxU, minV, maxV } = face;
    const within = (x, y, r) => square(u - x) + square(v - y) <= r * r
        && face.every(p => square(p[0] - x) + square(p[1] - y) <= r * r);
    if (panel.mount && THREE) {
        const [x, y, a, b] = panel.mount;
        if (Math.abs(low) < 0.04 && Math.abs(high) < 0.04 && Math.abs(u - x) <= a && Math.abs(v - y) <= b
            && maxU - minU > 1 && maxV - minV > 1) match(panel.mount);
        for (const [cx, cy, width, height, z, round] of panel.trim ?? []) {
            if (low >= z - 0.08 && high > z + 0.01 && minU >= cx - width && maxU <= cx + width
                && minV >= cy - height && maxV <= cy + height && (!round || within(cx, cy, width))) return replace;
        }
    }
    if (panel.blank && high > 0.05 && within(...panel.blank)) {
        match(panel.blank);
        return replace;
    }
    if (panel.lamp) {
        const [x, y, r] = panel.lamp;
        if (low > -0.2 && high > 0.15 && within(x, y, r > 10 ? 15.3 : 9.7)) {
            if (r > 10 && high <= 5.12) return 'socket';
            match(panel.lamp);
            return replace;
        }
    }
    for (const port of panel.air ?? []) {
        const [x, y, r, lift = 0] = port;
        if (high < lift + 0.14 || !within(x, y, r === 4 ? 11.28 : r === 3 ? 10.1 : 8.38)) continue;
        // A through-bore on S60 reaches the back of the casting.
        if (low < lift - 2.5 && !within(x, y, r + 0.25)) continue;
        const seat = lift + (r === 4 ? 5 : 4);
        // S4 includes a metal disk 2.15 mm above the panel across the bore.
        if (high <= seat + 0.12) return within(x, y, r + 0.09) ? replace : 'steel';
        // Keep the measured hexagonal flats. Rebuild only the circular
        // barrel, lip and bore, which can have as few as six sides in STL.
        match(port);
        return replace;
    }
    if (panel.jack) {
        const [x, y, vertical, lift = 0] = panel.jack;
        const a = vertical ? y - v : u - x;
        const b = vertical ? u - x : v - y;
        if (Math.abs(a) < 17.1 && Math.abs(b) < 11.7 && low > lift - 8 && high <= lift + 5.9
            && !(lift < 0 && Math.abs(low) < 0.02 && Math.abs(high) < 0.02)
            && face.every(p => {
                const m = Math.abs(vertical ? p[1] - y : p[0] - x);
                const n = Math.abs(vertical ? p[0] - x : p[1] - y);
                return m <= 17.1 && n <= 11.7 && (m < 11.2 || n <= 5.3);
            })) {
            // The mounting ears and the metal fasteners are separate
            // from the eight narrow contact fingers inside the black jack.
            if (Math.abs(a) > 10.1 && Math.abs(b) < 3.2 && high > lift + 4.07) return 'nickel';
            // The stepped face inside the shield is moulded plastic.
            if (high > lift + 5.45 && low > lift + 5.4) return 'socket';
            if (high > lift + 5.45 && low >= lift + 3.96) return 'steel';
            // Some rear sockets are reversed. Detect the shoulders of the
            // springs, not their tessellation: on S60 several are merged.
            if (high > lift + 3.3 && high < lift + 3.45 && Math.abs(b) < 3.95) {
                const tip = face.find(p => p[2] === high && Math.abs(vertical ? p[0] - x : p[1] - y) < 3.95
                    && Math.abs(Math.abs(vertical ? y - p[1] : p[0] - x) - 3.65) < 0.06);
                if (tip) match(panel.jack).sign = Math.sign(vertical ? y - tip[1] : tip[0] - x);
            }
            // Do not draw the old spring faces through the rounded contacts.
            if (high > lift + 0.1 && high < lift + 3.45 && face.every(p =>
                Math.abs(vertical ? p[0] - x : p[1] - y) < 3.85
                && Math.abs(vertical ? p[1] - y : p[0] - x) < 3.7)) return replace;
            if (Math.abs(a) < 8 && Math.abs(b) < 7 && low < lift + 3.55) return 'jackLining';
            if (high > lift + 0.1) return 'jack';
        }
    }
    if (panel.io) {
        const [x, y, pin, vertical, lift = 0] = panel.io;
        const a = Math.abs(vertical ? v - y : u - x);
        const b = Math.abs(vertical ? u - x : v - y);
        if (a < pin + 3.3 && b < 6.5 && high > lift - 0.1 && low >= -3
            && maxU - minU < 54.5 && maxV - minV < 54.5) {
            if (lift < 0 && high < 0.02) return;
            // Replace only the 33.3 mm mounting pattern's insert and shell.
            // The wider 25-pin sockets already have full-size bores in CAD.
            if (THREE && pin === 16.65 && high > 0.12 && high <= lift + 3.55 && face.every(p =>
                Math.abs(vertical ? p[1] - y : p[0] - x) < 13
                && Math.abs(vertical ? p[0] - x : p[1] - y) < 4.12)) {
                // S4 and inverted TS covers have a recessed mounting face.
                const socket = match(panel.io);
                socket.base = Math.min(socket.base ?? -0.08, low);
                return replace;
            }
            if (a > pin - 3.2 && high > lift + 0.3) return 'nickel';
            if (a < pin - 4.5 && b < 3.3) return high > lift + 3.32 ? 'socket' : 'recess';
            if (high > lift + 0.2) return 'steel';
        }
    }
    for (const bolt of panel.bolts ?? []) {
        const [x, y, seat = 0] = bolt;
        if (low < seat - 0.76 || high < seat + 0.16 || high > seat + 4.6 || !within(x, y, 4.66)) continue;
        if (panel.panHead && high > seat + 0.6 && within(x, y, 4.25)) {
            match(bolt);
            return replace;
        }
        return low > seat + 0.34 && high > seat + 0.7 && within(x, y, 2.59) && high - low > 0.78
            ? 'recess' : 'nickel';
    }
    if (panel.cap && high > 0.18 && low > -1.6 && within(...panel.cap, 7.45)) return 'steel';
    if (panel.disk) {
        const [x, y, radius, height] = panel.disk;
        if (low >= -0.05 && high > 0.15 && high < height + 0.05 && within(x, y, radius + 0.15)) {
            match(panel.disk);
            return replace;
        }
    }
    for (const gland of panel.glands ?? []) {
        const [x, y, r, seat, lip] = gland;
        if (low < seat - 0.15 || high <= seat + 0.15 || !within(x, y, r)) continue;
        const shoulder = lip === 15 ? 26 : lip === 12 ? 20.4 : 13.06;
        if (high > shoulder + 0.01 && low >= shoulder - 0.1) {
            match(gland);
            return replace;
        }
        return high <= lip + 0.13 ? 'steel' : 'socket';
    }
    if (panel.plugs) {
        for (const [x, y, r, seat, lip] of panel.plugs) {
            if (low >= seat - 0.15 && high > seat + 0.15 && within(x, y, r)) {
                return high <= lip + 0.13 ? 'steel' : 'socket';
            }
        }
    }
    if (panel.lettering) {
        const [x, y, bottom] = panel.lettering;
        if (minU > x - 4.75 && maxU < x + 4.75 && minV > y - 2 && maxV < y + 2
            && Math.abs(low - bottom) < 0.02 && Math.abs(high - bottom) < 0.02) return 'oxide';
    }
    for (const cap of panel.caps ?? []) {
        const [x, y, seat] = cap;
        if (!THREE || low < seat - 0.16 || high > seat + 3.2 || !within(x, y, 4.64)) continue;
        if (high < seat + 0.14) match(cap);
        // Leave the 9 mm bore and its wall intact. Only remove the old
        // protruding plug on castings that actually contain one.
        if (panel.replaceCaps && high > seat + 0.22 && within(x, y, 4.16)) return replace;
        if (high < seat + 0.18) return 'steel';
    }
    if (panel.sockets) {
        for (const [x, y, shell, core, seat] of panel.sockets) {
            if (low < seat - 0.18 || high <= seat + 0.03 || !within(x, y, shell)) continue;
            if (core && within(x, y, core)) return 'socket';
            return high - low > 0.35 ? 'steel' : 'nickel';
        }
    }
    if (panel.blocks) {
        for (const [x, y, height, insert, pattern] of panel.blocks) {
            // The recessed insert sits at -2.05. Coplanar faces at zero
            // belong to the surrounding painted mounting plate.
            const backing = low > -2.15 && high < -1.95;
            if ((!backing && high < 0.1) || low < -3.25 || !face.every(p =>
                Math.abs(p[0] - x) < 29.6 && Math.abs(p[1] - y) < height)) continue;
            // R25/R35 have a partial housing and low-resolution inserts.
            // Keep the surrounding mounting face when fitting the complete pair.
            if (panel.power && THREE && high > 0.01) return replace;
            if (Math.abs(u - x) > 15.25 || Math.abs(v - y) > insert
                || (pattern === 'staggered' && high > 22.8)) return 'steel';
            return connectorFinish(face, x, y, pattern);
        }
    }
    if (panel.topBolts) {
        // The socket screws next to the conduit point up, perpendicular
        // to this rear panel. Leave the mounting bores around them white.
        const [x, side, z, radius, otherX] = panel.topBolts;
        if (minV < z - 0.15 || maxV <= z + 0.15 || maxV > z + 10 || Math.abs(Math.abs(u) - side) > radius) return;
        const centerX = panel.axes[0][0] - face[0][2];
        const cx = otherX && Math.abs(centerX - otherX) < radius ? otherX : x;
        if (face.every(([a, , w]) => square(a - Math.sign(u) * side) + square(panel.axes[0][0] - w - cx) < radius ** 2)) {
            return 'fastener';
        }
    }
}

function jackInsert(buffers, { slot, sign }, jack, center) {
    const [x, y, vertical, lift = 0] = jack;
    // Wrap only the perimeter of the 13.4 x 16.4 mm mouth. The latch
    // cutout on the original insert must stay visible inside the shield.
    const point = (a, b) => {
        a -= sign * 1.75;
        return { x: x + (vertical ? b : a), y: y + (vertical ? -a : b) };
    };
    connectorRim(buffers, slot, center, point, 6.25, 6.25, 7.75, [
        [0.53, lift + 4, 0], [0.53, lift + 5.47, 0], [0.49, lift + 5.58, 0.79],
        [0.38, lift + 5.62, Math.PI / 2], [0.09, lift + 5.62, Math.PI / 2],
        [0.03, lift + 5.57, 2.36], [0.03, lift + 5.47, Math.PI]
    ]);
    const first = buffers.offset + buffers.positions.length / 3;
    // A single dark backing behind the actual contact springs. Some panels
    // otherwise expose a white chassis plate through the imported cutout.
    const u = vertical ? 7.4 : 8, v = vertical ? 8 : 7.4;
    for (const [du, dv] of [[-u, -v], [u, -v], [u, v], [-u, v]]) {
        buffers.positions.push(...center(x + du, y + dv, Math.max(0, lift) + 0.08));
        buffers.normals.push(...buffers.axes[3]);
    }
    const face = buffers.indices.get(slot('jackLining'));
    for (const k of (buffers.flip ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3])) face.push(first + k);

    // The detailed S7 STL has eight 0.46 mm springs at 1.02 mm pitch.
    // Follow the measured bend and round the edges of each contact.
    const profile = [[1.22, 0, 1.13], [2.69, 3.12, 1.13], [2.77, 3.25, 0.87],
        [2.88, 3.35, 0.56], [3.03, 3.42, 0.24], [3.18, 3.44, 0], [3.65, 3.44, 0]];
    const edges = [[-0.23, -0.85], [-0.18, 0], [0.18, 0], [0.23, 0.85]];
    const [, U, V, W] = buffers.axes;
    const contacts = buffers.indices.get(slot('contact'));
    const triangle = (a, b, c) => buffers.flip ? contacts.push(a, c, b) : contacts.push(a, b, c);
    for (let lane = 0; lane < 8; lane++) {
        let previous;
        for (const [distance, depth, slope] of profile) {
            const row = buffers.offset + buffers.positions.length / 3;
            for (const [across, bevel] of edges) {
                const step = bevel ? 0.035 : 0;
                const a = sign * (distance + step * Math.sin(slope));
                const b = (lane - 3.5) * 1.02 + sign * across;
                buffers.positions.push(...center(x + (vertical ? b : a), y + (vertical ? -a : b),
                    lift + depth - step * Math.cos(slope)));
                const na = -sign * Math.sin(slope) * Math.cos(bevel);
                const nb = sign * Math.sin(bevel), nw = Math.cos(slope) * Math.cos(bevel);
                for (let k = 0; k < 3; k++) buffers.normals.push(U[k] * (vertical ? nb : na)
                    + V[k] * (vertical ? -na : nb) + W[k] * nw);
            }
            if (previous !== undefined) {
                for (let j = 0; j < edges.length - 1; j++) {
                    triangle(previous + j, row + j, previous + j + 1);
                    triangle(previous + j + 1, row + j, row + j + 1);
                }
            }
            previous = row;
        }
    }
}

// The collar is vertical in the STL even when the terminal plate tilts.
// Follow the measured tapered wall and rolled edge. Seat the lip slightly
// inside the existing counterbore so its polygonal edge cannot show through.
function spindleCollar(buffers, material, { x, base, height: h, radius: r, bore }) {
    const up = Math.PI / 2;
    const profile = [[r, -0.12, 0.03]];
    if (r === 23.5) {
        profile.push([23.28, 12.796, 0.017], [23.24, 12.99, 0.4], [23.13, 13.144, 0.79],
            [22.4, 13.857, 0.79], [22.24, 13.96, 1.18], [22.05, h, up]);
    } else {
        for (let k = 0; k <= 8; k++) {
            const angle = 0.035 + (up - 0.035) * k / 8;
            profile.push([32.063 + 0.5 * Math.cos(angle), h - 0.5 + 0.5 * Math.sin(angle), angle]);
        }
    }
    profile.push([bore, h, up], [bore, h, Math.PI], [bore, h - 0.25, Math.PI]);
    const axes = [null, [1, 0, 0], [0, 1, 0], [0, 0, 1]];
    turn({ ...buffers, axes, flip: false }, material, [x, 0, base], profile, 160);
}

// The supplied DA-15 has 3 mm pitch in both directions, but only two of
// its sockets have a 1 mm bore. Follow the original stagger and D-shaped rim.
function dSub15(buffers, { slot, base }, io, center, THREE) {
    const [x, y, , vertical, lift = 0, sign = 1] = io;
    const point = (a, b) => new THREE.Vector2(x + sign * (vertical ? b : a), y + sign * (vertical ? -a : b));
    const up = Math.PI / 2;
    const contour = connectorRim(buffers, slot, center, point, 10.72, 10.02, 2, [
        [2, base, 0], [2, lift + 3, 0],
        [1.96, lift + 3.19, 0.39], [1.85, lift + 3.35, 0.79], [1.69, lift + 3.46, 1.18],
        [1.5, lift + 3.5, up], [1.3, lift + 3.5, up], [1.3, lift + 3.4, Math.PI]
    ]);
    const sockets = [8, 7].flatMap(n => Array.from({ length: n }, (_, i) =>
        point((i - (n - 1) / 2) * 3, n === 8 ? 1.5 : -1.5)));
    const h = lift + 3.4, segments = 24;
    perforatedFace(buffers, slot('socket'), center, THREE, contour,
        sockets.map(p => circle(THREE, p.x, p.y, 0.64, segments)), h);
    for (const p of sockets) {
        turn(buffers, slot('recess'), center(p.x, p.y), [
            [0.64, h, 2.36], [0.5, h - 0.14, 2.36], [0.5, h - 0.14, Math.PI],
            [0.5, h - 1, Math.PI], [0.5, h - 1, up], [0, h - 1, up]
        ], segments);
    }
}

// Rebuild the end plate and its 0.5 mm-deep circular pockets together.
function elbowDisk(panel, buffers, slot, center, THREE) {
    const [x, y, r, h] = panel.disk;
    const up = Math.PI / 2, shell = slot('steel');
    const outer = 128, inner = 48;
    const contour = circle(THREE, x, y, r - 1, outer);
    const holes = panel.pockets.map(([u, v, a]) => circle(THREE, u, v, a, inner));
    perforatedFace(buffers, shell, center, THREE, contour, holes, h);
    const profile = [[r, -0.03, 0]];
    for (let i = 0; i <= 8; ++i) {
        const t = up * i / 8;
        profile.push([r - 1 + Math.cos(t), h - 1 + Math.sin(t), t]);
    }
    turn(buffers, shell, center(x, y), profile, outer);
    for (const [u, v, a] of panel.pockets) {
        turn(buffers, slot('oxide'), center(u, v), [
            [a, h, up], [a - 0.1, h - 0.1, Math.PI], [a - 0.1, h - 0.5, Math.PI],
            [a - 0.1, h - 0.5, up], [0, h - 0.5, up]
        ], inner);
    }
}

function roundParts(panel, buffers, matches, THREE) {
    const [O, U, V, W] = panel.axes;
    const center = (x, y, w = 0) => O.map((n, i) => n + x * U[i] + y * V[i] + w * W[i]);
    const up = Math.PI / 2;
    const mount = matches.get(panel.mount);
    if (mount) addIntConnectors(panel, buffers, mount.slot, center, THREE);
    const blank = matches.get(panel.blank);
    if (blank) {
        const [x, y] = panel.blank;
        turn(buffers, blank.slot('steel'), center(x, y), [
            [13.6, -0.1, 0], [13.6, 0.3, 0], [13.2, 0.7, up], [0, 0.7, up]
        ]);
    }
    // Fixed power and encoder cables exit through strain reliefs, not I/O
    // sockets. Keep the nut and roll the boot down into a rubber liner.
    for (const gland of panel.glands ?? []) {
        const entry = matches.get(gland);
        if (!entry) continue;
        const [x, y, , , lip] = gland;
        const c = center(x, y);
        const [r, bore, base, h] = lip === 15 ? [10, 6, 26, 30]
            : lip === 12 ? [9.04, 6.14, 20.4, 25.4] : [15, 10, 13, 25];
        const profile = [[r, base - 0.12, 0]];
        for (let i = 0; i <= 10; ++i) {
            const a = up * i / 10;
            profile.push([bore + (r - bore) * Math.cos(a), h - (r - bore) * (1 - Math.sin(a)), a]);
        }
        turn(buffers, entry.slot('socket'), c, profile);
        turn(buffers, entry.slot('oxide'), c, [[bore, h, up], [bore - 0.6, h - 0.4, 2.36],
            [bore - 0.6, h - 0.4, Math.PI], [bore - 0.6, h - 1.1, Math.PI]]);
        turn(buffers, entry.slot('recess'), c, [[bore - 0.6, h - 1.1, Math.PI],
            [bore - 0.6, base + 0.25, Math.PI], [bore - 0.6, base + 0.25, up], [0, base + 0.25, up]]);
    }
    const disk = matches.get(panel.disk);
    if (disk) elbowDisk(panel, buffers, disk.slot, center, THREE);
    const jack = matches.get(panel.jack);
    if (jack) jackInsert(buffers, jack, panel.jack, center);
    const io = matches.get(panel.io);
    if (io) dSub15(buffers, io, panel.io, center, THREE);
    for (const cap of panel.caps ?? []) {
        const plug = matches.get(cap);
        if (plug) {
            const [x, y, seat, depth] = cap;
            slottedPlug(buffers, plug.slot, center(x, y, seat), THREE, !!panel.lettering, depth);
        }
    }
    for (const bolt of panel.bolts ?? []) {
        const head = matches.get(bolt);
        if (head) panHead(buffers, head.slot, center(...bolt));
    }
    const lamp = matches.get(panel.lamp);
    if (lamp) {
        const [x, y, r] = panel.lamp;
        const c = center(x, y);
        const shoulder = r === 12 ? 5 : 10.5;
        const profile = [[r, shoulder === 5 ? 4.86 : -0.16, 0]];
        for (let i = 0; i <= 12; i++) {
            const a = i * up / 12;
            profile.push([i === 12 ? 0 : r * Math.cos(a), shoulder + r * Math.sin(a), a]);
        }
        turn(buffers, lamp.slot('lens'), c, profile);
    }
    for (const port of panel.air ?? []) {
        const fitting = matches.get(port);
        if (!fitting) continue;
        const { slot } = fitting;
        const [x, y, r, lift = 0, ring = 'nickel'] = port;
        const c = center(x, y, lift);
        const body = r + 4, tip = r === 4 ? 6.5 : r === 3 ? 4.5 : 3.75;
        const h = r === 4 ? 9.05 : 12.15;
        const step = r === 4 ? 6.64 : 9.15;
        const lip = [
            [body, r === 4 ? 4.88 : 3.88, 0],
            [body, step - 0.32, 0], [body - 0.08, step - 0.12, 0.75],
            [body - 0.29, step, up], [tip - 0.12, step, up]
        ];
        turn(buffers, slot('nickel'), c, lip);
        const collar = [
            [tip - 0.12, step, 0], [tip - 0.12, step + 0.24, 0],
            [tip, step + 0.34, 0], [tip, h - 0.18, 0],
            [tip - 0.06, h - 0.05, 0.83], [tip - 0.2, h, up],
            [r + 0.2, h, up], [r, h - 0.19, 2.8]
        ];
        turn(buffers, slot(ring), c, collar);
        // The TS base plate intersects its recessed fittings 2.3 mm above
        // the seat. Stop the dark liner just in front of the painted plate.
        const floor = Math.max(0, -lift) + 0.2;
        // Both ends of the user tubing are open, even on simplified solid STLs.
        const inner = [[r, h - 0.19, Math.PI], [r, floor, Math.PI],
            [r, floor, up], [0, floor, up]];
        turn(buffers, slot('recess'), c, inner);
    }
}

// A material slot is tied to its source, so transparency and collision
// feedback can change without reprocessing any triangles.
export function detailPanel(source, data, panel, materialCount, fasteners = null, THREE) {
    const [O, U, V, W] = panel?.axes ?? [];
    const origin = source.attributes.position.array;
    const order = source.index?.array;
    const groups = source.groups.length ? source.groups : [
        { start: 0, count: order?.length ?? origin.length / 3, materialIndex: 0 }
    ];
    const indices = new Map(groups.map(g => [g.materialIndex, []]));
    const finishes = [];
    const slots = new Map();
    const slot = (kind, parent) => {
        const id = parent + ':' + kind;
        if (!slots.has(id)) {
            const index = materialCount + finishes.length;
            finishes.push({ kind, parent });
            slots.set(id, index);
            indices.set(index, []);
        }
        return slots.get(id);
    };
    // A layout describes possible locations. Only rebuild a feature if
    // it was present on this mesh, and preserve its own material owner.
    const matches = new Map();
    const face = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const [a, b, c] = face;
    const positions = data?.positions ?? origin;
    const normals = data?.normals ?? source.attributes.normal.array;
    const triangleIndex = data?.indices ?? order;
    let collarMaterial;
    const collar = panel?.collar;
    const onCollar = offset => {
        const z = origin[offset + 2] - collar.base;
        if (z < -0.01 || z > collar.height + 0.01) return false;
        const r = Math.hypot(origin[offset] - collar.x, origin[offset + 1]);
        return r >= collar.bore - 0.15 && r <= collar.radius + 0.15;
    };
    const offsets = data?.offsets;
    for (const { start, count, materialIndex } of groups) {
        const original = indices.get(materialIndex);
        const match = feature => {
            if (!matches.has(feature)) matches.set(feature, { slot: kind => slot(kind, materialIndex) });
            return matches.get(feature);
        };
        for (let i = start; i < start + count; i += 3) {
            if (collar) {
                const a = (order ? order[i] : i) * 3;
                const b = (order ? order[i + 1] : i + 1) * 3;
                const c = (order ? order[i + 2] : i + 2) * 3;
                if (onCollar(a) && onCollar(b) && onCollar(c)
                    && Math.max(origin[a + 2], origin[b + 2], origin[c + 2]) > collar.base + 0.02) {
                    collarMaterial = materialIndex;
                    continue;
                }
            }
            for (let j = 0; panel && j < 3; j++) {
                const offset = (order ? order[i + j] : i + j) * 3;
                const x = origin[offset] - O[0], y = origin[offset + 1] - O[1], z = origin[offset + 2] - O[2];
                face[j][0] = x * U[0] + y * U[1] + z * U[2];
                face[j][1] = x * V[0] + y * V[1] + z * V[2];
                face[j][2] = x * W[0] + y * W[1] + z * W[2];
            }
            let target = original;
            face.low = Math.min(a[2], b[2], c[2]);
            face.high = Math.max(a[2], b[2], c[2]);
            if (panel && ((face.high > -8 && face.low > -20 && face.low < 48)
                || (panel.topBolts && a[1] >= panel.topBolts[2] - 0.15))) {
                face.minU = Math.min(a[0], b[0], c[0]);
                face.maxU = Math.max(a[0], b[0], c[0]);
                face.minV = Math.min(a[1], b[1], c[1]);
                face.maxV = Math.max(a[1], b[1], c[1]);
                face.u = (a[0] + b[0] + c[0]) / 3;
                face.v = (a[1] + b[1] + c[1]) / 3;
                const kind = finishAt(panel, face, match, THREE);
                if (kind === replace) continue;
                if (kind) target = indices.get(slot(kind, materialIndex));
            }
            if (fasteners && target === original && (materialIndex === 0 || (fasteners.scara && materialIndex === 2))) {
                const u = (order ? order[i] : i) * 3;
                const v = (order ? order[i + 1] : i + 1) * 3;
                const w = (order ? order[i + 2] : i + 2) * 3;
                const finish = fastenerSurface(fasteners, origin, u, v, w);
                if (finish) target = indices.get(slot(finish, materialIndex));
                else if (materialIndex === 0 && fasteners.s7 && indices.has(2) && lowerCoverPatch(origin, u, v, w, fasteners.pivot)) {
                    target = indices.get(2);
                }
            }
            const begin = offsets ? offsets[i / 3] : i;
            const end = offsets ? offsets[i / 3 + 1] : i + 3;
            for (let k = begin; k < end; k++) target.push(triangleIndex ? triangleIndex[k] : k);
        }
    }
    // A rear panel's horizontal datum is reversed, including the 3° R4 base.
    const flip = panel && (U[1] * V[2] - U[2] * V[1]) * W[0]
        + (U[2] * V[0] - U[0] * V[2]) * W[1] + (U[0] * V[1] - U[1] * V[0]) * W[2] < 0;
    const buffers = { axes: panel?.axes, indices, positions: [], normals: [], offset: positions.length / 3, flip };
    if (collarMaterial !== undefined) spindleCollar(buffers, collarMaterial, collar);
    if (panel) roundParts(panel, buffers, matches, THREE);
    if (!finishes.length && collarMaterial === undefined) return null;
    const append = (source, extra) => {
        if (!extra.length) return source;
        const result = new Float32Array(source.length + extra.length);
        result.set(source);
        result.set(extra, source.length);
        return result;
    };
    const drawGroups = [];
    let count = 0;
    for (const [materialIndex, faces] of indices) {
        if (!faces.length) continue;
        drawGroups.push({ start: count, count: faces.length, materialIndex });
        count += faces.length;
    }
    const index = new Uint32Array(count);
    let start = 0;
    for (const faces of indices.values()) {
        index.set(faces, start);
        start += faces.length;
    }
    return { positions: append(positions, buffers.positions), normals: append(normals, buffers.normals),
        indices: index, groups: drawGroups, finishes };
}
