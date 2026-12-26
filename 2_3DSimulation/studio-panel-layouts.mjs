import { SCARA_CONDUIT_FITTINGS } from './scara-conduit.mjs?v=20261212-fittings';

// Panel datums measured in the shipped STL files, in mm. U and V run along
// the plate, W points out of it. Offsets on J2 are relative to the joint,
// so different arm lengths can share one layout.
const top = (pivot, height, slope = 0) => {
    const s = Math.sin(slope * Math.PI / 180), c = Math.cos(slope * Math.PI / 180);
    return [[pivot, 0, height], [c, 0, -s], [0, 1, 0], [s, 0, c]];
};
const rear = (x, z = 0) => [[x, 0, z], [0, 1, 0], [0, 0, 1], [-1, 0, 0]];
const pair = (u, v, ...args) => [[u, -v, ...args], [u, v, ...args]];
const rows = (u, heights, ...args) => heights.flatMap(v => [[-u, v, ...args], [u, v, ...args]]);

// The air line colour belongs to the release ring, not the metal fitting.
// Follow the wiring/tubing views on each end, including the reversed TS base.
const gray = (u, v, bore, seat = 0) => [u, v, bore, seat, 'airGray'];
const blue = (u, v, bore, seat = 0) => [u, v, bore, seat, 'airBlue'];
const airPair = (u, v, bore) => [gray(u, -v, bore), blue(u, v, bore)];

// I/O: centre, mounting half-span, vertical, seat W, direction of the wide row.
function armPanel(folder, pivot, fitting) {
    if (folder.startsWith('IR-TS')) {
        const ts4 = folder.startsWith('IR-TS4-');
        const axes = top(pivot, ts4 ? 59.9 : 69.7);
        axes[3][2] = -1;
        return {
            axes, panHead: ts4,
            air: [gray(0, 2, 3), blue(0, ts4 ? 23 : 26, 3), blue(-19, ts4 ? 16 : 19, 2)],
            jack: [0, ts4 ? -22 : -25],
            io: [ts4 ? 22 : 25, 0, 16.65, true, 0, -1],
            bolts: ts4 ? [[18.75, -32.48], [-37.5, 0], [24.1, 28.73]]
                : [[28.92, 34.52], [22.51, -38.92], [-45, 0]],
            cap: [ts4 ? -23.9 : -27.9, -5]
        };
    }
    if (folder.startsWith('IR-S4-')) {
        return {
            axes: top(pivot, 258.5, 7), panHead: true,
            collar: { x: pivot + 175, base: 229.3, height: 14, radius: 23.5, bore: 17 },
            air: [gray(87.51, -19.5, 3), blue(87.51, 19.5, 3, 1), blue(90.51, 0, 2, 1)],
            lamp: [36.51, -2.5, 9.4], jack: [64.01, 1], io: [45.66, 25, 16.65],
            bolts: [...pair(13.85, 31, 1.26), ...pair(105.5, 13.83, 2.5), [105.28, 0]],
            cap: [36, -25]
        };
    }
    if (/^IR-S(7|10)-/.test(folder)) {
        const s7 = folder.startsWith('IR-S7-');
        const x = s7 ? 89.61 : 89.79;
        return {
            axes: top(pivot, s7 ? 266.09 : 265.59, 1.75), panHead: true,
            collar: { x: pivot + (s7 ? 275 : 375), base: s7 ? 228.5 : 226.02,
                height: 13, radius: 33, bore: s7 ? 22.5 : 22 },
            air: [...airPair(x + 23, 20, 3), blue(x + 25, 0, 2)],
            lamp: [s7 ? 49.11 : 49.15, 0, 9.4], jack: [x, -6], io: [x - 33, 22.5, 16.65],
            bolts: [...pair(s7 ? 14.04 : 15.29, s7 ? 33.5 : 33, 1.85),
                ...pair(s7 ? 88.89 : 88.79, 34, 2.5), [x + 38.53, 0]],
            cap: [s7 ? 25.5 : 24.8, -22]
        };
    }
    if (/^IR-S(25|35)-/.test(folder)) {
        return {
            axes: top(pivot, fitting.seam),
            air: [...airPair(125, 20, 3), ...airPair(160, 25, 4)],
            lamp: [60, 0, 12], jack: [99.95, 0], io: [70, -28, 23.52],
            bolts: [...pair(23.36, 44, 3), ...pair(133.37, 44, 3), ...pair(167, 5)],
            cap: [60, 30]
        };
    }
    const gs = folder.startsWith('IR-GS60-');
    return {
        axes: top(pivot, 401.5), panHead: true,
        air: [...airPair(gs ? 89.6 : 93.6, 32, 3), ...airPair(gs ? 106.6 : 112.6, 13, 4)],
        lamp: [gs ? 76.1 : 80.1, 0, 12], jack: [49.55, -30.7],
        io: [gs ? 46.1 : 48.1, gs ? 38 : 35, 23.52, false, 2.8],
        bolts: [...pair(-84.2, 30, 1.7), ...pair(-7.4, 53, 1.7), ...pair(92.6, 53, 1.7),
            [139.6, 0, 1.7], ...(gs ? [[39.1, -6], [49.1, -6]] : [])]
    };
}

function basePanel(folder, fitting) {
    if (folder.startsWith('IR-TS')) {
        return {
            axes: top(0, folder.startsWith('IR-TS4-') ? 684.6 : 693.9), panHead: true,
            air: [blue(11.5, -7.5, 3, -2.3), gray(11.5, -31.5, 3, -2.3), blue(-8.5, -4.5, 2, -2.3)],
            jack: [-16.85, -27.6, true, -2.3], io: [-36.5, -20.85, 16.65, true, -2.3, -1],
            bolts: [[24.5, 4.75], [24.5, -45.25], [-43.5, 4.75], [-43.5, -45.25],
                [-40.5, 52.5, 3], [19.5, 15.5, 3], [-58.29, 30.64, 2], [-109.71, -30.64, 2]],
            glands: pair(-78, 15, 15.25, 2, 15)
        };
    }
    if (folder.startsWith('IR-S4-')) {
        return {
            axes: rear(-130, 4), panHead: true,
            topBolts: [-53, 36, 10, 6.8],
            air: [gray(12, -60.5, 3), blue(34, -60.5, 3), blue(25, -43.5, 2)],
            jack: [30, -16.5, true], io: [8.5, -18.35, 16.65, true],
            bolts: [...rows(42.5, [4, -144.5]), [-41.5, -6, 3], [-4.5, -66, 3],
                [-29.44, -77.3, 2], [29.44, -142.7, 2]],
            glands: [[-12, -94, 15.25, 2, 15], [-12, -126, 15.25, 2, 15]]
        };
    }
    if (/^IR-S(7|10)-/.test(folder)) {
        return {
            axes: rear(-140, folder.startsWith('IR-S7-') ? 0 : -0.5), panHead: true,
            topBolts: [-65, 48, 11, 6.8],
            air: [gray(10, -60.75, 3), blue(39, -60.75, 3), blue(25, -43.75, 2)],
            jack: [39, -16.8, true], io: [10, -16.74, 16.65, true],
            bolts: [...rows(54.5, [3.5, -147]), [-47, -6.75, 3], [-10, -66.75, 3],
                [29.44, -143.95, 2], [-29.44, -78.55, 2]],
            glands: [[-12, -95.25, 15.25, 2, 15], [-12, -127.25, 15.25, 2, 15]]
        };
    }
    if (/^IR-S(25|35)-/.test(folder)) {
        return {
            axes: rear(-168.5, fitting.seam - 424),
            topBolts: [-67, 32, 306, 4.25, -5],
            // The 25/35 drawings specify diameters only. Use the S60 colour
            // convention for each pair, rotated to the vertical layout.
            air: [blue(45, -213, 4), gray(45, -183, 4), blue(18, -213, 3), gray(18, -183, 3)],
            jack: [45, -138.5, true], io: [14.3, -138.5, 23.52, true],
            bolts: [...rows(64.5, [-109.5, -213.5, -317.5]), [-52.55, -126.29, 3], [-15.55, -186.29, 3],
                [-16.5, -302.5, 2], [-16.5, -239.5, 2], [51.5, -302.5, 2], [51.5, -239.5, 2]],
            // The 12 mm vacuum fitting is only installed on cleanroom versions.
            blank: [-41.5, -283, 15.9],
            glands: [[4.5, -281.5, 17.1, 2, 13], [34.5, -256.5, 14.2, 2, 12]]
        };
    }
    return {
        axes: rear(-194), panHead: true,
        topBolts: [-92, 32, 303, 4.25, -30],
        air: [gray(12, -149.5, 3), blue(39, -149.5, 3), gray(12, -175.5, 4), blue(39, -175.5, 4)],
        jack: [24.95, -124], io: [0, -199, 23.52, false, 2.8],
        bolts: [...rows(48.5, [-105.5, -207, -308.5]), [-45.8, -123, 3], [-8.8, -183, 3],
            ...rows(34, [-214, -277], 2)],
        glands: [[17, -231, 14.2, 2, 12], [-13, -256, 14.2, 2, 12]]
    };
}

// Coordinates from 6_Document/Robot_CAD/6-axis, relative to each STL seat.
// circular: U, V, contact count, mounting height, optional connector type.
// trim: bounds of obsolete hardware (centre, half-width, half-height, seat).
// Keep engraved air designations and factory-installed valve plugs.
const wrists = {
    'IR-R7H-70': [259, 775], 'IR-R7H-90': [339, 885], 'IR-R10H-120': [509, 1055],
    'IR-R10-110': [374.5, 1053.51], 'IR-R11-90': [279.5, 947.37],
    'IR-R15H-145': [516, 1244.5], 'IR-R20H-120': [363, 1159.5]
};

function wristPanel(folder) {
    // caps: [u, v, seat, depth]. Depth is measured from the bore bottom
    // to the mean painted rim, which varies along each curved casting.
    if (folder === 'IR-R4-56' || folder === 'IR-R4H-54') {
        const h = folder === 'IR-R4H-54';
        const ports = h ? [[103.2, 5, 0.34], [112.2, -5, 0.30], [121.2, 5, 0.26], [130.2, -5, 0.21], [139.2, 5, 0.16]]
            : [[106.18, -15.1, 1.39], [115.14, -25.1, 1.31], [124.14, -15.1, 1.56], [133.13, -25.1, 1.47], [142.13, -15.1, 1.71]];
        const x = h ? 163 : 169.28, y = h ? -7.5 : -7;
        const axes = top(x, h ? 656 : 652.02, h ? 0 : 1.1);
        return {
            axes, mount: [0, y, 16.4, 26.4],
            plate: [0, y, 32, 52, 2.5, 2],
            screws: rows(12, [y - 22, y + 22], 2.5, 0.78),
            circular: h ? [[0, y + 10, 12, 2.5], [0, y - 12, 8, 2.5]] : [[0, y, 12, 2.5]],
            caps: ports.map(([a, b, depth]) => {
                const dz = h ? 1.5 : 1.18 - (a - 106.18) * Math.tan(Math.PI / 180);
                return [(a - x) * axes[1][0] + dz * axes[1][2], b, (a - x) * axes[3][0] + dz * axes[3][2], depth];
            })
        };
    }
    if (folder === 'IR-R50-250' || folder === 'IR-R60-210' || folder === 'IR-R80-210') {
        const z = folder === 'IR-R50-250' ? 2132 : 1732;
        return { axes: top(0, z), sockets: [838.5, 1028.5].flatMap(x =>
            [-59.5, 40.5].map(y => [x, y, 8.25, 3.68, -15])) };
    }
    if (folder === 'IR-R16-210' || folder === 'IR-R25-178') {
        const r16 = folder === 'IR-R16-210';
        // The two wrists share a bolt circle. Holes between the projecting
        // socket heads on the R25 are part of the painted flange.
        return {
            axes: [[r16 ? 453 : 452, 0, 1480], [0, 1, 0], [0, 0, 1], [1, 0, 0]],
            sockets: Array.from({ length: 8 }, (_, i) => {
                const a = (i + 0.5) * Math.PI / 4;
                return [67 * Math.cos(a), 67 * Math.sin(a), r16 ? 5.2 : 4.95, r16 ? 3 : 2.85, 0];
            })
        };
    }
    const origin = wrists[folder];
    if (!origin) return null;
    const axes = top(...origin);
    if (/^IR-R(15|20)H-/.test(folder)) {
        return {
            axes,
            bolts: [...rows(21, [-27.5, 27.5]), ...rows(11.9, [-11.9, 11.9], 4)],
            mount: [0, 0, 26, 32], trim: [[0, 0, 13.2, 13.2, 4, true]],
            circular: [[0, 0, 26, 4]]
        };
    }
    const h = folder.includes('H-');
    const y = h ? -12 : -17;
    // The seven plugs sit on a shallow slope on the H castings.
    const row = (x, v, step, depths) => depths.map((depth, i) => {
        const u = x + i * step;
        return [u, v, h ? -3.77 - (u + 53.27) * 0.01965 : -0.5, depth];
    });
    const plugs = h ? [
        ...row(-53.27, -8.5, 10.5, [1.16, 1.21, 1.25, 1.29]),
        ...row(-49.77, 5, 10.5, [1.20, 1.25, 1.28])
    ] : [
        ...row(-78, -4.5, 11, [1.82, 1.74, 1.63, 1.50]),
        ...row(-72.5, 4.5, 11, [1.78, 1.69, 1.57])
    ];
    return {
        axes, mount: [0, y, 16.1, 26.1],
        trim: [[0, y, 10.2, 10.2, 0]], patch: [0, y, 21, 21],
        bolts: rows(12, [y - 22, y + 22]),
        circular: h ? [[0, -22, 17], [0, 0, 8]] : [[0, y, 12]],
        ...(folder.startsWith('IR-R7H-')
            ? { sockets: plugs.map(([u, v]) => [u, v, 4.23, 0, -5]) }
            : { caps: plugs, replaceCaps: true })
    };
}

// Identical insert centres on the R16, R25 and R35 rear plates.
const splitPower = seat => [[71.5, 95, 40, seat], [11, 85, 42, seat]];

// Each replacement is anchored to the flat on that particular casting.
function sixAxisBase(folder) {
    if (folder === 'IR-R4-56' || folder === 'IR-R4H-54') {
        const angle = Math.PI / 60, c = Math.cos(angle), s = Math.sin(angle);
        return {
            axes: [[-125, 0, 0], [0, 1, 0], [s, 0, c], [-c, 0, s]],
            mount: [0, 74, 54, 74], plate: [0, 74, 103, 139, 0.55, 7],
            screws: [...rows(47.5, [15], 0.55), ...rows(42, [135], 0.55)],
            sideCover: { y: 82, slope: 1.5, rows: [[38.5, 22], [34.5, 119.5]] },
            power: [[24.5, 74.02, 72, 0.55]],
            quick: [-14, -36.5].flatMap(u => [89.01, 110.51].map(v => [u, v, 2, 0.55])),
            // R4H rear panel only: the 8-pin socket sits above the 19-pin I/O (Fig. 4-9).
            circular: folder === 'IR-R4H-54'
                ? [[-25, 31.02, 19, 0.55], [-25, 66.02, 8, 0.55]]
                : [[-25, 61.02, 19, 0.55]]
        };
    }
    if (/^IR-R7H-(70|90)$/.test(folder)) {
        return {
            axes: rear(-111), bolts: [...rows(45, [147]), ...rows(47.5, [17])],
            sockets: [-14, -38].flatMap(x => [103, 127].map(y => [x, y, 7.2, 2.14, 0])),
            mount: [0, 80, 55, 78], trim: [[-25, 58, 17.4, 17.4, 0]], patch: [-25, 58, 33, 33],
            circular: [[-25, 43, 19], [-25, 78, 8]],
            blocks: [[24.5, 80, 66, 33.3, 'socket']]
        };
    }
    if (['IR-R10-110', 'IR-R11-90', 'IR-R10H-120'].includes(folder)) {
        const h = folder === 'IR-R10H-120';
        return {
            axes: rear(-156), mount: [0, 95, 70, 94],
            screws: [...rows(56.75, [177.28]), ...rows(64, [7.78])],
            sideCover: { y: 109.496, slope: 0, rows: [[54.75, 19.5], [46.75, 148.5]] },
            power: [[24.5, 95, 72]],
            quick: [-20, -44].flatMap(u => (h ? [130.69, 154.69] : [117.97, 141.97]).map(v => [u, v, 2])),
            circular: h ? [[-32, 50.19, 19], [-32, 93.69, 8]] : [[-32, 67.97, 19]]
        };
    }
    if (folder === 'IR-R10-140' || folder === 'IR-R16-210') {
        const r16 = folder === 'IR-R16-210';
        return {
            axes: rear(r16 ? -235 : -250), mount: [0, 95, 117, 86],
            plate: [0, 95, 225, 170, 3, 7], screws: rows(101.5, [19, 170], 3),
            battery: r16 ? [-52.5, 122.5, 60, 69, 3] : null,
            power: r16 ? splitPower(3) : [[71.5, 95, 72, 3]],
            quick: [[r16 ? -85 : -84.5, r16 ? 60 : 99, 4, 3]],
            circular: r16 ? [[-40, 60, 19, 3, 'large']] : [[-39, 99, 19, 3], [-39, 54, 8, 3, 'brake']]
        };
    }
    if (folder === 'IR-R15H-145' || folder === 'IR-R20H-120') {
        return {
            axes: rear(-228),
            air: [[-19, 98, 3], [-19, 123, 3], [6, 98, 3], [6, 123, 3]],
            bolts: [...rows(84, [14, 98, 180]), [0, 14], [0, 180],
                ...[-71, -37].flatMap(x => [[x, 96, 1.5], [x, 155, 1.5]])],
            mount: [0, 98, 93, 91], trim: [[-10, 53, 13.2, 13.2, 4, true]],
            circular: [[-10, 53, 26, 4]], sockets: [[-10, 53, 17.3, 8.6, 0]],
            blocks: [[43, 103.5, 66, 33.3, 'staggered']]
        };
    }
    if (folder === 'IR-R25-178' || folder === 'IR-R35-185') {
        return {
            axes: rear(-238),
            mount: [0, 95, 113, 86],
            screws: [...rows(101.5, [19, 170]),
                ...[-77.5, -27.5].flatMap(x => [[x, 93, 1.5], [x, 152, 1.5]])],
            power: splitPower(0),
            ...(folder === 'IR-R25-178' ? {
                trim: [[-40, 60, 17.7, 17.7, 0]], circular: [[-40, 60, 19, 0, 'large']] } : {}),
            air: [[-85, 60, 4]],
            sockets: [[-40, 60, 17.7, 8.65, 0]],
            blocks: [[11, 85, 50, 23.2, 'pin'], [71.5, 95, 60, 33.3, 'staggered']]
        };
    }
    return null;
}

function elbowPanel(folder) {
    // The OIL inscriptions are already engraved in J3. Use the bottom of
    // each 9 mm counterbore as the datum, preserving the surrounding casting.
    if (folder === 'IR-R4-56' || folder === 'IR-R4H-54') {
        return { axes: top(28, 655.2), caps: [[0, -15, 0, 0.25]], lettering: [-12, -15, -0.1] };
    }
    if (['IR-R10-110', 'IR-R10H-120', 'IR-R11-90'].includes(folder)) {
        const height = folder === 'IR-R11-90' ? 944.01 : folder === 'IR-R10H-120' ? 1049 : 1049.01;
        return { axes: top(72, height), caps: [[0, 0, 0, 3.02]], lettering: [-11, 0, 2.7], replaceCaps: true };
    }
    const axes = [[0, -87, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0]];
    if (folder === 'IR-R10-140') {
        return { axes, plugs: [[231.5, 1207.5, 26.1, 0, 0]],
            mount: [220, 1194, 46, 48], circular: [[197, 1180, 19, 0, 'large']],
            quick: [[235, 1163.5, 4]], trim: [[197, 1180, 15.2, 15.2, 0], [235, 1163.5, 11.2, 11.2, 0]] };
    }
    if (folder === 'IR-R16-210' || folder === 'IR-R25-178') {
        // The eight shallow circular pockets have identical centres on
        // both castings. R25 approximates each of the R16 circles by a hexagon.
        return { axes, disk: [266, 1480, 26, 5], pockets: [
            [275.82, 1483.1, 5.09], [272.69, 1472.17, 5.09], [261.4, 1470.78, 5.09], [264.63, 1481.62, 5.09],
            [254.4, 1477.85, 3.31], [255.73, 1485.81, 3.31], [261.87, 1491.05, 3.31], [269.94, 1491.12, 3.31]
        ],
            mount: [275, 1480, 67, 70], circular: [[315, 1510, 19, 0, 'large']],
            quick: [[315, 1450, 4]], trim: [[315, 1510, 15.2, 15.2, 0], [315, 1450, 11.2, 11.2, 0]] };
    }
    if (folder === 'IR-R35-185') {
        return { axes, disk: [266.17, 1480.44, 31.5, 9], pockets: [
            [265.67, 1465.69, 5.1], [251.43, 1480.93, 5.1], [276.24, 1469.66, 5.1], [276.95, 1490.51, 5.1],
            [256.1, 1491.21, 5.1], [266.67, 1495.18, 5.1], [280.91, 1479.94, 5.1], [255.39, 1470.36, 5.1],
            [268.19, 1475.05, 3.25], [264.15, 1485.82, 3.25], [260.79, 1478.42, 3.25], [271.55, 1482.46, 3.25]
        ],
            sockets: [[312.1, 1510, 12.8, 11, 4], [315.1, 1450, 11.1, 4.56, 0]] };
    }
    return null;
}

export function robotPanel(folder, part, pivot) {
    if (!folder) return null;
    if (part === 'J1' && folder === 'IR-R10-140') {
        // This model has two circular connectors on the motor, with
        // their axes parallel to +Y.
        return {
            axes: [[0, 168, 0], [-1, 0, 0], [0, 0, 1], [0, 1, 0]],
            sockets: [[15.22, 533, 18.95, 14.58, -15.14], [15.22, 443.5, 19.2, 14.58, 12.36]]
        };
    }
    if (part === 'J3') return elbowPanel(folder);
    if (part === 'J4') return wristPanel(folder);
    if (part !== 'P0' && part !== 'J2') return null;
    const fitting = SCARA_CONDUIT_FITTINGS[folder];
    if (fitting || /^IR-TS[45]-/.test(folder)) {
        return part === 'P0' ? basePanel(folder, fitting) : armPanel(folder, pivot, fitting);
    }
    return part === 'P0' ? sixAxisBase(folder) : null;
}
