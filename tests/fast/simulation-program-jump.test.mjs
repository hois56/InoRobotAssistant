import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as core from '../../2_3DSimulation/motion-program-core.mjs';
import { collectTeachingPoints } from '../../2_3DSimulation/teaching-point-core.mjs';

const jump = {lh:10, mh:-30, rh:20, pl:35};
const start = [0, 20, -120, 10], end = [60, -20, -150, 35];
const joints = start.map((_, i) => ({definition: i === 2
    ? {type:'prismatic', min:-200, max:0, maxSpeed:1500} : {type:'revolute', maxSpeed:400}}));
const step = {id:'j', motion:'JUMP', pointIndex:1, joints:end, jump, speed:40,
    tcp:{position:[0,0,-150], quaternion:[0,0,0,1]}};

test('Jump is a point command with percent speed and reversible height settings', () => {
    assert.ok(core.isMotionPointMotion('JUMP'));
    assert.equal(collectTeachingPoints('r',[step]).points[0]?.name,'P[1]');
    assert.equal(core.isProgramSpeedValid('JUMP',101), false);
    const [copy] = core.cloneMotionProgram({steps:[step]}).steps;
    assert.equal(copy.motion, 'JUMP');
    assert.deepEqual(copy.jump,jump);
    assert.notEqual(copy.jump,jump);
    const reverse = core.resolveMotionSegmentCommand([{motion:'MOVJ'},step],0,-1);
    assert.deepEqual(reverse, {motion:'JUMP',speed:40,jump:{lh:20,mh:-30,rh:10,pl:65}});
    for (const change of [{lh:-1},{rh:2001},{mh:-2001},{pl:81},{pl:20.1},{mh:null}]) {
        assert.throws(() => core.normalizeJump({...jump,...change}));
    }
});

test('SCARA Jump follows vertical ends, reaches base-frame MH at PL and respects J3 limits', () => {
    const plan = (speed, profile = jump) => core.planScaraJump(start,end,joints,-130,profile,speed);
    const path = plan(40);
    assert.ok(plan(10).duration > path.duration);
    assert.deepEqual(path.sample(0),start);
    assert.deepEqual(path.sample(1),end);
    const top = path.points.reduce((a,b) => a[2] > b[2] ? a : b);
    assert.deepEqual(top,[21,6,-20,18.75]);
    assert.deepEqual(path.points[1],[0,20,-110,10]);
    assert.deepEqual(path.points.at(-2),[60,-20,-130,35]);
    assert.throws(() => plan(40,{...jump,mh:5}), /J3/);
    assert.throws(() => plan(40,{...jump,lh:125}), /J3/);
});

test('Reverse Jump retraces all axes and a repeated target stays at rest', () => {
    const reverse = core.resolveMotionSegmentCommand([{motion:'MOVL'},step],0,-1);
    const forward = core.planScaraJump(start,end,joints,-120,jump,40);
    const back = core.planScaraJump(end,start,joints,-150,reverse.jump,40);
    for (let n = 0; n <= 100; n++) {
        const expected = forward.sample(n/100);
        back.sample(1-n/100).forEach((v,i) => assert.ok(Math.abs(expected[i]-v) < 1e-7));
    }
    assert.equal(core.planScaraJump(end,end,joints,-150,jump,40).duration,0);
    assert.throws(() => core.normalizeMotionProject({schemaVersion:1,robots:[{
        instanceId:'r1',robotType:'palletizer',jointCount:4,steps:[step]
    }]}), /SCARA/);
});

test('SCARA catalog Jump samples respect controller travel and speed at both PL limits', () => {
    const models = JSON.parse(readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)));
    const scara = models.filter(model => model.robotType === 'scara');
    assert.ok(scara.length);
    for (const model of scara) {
        const axes = model.jointSpeeds.map((maxSpeed,i) => {
            const [min,max] = i === 2
                ? model.j3ControllerLimits.map(angle => angle * model.structure[3] / 360)
                : model.limits[i];
            return {definition:{min,max,maxSpeed,
                maxAcceleration:model.jointAccelerations[i], maxDeceleration:model.jointDecelerations[i]}};
        });
        for (const pl of [20,50,80]) for (const speed of [1,35,100]) {
            const from = [0,15,-110,0], to = [50,-20,-100,10];
            const path = core.planScaraJump(from,to,axes,-110,{lh:15,mh:-30,rh:20,pl},speed);
            assert.ok(path.duration > 0 && Number.isFinite(path.duration), model.folder);
            const intervalSeconds = path.duration / 1000 / 500;
            let previous = from;
            for (let n = 1; n <= 500; n++) {
                const angles = path.sample(core.sCurveProgress(n / 500));
                angles.forEach((value,i) => {
                    const {min,max,maxSpeed} = axes[i].definition;
                    assert.ok(value >= min && value <= max, model.folder);
                    const rate = Math.abs(value - previous[i]) / intervalSeconds;
                    assert.ok(rate <= maxSpeed * speed / 100 + 1e-5, model.folder);
                });
                previous = angles;
            }
            assert.deepEqual(previous,to);
        }
    }
});
