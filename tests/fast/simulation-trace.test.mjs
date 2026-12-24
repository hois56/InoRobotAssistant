import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTraceMotionSignals, createTraceCsvBlob, parseTraceCsv, serializeTraceCsv } from '../../2_3DSimulation/trace-core.mjs';
import { TraceHistory, TraceSampler, buildSignalPath, pixelRuns, timeWindow } from '../../2_3DSimulation/trace-series.mjs';

test('Trace CSV는 빈 신호와 실제 0을 구별하고 재개 경계를 보존한다', () => {
    const csv = '\uFEFFtime,pos_x,di_0,break_before\r\n0,,0,\r\n0.004,10,1,\r\n0.008,0,,1';
    const { headers, points } = parseTraceCsv(csv);
    assert.deepEqual(headers, ['time', 'pos_x', 'di_0']);
    assert.deepEqual(points.map(point => point.values), [{ di_0: 0 }, { pos_x: 10, di_0: 1 }, { pos_x: 0 }]);
    assert.equal(points[2].break_before, 1);
    const saved = serializeTraceCsv(points, [{ key: 'pos_x' }, { key: 'di_0' }]);
    assert.deepEqual(parseTraceCsv(saved).points, points);
});

test('이전 CSV의 시간 재시작과 잘못된 행은 선을 잇지 않고 복구한다', () => {
    const { points } = parseTraceCsv('time,pos_x\n0,1\n0.004,2\n0,10\n0.004,11\nNaN,12\n0.008,15');
    assert.deepEqual(points.map(p => p.time), [0, .004, .008, .012, .016]);
    assert.deepEqual(points.map(p => !!p.break_before), [false, false, true, false, true]);
    assert.throws(() => parseTraceCsv('pos_x,di_0\n1,0'));
});

test('시뮬레이션은 아날로그만 보간하고 정지·재개와 긴 지연에서 선을 끊는다', () => {
    const history = new TraceHistory(30);
    const first = new TraceSampler(history, 4);
    const at = n => () => ({ 'r::pos_x': n, 'r::di_0': Number(n > 0) });
    first.sample(100, at(0));
    first.sample(116, at(16));
    assert.deepEqual(history.slice().map(p => p.values['r::pos_x']), [0, 4, 8, 12, 16]);
    assert.deepEqual(history.slice().map(p => p.values['r::di_0']), [0, 0, 0, 0, 1]);
    const second = new TraceSampler(history, 10);
    second.sample(999, at(42));
    assert.deepEqual(history.last, { time: .026, values: at(42)(), break_before: 1 });
    second.sample(2019, at(99));
    assert.equal(history.length, 7);
    assert.equal(history.last.break_before, 1);
});

test('최근 5초·전체·고정 구간과 순환 버퍼의 A/B 최솟값 및 최댓값을 분리한다', () => {
    assert.deepEqual(timeWindow('follow', 2, 10), { tMin: 5, tMax: 10 });
    assert.deepEqual(timeWindow('full', 2, 10), { tMin: 2, tMax: 10 });
    assert.deepEqual(timeWindow('manual', 2, 10, 3, 6), { tMin: 3, tMax: 6 });
    const history = new TraceHistory(512);
    const channels = [{ key: 'r::pos_x' }];
    for (let time = 0; time < 520; time++) {
        history.push({ time, values: { 'r::pos_x': 4 * time } });
        if (time === 511) assert.equal(history.bounds(channels)['r::pos_x'].min, 0);
    }
    assert.equal(history.at(0).time, 8);
    assert.equal(history.nearest(510.75).time, 511);
    assert.deepEqual(history.bounds(channels)['r::pos_x'], { min: 32, max: 2076 });
    assert.deepEqual(history.bounds(channels, history.timeIndex(511), history.timeIndex(513, true))['r::pos_x'], { min: 2044, max: 2052 });
});

test('축소해도 짧은 피크가 남고 측정 누락과 재개 경계 양쪽을 선으로 연결하지 않는다', () => {
    const points = [0, 1, 100, -20, 0, NaN, 1, 2, 3].map((v, i) =>
        ({ time: i, values: { x: v }, break_before: i === 8 }));
    const xs = points.map(p => p.time / 10);
    const path = [];
    buildSignalPath({ moveTo: (x,y) => path.push(['M',y]), lineTo: (x,y) => path.push(['L',y]) },
        points, xs, 'x', v => v, pixelRuns(points, xs, 1));
    assert.deepEqual(path.filter(([cmd]) => cmd === 'M').map(([,v]) => v), [0, 1, 3]);
    assert.deepEqual(path.slice(0, 4), [['M', 0], ['L', 100], ['L', -20], ['L', 0]]);
});

test('회전·직동 외부축의 속도와 위치는 단위별로 구분하고 긴 지연을 속도로 계산하지 않는다', () => {
    const cache = {}, initial = {}, next = {}, paused = {};
    addTraceMotionSignals(cache, initial, 0, [5], [0, 0, 0], [179]);
    assert.equal(initial.tcp_speed, undefined);
    addTraceMotionSignals(cache, next, .01, [3], [3, 4, 0], [-179]);
    assert.equal(next.joint_speed_j1, 200);
    assert.equal(next.tcp_speed, 500);
    assert.equal(next.external_pos_e1, 181);
    assert.equal(next.external_current_e1, -179);
    assert.equal(next.external_speed_e1, 200);
    assert.equal(next.external_linear_speed_e1, 35800);
    const [row] = parseTraceCsv(serializeTraceCsv([{ time: .01, values: next }], [
        { key: 'external_speed_e1', dataKey: 'external_linear_speed_e1', exportKey: 'external_speed_e1 [mm/s]' }
    ])).points;
    assert.deepEqual(row.values, { 'external_speed_e1 [mm/s]': 35800 });
    addTraceMotionSignals(cache, paused, 1, [10], [8, 4, 0], [42]);
    assert.equal(paused.joint_speed_j1, undefined);
    assert.equal(paused.tcp_speed, undefined);
});

test('CSV 다운로드 청크의 양쪽 끝에서 시간과 빈 신호, 다시 시작한 지점을 보존한다', async () => {
    const points = Array.from({ length: 2049 }, (_, index) => ({
        time: index / 1000,
        values: index % 2 ? {} : { 'arm,1::pos_z': -index - 1 },
        ...(index === 1024 && { break_before: 1 })
    }));
    const columns = [{ key: 'arm,1::pos_z' }];
    const blob = createTraceCsvBlob(points, columns);
    assert.equal(blob.type, 'text/csv;charset=utf-8');
    const text = await blob.text();
    assert.equal(text, serializeTraceCsv(points, columns));
    assert.deepEqual(parseTraceCsv(text).points, points);
});

test('마우스 위치에서 수집 공백과 데이터 범위 밖을 제외하고 A/B는 실제 시각에 맞춘다', () => {
    const history = new TraceHistory(4, [{ time: 2 }, { time: 3 }, { time: 4, break_before: 1 }, { time: 5 }]);
    assert.equal(history.nearest(1, true), null);
    assert.equal(history.nearest(3.8, true), null);
    assert.equal(history.nearest(3.8).time, 4);
    assert.equal(history.nearest(4, true).time, 4);
    assert.equal(history.nearest(4.6, true).time, 5);
    assert.equal(history.nearest(6, true), null);
});

test('수집 주기를 바꾸면 과거 구간을 채우거나 잘못된 피크를 만들지 않고 현재 시점부터 적용한다', () => {
    const history = new TraceHistory(200);
    const sampler = new TraceSampler(history, 100);
    sampler.sample(1000, () => ({ pos_x: 0 }));
    sampler.sample(1150, () => ({ pos_x: 15 }));
    const before = history.slice();
    sampler.intervalMs = 4;
    sampler.sample(1166, () => ({ pos_x: 31 }));
    assert.deepEqual(history.slice(0, before.length), before);
    assert.deepEqual(history.slice().map(p => p.time), [0, .1, .166]);
    sampler.sample(1182, () => ({ pos_x: 35 }));
    assert.deepEqual(history.slice(2).map(p => p.values.pos_x), [31, 32, 33, 34, 35]);
    sampler.sample(2000, () => ({ pos_x: 0 }));
    assert.equal(history.last.time, 1);
    assert.equal(history.last.break_before, 1);
});
