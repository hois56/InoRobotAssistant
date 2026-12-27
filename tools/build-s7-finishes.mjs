// Run after replacing an R26 STL. All limits are in the authored zero pose (mm).
import { readFileSync, writeFileSync } from 'node:fs';
import { ShapeUtils, Vector2, Vector3 } from '../3_ToolSelector/vendor/three/three.module.js';
import { parseStl } from '../2_3DSimulation/stl-core.mjs';
import { positionFingerprint } from '../2_3DSimulation/studio-geometry.mjs';
import { computeSmoothTriangleNormals } from '../2_3DSimulation/smooth-triangle-normals-core.mjs';
import { packStudioPart } from './pack-studio-part.mjs';

const root = new URL('../2_3DSimulation/', import.meta.url);
const box = (a,b,c,d,e,f) => (x,y,z) =>
    x >= a - 0.1 && x <= d + 0.1 && y >= b - 0.1 && y <= e + 0.1 && z >= c - 0.1 && z <= f + 0.1;
// The catalogue photos show the coloured end face and the smaller step
// towards J4 as well as the cylindrical wall. Stop at the machined bore.
const collar = (start,end,height,inner,outer) => (x,y,z) => {
    const r = Math.hypot(y,z-height);
    return x >= start && x <= end && r >= inner && r <= outer;
};
const largeBase = [
    box(-103,58,365,117,238,601), box(222,35,470,402,357,687)
];
const largeArm = [box(222,22,1655,402,265,1835), box(200,-154,1857,414.6,154,2113)];
const heavyBase = [box(-130,54,477,91,236,735), box(221,124,592,406,456,811)];
const heavyArm = [box(-81,-180,1936,152,180,2206)];
const heavyElbow = box(221,18.8,1754,407,281,1937);
const inspectionCover = [box(205,-442,955,522,-378,1715)];
// In these R300 exports the motor solids follow the casting and its fasteners.
// Their bounding boxes overlap, especially at the two lips around the rear drives.
const r300MotorStart = {
    P1: { fingerprint: 3926150847, first: 120272 },
    P3: { fingerprint: 2232184345, first: 66390 }
};
const palletizer = {
    P1: [box(-220,-3,371.6,-5,206,650), box(259,356,563,441,640,745), box(259,-599,563,441,-315,745)],
    A1: [(x,y,z) => z > 845 && z < 2092],
    A3: [x => x > 704 && x < 1971],
    P4: [box(1897,-87,1956.4,2028,88,2124)]
};
const layouts = {
    'IR-R30-185': {
        P1: [box(105,-1,435,235,260,565), box(146,105,397,194,260,440),
            box(-84,63,381,48,195,642), box(-121,105,440,-79,153,642)],
        P3: [box(120,34,1290,220,239,1390), box(146,105,1252,194,239,1291)],
        band: collar(384.6,420.1,1480,58.9,73.6)
    },
    'IR-R35-320': {
        P1: [box(-227,-28,385.4,-45,155,628), box(-264,12,432,-209,117,586),
            box(97,56,475,277,298,655), box(143,175,435,231,298,575)],
        P3: [box(119,13,1769,255,322,1901), box(143,175,1755,231,322,1850)],
        band: collar(413.9,465.1,2035,87.9,111.4)
    },
    'IR-R130-310': { P1: largeBase, P3: largeArm, band: collar(1683.4,1752.6,1980,99,119.2) },
    'IR-R170-270': { P1: largeBase, P3: largeArm, band: collar(1283.4,1352.6,1980,99,119.2) },
    'IR-R220-270': { P1: largeBase, P3: largeArm, band: collar(1283.4,1352.6,1980,99,119.2) },
    'IR-R245-310': { P1: heavyBase, P2: inspectionCover, P3: [...heavyArm,heavyElbow], band: collar(1580,1706.2,2070.5,99,119.2) },
    'IR-R300-270': { P1: heavyBase, P2: inspectionCover, P3: heavyArm, band: collar(1238.5,1308.2,2070.5,98,121) },
    'IR-PL130-320S7': palletizer,
    'IR-PL180-320S7': palletizer
};

function positions(folder, part) {
    return parseStl(readFileSync(new URL('models/' + folder + '/' + part + '.stl', root))).geometry.attributes.position.array;
}

// Select whole triangles, retaining the original positions and smooth normals.
function ranges(p, regions, firstTriangle = 0) {
    const result = [];
    const inside = i => regions.some(test => test(p[i],p[i+1],p[i+2]));
    for (let i = firstTriangle * 9; i < p.length; i += 9) {
        if (!inside(i) || !inside(i+3) || !inside(i+6)) continue;
        // Only the inward-facing surface seen through the oval aperture.
        // The reverse side of this wall is the white rear casting.
        if (regions === inspectionCover) {
            const ny = (p[i+5]-p[i+2])*(p[i+6]-p[i]) - (p[i+3]-p[i])*(p[i+8]-p[i+2]);
            if (ny <= 0) continue;
        }
        const last = result.at(-1);
        if (last && last[0] + last[1] === i/9) last[1]++;
        else result.push([i/9, 1]);
    }
    if (!result.length) throw new Error('Empty finish region');
    return result;
}

// R26 omits the annular face under the J4 bolts on these two castings.
// Take the seam from the STL itself: the R300 face is slightly inclined.
function collarCap(p, planeX) {
    const points = new Map(), edges = new Map();
    for (let i = 0; i < p.length; i += 3) {
        const j = i % 9 === 6 ? i - 6 : i + 3;
        if (Math.abs(p[i] - planeX) > 0.3 || Math.abs(p[j] - planeX) > 0.3) continue;
        const a = p.subarray(i, i + 3).join(), b = p.subarray(j, j + 3).join();
        points.set(a, i / 3);
        points.set(b, j / 3);
        // Cancel shared edges. Reverse each exposed edge for the new face.
        if (!edges.delete(a + '|' + b)) edges.set(b + '|' + a, [b, a]);
    }
    const next = new Map();
    for (const [a, b] of edges.values()) {
        if (!next.has(a)) next.set(a, []);
        next.get(a).push(b);
    }
    // Bolt loops touch the outer rim. Split at each repeated vertex so
    // the triangulator sees the bore and all bolt seats as separate holes.
    const loops = [];
    while (next.size) {
        const path = [];
        let key = next.keys().next().value;
        while (next.has(key)) {
            path.push(key);
            const outgoing = next.get(key);
            if (outgoing.length === 1) next.delete(key);
            key = outgoing.pop();
            const start = path.indexOf(key);
            if (start >= 0) loops.push(path.splice(start).map(k => points.get(k)));
        }
        if (path.length) throw Error('Incomplete J4 collar contour');
    }
    const rings = loops.map(loop => loop.map(i => new Vector2(p[3*i+1], p[3*i+2])));
    const outer = rings.findIndex(ring => ShapeUtils.area(ring) > 0);
    if (rings.length !== 23 || outer < 0) throw Error('Unexpected J4 collar or bolt layout');
    const holes = rings.filter((_, i) => i !== outer);
    const vertices = loops[outer].concat(...loops.filter((_, i) => i !== outer));
    const faces = ShapeUtils.triangulateShape(rings[outer], holes);
    const indices = faces.flat().map(i => vertices[i]);
    // Verify coverage and compute one flat normal from the original 3D plane.
    const normal = new Vector3();
    const vertex = i => new Vector3().fromArray(p, 3 * indices[i]);
    for (let i = 0; i < indices.length; i += 3) {
        const a = vertex(i);
        normal.add(vertex(i + 1).sub(a).cross(vertex(i + 2).sub(a)));
    }
    const area = rings.reduce((sum, ring) => sum + ShapeUtils.area(ring), 0);
    if (area <= 0 || Math.abs(normal.x / 2 - area) > 0.001) throw Error('J4 collar coverage mismatch');
    return { indices, normal: normal.normalize().toArray() };
}

const masks = {}, parts = {};
for (const [folder, { band, ...links }] of Object.entries(layouts)) {
    for (const [part, regions] of Object.entries(links)) {
        const p = positions(folder, part);
        const fingerprint = positionFingerprint(p);
        const motor = folder === 'IR-R300-270' ? r300MotorStart[part] : null;
        if (motor && motor.fingerprint !== fingerprint) {
            throw new Error(`Recheck R300 ${part} motor boundaries after STL replacement`);
        }
        const mask = { dark: ranges(p, regions, motor?.first) };
        if (band && part === 'P3') mask.blue = ranges(p, [band]);
        if (mask.blue && folder === 'IR-R245-310') {
            mask.startX = 1637;
            mask.cap = collarCap(p, 1674);
        }
        if (mask.blue && folder === 'IR-R300-270') mask.cap = collarCap(p, 1275.88);
        masks[fingerprint] = mask;
        (parts[folder] ??= {})[part.replace(/^P([123])$/, 'J$1')] = fingerprint;
    }
}

// The R50/60/80 cradles and R300 elbow are empty. Reuse the matching servo
// envelopes as independent display surfaces, never as collision geometry.
const replacements = {};
for (const [donor, part, regions, name, targets] of [
    ['IR-R35-320','P1',layouts['IR-R35-320'].P1,'s7-lower', [
        ['IR-R50-250'], ['IR-R60-210'], ['IR-R80-210']
    ]],
    // R50 and R35-320 share the same elbow height. The shorter arms sit 400 mm lower.
    ['IR-R35-320','P3',layouts['IR-R35-320'].P3,'s7-elbow', [
        ['IR-R50-250'], ['IR-R60-210',0,-400], ['IR-R80-210',0,-400]
    ]],
    ['IR-R245-310','P3',[heavyElbow],'s7-heavy-elbow',[['IR-R300-270',1.55]]]
]) {
    const p = positions(donor, part);
    const indices = [];
    for (const [start,count] of ranges(p, regions)) {
        for (let i = start*3; i < (start+count)*3; i++) indices.push(i);
    }
    const data = packStudioPart({
        attributes: { position: {array:p}, normal: {array:computeSmoothTriangleNormals(p,45)} },
        index: {array:indices}, groups: [{materialIndex:0, count:indices.length}]
    });
    writeFileSync(new URL('studio-parts/' + name + '.bin.gz', root), data);
    for (const [folder, dx = 0, dz = 0] of targets) {
        (replacements[folder] ??= {})[part[1]] = [name, positionFingerprint(positions(folder,part)), dx, dz];
    }
}
writeFileSync(new URL('s7-finish-faces.mjs',root), '// Generated by tools/build-s7-finishes.mjs. Ranges are [first triangle, count].\n'
    + Object.entries({parts,masks,replacements}).map(([name,data]) => 'export const ' + name + ' = {\n'
        + Object.entries(data).map(([key,value]) => '    ' + JSON.stringify(key) + ': ' + JSON.stringify(value)).join(',\n')
        + '\n};\n').join(''));
