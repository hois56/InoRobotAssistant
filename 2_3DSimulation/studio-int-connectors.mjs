import { circle, connectorRim, perforatedFace, turn } from './studio-panel-geometry.mjs?v=20261213-int-1';

const up = Math.PI / 2;
const inward = Math.PI;

// Mating-face patterns from the INT manipulator guides (PDF pages):
// R4/R4H 55–56, R7H 72/74, R10/R11 60, R10-140 49–50,
// R15H/R20H 72, R16/R25 65. Dimensions in mm are for display.
// The brake release and CAT5A both have eight contacts but different keys.
function ring(n, radius, start = up) {
    return Array.from({ length: n }, (_, i) => {
        const angle = start + 2 * Math.PI * i / n;
        return [radius * Math.cos(angle), radius * Math.sin(angle)];
    });
}

function contactLayout(count, type) {
    switch (count) {
        case 8:
            if (type === 'brake') return [...ring(7, 2.75, Math.PI), [0, 0]];
            return [-1, 1].flatMap(a => [-1, 1].flatMap(b =>
                [[1.2 * a, 2.55 * b], [2.55 * a, 1.2 * b]]));
        case 12: return [...ring(9, 3.05, -up - 0.1), ...ring(3, 1.2, -up - 0.1)];
        case 17: return [...ring(11, 3.14, -up), ...ring(5, 1.63, up), [0, 0]];
        case 19: return [...ring(12, 6.15), ...ring(6, 3.18), [0, 0]];
        case 26: return [...ring(15, 7.05, -up), ...ring(9, 4.18, -up), [0, 1.4], [0, -1.4]];
    }
}

// Flat-to-flat width is twice the apothem. Repeat the last ring at
// discontinuities so specular highlights do not bridge the corners.
const hex = (apothem, z, tilt) => (c, s) => [
    apothem / Math.max(Math.abs(s), Math.abs(c) * 0.8660254037844386 + 0.5 * Math.abs(s)), z, tilt
];

// Copy a bevelled profile into the same panel buffers as the turned parts.
// Local X, Y and Z can be permuted to stamp a latch on either side wall.
function emboss(buffers, material, geometry, origin, axes) {
    const { position, normal } = geometry.attributes;
    const start = buffers.offset + buffers.positions.length / 3;
    const [a, b, c] = axes;
    const flip = (a[1] * b[2] - a[2] * b[1]) * c[0] + (a[2] * b[0] - a[0] * b[2]) * c[1]
        + (a[0] * b[1] - a[1] * b[0]) * c[2] < 0;
    const project = (v, i, k) => v.getX(i) * a[k] + v.getY(i) * b[k] + v.getZ(i) * c[k];
    const faces = buffers.indices.get(material);
    for (let i = 0; i < position.count; i++) {
        for (let k = 0; k < 3; k++) {
            buffers.positions.push(origin[k] + project(position, i, k));
            buffers.normals.push(project(normal, i, k));
        }
        if (i % 3 === 0) faces.push(start + i, start + i + (flip ? 2 : 1), start + i + (flip ? 1 : 2));
    }
}

// R7H: 7 mm across flats, 1.2 x 1.5 mm through slot. Match the height
// above the casting, not the distance from the bottom of the bore.
export function slottedPlug(buffers, slot, center, THREE, oil, depth) {
    const [, u, v, w] = buffers.axes;
    const a = oil ? v : u, b = oil ? u.map(x => -x) : v;
    const top = depth + (oil ? 2.35 : 1.76), floor = top - 1.5;
    const half = 3.5, r = half / Math.cos(Math.PI / 6), gap = 0.6;
    const point = (x, y, z) => new THREE.Vector3(...center.map((c, i) => c + x * a[i] + y * b[i] + z * w[i]));
    const face = (kind, ...points) => {
        if (buffers.flip) points.reverse();
        const normal = new THREE.Triangle(...points.slice(0, 3)).getNormal(new THREE.Vector3());
        const first = buffers.offset + buffers.positions.length / 3;
        const faces = buffers.indices.get(slot(kind));
        for (const p of points) {
            buffers.positions.push(p.x, p.y, p.z);
            buffers.normals.push(normal.x, normal.y, normal.z);
        }
        for (let i = 2; i < points.length; i++) faces.push(first, first + i - 1, first + i);
    };
    // Flat sides run to the seat uninterrupted. Only the two slot walls
    // stop at the slot floor, leaving both ends of the drive open.
    const wall = (x, y, dx, dy, bottom, height) => face('steel',
        point(x, y, bottom), point(dx, dy, bottom), point(dx, dy, height), point(x, y, height));
    for (const s of [-1, 1]) {
        const edge = [[gap, -half], [r / 2, -half], [r, 0], [r / 2, half], [gap, half]]
            .map(([x, y]) => [s * x, s * y]);
        face('nickel', ...edge.map(([x, y]) => point(x, y, top)));
        for (let i = 1; i < edge.length; i++) wall(...edge[i - 1], ...edge[i], -0.1, top);
        wall(...edge[4], ...edge[0], floor, top);
        wall(-s * gap, -s * half, s * gap, -s * half, -0.1, floor);
    }
    face('steel', point(-gap, -half, floor), point(gap, -half, floor),
        point(gap, half, floor), point(-gap, half, floor));
}

// R7H side cover: 7 mm cylindrical head and 3 mm hex key.
function socketHead(buffers, slot, center, scale = 1) {
    const ring = (r, z, tilt) => [r * scale, z * scale, tilt];
    const drive = (r, z, tilt) => hex(r * scale, z * scale, tilt);
    turn(buffers, slot('fastener'), center, [
        ring(3.45, -0.15, 0), ring(3.5, 0.1, 0), ring(3.5, 3.62, 0), ring(3.42, 3.85, 0.7),
        ring(3.17, 4, up), drive(1.64, 4, up), drive(1.5, 3.86, 2.36)
    ], 36);
    turn(buffers, slot('recess'), center, [
        drive(1.5, 3.86, inward), drive(1.5, 1.85, inward), ring(0, 1.85, up)
    ], 36);
}

function coverBolts(buffers, slot, { y, slope, rows }) {
    const angle = slope * Math.PI / 180, s = Math.sin(angle), c = Math.cos(angle);
    const side = { ...buffers, flip: true, axes: [[0, y, 0], [1, 0, 0], [0, -s, c], [0, c, s]] };
    for (const [span, z] of rows) {
        for (const x of [-span, span]) socketHead(side, slot, [x, y - z * s / c, z]);
    }
}


export function addIntConnectors(panel, buffers, slot, center, THREE) {
    const lathe = (kind, x, y, profile, segments) => turn(buffers, slot(kind), center(x, y), profile, segments);
    const screw = (x, y, z = 0, scale) => socketHead(buffers, slot, center(x, y, z), scale);
    const face = (kind, contour, holes, z) => perforatedFace(buffers, slot(kind), center, THREE, contour, holes, z);
    const rim = (x, y, a, b, profile, kind) => connectorRim(buffers, slot, center,
        (u, v) => new THREE.Vector2(x + u, y + v), a, a, b, profile, kind);

    function plate(x, y, width, height, bottom, top, radius, kind = 'steel') {
        const edge = Math.min(0.38, radius / 2, (top - bottom) / 2);
        const contour = rim(x, y, width / 2 - radius, height / 2 - radius, [
            [radius, bottom, 0], [radius, top - edge, 0], [radius - edge * 0.28, top - edge * 0.28, 0.78],
            [radius - edge, top, up]
        ], kind);
        face(kind, contour, [], top);
    }

    function contacts(x, y, points, radius, z, contour, depth) {
        const segments = 16;
        face('socket', contour, points.map(([u, v]) => circle(THREE, x + u, y + v, radius, segments)), z);
        const r = radius * 0.76;
        for (const [u, v] of points) {
            lathe('recess', x + u, y + v, [
                [radius, z, 2.36], [r, z - radius * 0.24, 2.36], [r, z - radius * 0.24, inward],
                [r, z - depth * 0.48, inward]
            ], segments);
            lathe('contact', x + u, y + v, [
                [r, z - depth * 0.48, 2.5], [r * 0.7, z - depth * 0.48 - 0.08, 2.5],
                [r * 0.7, z - depth * 0.48 - 0.08, inward], [r * 0.7, z - depth, inward],
                [r * 0.7, z - depth, up], [0, z - depth, up]
            ], segments);
        }
    }

    function circular(x, y, count, seat = 0, type) {
        const flange = count === 12 || count === 17;
        const large = type === 'large';
        const [shell, insert, height, bore] = {
            8: [6, 4, type === 'brake' ? 13.7 : 12, 0.62],
            12: [6, 4.2, 14.3, 0.57],
            17: [6, 4.2, 14.3, 0.51],
            19: [large ? 12.7 : 10.75, 8.5, large ? 15.88 : 25.3, 0.94],
            26: [12.7, 9.9, 17.5, 1.02]
        }[count];
        const z = seat + height, base = seat + (flange ? 3.25 : count === 26 ? 0 : 3.8);
        if (flange) {
            plate(x, y, 19.6, 19.6, seat - 0.1, base, 2.5);
            for (const u of [-7, 7]) for (const v of [-7, 7]) {
                lathe('nickel', x + u, y + v, [
                    [2.65, base - 0.02, 0], [2.65, base + 2.36, 0], [2.42, base + 2.6, up], [1.32, base + 2.6, up]
                ], 24);
                lathe('recess', x + u, y + v, [hex(1.2, base + 2.6, inward), hex(1.2, base + 1.3, inward),
                    [0, base + 1.3, up]], 12);
            }
        } else if (count !== 26) {
            const a = large ? 13 : count === 19 ? 14.5 : 8;
            lathe('steel', x, y, [hex(a, seat - 0.14, 0), hex(a, base - 0.32, 0),
                hex(a - 0.35, base, up), [shell - 0.1, base, up]]);
        }
        const lip = insert + (shell - insert) * 0.43;
        const shoulder = base + (count === 19 && !large ? 7.4 : 2.1);
        lathe('steel', x, y, [
            [shell, base - 0.08, 0], [shell, shoulder, 0], [shell - 0.34, shoulder + 0.24, up],
            [shell - 0.56, shoulder + 0.24, 0], [shell - 0.56, z - 1.3, 0]
        ], 64);
        for (let i = 0; i < 3; i++) {
            const h = shoulder + 0.52 + i * 0.95;
            lathe('nickel', x, y, [[shell - 0.58, h, -0.9], [shell, h + 0.22, 0],
                [shell, h + 0.42, 0], [shell - 0.58, h + 0.68, 0.9]], 64);
        }
        lathe('nickel', x, y, [
            [shell - 0.56, z - 1.3, -0.6], [shell - 0.16, z - 1, 0], [shell - 0.16, z - 0.24, 0],
            [shell - 0.4, z, up], [lip + 0.12, z, up], [lip, z - 0.16, inward], [lip, z - 2.2, inward]
        ], 64);
        const surface = z - 1.05;
        lathe('recess', x, y, [[lip, z - 2.2, up], [insert, z - 2.2, up],
            [insert, z - 2.2, 0], [insert, surface, 0]], 64);
        contacts(x, y, contactLayout(count, type), bore, surface, circle(THREE, x, y, insert, 64), 1.2);
        if (count === 8 && type !== 'brake') {
            for (const width of [0.52, 7.68]) {
                plate(x, y, width, width === 0.52 ? 7.68 : 0.52, surface - 0.04,
                    surface + (width === 0.52 ? 0.47 : 0.45), 0.18, 'oxide');
            }
        } else {
            const t = flange ? (count === 17 ? up : Math.PI * 0.75) : count === 26 ? 0 : up;
            const r = (lip + insert) / 2;
            lathe('steel', x + Math.cos(t) * r, y + Math.sin(t) * r, [
                [(lip - insert) * 0.62, z - 2.2, 0], [(lip - insert) * 0.62, z - 0.35, 0],
                [(lip - insert) * 0.54, z - 0.26, up], [0, z - 0.26, up]
            ], 24);
        }
    }

    function quickCoupling(x, y, bore, seat = 0) {
        const a = bore === 4 ? 9.5 : 6.5, r = bore + 3.5, z = seat + (bore === 4 ? 9.05 : 10.55);
        lathe('steel', x, y, [hex(a, seat - 0.14, 0), hex(a, seat + 3.55, 0),
            hex(a - 0.32, seat + 3.9, up), [r, seat + 3.9, up]]);
        lathe('nickel', x, y, [[r, seat + 3.9, 0], [r, z - 2.4, 0],
            [r - 0.26, z - 2.14, up], [bore + 1.1, z - 2.14, up]]);
        lathe('oxide', x, y, [[bore + 1.1, z - 2.14, 0], [bore + 1.1, z - 1.5, 0],
            [bore + 1.8, z - 1.35, 0], [bore + 1.8, z - 0.18, 0], [bore + 1.62, z, up],
            [bore + 0.18, z, up], [bore, z - 0.18, inward]]);
        lathe('recess', x, y, [[bore, z - 0.18, inward], [bore, seat + 0.24, inward],
            [bore, seat + 0.24, up], [0, seat + 0.24, up]]);
    }

    // The R7H casting has a thin mounting foot, a deep gasket channel and
    // two pivoting bails. On split connectors the shorter insert moves the
    // pivots and the handles towards the centre, without scaling the pins.
    function housing(x, y, count, seat = 0) {
        const half = count === 42 ? 36.5 : 46.5;
        const edge = seat + 23.3;
        const rear = seat + 5.3;
        plate(x, y, 43.4, 2 * half + 20, seat - 0.1, rear, 5.5);
        for (const side of [-1, 1]) {
            for (const dir of [-1, 1]) screw(x + dir * 16, y + side * (half + 5), rear, 0.86);
        }
        const shell = rim(x, y, 12.5, half - 9, [
            [9, rear - 0.1, 0], [9, edge - 0.4, 0], [8.65, edge, up],
            [6.5, edge, up], [6.2, edge - 0.3, inward], [6.2, rear + 0.12, inward]
        ], 'steel');
        face('recess', shell, [], rear + 0.12);
        const lip = edge + 5.6;
        rim(x, y, 12.5, half - 9, [
            [8.1, edge, 0], [8.1, lip - 0.6, 0], [7.9, lip - 0.2, 0.7],
            [7.5, lip, up], [6, lip, up], [5.65, lip - 0.42, inward], [5.65, edge, inward]
        ], 'nickel');
        const [, U, V, W] = panel.axes;
        const pivot = half - 22.75, axisZ = edge - 4.4;
        const arm = new THREE.Shape();
        arm.moveTo(-6, 0);
        arm.absarc(0, 0, 6, Math.PI, Math.PI * 1.65, false);
        arm.lineTo(20, 5.6);
        arm.lineTo(20, 22);
        arm.lineTo(3, 27.5);
        arm.lineTo(-3, 27.5);
        arm.quadraticCurveTo(-6, 27.5, -6, 25);
        arm.lineTo(-6, 20.8);
        arm.quadraticCurveTo(-6, 19.7, -4, 19.7);
        arm.lineTo(0, 19.7);
        arm.quadraticCurveTo(3.8, 19.7, 3.8, 15.5);
        arm.lineTo(3.8, 10);
        arm.quadraticCurveTo(3.8, 6.8, 0, 6.4);
        arm.quadraticCurveTo(-6, 5.9, -6, 0);
        const lever = new THREE.ExtrudeGeometry(arm, {
            depth: 4.1, bevelSize: 0.45, bevelThickness: 0.45, bevelSegments: 2, curveSegments: 8
        });
        const bend = new THREE.Shape();
        bend.moveTo(-27, 0);
        bend.quadraticCurveTo(-27, 8, -19, 8);
        bend.lineTo(19, 8);
        bend.quadraticCurveTo(27, 8, 27, 0);
        bend.lineTo(23, 0);
        bend.quadraticCurveTo(23, 4, 19, 4);
        bend.lineTo(-19, 4);
        bend.quadraticCurveTo(-23, 4, -23, 0);
        bend.closePath();
        const bridge = new THREE.ExtrudeGeometry(bend, {
            depth: 11, bevelSize: 0.4, bevelThickness: 0.4, bevelSegments: 2, curveSegments: 8
        });
        for (const side of [-1, 1]) {
            const v = y + side * pivot;
            for (const dir of [-1, 1]) {
                const axis = U.map(u => u * dir);
                emboss(buffers, slot('steel'), lever, center(x + dir * 23, v, axisZ),
                    [V.map(t => t * side), W, axis]);
                const local = { ...buffers, axes: [null, V, W, axis], flip: dir > 0 ? buffers.flip : !buffers.flip };
                turn(local, slot('nickel'), center(x, v, axisZ), [
                    [2.5, 20, 0], [2.5, 28.35, 0], [2.2, 28.6, up], [0, 28.6, up]
                ], 32);
            }
            // A bent crossbar joins the two arms. Its thumb pad is recessed.
            const tip = axisZ + 22;
            emboss(buffers, slot('steel'), bridge, center(x, v + side * 20, tip - 11),
                [U, V.map(t => t * side), W]);
            const grip = y + side * (half + 10.75);
            plate(x, grip, 30, 16, tip - 3.5, tip - 0.6, 2.6);
            rim(x, grip, 12.4, 5.4, [
                [2.6, tip - 1, 0], [2.6, tip + 0.8, 0], [2.2, tip + 1.2, up],
                [1, tip + 1.2, up], [0.7, tip + 0.9, inward], [0.7, tip - 0.6, inward]
            ], 'steel');
        }
        lever.dispose();
        bridge.dispose();
        return rear + 0.18;
    }

    // Six columns on the combined plug and encoder. The separate power
    // insert has alternating rows with a narrower first and last row.
    function terminal(x, y, count, seat = 0) {
        const combined = count === 72, staggered = count === 40;
        const z = seat + (combined ? 36.05 : staggered ? 17.4 : 19.05);
        const back = housing(x, y, count, seat);
        const points = [];
        if (staggered) {
            for (let row = -5; row <= 5; row++) {
                for (let j = 0; j < 4; j++) {
                    if (Math.abs(row) === 5 && (j === 1 || j === 2)) continue;
                    points.push([(j - 1.5) * 7 + (row % 2 ? -1.75 : 1.75), row * 4.75]);
                }
            }
        } else {
            const rows = combined ? 12 : 7;
            for (let i = 0; i < 6; i++) for (let j = 0; j < rows; j++) {
                points.push([(i - 2.5) * 4.5, (j - (rows - 1) / 2) * 4.5]);
            }
        }
        const support = seat + (combined ? 20.05 : 13.8);
        plate(x, y, 34, count === 42 ? 55 : 84.5, back, support, 3, 'socket');
        for (const dir of [-1, 1]) for (const side of [-1, 1]) {
            screw(x + dir * 11.75, y + side * (count === 42 ? 23 : 36.5), support, 0.76);
        }
        const hh = combined ? 27.75 : staggered ? 27 : 17.55;
        const contour = rim(x, y, 11.7, hh - 3.1, [
            [3.1, support - 0.1, 0], [3.1, z - 0.55, 0], [2.55, z, up]
        ], 'socket');
        if (staggered) {
            // The power sockets stand 5.3 mm proud of their insulator.
            face('socket', contour, [], z);
            for (const [u, v] of points) {
                lathe('oxide', x + u, y + v, [
                    [2.3, z - 0.04, 0], [2.3, z + 5.06, 0], [2.08, z + 5.3, up], [1.3, z + 5.3, up]
                ], 24);
                lathe('contact', x + u, y + v, [
                    [1.3, z + 5.3, 2.35], [1, z + 5, inward], [1, z + 3.5, inward], [1, z + 3.5, up], [0, z + 3.5, up]
                ], 24);
            }
        } else {
            contacts(x, y, points, 1.61, z, contour, 1.75);
        }
    }

    // Seal the previous cutout when moving a socket on an existing panel.
    if (panel.patch) plate(...panel.patch, -0.2, -0.04, 5, 'panel');
    if (panel.plate) {
        const [x, y, width, height, top, radius] = panel.plate;
        plate(x, y, width, height, -0.1, top, radius, 'panel');
    }
    if (panel.battery) {
        const [x, y, width, height, seat] = panel.battery;
        plate(x, y, width, height, seat - 0.1, seat + 1.5, 3, 'panel');
        for (const u of [-25, 25]) for (const v of [-29.5, 29.5]) screw(x + u, y + v, seat + 1.5);
    }
    if (panel.sideCover) coverBolts(buffers, slot, panel.sideCover);
    for (const p of panel.screws ?? []) screw(...p);
    for (const p of panel.power ?? []) terminal(...p);
    for (const p of panel.quick ?? []) quickCoupling(...p);
    for (const p of panel.circular ?? []) circular(...p);
}
