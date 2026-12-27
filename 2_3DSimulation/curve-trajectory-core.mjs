import { engine, numbers } from './wasm/engine.mjs';
import { orderConnectedCurves } from './curve-trajectory-selection.mjs?v=20261227';

export function curveLength(points) {
    return points.reduce((sum, point, i) => sum + (i ? Math.hypot(...points[i-1].map((value, axis) => value-point[axis])) : 0), 0);
}

export function generateCurveTrajectory(curves, {
    step = 10, tolerance = 0.1, mode = 'uniform', joinTolerance = 0.1,
    reverse = false, startOffset = 0, endOffset = 0, maxPoints = 2000, fitArcs = false
} = {}) {
    if (!Array.isArray(curves) || !curves.length) throw new Error('모서리 또는 곡선을 선택하세요.');
    if (![step, tolerance, joinTolerance, startOffset, endOffset].every(Number.isFinite)
        || step <= 0 || tolerance <= 0 || joinTolerance < 0 || startOffset < 0 || endOffset < 0
        || !['uniform', 'chord'].includes(mode) || !Number.isInteger(maxPoints) || maxPoints < 2) {
        throw new Error('궤적 설정값을 확인하세요.');
    }
    for (const curve of curves) {
        const points = curve.points || [];
        if (points.length < 2) throw new Error('길이가 있는 모서리 또는 곡선을 선택하세요.');
        for (const p of points) {
            if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new Error('곡선 좌표가 올바르지 않습니다.');
        }
    }
    const values = [];
    for (const curve of orderConnectedCurves(curves, joinTolerance)) {
        const circular = curve.circular || (fitArcs && curve.mesh);
        values.push(curve.points.length, (curve.closed ? 1 : 0) | (circular ? 2 : 0) | (curve.mesh ? 4 : 0));
        for (const p of curve.points) values.push(p[0], p[1], p[2]);
    }
    numbers(values.length).set(values);
    const count = engine.curve_trajectory(step, tolerance, mode === 'chord', joinTolerance,
        reverse, startOffset, endOffset, Math.min(maxPoints, 0x7fffffff));
    if (count < 0) throw new Error(['', '길이가 있는 모서리 또는 곡선을 선택하세요.',
        '연결되지 않은 곡선입니다. 연결 순서대로 선택하세요.', '시작·끝 오프셋이 곡선 길이보다 큽니다.',
        '궤적 포인트가 너무 많습니다. 간격 또는 허용 오차를 늘리세요.'][-count]);
    const result = numbers(2 + count * 4);
    const points = Array.from({ length: count }, (_, i) => Array.from(result.subarray(2+i*3, 5+i*3)));
    return { points, length: result[0], sourceLength: result[1], arcIds: Array.from(result.subarray(2 + count * 3)) };
}

// A MOVC consumes two consecutive intervals of the same fitted or analytic arc.
// Keep every sample as a target, including the last interval of an odd-sized arc.
export function buildCurveProgram(records, arcIds, { tool, wobj }) {
    const lines = ['Start;'];
    const args = `V[10],Z[0],Tool[${tool}],Wobj[${wobj}];`;
    const p = i => `P[${records[i].index}]`;
    let arcs = 0;
    for (let i = 0; i < records.length; i++) {
        if (i > 0 && i+1 < records.length && arcIds[i] && arcIds[i] === arcIds[i+1]
            && distinctArc(records[i-1], records[i], records[i+1])) {
            lines.push(`MovC ${p(i-1)},${p(i)},${p(i+1)},${args}`);
            arcs++;
            i++;
        } else {
            lines.push(`MovL ${p(i)},${args}`);
        }
    }
    lines.push('End;', '');
    return { text: lines.join('\r\n'), arcs, lines: records.length - 2 * arcs };
}

function distinctArc(a, b, c) {
    // Reject nearly collinear triples at the six-decimal P.pts precision.
    const u = b.values.slice(0,3).map((v,i) => v-a.values[i]);
    const v = c.values.slice(0,3).map((v,i) => v-a.values[i]);
    const area = Math.hypot(u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]);
    return area > 1e-5 * Math.hypot(...v);
}
