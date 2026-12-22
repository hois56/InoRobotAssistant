import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { RAPID_MODEL_CATALOG as catalog, RAPID_MODEL_VARIANTS as variants } from '../../2_3DSimulation/rapid-model-data.mjs';
import { SPC25_TORQUE_LIMITS } from '../../2_3DSimulation/spc25-motion-data.mjs';
import { createRapidMoveState } from '../../2_3DSimulation/motion-program-core.mjs';
import { motionPolicy, projectMotionSource, planAdaptiveJoint, planPlaybackJoint,
    planPlaybackLinear, spc25StrokeTiming } from '../../2_3DSimulation/spc25-motion.mjs';

const robots = JSON.parse(fs.readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)));
const program = id => ({text: 'ProgramInfo\r\n    RobotName = "' + id + '"\r\nEndProgramInfo\r\nStart;\r\nEnd;'});
const options = {toolLoad: {mass: 1, cog: [0,0,30], inertia: [.01,.01,.01]}};
const start = [1,0,0,0,-90,0], target = [14,3,-3,0,-90,0];
const profiles = new Set();

test('SPC25 dispatches an overlap only at a profile tick and preserves the remaining tail', () => {
    const timing = spc25StrokeTiming(118.25, 25, true);
    assert.equal(timing.durationMs, 94);
    assert.equal(timing.overlapMs, 24.25);
    assert.equal(timing.durationMs + timing.overlapMs, 118.25);
    assert.deepEqual(spc25StrokeTiming(118, 24, true), {durationMs: 94, overlapMs: 24});
    assert.deepEqual(spc25StrokeTiming(118, 1, true), {durationMs: 118, overlapMs: 0});
    assert.deepEqual(spc25StrokeTiming(118.25, 25, false), {durationMs: 122, overlapMs: 0});
});

test('completion is checked once at the end of a nonempty queue, including a single stroke', () => {
    const ms = (values) => values.reduce((sum, value, i) =>
        sum + spc25StrokeTiming(value, 0, i + 1 < values.length).durationMs, 0);
    assert.equal(ms([0]), 0);
    assert.equal(ms([100]), 102);
    assert.equal(ms([100, 100, 100]), 302);
    assert.equal(ms([100.01, 100.01, 100.01]), 308);
    assert.equal(ms([100.000001]), 102);
    // Nominal post-overlap motion times from the R10-140 short MovJ path.
    assert.equal(ms([142.14461, 225.78623, 142.14397, 323.57273]), 840);
});

test('each SPC25 source selects its own PTP solver, axis limits and Cartesian profile', () => {
    let checked = 0;
    for (const [folder, row] of Object.entries(catalog)) {
        const robot = robots.find(r => r.folder === folder);
        const joints = robot.jointSpeeds.map((maxSpeed,i) => ({
            maxSpeed, maxAcceleration: robot.jointAccelerations[i], maxDeceleration: robot.jointDecelerations[i]
        }));
        for (const id of row.variantIds) {
            const model = variants[id], policy = motionPolicy(model);
            assert.equal(projectMotionSource({programs: [program(id)]}, folder), id);
            assert.equal(motionPolicy(model, {ptp: false}).joint, 'playback');
            assert.equal(motionPolicy(model, {cp: true}).linear, false);
            const six = model.robotType === 'six-axis';
            const adaptive = six && model.optimizationConfigKeyRaw === 1;
            assert.equal(policy.joint, adaptive ? 'adaptive' : six ? 'playback' : 'native', id);
            assert.equal(Boolean(SPC25_TORQUE_LIMITS[id]), adaptive);
            const q0 = six ? start : [-40,85,-45,-45];
            const q1 = six ? target : [-22,73,-75,-51];
            const ordinary = planPlaybackJoint(model, q0, q1, 100, joints, {rapidMove: {ptp: false}});
            assert.ok(ordinary.duration > 0 && Number.isFinite(ordinary.duration), id);
            const linear = planPlaybackLinear(model, 100, 5, 900, robot.cartesianMotion, {},
                [q1.map((v,i) => v - q0[i])]);
            assert.ok(linear.duration > 0 && Math.abs(linear.evaluate(linear.duration).position - 100) < 1e-6, id);
            const plan = planAdaptiveJoint(model, q0, q1, 100, options);
            if (adaptive) {
                assert.equal(plan.model.modelName, id);
                assert.ok(!profiles.has(plan), 'cross-model cache hit for ' + id);
                profiles.add(plan);
                assert.ok(plan.duration > 0 && Number.isFinite(plan.duration), id);
                assert.equal(planAdaptiveJoint(model, q0, q1, 100, {...options, rapidMove: {ptp: false}}), null);
            } else {
                assert.equal(plan, null);
            }
            if (!six || !adaptive) {
                const state = createRapidMoveState(q0, q1, joints, 100, {
                    ...options, modelFolder: folder, sourceModel: id, robotType: row.robotType, enabled: true
                });
                assert.equal(state.dynamics.sourceModel, id);
                assert.ok(Number.isFinite(state.durationSeconds) && state.durationSeconds > 0);
            }
            checked++;
        }
    }
    assert.equal(checked, Object.keys(variants).length);
    assert.equal(profiles.size, Object.keys(SPC25_TORQUE_LIMITS).length);
});

test('source resolution rejects unrelated, missing and ambiguous program variants', () => {
    const folder = 'IR-R50-250', [a,b] = catalog[folder].variantIds;
    const other = catalog['IR-R7H-90'].defaultVariantId;
    assert.equal(projectMotionSource({programs: [program(other)]}, folder), undefined);
    assert.equal(projectMotionSource({programs: [program(a),program(b)]}, folder), undefined);
    assert.equal(projectMotionSource({programs: [program(a),program(a)]}, folder), a);
    assert.equal(projectMotionSource({projectInfo: {RobotName: b}, programs: [program(a)]}, folder), b);
    assert.equal(projectMotionSource({programs: [{text: 'RobotName = "' + a + '"'}]}, folder), undefined);
    assert.equal(motionPolicy({modelName: 'unmapped'}), null);
    assert.equal(motionPolicy(null), null);
});


test('SetAcc accepts the full 1..120% range; ordinary joint and Cartesian strokes distinguish 1,10,20%', () => {
    const folder = 'IR-R7H-90', model = variants[catalog[folder].defaultVariantId], row = robots.find(r => r.folder === folder);
    const joints = row.jointSpeeds.map((maxSpeed,i)=>({maxSpeed,maxAcceleration:row.jointAccelerations[i],maxDeceleration:row.jointDecelerations[i]}));
    for (const profile of [
        opts=>planPlaybackJoint(model, start, target, 100, joints, opts),
        opts=>planPlaybackLinear(model,100,0,900,row.cartesianMotion,opts,[target.map((x,i)=>x-start[i])])
    ]) {
        const at=p=>profile({rapidMove:{ptp:false},acceleration:p,deceleration:p}).duration;
        const [one,ten,twenty,full,boost]=[1,10,20,100,120].map(at);
        assert.ok(one>ten && ten>twenty && twenty>full && full>=boost, JSON.stringify({one,ten,twenty,full,boost}));
    }
});
