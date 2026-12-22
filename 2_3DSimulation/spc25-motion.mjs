import { assembleNativeDynamicsModel, createNativeDynamicsKernel, nativeNaturalPeriod }
    from './native-dynamics-kernel.mjs?v=20261102-models-2';
import { getRobotRapidMoveJerkTiming, jointsToNativeRadians } from './robot-rapid-dynamics.mjs?v=20261218-setacc-1';
import { nativeSixTcpPositionMm } from './robot-rapid-kinematics.mjs?v=20261102-models-2';
import { getS7RampParameters } from './s7-native-ramp.mjs?v=20261102-s7-ramp-1';
import { planFirmwareSCurve } from './firmware-scurve.mjs?v=20261102-scurve160-1';
import { planFreeStroke } from './spc25-free-plan.mjs?v=20261214-r7h-cycle-1';

import { RAPID_MODEL_CATALOG, RAPID_MODEL_VARIANTS } from './rapid-model-data.mjs?v=20261214-int-1';
import { SPC25_TORQUE_LIMITS } from './spc25-motion-data.mjs?v=20261214-common-1';

// SPC25 Standard/Controller stECATCfg.ComCyc (microseconds) is passed
// through RobotDSPCycleTimeInit to SetCycleTime, which sets gPrfTickDb in ms.
const profileTickMs = 2000 / 1000;
const finishToleranceMs = 1e-5; // PrgSegFinishCheck, zero exit speed

/** ProgRunRt checks the preceding sample, switches segments, then calls
 * MotionExecute. A queued successor can use that same scan. Only a drained
 * queue waits for the scan that observes completion of the last sample.
 * Keep the continuous profile intact and pass the actual tail to its successor. */
export function spc25StrokeTiming(durationMs, requestedOverlapMs, hasNext) {
    if (durationMs === 0) return {durationMs: 0, overlapMs: 0};
    const blend = hasNext && requestedOverlapMs > 1;
    const thresholdMs = durationMs - (blend ? requestedOverlapMs : finishToleranceMs);
    const sampleTicks = Math.max(1, Math.ceil(thresholdMs / profileTickMs));
    const handoffMs = sampleTicks * profileTickMs;
    return {
        durationMs: hasNext ? handoffMs : (sampleTicks + 1) * profileTickMs,
        overlapMs: blend ? Math.max(0, durationMs - handoffMs) : 0
    };
}

// A project may explicitly select a controller variant. An unrelated or
// ambiguous header must never supply another arm's limits or geometry.
export function projectMotionSource(project, folder) {
    const catalog = RAPID_MODEL_CATALOG[folder];
    if (!catalog) return;
    const explicit = project?.projectInfo?.RobotName;
    if (catalog.variantIds.includes(explicit)) return explicit;
    const ids = new Set();
    for (const program of project?.programs ?? []) {
        const header = /^\s*ProgramInfo\b([\s\S]*?)^\s*EndProgramInfo\b/im.exec(program.text)?.[1];
        const id = /^\s*RobotName\s*=\s*"([^"]+)"/im.exec(header)?.[1];
        if (catalog.variantIds.includes(id)) ids.add(id);
    }
    if (ids.size === 1) return [...ids][0];
}

// stBest.key chooses the normal PTP mode. Explicit RapidMove switches
// take precedence. The screw axis uses the native SCARA scalar planner.
export function motionPolicy(model, rapidMove = {}) {
    if (!model || !Object.hasOwn(RAPID_MODEL_VARIANTS, model.modelName)) return null;
    const adaptive = model.optimizationConfigKeyRaw === 1;
    const six = model.robotType === 'six-axis';
    const rapid = rapidMove?.ptp ?? adaptive;
    return {
        joint: !rapid ? 'playback' : six && adaptive ? 'adaptive' : 'native',
        projectAxisRates: six && !adaptive,
        linear: rapidMove?.cp !== true
    };
}

const rad = Math.PI / 180;
const cache = new Map();

function axisLimits(link, i, {peakNm, maxNm, drivePermille}) {
    const f = Math.fround;
    const rated = link.ratio * f(link.ratedTrq);
    const permille = f(1000 / f(rated));
    const peak = Math.trunc(f(permille * peakNm[i]));
    const max = Math.min(3000, Math.trunc(f(permille * f(Math.min(.9 * maxNm[i], 1.4 * peakNm[i])))));
    const plan = Math.min(Math.max(500, peak), Math.trunc(.9 * max));
    const torque = ratio => f(link.ratio * link.ratedTrq * f(ratio * .001));
    return { joint: torque(plan), motor: torque(Math.min(2600, drivePermille[i])),
        rated, lowVelocity: 3000 * 2 * Math.PI / (60 * link.ratio) };
}

function dynamics(model, body) {
    const kernel = createNativeDynamicsKernel(body);
    const protection = SPC25_TORQUE_LIMITS[model.modelName];
    const limits = model.links.map((link, i) => axisLimits(link, i, protection));
    const stiffness = model.links.map(link => link.stiffness);
    function torque(q, velocity, acceleration, checkMotorCurve = true) {
        const { rigidBodyMassMatrix, coriolis, gravityTorqueNm } = kernel.evaluate(q);
        const c = coriolis(velocity);
        let usage = 0;
        for (let i = 0; i < 6; i++) {
            const link = model.links[i], axis = limits[i], v = velocity[i];
            const joint = gravityTorqueNm[i] + c[i] + rigidBodyMassMatrix[i].reduce(
                (sum, mass, k) => sum + mass * acceleration[k], 0);
            const motor = joint + body.reflectedMotorInertia[i] * acceleration[i]
                + link.viscousFric * v + link.coulombFric * Math.sign(v);
            usage = Math.max(usage, Math.abs(joint / axis.joint), Math.abs(motor / axis.motor));
            if (checkMotorCurve && Math.abs(v) > axis.lowVelocity) {
                // SetMotrLim connects 3x rated at 3000 rpm to 1.5x at 6000 rpm.
                const limit = axis.rated * (3 - 1.5 * (Math.abs(v) / axis.lowVelocity - 1));
                usage = Math.max(usage, limit > 0 ? Math.abs(motor) / limit : Infinity);
            }
        }
        return usage;
    }
    return { torque,
        gravity: q => Math.max(...kernel.evaluate(q).gravityTorqueNm.map((g,i) => Math.abs(g / limits[i].joint))),
        period: q => nativeNaturalPeriod(kernel.evaluate(q).rigidBodyMassMatrix, stiffness) };
}

function accelerationScales(speed, options) {
    // The 20% minimum is for speed-derived defaults, not an explicit Acc/Dec (1..120%).
    const scale = (value, fallback) => Number(value) > 0 ? Math.min(1.2, Math.max(.01, Number(value)/100)) : fallback;
    const start = scale(options.accelerationPercent ?? options.acceleration, Math.min(1.2, Math.max(.2, speed)));
    return [start, scale(options.decelerationPercent ?? options.deceleration, start)];
}

function addJerkTimes(profile, minRamp, stopRamp) {
    const segmentTime = list => {
        let time = 0;
        for (const segment of list) {
            if (segment.jerk <= 1.1754943508222875e-38) break;
            time += segment.duration;
        }
        return time;
    };
    const firstJerkMs = segmentTime(profile.segments);
    const lastJerkMs = segmentTime([...profile.segments].reverse());
    return Object.freeze({ ...profile, firstJerkMs, lastJerkMs,
        startJerkMs: Math.min(Math.fround(minRamp), firstJerkMs),
        endJerkMs: Math.min(Math.fround(stopRamp), lastJerkMs) });
}

/** Torque-constrained FreePlanAdapt for six-axis Body records. */
export function planAdaptiveJoint(model, start, target, percent, options = {}) {
    if (motionPolicy(model, options.rapidMove)?.joint !== 'adaptive' || !SPC25_TORQUE_LIMITS[model.modelName]) return null;
    const speed = Math.min(1, Math.max(.01, Number(percent || 100) / 100));
    const scales = accelerationScales(speed, options);
    const startRampPercent = options.jerkPercent || model.ramp.statementPercent;
    const stopRampPercent = options.stopJerkPercent || startRampPercent;
    const key = JSON.stringify([model.modelName, start, target, speed, scales, startRampPercent, stopRampPercent, options.toolLoad,
        options.gripLoad, options.armLoads, options.zeroLoadFallback, options.gripTranslationMm, options.toolTranslationMm],
        (_, value) => {
            if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Motion/load inputs must be finite');
            return value;
        });
    if (cache.has(key)) return cache.get(key);
    const q0 = jointsToNativeRadians(start, model), q1 = jointsToNativeRadians(target, model);
    const delta = q1.map((angle, i) => angle - q0[i]);
    const length = Math.hypot(...delta);
    if (length <= 1e-12) return null;
    const direction = delta.map(x => x / length);
    const cap = rates => Math.min(...direction.map((x,i) => Math.abs(x) > 1e-5 ? rates[i] * rad / Math.abs(x) : Infinity));
    const velocity = cap(model.velocityDegPerSec) * speed / 1e3;
    const acceleration = cap(model.accelerationDegPerSec2) / 1e6;
    // IsDyncPlanEnable leaves sub-step strokes to the scalar planner.
    if (length < acceleration * scales[0]) return null;
    const body = assembleNativeDynamicsModel(model, options);
    const dynamicsAt = dynamics(model, body);
    const position = s => q0.map((x,i) => x + direction[i] * s);
    const boundaries = [q0,q1].map((q,i) => {
        const timing = getRobotRapidMoveJerkTiming({
            naturalPeriodSeconds: dynamicsAt.period(q),
            armLengthMm: Math.hypot(...nativeSixTcpPositionMm(q, model.kinematicStructure, options.toolTranslationMm ?? [0,0,0])),
            payloadMassKg: body.actualToolGripMassKg, mechanicalParameters: model.mechanical,
            startTimeMs: model.ramp.startMs, stopTimeMs: model.ramp.stopMs, startRampPercent, stopRampPercent
        });
        const ramp = i ? timing.stop : timing.start;
        const scale = scales[i];
        return { acceleration: acceleration * scale, torqueLevel: Math.max(.3, scale > 1 ? .6 + 2*(scale - 1) : .6*scale),
            jerkLevel: ramp.sharedJerkLevel, localJerk: ramp.localJerkRatioPerMillisecond,
            transitionTime: ramp.transitionTimeMilliseconds, rampTime: Math.fround(ramp.rampTimeMilliseconds) };
    });
    const path = planFreeStroke({ length, velocity, speed, minRamp: boundaries[0].rampTime, boundaries,
        gravity: s => dynamicsAt.gravity(position(s)),
        torque: (s,v,a) => dynamicsAt.torque(position(s), direction.map(x => x*v*1e3), direction.map(x => x*a*1e6)) });
    if (!path) return null;
    const profile = addJerkTimes({ ...path, kind: 'joint', model, torque: dynamicsAt.torque,
        direction: Object.freeze(direction), origin: Object.freeze(q0), zeroLoadFallback: body.zeroLoadFallback,
        estimatedMovingPayloadKg: body.payloadMassKg,
        startTorque: boundaries[0].torqueLevel, endTorque: boundaries[1].torqueLevel,
        maxSpeed: velocity, maxAcc: boundaries[0].acceleration, maxDec: boundaries[1].acceleration
    }, boundaries[0].rampTime, boundaries[1].rampTime);
    if (cache.size >= 64) cache.delete(cache.keys().next().value);
    cache.set(key, profile);
    return profile;
}

function playbackCurve(model, options, kind, units, distance, vMax, aMax, dMax) {
    const start = getS7RampParameters(options.jerkPercent || options.accelerationRamp?.[0] || model.ramp.statementPercent, model.ramp.startMs);
    const stop = getS7RampParameters(options.stopJerkPercent || options.accelerationRamp?.[1] || start.commandPercent, model.ramp.stopMs);
    const path = planFirmwareSCurve({ distance, vMax, aMax, dMax,
        jAccel: aMax * start.localJerkRatioPerMillisecond, jDecel: dMax * stop.localJerkRatioPerMillisecond });
    return addJerkTimes({ ...path, distance, kind, units, playback: true }, start.rampTimeMilliseconds, stop.rampTimeMilliseconds);
}

// Ordinary PTP uses stPlayback velocity, acceleration and braking.
// All axes share one normalized progress parameter, with independent
// limiting axes for velocity, acceleration and braking.
export function planPlaybackJoint(model, start, target, percent, joints, options = {}) {
    if (motionPolicy(model, options.rapidMove)?.joint !== 'playback') return null;
    const delta = target.map((q, i) => Math.abs(q - start[i]));
    if (!delta.some(d => d > 1e-7)) return null;
    const cap = key => Math.min(...delta.map((d,i) => d > 1e-7 ? joints[i][key] / d : Infinity));
    const speed = Math.min(1, Math.max(.01, Number(percent || 100) / 100));
    const [acc, dec] = accelerationScales(speed, options);
    const profile = playbackCurve(model, options, 'joint', 'fraction, ms', 1, cap('maxSpeed') * speed / 1e3,
        cap('maxAcceleration') * acc / 1e6, cap('maxDeceleration') * dec / 1e6);
    return withJointDirection(profile, model, start, target);
}

export function withJointDirection(profile, model, start, target) {
    const delta = jointsToNativeRadians(target.map((v,i) => v - start[i]), model);
    const length = Math.hypot(...delta);
    return Object.freeze({ ...profile, direction: delta.map(v => v / length) });
}

/** Ordinary MovL uses the configured Cartesian S-curve. Translation and
 * rotation follow a single progress variable, including pure reorientation. */
export function planPlaybackLinear(model, mm, degrees, mmPerSecond, limits, options = {}, jointSlopes) {
    const policy = motionPolicy(model, options.rapidMove);
    if (!policy?.linear) return null;
    if (policy.projectAxisRates && !jointSlopes?.length) return null;
    const distance = mm > 1e-8 ? mm : degrees;
    if (!(distance > 1e-8)) return null;
    const speed = Math.min(1, mmPerSecond / limits.maxSpeed);
    const constrain = (linear, angular) => distance * Math.min(
        mm > 1e-8 ? linear / mm : Infinity, degrees > 1e-8 ? angular / degrees : Infinity);
    const [acc, dec] = accelerationScales(speed, options);
    const vMax = constrain(limits.maxSpeed, limits.maxRotationSpeed) * speed / 1e3;
    const aMax = constrain(limits.maxAcceleration, limits.maxRotationAcceleration) * acc / 1e6;
    const dMax = constrain(limits.stopDeceleration, limits.rotationStopDeceleration) * dec / 1e6;
    // JointMotionParaUpdata sets jVelLimitCP to the smaller of the
    // playback speed and the hard axis speed divided by 1.1. JacbiLimit
    // projects this onto the path at each knot (deg/progress -> units/ms).
    let minLimit = vMax, maxLimit = 0;
    if (policy.projectAxisRates) {
        const axisLimits = model.velocityDegPerSec.map((v,i) => Math.min(v, model.jointMaxVelocityLimitRaw[i] / 1.1));
        for (const slopes of jointSlopes) {
            let limit = vMax;
            for (let i = 0; i < slopes.length; i++) {
                if (Math.abs(slopes[i]) > 1e-8) {
                    limit = Math.min(limit, distance * axisLimits[i] / Math.abs(slopes[i]) / 1e3);
                }
            }
            minLimit = Math.min(minLimit, limit);
            maxLimit = Math.max(maxLimit, limit);
        }
    }
    // IsUseAdaptPlan (SPC25 0xf7ac4) switches at a 10% spread of
    // the local velocity limits. Adaptive queues expose zero end jerks
    // to GetBgJerkTime/GetEndJerkTime. Use the tightest sampled rate as
    // a conservative envelope for the scalar trajectory within the move.
    const adaptive = minLimit < vMax && (maxLimit - minLimit) / minLimit >= .1;
    const profile = playbackCurve(model, options, 'linear', mm > 1e-8 ? 'mm, ms' : 'deg, ms', distance,
        minLimit, aMax, dMax);
    return Object.freeze({ ...profile, translationMm: mm,
        ...(adaptive ? { startJerkMs: 0, endJerkMs: 0, firstJerkMs: 0, lastJerkMs: 0 } : {}) });
}


// TimeOverlapTransSingleCheck tests superimposed trajectories at pairs of
// knots. The second pass is used only when the first knot fails.
function jointTransition(a, b, window, retry = false) {
    const count = retry ? 3 : Math.min(20, Math.max(3, Math.floor(window / 4) + 1));
    const previous = Array.from({length: count}, (_,i) => a.evaluate(a.duration - (i+1)*window/count));
    const next = Array.from({length: count}, (_,i) => b.evaluate((i+1)*window/count));
    const model = a.model;
    const level = Math.max(a.endTorque, b.startTorque);
    const limit = Math.min(1.1, (level + (level > .5 ? .02 : .1)) * 1.15);
    let last = 0;
    for (let n = 1; n < count; n = n + 2 === count ? count - 1 : n + 2) {
        for (let i = 0; i < n; i++) {
            const left = previous[n - i - 1], right = next[i];
            const combine = key => a.direction.map((d,k) => d * left[key] + b.direction[k] * right[key]);
            const q = combine('position').map((x,k) => x + a.origin[k]);
            const v = combine('velocity').map(x => x * 1e3);
            const acc = combine('acceleration').map(x => x * 1e6);
            const outside = q.some((value,k) => value <= model.jointNegativeLimitRaw[k] * rad
                || value >= model.jointPositiveLimitRaw[k] * rad || Math.abs(v[k]) > model.velocityDegPerSec[k] * rad + 1e-5);
            if (outside || a.torque(q, v, acc, false) > limit) {
                if (last) return (last + 1) * window / count;
                return retry ? 0 : jointTransition(a, b, window / count, true);
            }
        }
        last = n;
    }
    return window;
}

// libTransfor-a.so CaclExp maps the CP token (0x3e) to zone 201.
// MoveJonitHandle / MoveLHandle pass TransDistCalc the half-path flag.
// The 600 mm limit is on translation, including when orientation also changes.
function zoneDistance(profile) {
    const mm = profile.translationMm ?? (profile.units === 'mm, ms' ? profile.distance : 0);
    return profile.distance * (mm > 1200 ? 600 / mm : .5);
}

// VelPlanTimeGet on a monotone scalar move. Resolve the time within the
// original profile. Rounding to controller ticks belongs only at handoff.
function timeAtPosition(profile, position) {
    let lo = 0, hi = profile.duration;
    for (let i = 0; i < 56; i++) {
        const mid = (lo + hi) / 2;
        if (profile.evaluate(mid).position < position) lo = mid;
        else hi = mid;
    }
    return (lo + hi) / 2;
}

// STypeTrajcMaxAccTime / MaxDecTime and FreePlanMaxAccTime / MaxDecTime.
// If the zone ends inside a ramp, use its inverse position. Otherwise
// the ramp can be stretched into the cruise, up to the opposite ramp.
function rampWindow(profile, start, distance) {
    const { segments, duration } = profile;
    const peak = Math.max(...segments.map(s => s.startVelocity));
    const first = segments.findIndex(s => s.startVelocity === peak);
    const last = segments.findLastIndex(s => s.startVelocity === peak);
    const up = segments[first], down = segments[last];
    const ramp = start ? up.startTime : duration - down.startTime;
    const length = start ? up.startPosition : profile.distance - down.startPosition;
    const limit = start ? down.startPosition : profile.distance - up.startPosition;
    let max;
    if (distance <= length || length <= 0) {
        max = start ? timeAtPosition(profile, distance)
            : duration - timeAtPosition(profile, profile.distance - distance);
    } else {
        // Leave the opposite ramp intact even when it has already been extended.
        const usable = distance > limit ? Math.max(length, limit - 1e-10) : distance;
        max = ramp * usable / length;
    }
    return { start, first, last, ramp, peak, length, max };
}

// STypeTrajcExtendAcc/Dec and FreePlanExtendAcc/Dec keep peak speed.
// Scaling time by k and jerk by 1/k² scales a ramp's distance by k.
// Remove exactly that extra distance from the cruise. Never modify a
// cached stroke, since the next command can differ on another queue.
function extendRamp(profile, side, window) {
    const { start, first, last, ramp, peak, length } = side;
    if (!(ramp > 0 && window > ramp && peak > 0) || first === last) return profile;
    const factor = window / ramp;
    // Both STypeTrajcExtend and FreePlanExtend skip a near-unity stretch.
    if (factor < 1.00001) return profile;
    const cruise = profile.segments[last].startTime - profile.segments[first].startTime;
    const remaining = Math.max(0, cruise - (factor - 1) * length / peak);
    let duration = 0, position = 0, velocity = 0, acceleration = 0;
    const segments = [];
    function sample(s, t) {
        return {
            position: s.startPosition + t * (s.startVelocity + t * (s.startAcceleration / 2 + t * s.jerk / 6)),
            velocity: s.startVelocity + t * (s.startAcceleration + t * s.jerk / 2),
            acceleration: s.startAcceleration + t * s.jerk
        };
    }
    for (const [i, original] of profile.segments.entries()) {
        const scale = (start ? i < first : i >= last) ? factor : 1;
        const dt = i >= first && i < last ? (i === first ? remaining : 0) : original.duration * scale;
        const segment = { ...original, startTime: duration, duration: dt, startPosition: position,
            startVelocity: velocity, startAcceleration: acceleration, jerk: original.jerk / (scale * scale) };
        segments.push(segment);
        ({ position, velocity, acceleration } = sample(segment, dt));
        duration += dt;
    }
    function evaluate(t) {
        if (t >= duration) return {position: profile.distance, velocity: 0, acceleration: 0};
        const s = segments.findLast(s => s.startTime <= t) ?? segments[0];
        return sample(s, Math.max(0, t - s.startTime));
    }
    return { ...profile, segments, duration, evaluate, stageDurations: segments.map(s => s.duration),
        firstJerkMs: (profile.firstJerkMs ?? profile.startJerkMs) * (start ? factor : 1),
        lastJerkMs: (profile.lastJerkMs ?? profile.endJerkMs) * (start ? 1 : factor) };
}

const transitions = new WeakMap();

function checkOverlap(a, b, window) {
    if (!(window > 0)) return 0;
    if (!a.torque || !b.torque) return window;
    if (!transitions.has(a)) transitions.set(a, new WeakMap());
    const entries = transitions.get(a);
    const saved = entries.get(b);
    if (saved?.window === window) return saved.overlap;
    const overlap = jointTransition(a, b, window);
    entries.set(b, { window, overlap });
    return overlap;
}

/** CmdTransTimeCalc for two adjacent, compatible single-segment moves.
 * Both returned profiles are part of the result, including on the next scan.
 * Load, frame, tool, wait and stepping barriers belong to the queue. */
export function planSpc25Transition(a, b, zone = '0', elapsedMs = 0) {
    const none = { previous: a, next: b, overlap: 0 };
    if (!a || !b || a.kind !== b.kind || !['joint', 'linear'].includes(a.kind)) return none;
    const jerk = Math.min(a.endJerkMs, b.startJerkMs);
    if (zone !== 'CP') {
        if (a.kind === 'joint' && Boolean(a.playback) !== Boolean(b.playback)) return none;
        return { ...none, overlap: checkOverlap(a, b, jerk) };
    }
    // PermitEndTransSi reserves 20 ms after the current interpolator position
    // if planning the successor of a move that is already running.
    const available = elapsedMs > 0 ? Math.max(0, a.duration - elapsedMs - 20) : a.duration;
    const left = Math.min(zoneDistance(a), a.distance - a.evaluate(a.duration - available).position);
    const right = zoneDistance(b);
    const dot = a.direction && b.direction
        ? a.direction.reduce((v,x,i) => v + x * b.direction[i], 0) : 1;
    let window;
    if (Math.abs(dot) < .001) {
        // TransTimeCalc bypasses extension for perpendicular path vectors.
        window = Math.min(a.duration - timeAtPosition(a, a.distance - left), timeAtPosition(b, right));
    } else {
        const dec = rampWindow(a, false, left), acc = rampWindow(b, true, right);
        window = Math.max(0, Math.min(dec.max, acc.max, available, 10000));
        a = extendRamp(a, dec, window);
        b = extendRamp(b, acc, window);
    }
    // In normal accuracy mode CmdTransTimeCalc enforces at least the actual
    // end/start jerk interval before TimeOverlapTransCheck.
    const minimum = Math.min(a.lastJerkMs ?? a.endJerkMs, b.firstJerkMs ?? b.startJerkMs);
    const requested = Math.max(minimum, Math.min(window, a.duration, b.duration));
    return { previous: a, next: b, overlap: checkOverlap(a, b, requested) };
}

export function transitionMilliseconds(a, b, zone = '0') {
    return planSpc25Transition(a, b, zone).overlap;
}
