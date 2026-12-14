import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { resolveRapidDynamicsModel } from '../../2_3DSimulation/robot-rapid-dynamics.mjs';
import { planR10Joint, planPlaybackLinear, transitionMilliseconds } from '../../2_3DSimulation/r7h-motion.mjs';

const folder = 'IR-R10-140';
const { model } = resolveRapidDynamicsModel({modelFolder: folder});
const catalog = JSON.parse(fs.readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)));
const robot = catalog.find(m => m.folder === folder);
const joints = robot.jointSpeeds.map((maxSpeed, i) => ({
    maxSpeed, maxAcceleration: robot.jointAccelerations[i], maxDeceleration: robot.jointDecelerations[i]
}));
const zero = Array(6).fill(0);

test('R10 playback synchronizes axes and preserves the explicit RapidMove path', () => {
    const end = [120, -100, 0, 0, 0, 0];
    const plan = (options = {}, source = model) => planR10Joint(source, zero, end, 100, joints, options);
    assert.equal(planR10Joint(model, zero, zero, 100, joints), null);
    assert.equal(plan({rapidMove: {ptp: true}}), null);
    assert.equal(plan({}, {...model, modelName: 'unmapped'}), null);
    const p = plan(), loaded = plan({rapidMove: {ptp: false}, toolLoad: {mass: 9}});
    assert.equal(p.duration, loaded.duration);
    assert.ok(plan({decelerationPercent: 50}).duration > p.duration);
    assert.ok(Math.abs(p.evaluate(p.duration).position - 1) < 1e-8);
    assert.equal(transitionMilliseconds(p, loaded), Math.min(p.endJerkMs, loaded.startJerkMs));
    for (let t = 0; t < p.duration; t += 2) {
        const v = p.evaluate(t);
        for (const [i, angle] of end.entries()) {
            assert.ok(Math.abs(angle * v.velocity * 1e3) <= joints[i].maxSpeed + 1e-6);
            assert.ok(Math.abs(angle * v.acceleration * 1e6) <= joints[i].maxAcceleration + 1e-6);
        }
    }
});

test('R10 MovL switches Z0 overlap by the spread of projected limits, including interior knots', () => {
    const plan = (values, options) => planPlaybackLinear(model, 100, 0, 2500, robot.cartesianMotion, options,
        values.map(q => [0,0,q,0,0,0]));
    const free = plan([5, 6]), steady = plan([10, 10.9]), varying = plan([10, 11.1, 10]);
    assert.ok(transitionMilliseconds(free, steady) > 0);
    assert.equal(transitionMilliseconds(steady, varying), 0);
    assert.equal(transitionMilliseconds(varying, free), 0);
    assert.equal(plan([5, 6], {rapidMove: {cp: true}}), null);
    const long = planPlaybackLinear(model, 1000, 0, 2500, robot.cartesianMotion, {},
        [[0,0,200,0,0,0], [0,0,100,0,0,0]]);
    assert.ok(long.peakVelocity <= 1 + 1e-8);
});
