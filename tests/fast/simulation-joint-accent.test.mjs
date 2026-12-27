import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { R4_JOINT_ACCENT, ROBOT_JOINT_ACCENT_COLOR, applyRobotJointAccent } from '../../2_3DSimulation/robot-joint-accent.mjs';
import { ROBOT_LOGO_FACES } from '../../2_3DSimulation/robot-logo-material-core.mjs';
import { ROBOT_JOINT_ACCENTS } from '../../2_3DSimulation/robot-joint-accent-faces.mjs';
import { ROBOT_LOGO_PROJECTIONS } from '../../2_3DSimulation/robot-logo-projections.mjs';
import { parts, masks } from '../../2_3DSimulation/s7-finish-faces.mjs';

test('R300 motor paint excludes the support castings and their mounting bolts', () => {
    const { J1, J3 } = parts['IR-R300-270'];
    // The two base motors and three rear motors are separate solids in the R26 export.
    for (const [link, fingerprint, firstMotor, motors] of [
        ['J1', J1, 120272, [120272, 147357]],
        ['J3', J3, 66390, [66390, 100347, 134304]]
    ]) {
        const { dark } = masks[fingerprint];
        assert.ok(dark.every(([start]) => start >= firstMotor), link + ' casting or fastener painted black');
        for (const face of motors) {
            assert.ok(dark.some(([start, count]) => start <= face && face < start + count), link + ' motor missing');
        }
    }
});

test('PL lettering follows the arm between the two raised pads on the positive side', () => {
    for (const folder of ['IR-PL130-320S7', 'IR-PL180-320S7']) {
        const { positive: [x, z, width, height], slope } = ROBOT_LOGO_PROJECTIONS[folder];
        const margin = Math.abs(slope * height / 2);
        assert.ok(x - margin > 967 && x + width + margin < 1305);
        // Pad centres in the authored P3 mesh are (935,2137.5) and (1325,2057.5).
        assert.ok(Math.abs(slope + 80 / 390) < 0.002);
        assert.ok(Math.abs(z + height / 2 + slope * (1130 - x) - 2097.5) < 4);
    }
});

test('R35 long arm logo is centred on the shaft panel', () => {
    const projection = ROBOT_LOGO_PROJECTIONS['IR-R35-320'];
    for (const [x, , width] of [projection.positive, projection.negative]) {
        assert.ok(x > 780 && x + width < 1420 && Math.abs(x + width / 2 - 1100) < 25);
    }
});

test('S7 wrist paint covers the stepped collar and stops before the rotating white housing', () => {
    for (const [folder, start, end] of [
        ['IR-R130-310',1683.5,1752], ['IR-R170-270',1283.5,1352], ['IR-R220-270',1283.5,1352],
        ['IR-R245-310',1637,1706], ['IR-R300-270',1239,1308]
    ]) {
        const stl = readFileSync(new URL(`../../2_3DSimulation/models/${folder}/P3.stl`, import.meta.url));
        const mask = masks[parts[folder].J3];
        let min = Infinity, max = -Infinity;
        for (const [first, count] of mask.blue) {
            for (let i = first; i < first + count; i++) for (let v = 0; v < 3; v++) {
                const x = stl.readFloatLE(96 + i * 50 + v * 12);
                min = Math.min(min, x);
                max = Math.max(max, x);
            }
        }
        assert.ok(Math.abs((mask.startX ?? min) - start) < 0.6 && Math.abs(max - end) < 1, folder);
    }
});

test('R50, R60 and R80 paint the complete J4 collar including its front lip', () => {
    for (const folder of ['IR-R50-250', 'IR-R60-210', 'IR-R80-210']) {
        const mask = ROBOT_JOINT_ACCENTS[folder];
        assert.equal(mask.mesh, 'P4.stl');
        assert.equal(mask.endX, 465);
        assert.equal(mask.ranges.reduce((sum, [, count]) => sum + count, 0), 280);
    }
});

test('R10-110 colors the elbow-side P3 ring rather than the far P4 inlet', () => {
    const mask = ROBOT_JOINT_ACCENTS['IR-R10-110'];
    assert.equal(mask.mesh, 'P3.stl');
    assert.equal(mask.endX, 125.5);
});

test('extended R7H-90 and R10H paint the inlet beside the elbow, before the long adapter', () => {
    assert.equal(ROBOT_JOINT_ACCENTS['IR-R7H-90'].endX, 145);
    assert.equal(ROBOT_JOINT_ACCENTS['IR-R10H-120'].endX, 125.5);
    for (const [folder, limit] of [['IR-R7H-90', 150], ['IR-R10H-120', 130]]) {
        const stl = readFileSync(new URL(`../../2_3DSimulation/models/${folder}/P4.stl`, import.meta.url));
        for (const [start, count] of ROBOT_JOINT_ACCENTS[folder].ranges) {
            for (let triangle = start; triangle < start + count; triangle++) {
                const minX = Math.min(...[0, 1, 2].map(vertex => stl.readFloatLE(96 + triangle * 50 + vertex * 12)));
                assert.ok(minX < limit, `${folder}: a wrist-side face was included`);
            }
        }
    }
});

for (const [folder, mask] of Object.entries(ROBOT_JOINT_ACCENTS)) {
    test(`${folder} inlet faces match the original mesh and exclude lettering`, () => {
        const stl = readFileSync(new URL(`../../2_3DSimulation/models/${folder}/${mask.mesh || 'P4.stl'}`, import.meta.url));
        assert.equal(createHash('sha256').update(stl).digest('hex'), mask.sha256);
        assert.equal(stl.readUInt32LE(80), mask.triangleCount);
        const faces = new Set();
        let previousEnd = 0;
        for (const [start, count] of mask.ranges) {
            assert.ok(start >= previousEnd && count > 0 && start + count <= mask.triangleCount);
            for (let triangle = start; triangle < start + count; triangle++) faces.add(triangle);
            previousEnd = start + count;
        }
        for (const [start, count] of ROBOT_LOGO_FACES[`${folder}/${mask.mesh || 'P4.stl'}`]?.ranges || []) {
            for (let triangle = start; triangle < start + count; triangle++) assert.equal(faces.has(triangle), false);
        }
        const catalog = JSON.parse(readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)));
        assert.equal(catalog.find(model => model.folder === folder).bodyColor, '#d8d7df');
    });
}

test('R4 accent mask matches the STL inlet cover and stays separate from lettering', () => {
    const stl = readFileSync(new URL('../../2_3DSimulation/models/IR-R4-56/P4.stl', import.meta.url));
    assert.equal(ROBOT_JOINT_ACCENT_COLOR, 0x009cde);
    assert.equal(createHash('sha256').update(stl).digest('hex'), R4_JOINT_ACCENT.sha256);
    assert.equal(stl.readUInt32LE(80), R4_JOINT_ACCENT.triangleCount);
    const accent = new Set(R4_JOINT_ACCENT.ranges.flatMap(([start, count]) => Array.from({ length: count }, (_, i) => start + i)));
    // The bottom fastener and upper tab belong to separate surfaces, even
    // though their coordinates overlap the colored band.
    for (const triangle of [5529, 5540, 7455, 7484]) assert.equal(accent.has(triangle), false, `fastener/tab ${triangle}`);
    for (const [start, count] of ROBOT_LOGO_FACES['IR-R4-56/P4.stl'].ranges) {
        for (let triangle = start; triangle < start + count; triangle++) assert.equal(accent.has(triangle), false);
    }
});

test('other models, parts and replaced meshes keep their existing appearance', () => {
    const geometry = { getAttribute: () => ({ count: 30 }) };
    assert.equal(applyRobotJointAccent(geometry, 'IR-S4-40Z15', 'P4.stl'), geometry);
    assert.equal(applyRobotJointAccent(geometry, 'IR-R4-56', 'P3.stl'), geometry);
    assert.equal(applyRobotJointAccent(geometry, 'IR-R4-56', 'P4.stl'), geometry);
});
