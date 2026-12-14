import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { planFirmwareSCurve } from '../../2_3DSimulation/firmware-scurve.mjs';
import { cloneMotionProgram, isProgramSpeedValid, normalizeProgramZone } from '../../2_3DSimulation/motion-program-core.mjs';
import { RAPID_MODEL_DATA as data } from '../../2_3DSimulation/rapid-model-data.mjs';
import { planPlaybackJoint, planPlaybackLinear, planSpc25Transition, spc25StrokeTiming, transitionMilliseconds } from '../../2_3DSimulation/spc25-motion.mjs';

const model = data.variants[data.models['IR-R35-185'].defaultVariantId];
const robot = JSON.parse(fs.readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)))
    .find(row => row.folder === 'IR-R35-185');
const joints = robot.jointSpeeds.map((maxSpeed, i) => ({maxSpeed,
    maxAcceleration:robot.jointAccelerations[i], maxDeceleration:robot.jointDecelerations[i]}));
const limits = robot.cartesianMotion;
const joint = speed => planPlaybackJoint(model, [0,0,0,0,0,0], [80,0,0,0,0,0], speed, joints);
const line = speed => planPlaybackLinear(model, 600, 0, speed, limits, {}, [[0,0,0,0,0,0]]);
function timing(a,b,zone) {
    const pair = planSpc25Transition(a,b,zone);
    return { ...pair, ...spc25StrokeTiming(pair.previous.duration, pair.overlap, true) };
}

// SPC25 MC_ArticulatedArm_A and MC_Scara_A, one trajectory unit per command.
// Inputs are stage lengths in ms. JerkTimeMix uses a 40 ms local ramp limit.
function referenceStroke(stages, distance = 1, direction = [1,0]) {
    const [up,acc,,cruise,down,dec] = stages;
    const vMax = 2 * distance / (stages.reduce((x,y) => x+y) + cruise);
    const aMax = vMax / (up+acc), dMax = vMax / (down+dec);
    const curve = planFirmwareSCurve({ distance, vMax, aMax, dMax, jAccel:aMax/up, jDecel:dMax/down });
    return { ...curve, distance, direction, kind: distance === 1 ? 'joint' : 'linear', playback:true,
        units: distance === 1 ? 'fraction, ms' : 'mm, ms',
        startJerkMs:Math.min(40,up), endJerkMs:Math.min(40,down) };
}
const long = [50,50,50,400,50,50,50], short = [35,20,35,180,35,20,35];
test('SPC25 uses different CP windows for aligned and perpendicular directions', () => {
    const a = referenceStroke(long);
    assert.equal(transitionMilliseconds(a, a, '0'), 40);
    assert.ok(Math.abs(transitionMilliseconds(a, a, 'CP') - 550) < 1e-7);
    assert.ok(Math.abs(transitionMilliseconds(a, referenceStroke(long,1,[0,1]), 'CP') - 350) < 1e-7);
});

// Direct ARM results from TransDistCalc, JerkTimeMix, TransTimeCalc and VelPlanPosGet.
// Sample 40% of each retimed stroke as well as its duration, before scan rounding.
test('SPC25 preserves positions through CP retiming, including the 600 mm line limit', () => {
    const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-6, a + ' vs ' + b);
    const cases = [
        [long,long,1,550,900,900,.5181773102930127,.1854637281910009],
        [long,short,1,270,760,450,.4163636363636364,.1926406926406926],
        [long,long,2400,275,762.5,762.5,1003.6363636363635,730.9090909090905],
        [[20,60,20,20,50,150,50],long,1,222.13957754372095,370,736.0697887718605,.5006878632478633,.33337841224887965]
    ];
    for (const [x,y,d,w,t1,t2,p1,p2] of cases) {
        const a = referenceStroke(x,d), b = referenceStroke(y,d);
        const pair = planSpc25Transition(a,b,'CP');
        near(pair.overlap,w);
        for (const [stroke,t,p] of [[pair.previous,t1,p1],[pair.next,t2,p2]]) {
            near(stroke.duration,t);
            near(stroke.evaluate(t*.4).position,p);
            near(stroke.evaluate(t-1e-6).position,d);
        }
        near(transitionMilliseconds(a,b,'0'),y === short ? 35 : 40);
        near(a.duration,x.reduce((s,v) => s+v));
        near(b.duration,y.reduce((s,v) => s+v));
    }
    const a = referenceStroke(long);
    const second = planSpc25Transition(a,a,'CP').next;
    const third = planSpc25Transition(second,a,'CP');
    near(third.previous.duration,1099.999999945);
    near(third.overlap,549.99999989);
});

test('Zone belongs to the move and survives cloning without changing legacy programs', () => {
    const step = {id:'a', pointIndex:1, motion:'MOVJ', speed:50, joints:[0],
        tcp:{position:[0,0,0],quaternion:[0,0,0,1]}};
    const copy = cloneMotionProgram({steps:[step,{...step,id:'b',zone:'CP'}]});
    assert.equal(copy.steps[0].zone, '0');
    assert.equal(copy.steps[1].zone, 'CP');
    assert.throws(() => normalizeProgramZone('1'), /zone/);
    for (const type of ['MOVJ','MOVL']) {
        const max = type === 'MOVJ' ? 100 : limits.maxSpeed;
        for (const value of [0,-1,NaN,Infinity,max+1]) assert.equal(isProgramSpeedValid(type,value,limits.maxSpeed),false);
        for (const value of [1,max]) assert.equal(isProgramSpeedValid(type,value,limits.maxSpeed),true);
    }
});

for (const [name,plan,unit] of [['MOVJ',joint,100],['MOVL',line,2000]]) {
    test(name + ' CP keeps a continuous handoff and respects the commanded speed', () => {
        let previous = Infinity;
        for (const fraction of [.25,.5,1]) {
            const a = plan(unit * fraction), b = plan(unit * fraction);
            const stop = timing(a,b,'0'), cp = timing(a,b,'CP');
            assert.equal(stop.durationMs, timing(a,b).durationMs);
            assert.ok(cp.durationMs < stop.durationMs);
            assert.ok(cp.durationMs < previous);
            previous = cp.durationMs;
            // In the collinear case both contributions add in full. Check
            // physical velocity from the position at each 2 ms controller tick.
            const scale = name === 'MOVJ' ? 80 : 1;
            const commanded = (name === 'MOVJ' ? joints[0].maxSpeed : limits.maxSpeed) * fraction;
            for (const {durationMs, previous:a, next:b} of [stop,cp]) {
                let last = 0, peak = 0;
                for (let t = 2; t <= durationMs+b.duration+2; t += 2) {
                    const position = scale * (a.evaluate(Math.min(a.duration,t)).position
                        + b.evaluate(Math.min(b.duration,Math.max(0,t-durationMs))).position);
                    peak = Math.max(peak, Math.abs(position-last)*500);
                    last = position;
                }
                assert.ok(peak > 0 && peak <= commanded + 1e-6, name + ' peak ' + peak + ' > ' + commanded);
            }
            assert.equal(cp.durationMs % 2, 0);
            for (const next of [b,plan(unit / 3)]) {
                const blend = timing(a,next,'CP');
                assert.ok(blend.overlapMs > 0);
                for (let t = 0; t <= blend.overlapMs; t += .5) {
                    const speed = blend.previous.evaluate(blend.durationMs+t).velocity / a.peakVelocity
                        + blend.next.evaluate(t).velocity / next.peakVelocity;
                    assert.ok(speed > 0 && speed <= 1 + 1e-7, name + ' speed utilization ' + speed);
                }
            }
        }
        assert.equal(transitionMilliseconds(plan(unit),null,'CP'),0);
        assert.equal(transitionMilliseconds(joint(100),line(1000),'CP'),0);
    });
}
