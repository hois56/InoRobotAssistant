// SPC25 FreePlan, zero boundary rates. Internal units are rad and ms.
// A half trajectory is integrated forward from either endpoint. Its last
// segment can be cut back at any time to meet a speed or distance bound.
const rest = { s: 0, v: 0, a: 0 };
const end = path => path.length ? sample(path.at(-1)) : rest;

function sample({ s, v, a, j, dt }, t = dt) {
    return { s: s + v*t + a*t*t/2 + j*t*t*t/6, v: v + a*t + j*t*t/2, a: a + j*t };
}

function append(path, start, j, dt) {
    if (dt <= 1e-9) return start;
    const segment = { ...start, j, dt };
    path.push(segment);
    return sample(segment);
}

function timeAt(segment, residual) {
    // Monotonic part of a cubic. Use a bracket even for near-zero jerk.
    let lo = 0, hi = segment.dt;
    for (let i = 0; i < 40; i++) {
        const t = (lo + hi) / 2;
        if (residual(sample(segment, t)) > 0) hi = t;
        else lo = t;
    }
    return (lo + hi) / 2;
}

// Speed and distance after reducing positive acceleration to zero at -jerk.
const crestVelocity = (p, jerk) => p.v + p.a*p.a/(2*jerk);
const crestDistance = (p, jerk) => p.s + p.a/jerk * (p.v + p.a*p.a/(3*jerk));

function finishRamp(path, jerk, velocity, distance = Infinity) {
    const result = [];
    for (const segment of path) {
        const p = sample(segment);
        if (crestVelocity(p, jerk) > velocity + 1e-14 || crestDistance(p, jerk) > distance + 1e-12) {
            const dt = timeAt(segment, x => Math.max(
                crestVelocity(x, jerk) - velocity, crestDistance(x, jerk) - distance
            ));
            append(result, segment, segment.j, dt);
            break;
        }
        result.push(segment);
    }
    const p = end(result);
    append(result, p, -jerk, p.a / jerk);
    return result;
}

// FreeAccToS_Jerk. The ramp towards a requested acceleration respects the
// configured minimum time. The return to zero uses the adaptive jerk.
function advance(path, target, velocity, acceleration, jerk, minRamp) {
    let result = path.slice();
    let p = end(result);
    if (p.v < velocity - 1e-12 && Math.abs(acceleration - p.a) > 1e-14) {
        const dt = Math.max(Math.abs(acceleration - p.a) / jerk, minRamp);
        p = append(result, p, (acceleration - p.a) / dt, dt);
    }
    if (p.a > 1e-12 && p.v < velocity && p.s < target) {
        p = append(result, p, 0, (velocity - p.v) / p.a);
    }
    if (p.v >= velocity - 1e-12 && p.a > 1e-12) {
        result = finishRamp(result, jerk, velocity);
        p = end(result);
    }
    if (p.s > target + 1e-11) {
        while (result.length && result.at(-1).s >= target) result.pop();
        const segment = result.pop();
        if (segment) append(result, segment, segment.j, timeAt(segment, x => x.s - target));
    } else if (p.s < target - 1e-11 && Math.abs(p.a) < 1e-12 && p.v > 1e-12) {
        append(result, p, 0, (target - p.s) / p.v);
    }
    return result;
}

// AdaptJerkCalcAccNew. Test the first ramp at full torque, then refine
// against the acceleration actually reachable within half of the stroke.
function adaptiveJerk(side, length, velocity, ratio, minRamp) {
    const { transitionTime, acceleration, localJerk } = side;
    function trial(a) {
        const jerk = a / transitionTime;
        const path = advance([], length/2, velocity, a, jerk, minRamp);
        const ramp = finishRamp(path, jerk, velocity, length/2);
        return { ramp, peak: Math.max(...ramp.map(segment => sample(segment).a)) };
    }
    let lo = acceleration * .1, hi = acceleration, a;
    for (let i = 0; i < 10; i++) {
        a = (lo + hi) / 2;
        let { ramp, peak } = trial(a);
        if (!ramp.length) return acceleration * localJerk;
        if (ratio(sample(ramp[0])) > 1) {
            hi = a;
            continue;
        }
        lo = a;
        if (peak >= a - 1e-16) continue;
        for (let refine = 0; refine < 5 && a - peak >= a * .1; refine++) {
            a = peak;
            ({ ramp, peak } = trial(a));
        }
        return Math.max(peak / transitionTime, Math.fround(end(ramp).v / velocity) * acceleration * localJerk * .2);
    }
    return a / transitionTime;
}

// FifoBrakeToTqLim: back up in 10 ms steps until a braking segment is
// feasible, then keep only the portion needed to return below the limit.
function backoff(path, side, target) {
    const { jerk, ratio, level } = side;
    const result = path.slice();
    for (let i = 0; i < 200 && result.length; i++) {
        let dt = 10;
        while (result.length && result.at(-1).dt <= dt) dt -= result.pop().dt;
        if (!result.length) break;
        const segment = result.pop();
        const start = append(result, segment, segment.j, segment.dt - dt);
        const brake = { ...start, j: -jerk, dt: start.a / jerk };
        if (!(brake.dt > 0) || Math.abs(segment.j + jerk) < 1e-13 || ratio(sample(brake, brake.dt/2)) > level) continue;
        if (sample(brake).s > target) brake.dt = timeAt(brake, x => x.s - target);
        if (ratio(sample(brake, brake.dt/2)) > level) continue;
        const stride = Math.max(10, brake.dt/5);
        for (let t = stride; t <= brake.dt; t += stride) {
            if (ratio(sample(brake, t)) < level) {
                brake.dt = t;
                break;
            }
        }
        return [...result, brake];
    }
    return null;
}

// GetTqCheckPoint checks a segment boundary only after 5 ms of motion.
function checkpoint(path, index) {
    let time = 0;
    while (index < path.length - 1 && (time += path[index].dt) < 5) index++;
    return Math.min(index, path.length - 1);
}

function extend(side, target, velocity, minRamp) {
    const { path, jerk, ratio, nextAcceleration } = side;
    const candidate = advance(path, target, velocity, nextAcceleration, jerk, minRamp);
    let index = Math.min(path.length, candidate.length);
    while (index && candidate[index-1].s >= end(path).s - 1e-10) index--;
    for (; index < candidate.length; index++) {
        const check = checkpoint(candidate, index);
        const segment = candidate[check];
        if (ratio(sample(segment)) <= side.level) {
            index = check;
            continue;
        }
        // FreeStepAccAdapt brackets the admissible acceleration at the
        // last successful checkpoint, retaining the previous prefix.
        const prefix = candidate.slice(0, index);
        const start = end(prefix);
        let high = sample(candidate[index]).a, low = high * .01;
        if (start.a > jerk) {
            const g = side.gravity(start.s);
            if (g > side.level - .3) side.level = g < .3 ? .6 : g < .5 ? .8 : 1;
            const cruising = Math.abs(segment.j) < 1e-15 && Math.abs(segment.a) >= nextAcceleration - jerk;
            const hold = advance(prefix, target, velocity, start.a, jerk, minRamp)[index];
            if (!cruising && hold && ratio(sample(hold)) < side.level) {
                low = start.a;
            } else {
                const slow = advance(prefix, target, velocity, 0, jerk, minRamp)[index];
                if (!slow || ratio(sample(slow, slow.dt/2)) >= side.level) {
                    return { path: backoff(prefix, side, target), limited: true, braking: true };
                }
                low = sample(slow).a;
            }
        }
        // FreePlanTqLevelSet switches to 5 passes and 0.05 accuracy when
        // the requested torque level exceeds 0.5.
        const accuracy = side.level > .5 ? .05 : .1;
        const passes = side.level > .5 ? 5 : 4;
        let previous = 0;
        for (let pass = 0; pass <= passes; pass++) {
            const a = pass === passes ? low : (high + low) / 2;
            const trial = advance(prefix, target, velocity, a, jerk, minRamp);
            const i = checkpoint(trial, index);
            if (i < 0) return null;
            const usage = ratio(sample(trial[i]));
            if (pass === passes || Math.abs(side.level - usage) < accuracy
                || (Math.abs(usage - previous) < accuracy/2 && usage < 1)) {
                return { path: trial.slice(0, i+1), limited: true };
            }
            if (usage <= side.level) low = a;
            else high = a;
            previous = usage;
        }
    }
    return { path: candidate, limited: false };
}

// BiaTrajctConnect searches the common peak speed in both directions.
// A remaining distance becomes a constant-speed segment of the profile.
function connect(sides, length, velocity, canCruise) {
    const threshold = sides[0].jerk * 1e-5;
    const ramps = sides.map(side => {
        // BiaTrajctConnect removes provisional constant-speed tails before
        // finding the common peak. The final cruise uses the remaining length.
        const path = side.path.slice();
        while (path.length > 1) {
            const last = path.at(-1);
            if (Math.abs(last.a) >= threshold || Math.abs(sample(last).v - last.v) >= threshold) break;
            path.pop();
        }
        return finishRamp(path, side.jerk, velocity, length);
    });
    let peak = Math.min(...ramps.map(path => end(path).v));
    const join = v => ramps.map((path, i) => finishRamp(path, sides[i].jerk, v));
    let [left, right] = join(peak);
    if (end(left).s + end(right).s > length) {
        let lo = 0, hi = peak;
        for (let pass = 0; pass < 7; pass++) {
            const v = (lo + hi) / 2;
            const [a, b] = join(v);
            if (end(a).s + end(b).s <= length) lo = v;
            else hi = v;
        }
        peak = lo;
        [left, right] = join(peak);
    }
    if (!(peak > 0)) return null;
    const gap = length - end(left).s - end(right).s;
    if (gap > 1e-10) {
        const limit = sides[0].level + (sides[0].level > .5 ? .05 : .1);
        let v = peak;
        for (let pass = 0; pass < 10 && !canCruise(end(left).s, length - end(right).s, v, limit); pass++) v *= .9;
        // FreeTrajcModify preserves each segment's distance while changing
        // its duration, velocity, acceleration and jerk consistently.
        if (v < peak) {
            const scale = v / peak;
            const rescale = path => {
                const out = [];
                for (const p of path) append(out, end(out), p.j * scale**3, p.dt / scale);
                return out;
            };
            left = rescale(left);
            right = rescale(right);
        }
        append(left, end(left), 0, gap / v);
    }
    for (const p of right.reverse()) append(left, end(left), p.j, p.dt);
    return left;
}

/** Plan a regular, high-power PTP stroke with no entry or exit velocity.
 * Inputs are endpoint constraints, local speed fraction and torque functions.
 * A null result lets the caller retain the existing fixed-envelope planner
 * for paths that need a different native planning or recovery branch.
 */
export function planFreeStroke({ length, velocity, speed, minRamp, boundaries, torque, gravity }) {
    const sides = boundaries.map((input, i) => {
        const ratio = p => torque(i ? length - p.s : p.s, p.v, i ? -p.a : p.a);
        const jerk = adaptiveJerk({ ...input, acceleration: input.acceleration / speed },
            length, velocity / speed, ratio, minRamp) * speed / input.jerkLevel;
        return { ...input, ratio, jerk, path: [], crest: 0, nextAcceleration: input.acceleration,
            gravity: s => gravity(i ? length - s : s) };
    });
    if (!sides.every(side => Number.isFinite(side.jerk) && side.jerk > 0)) return null;
    let staticRatio = 0;
    for (let i = 1; i < 10; i++) staticRatio = Math.max(staticRatio, gravity(i * length / 10));
    for (const side of sides) side.level = Math.min(.8, side.torqueLevel + staticRatio);

    function canCruise(start, stop, speed, limit) {
        const checks = (stop - start) / speed <= 100 ? 5 : 10;
        for (let i = 1; i < checks; i++) {
            if (torque(start + (stop - start) * i / checks, speed, 0) > limit) return false;
        }
        return true;
    }
    let hi = velocity / speed, lo = hi * .1, permitted = hi;
    for (let i = 0; i < 10; i++) {
        permitted = i ? (lo + hi) / 2 : hi;
        if (canCruise(0, length, permitted, sides[0].level)) {
            if (i === 0) break;
            lo = permitted;
        } else hi = permitted;
    }
    const initial = advance([], length, velocity, sides[0].acceleration, sides[0].jerk, minRamp);
    const cap = Math.min(end(initial).v, permitted);
    if (!(cap > 0)) return null;
    const step = Math.min(Math.max(length/10, cap), length/2);
    let remaining = length;
    const [forward, reverse] = sides;
    for (let i = 0; i < 1000 && remaining > 1e-5 && !(forward.done && reverse.done); i++) {
        // Grow the side with lower attainable speed after braking.
        const tie = Math.abs(forward.crest - reverse.crest) < sides[1].jerk * 1e-5;
        const first = tie ? end(forward.path).a >= end(reverse.path).a : forward.crest <= reverse.crest;
        const side = (first && !forward.done) || reverse.done ? forward : reverse;
        const start = end(side.path);
        const result = extend(side, start.s + Math.min(remaining, step), cap, minRamp);
        if (!result?.path?.length || result.path.length > 190) return null;
        side.path = result.path;
        const p = end(side.path);
        side.done = (!result.braking && p.s <= start.s + 1e-10) || (Math.abs(p.v - cap) < 1e-10 && Math.abs(p.a) < 1e-10);
        side.nextAcceleration = result.limited
            ? Math.min(side.acceleration, Math.max(side.acceleration * .1, p.a * 1.3))
            : side.acceleration;
        side.crest = crestVelocity(p, side.jerk);
        remaining = length - end(forward.path).s - end(reverse.path).s;
    }
    const path = connect(sides, length, cap, canCruise);
    if (!path?.length || !(Math.abs(end(path).s - length) < 1e-8)) return null;
    let duration = 0;
    const segments = path.map(segment => {
        const startTime = duration;
        duration += segment.dt;
        return Object.freeze({ startTime, duration: segment.dt, jerk: segment.j, startPosition: segment.s,
            startVelocity: segment.v, startAcceleration: segment.a });
    });
    function evaluate(time) {
        if (time >= duration) return { position: length, velocity: 0, acceleration: 0 };
        const i = segments.findIndex(segment => time < segment.startTime + segment.duration);
        if (i < 0) throw new TypeError('Invalid trajectory time');
        const p = sample(path[i], Math.max(0, time - segments[i].startTime));
        return { position: p.s, velocity: p.v, acceleration: p.a };
    }
    return { duration, segments: Object.freeze(segments), evaluate, distance: length };
}
