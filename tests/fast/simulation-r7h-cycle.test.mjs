import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRapidMoveState, advanceRapidMoveState } from '../../2_3DSimulation/motion-program-core.mjs';
import { resolveRapidDynamicsModel } from '../../2_3DSimulation/robot-rapid-dynamics.mjs';
import { spc25StrokeTiming } from '../../2_3DSimulation/spc25-motion.mjs';
import { planR7hLinear, transitionMilliseconds } from '../../2_3DSimulation/r7h-motion.mjs';

const reference = JSON.parse(fs.readFileSync(new URL('../fixtures/simulation-r7h-cycle.json', import.meta.url)));
const options = { enabled: true, modelFolder: 'IR-R7H-90', toolLoad: reference.loads[6] };
const model = resolveRapidDynamicsModel(options).model;
const degrees = q => q.map(a => a * 180 / Math.PI);
const near = (a, b, tolerance) => assert.ok(Math.abs(a-b) <= tolerance, `${a} vs ${b}`);

function move(start, target, settings = {}) {
    return createRapidMoveState(degrees(start), degrees(target), [], 100, { ...options, ...settings });
}

// Independent SPC25 FreePlanAdapt samples for paths with short travel,
// asymmetric endpoint periods and active joint torque constraints.
const short = [
    [-.1062139415, -.0056600151, .0044536627, -.0001267803, -1.5707711386, -.1062091828],
    [-.0638607305, -.0016003042, .0004023173, -.0000736121, -1.5707885771, -.0638687468]
];
const reach = [
    [.0407885319, -.6526402005, .6966521635, .0000486275, -1.6159908381, .0407907178],
    [.0661204609, -.9110557681, .263616491, .000098578, -.9246526739, .0660610682],
    [-.148119534, .2817672354, -.6029858552, -.0001852164, -1.2507559771, -.148061143]
];

test('R7H-90 Rapid PTP uses the adaptive trajectory for position, speed and time', () => {
    for (const [a,b,ms] of [[...short,330.938627],[reach[0],reach[1],479.448987],[reach[1],reach[2],657.796447]]) {
        const state = move(a,b);
        const profile = state.motionProfile;
        assert.equal(profile.kind, 'joint');
        near(profile.duration, ms, .1);
        near(state.durationSeconds*1000, profile.duration, 1e-9);
        let previous = 0;
        for (let i = 0; i <= 100; i++) {
            const t = profile.duration*i/100;
            const sample = profile.evaluate(t);
            assert.ok(sample.position >= previous-1e-10 && sample.velocity >= -1e-10);
            assert.ok(Number.isFinite(sample.acceleration));
            previous = sample.position;
        }
        near(previous, Math.hypot(...a.map((v,i) => v-b[i])), 1e-9);
        advanceRapidMoveState(state, state.durationSeconds/3, degrees(a), degrees(b));
        near(state.progress, profile.evaluate(profile.duration/3).position / previous, 1e-9);
        advanceRapidMoveState(state, state.durationSeconds, degrees(a), degrees(b));
        assert.equal(state.completed, true);
        assert.equal(state.velocity, 0);
        assert.equal(state.acceleration, 0);
    }
});

test('SPC25 joins the two ramps before assigning the cruising part of the stroke', () => {
    // Last leg of the measured 4 kg cross path. The reverse search has
    // already reached the speed limit before both sides have met.
    const a = [.4098713243,-.3806557117,.4039496537,.0000307285,-1.5939101582,.0258997558];
    const b = [-.7714444326,-.0515915549,-.0349061045,-.000395381,-1.4854218263,-.3350790388];
    const profile = move(a,b,{toolLoad:reference.loads[4]}).motionProfile;
    near(profile.duration,442.096126,.01);
    const coast = profile.segments.filter(s => Math.abs(s.jerk)<1e-15 && Math.abs(s.startAcceleration)<1e-12);
    assert.equal(coast.length,1);
    near(coast[0].duration,6.580107,.01);
    near(coast[0].startVelocity,profile.maxSpeed,1e-10);
});

test('Z0 limits the joint transition against the combined load and both jerk times', () => {
    const a = move(reach[0],reach[1]).motionProfile;
    const b = move(reach[1],reach[2]).motionProfile;
    near(transitionMilliseconds(a,b), 87.5, .01);
    assert.equal(transitionMilliseconds(a,null), 0);
    const light = move(...short,{toolLoad: reference.loads[1]});
    assert.ok(light.durationSeconds < move(...short).durationSeconds);
    assert.equal(move(...short,{enabled:false}).enabled, false);
});

test('MovL uses both TCP and orientation limits and all measured SPC25 paths', () => {
    const limits = { maxSpeed:1500, maxAcceleration:6000, stopDeceleration:6000,
        maxRotationSpeed:720, maxRotationAcceleration:4500, rotationStopDeceleration:4500 };
    const plan = (mm, deg) => planR7hLinear(model, mm, deg, 1500, limits);
    const turn = plan(0,90);
    assert.equal(turn.kind, 'linear');
    near(turn.evaluate(turn.duration).position,90,1e-8);
    assert.ok(turn.duration > 90/720*1000);
    assert.ok(plan(1,90).duration > plan(1,0).duration);
    assert.equal(transitionMilliseconds(move(...short).motionProfile, turn), 0);
    for (const path of Object.values(reference.paths).filter(p => p.linearSeconds)) {
        const poses = path.poses.map(p => p.split(',').map(Number));
        const profiles = poses.map((p,i) => {
            const prev = poses[(i+3)%4];
            const delta = p.map((q,j) => q-prev[j]);
            // These reference lines only change yaw.
            assert.deepEqual(delta.slice(4), [0,0]);
            return plan(Math.hypot(...delta.slice(0,3)), Math.abs(delta[3]));
        });
        const seconds = profiles.reduce((sum, p, i) => {
            const next = profiles[i+1];
            const overlap = transitionMilliseconds(p, next);
            return sum + spc25StrokeTiming(p.duration, overlap, Boolean(next)).durationMs;
        }, 0) / 1000;
        for (const vc of Object.values(path.linearSeconds)) assert.ok(Math.abs(seconds/vc-1) < .05);
    }
});

// The OLP adapter hands the braking tail of a move to its successor. Test
// the actual sampler as well as the elapsed time, including an interior knot.
function strokeSampler() {
    const main = fs.readFileSync(new URL('../../2_3DSimulation/main.js', import.meta.url), 'utf8');
    const source = main.match(/^function sampleOlpStroke\([^]*?^\}/m)?.[0];
    assert.ok(source, 'OLP stroke sampler');
    return vm.runInNewContext('(' + source + ')');
}

test('R7H-90 hands off the joint path without a stop or a jump in its derivatives', () => {
    const sample = strokeSampler();
    const make = (a,b) => ({motion:'MOVJ', starts:degrees(a), targets:degrees(b), profile:move(a,b).motionProfile});
    const a = make(reach[0],reach[1]), b = make(reach[1],reach[2]);
    const requested = transitionMilliseconds(a.profile,b.profile);
    const {durationMs, overlapMs: overlap} = spc25StrokeTiming(a.profile.duration, requested, true);
    assert.equal(durationMs % 2, 0);
    assert.ok(overlap > 0 && overlap <= requested);
    const incoming = {stroke:a, overlap};
    const outgoing = sample(a,null,durationMs,1);
    const handoff = sample(b,incoming,0,1);
    assert.ok(Math.hypot(...handoff.rates.velocities)>1);
    assert.ok(handoff.angles.some((q,i) => Math.abs(q-b.starts[i])>.01));
    for (let i=0;i<6;i++) {
        near(handoff.angles[i],outgoing.angles[i],1e-8);
        near(handoff.rates.velocities[i],outgoing.rates.velocities[i],1e-6);
        near(handoff.rates.accelerations[i],outgoing.rates.accelerations[i],1e-5);
    }
    const h = .001;
    for (const t of [overlap/2, overlap]) {
        const before = sample(b,incoming,t-h,1), after = sample(b,incoming,t+h,1);
        const frame = sample(b,incoming,t,1);
        for (let i=0;i<6;i++) {
            near((after.angles[i]-before.angles[i])*500/h,frame.rates.velocities[i],.0001);
            near((after.rates.velocities[i]-before.rates.velocities[i])*500/h,frame.rates.accelerations[i],.02);
        }
    }
    const final = sample(b,incoming,b.profile.duration,1);
    final.angles.forEach((q,i)=>near(q,b.targets[i],1e-9));
    near(Math.hypot(...final.rates.velocities),0,1e-9);
});

test('R7H-90 MovL superposes TCP displacement and orientation through the Z0 corner', async () => {
    const sample = strokeSampler();
    const three = fs.readFileSync(new URL('../../3_ToolSelector/vendor/three/three.module.js', import.meta.url));
    const {Vector3,Quaternion} = await import('data:text/javascript;base64,' + three.toString('base64'));
    const pose = (x,y,axis,degrees) => ({position:new Vector3(x,y,0),
        quaternion:new Quaternion().setFromAxisAngle(new Vector3(...axis),degrees*Math.PI/180)});
    const limits = {maxSpeed:1500,maxAcceleration:6000,stopDeceleration:6000,
        maxRotationSpeed:720,maxRotationAcceleration:4500,rotationStopDeceleration:4500};
    const line = (startPose,targetPose) => ({motion:'MOVL', startPose,targetPose,
        profile:planR7hLinear(model,startPose.position.distanceTo(targetPose.position),
            startPose.quaternion.angleTo(targetPose.quaternion)*180/Math.PI,1500,limits)});
    const a = line(pose(0,0,[1,0,0],20),pose(100,0,[0,0,1],-25));
    const b = line(a.targetPose,pose(100,70,[0,1,0],35));
    const requested = transitionMilliseconds(a.profile,b.profile);
    const {durationMs, overlapMs: overlap} = spc25StrokeTiming(a.profile.duration, requested, true);
    const incoming = {stroke:a,overlap};
    const same = (p,q) => {
        near(p.position.distanceTo(q.position),0,1e-8);
        near(1-Math.abs(p.quaternion.dot(q.quaternion)),0,1e-9);
    };
    assert.ok(overlap>0);
    same(sample(a,null,durationMs,1).pose,sample(b,incoming,0,1).pose);
    const corner = sample(b,incoming,overlap/2,1).pose;
    assert.ok(corner.position.x<100 && corner.position.y>0);
    near(corner.quaternion.length(),1,1e-12);
    same(sample(b,incoming,overlap,1).pose,sample(b,null,overlap,1).pose);
    same(sample(b,incoming,b.profile.duration,1).pose,b.targetPose);
});
