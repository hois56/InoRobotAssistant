// R26C2 SPC4 PL130/180 Body: stJoint.dCoupMinLimit[2] and dCoupMaxLimit[2]
// bound J3 - J2, in addition to the independent travel limits of both drives.
const maxDifference = 70;

export function palletizerPoseAllowed(angles) {
    return Math.abs(angles[2] - angles[1]) <= maxDifference + 1e-7;
}

function coupledLimits(joint, other, jog = true) {
    // BASE Z can end beyond the joint-jog stop. Show the actual position and
    // allow a jog back out, without letting either joint fold any further.
    const current = jog ? joint.angle : other.angle;
    return {
        min: Math.max(joint.definition.min, Math.min(current, other.angle - maxDifference)),
        max: Math.min(joint.definition.max, Math.max(current, other.angle + maxDifference))
    };
}

// Studio PL180 reaches J2=-4.976, J3=-76.495 on the vertical line through
// (-30,-100). At fixed XY the elbow folds furthest at shoulder height.
// Limit this continuation to vertical lines that intersect the lower part
// of the 70-degree boundary before J3 reaches its negative travel stop.
function verticalEnvelope(elbow, arm, forearm) {
    const rad = Math.PI / 180;
    const span = (j2, j3) => forearm * Math.cos(j3 * rad) - arm * Math.sin(j2 * rad);
    const j3Min = elbow.definition.min;
    const minSpan = span(j3Min + maxDifference, j3Min);
    return (j2, j3) => j2 - j3 > maxDifference && j2 - j3 < 90
        && span(j2, j3) >= minSpan - 1e-7;
}

// PL130/180 have two parallelograms. The forearm is driven from the
// shoulder, so J3 is absolute and the flange carrier stays level.
export function attachPalletizer(THREE, joints, meshes) {
    const [base, shoulder, elbow, spindle] = joints;
    shoulder.coupledLimits = () => coupledLimits(shoulder, elbow);
    elbow.coupledLimits = () => coupledLimits(elbow, shoulder);
    const vector = a => new THREE.Vector3().fromArray(a);
    const origin = [0, 0, 0];
    const s = shoulder.definition.pivot;
    const e = elbow.definition.pivot;
    const wrist = [e[0] + 1350, 0, e[2]];
    elbow.inVerticalEnvelope = verticalEnvelope(elbow, e[2] - s[2], wrist[0] - e[0]);
    // Full poses, including undo and failed-jog rollback, arrive J2 first.
    // The old J3 is unrelated to the new pair.
    elbow.poseLimits = j3 => elbow.inVerticalEnvelope(shoulder.angle, j3)
        ? elbow.definition : coupledLimits(elbow, shoulder, false);
    function pivot(parent, at, from, mesh) {
        const group = new THREE.Group();
        group.position.copy(vector(at).sub(vector(from)));
        parent.add(group);
        if (mesh) {
            mesh.position.copy(vector(at).negate());
            group.add(mesh);
        }
        return group;
    }
    function reparent(joint, group, at) {
        group.add(joint.group);
        joint.basePosition.copy(vector(joint.definition.pivot).sub(vector(at)));
        joint.group.position.copy(joint.basePosition);
    }
    // Auxiliary rod endpoints measured in the Studio zero-pose meshes (mm).
    const lower = pivot(base.group, [0.86, 0, 803.5], origin, meshes.A1);
    const level = pivot(shoulder.group, e, s, meshes.A2);
    reparent(elbow, level, e);
    const upper = pivot(level, [662.25, 0, 2233.5], e, meshes.A3);
    const crank = pivot(base.group, s, origin, meshes.D1);
    const tie = pivot(crank, [-150, 0, 653.5], s, meshes.D2);
    const carrier = pivot(elbow.group, wrist, e, meshes.P4);
    reparent(spindle, carrier, wrist);
    return () => {
        const a = shoulder.angle * shoulder.axis.y * Math.PI / 180;
        const b = elbow.angle * elbow.axis.y * Math.PI / 180;
        level.rotation.y = -a;
        lower.rotation.y = a;
        upper.rotation.y = crank.rotation.y = b;
        tie.rotation.y = a - b;
        carrier.rotation.y = -b;
    };
}

export function palletizerInverse(joints, structure, position, rotation, equivalents, { baseJog, vertical } = {}) {
    const [offset, arm, forearm, nose, drop, height] = structure;
    if (Math.hypot(rotation.x, rotation.y) > 1e-6) return { reason: 'PL flange cannot tilt' };
    const radius = Math.hypot(position.x, position.y);
    const z = position.z + drop - height;
    const deg = 180 / Math.PI;
    let best = null, cost = Infinity;
    for (const sign of [1, -1]) {
        const x = sign * radius - offset - nose;
        const c = (x*x + z*z - arm*arm - forearm*forearm) / (2 * arm * forearm);
        if (Math.abs(c) > 1 + 1e-9) continue;
        const base = radius < 1e-8 ? joints[0].angle : Math.atan2(sign * position.y, sign * position.x) * deg;
        const angle = Math.acos(Math.max(-1, Math.min(1, c)));
        for (const delta of [-angle, angle]) {
            const a = Math.atan2(z, x) - Math.atan2(forearm * Math.sin(delta), arm + forearm * Math.cos(delta));
            const angles = [base, a * deg - 90, (a + delta) * deg, rotation.z * deg - base]
                .map((v, i) => equivalents(v, joints[i]).sort((u, w) =>
                    Math.abs(u - joints[i].angle) - Math.abs(w - joints[i].angle))[0]);
            if (!angles.every(Number.isFinite)) continue;
            if (!palletizerPoseAllowed(angles)) {
                if (!baseJog || !joints[2].inVerticalEnvelope(angles[1], angles[2])) continue;
                // A small BASE step can unfold the arm without clearing 70° in
                // one step. Compare actual joint angles regardless of J1 yaw.
                const currentFold = joints[1].angle - joints[2].angle;
                if (!vertical && angles[1] - angles[2] > currentFold + 1e-9) continue;
            }
            const score = angles.reduce((sum, v, i) => sum + (v - joints[i].angle) ** 2, 0);
            if (score < cost) { best = angles; cost = score; }
        }
    }
    return best ? { angles: best } : { reason: 'PL target outside joint limits' };
}
