import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import '../../shared/site-engine.js';
import '../../3_ToolSelector/wrist-load.js';

const { models, profiles, evaluate, envelope, radialLimit, blockLoad } = globalThis.ToolWrist;
const robot = name => models.find(model => model.name === name);
const point = { M: 8, Cx: 0, Cy: 0, Cz: 0, Ixx: 0, Iyy: 0, Izz: 0 };
const page = new URL('../../3_ToolSelector/index.html', import.meta.url);

// Approximate (mass, a-intercept, b-intercept) read from the manufacturer figures,
// in kg and mm. Drawing tolerances below apply only to this visual cross-check.
const readings = {
    R4: [[1, 377, 259], [2, 246, 183], [4, 153, 125]],
    R4H: [[1, 377, 259], [2, 246, 183], [4, 153, 125]],
    R7H: [[3, 326, 224], [5, 235, 173], [7, 168, 137]],
    'R10-110': [[5, 266, 200], [8, 157, 125], [10, 110, 100]],
    'R10-140': [[5, 247, 200], [8, 173, 125], [10, 117, 100]],
    R10H: [[5, 268, 203], [8, 159, 125], [10, 112, 103]],
    R11: [[5, 266, 200], [8, 181, 138], [11, 110, 100]],
    R15H: [[5, 339, 245], [8, 250, 153], [12, 140, 102], [15, 94, 82]],
    R16: [[5, 271, 246], [10, 132, 122], [16, 36, 77]],
    R20H: [[5, 362, 283], [10, 230, 200], [15, 152, 136], [20, 93, 102]],
    R25: [[10, 347, 305], [15, 217, 205], [25, 81, 122]]
};

test('11개 다관절 모델의 원문과 도표가 있고 35개 기준선의 양 끝이 매뉴얼 눈금에 대응한다', () => {
    assert.deepEqual(Object.keys(profiles).sort(), Object.keys(readings).sort());
    assert.deepEqual(models.filter(m => m.type !== 'scara').map(m => m.name).sort(), Object.keys(readings).sort());
    for (const [name, samples] of Object.entries(readings)) {
        const info = profiles[name];
        assert.ok(existsSync(new URL(info.pdf, page)), info.pdf);
        assert.ok(existsSync(new URL(info.image, page)), info.image);
        assert.deepEqual(info.masses, samples.map(([m]) => m));
        for (const [m, a, b] of samples) {
            const line = envelope(robot(name), m);
            // Figures 1-10 and 1-11 share the same drawing despite a 5 mm offset difference.
            assert.ok(Math.abs(line.end - a) <= (name === 'R4H' ? 5 : 2), name + ' a @ ' + m);
            assert.ok(Math.abs(radialLimit(line, 0) - b) <= (name === 'R10H' ? 4 : 2), name + ' b @ ' + m);
        }
    }
});

test('플랜지 투영도 11개가 각 모델의 J5 거리와 일치하는 손목 부품을 사용한다', () => {
    const catalog = new URL('../../2_3DSimulation/models/models.json', import.meta.url);
    const data = JSON.parse(readFileSync(catalog, 'utf8'));
    for (const [name, profile] of Object.entries(profiles)) {
        assert.ok(existsSync(new URL(profile.flange, page)), name);
        const model = data.find(m => m.folder === profile.folder);
        assert.equal(model.robotType, 'six-axis');
        assert.equal(model.structure[4], robot(name).j5);
        for (const link of ['P4', 'P5', 'P6']) assert.ok(existsSync(new URL(profile.folder + '/' + link + '.stl', catalog)));
    }
});

test('손목 부하 곡선이 양 끝과 꺾임을 포함해 선정식과 일치한다', () => {
    for (const [name, profile] of Object.entries(profiles)) {
        for (const m of [...profile.masses, profile.masses[0] / 2]) {
            const curve = envelope(robot(name), m);
            const points = ToolWrist.contour(curve);
            assert.deepEqual(points[0], [0, radialLimit(curve, 0)]);
            assert.deepEqual(points.at(-1), [curve.end, 0]);
            let previous = -1;
            for (const [a, b] of points) {
                assert.ok(a > previous && Math.abs(radialLimit(curve, a) - b) < 1e-7, name);
                previous = a;
            }
        }
    }
    assert.deepEqual(ToolWrist.contour(envelope(robot('R25'), 5, 1000)), []);
});

test('질점 기준 곡선의 안팎은 반올림 전 토크와 관성 판정에 일치한다', () => {
    for (const [name, profile] of Object.entries(profiles)) {
        const r = robot(name);
        for (const M of [...profile.masses, r.load * 0.74]) {
            const line = envelope(r, M);
            for (const fraction of [0, 0.5, 0.95]) {
                const Cz = line.end * fraction;
                const top = radialLimit(line, Cz);
                for (const delta of [-0.001, 0.001]) {
                    const b = top + delta;
                    const { rows, chart } = evaluate(r, r.j5, { ...point, M, Cx: -b * 0.6, Cy: b * 0.8, Cz });
                    assert.equal(chart.outside, delta > 0, name);
                    assert.equal(InoSite.loadVerdicts(rows).worst === 2, chart.outside, name);
                }
            }
            assert.equal(radialLimit(line, line.end), 0);
            assert.equal(radialLimit(line, line.end + 0.001), null);
        }
    }
});

test('무게중심이 곡선 안이어도 툴 자체 관성은 한도를 넘을 수 있다', () => {
    const r = robot('R10-140');
    const { rows, chart } = evaluate(r, r.j5, { ...point, Cz: 150, Ixx: 0.12, Iyy: 0.04, Izz: 0.1 });
    assert.equal(chart.outside, false);
    assert.ok(Math.abs(rows[3][1] - (8 * 0.2577 ** 2 + 0.12)) < 1e-12);
    assert.equal(InoSite.loadVerdicts(rows).worst, 2);
});

test('블록 조립체의 관성곱과 편심이 있는 J5 회전 최대값을 각도별 계산과 대조한다', () => {
    const r = robot('R15H');
    const cube = { mat: 'al', x: 100, y: 100, z: 100, cz: 110 };
    const load = blockLoad([{ ...cube, cx: -40, cy: 0 }, { ...cube, cx: 120, cy: 60 }], { al: { rho: 2.7 } });
    assert.ok(Math.abs(load.Ixy + 5.4 * 0.08 * 0.03) < 1e-12);
    const { rows } = evaluate(r, r.j5, load);
    let peak = 0;
    for (let i = 0; i < 18000; i++) {
        const angle = i * Math.PI / 18000;
        const c = Math.cos(angle), s = Math.sin(angle);
        const central = c * c * load.Ixx + s * s * load.Iyy + 2 * c * s * load.Ixy;
        const radial = (load.Cy * c - load.Cx * s) / 1000;
        peak = Math.max(peak, central + load.M * (radial ** 2 + ((load.Cz + r.j5) / 1000) ** 2));
    }
    assert.ok(Math.abs(rows[3][1] - peak) < 1e-8);
});

test('R25: 음수 Z는 플랜지 오프셋에 부호 그대로 더하고 곡선 미표시만으로 재확인을 요구하지 않는다', () => {
    const r = robot('R25');
    // Below the lightest reference (10 kg): no extrapolated curve for Z < 0.
    const load = { M: 8.64794245, Cx: -24.76941, Cy: -32.00192, Cz: -25.91263,
        Ixx: 0.90507519, Iyy: 0.0566315, Izz: 0.9153623, Ixy: 0.00897888 };
    const { j5, j6, rows, chart } = evaluate(r, r.j5, load);
    assert.equal((j5 * 1000).toFixed(1), '105.2');
    assert.equal((j6 * 1000).toFixed(1), '40.5');
    assert.equal(InoSite.loadVerdicts(rows).worst, 0);
    assert.equal(chart.a, load.Cz);
    assert.equal(radialLimit(chart.curve, chart.a), null);
    assert.equal(chart.outside, false);
    assert.equal(chart.beyondReference, false);
    assert.equal(chart.review, false);
    const aligned = evaluate(r, r.j5, { ...load, Cz: -r.j5 });
    assert.ok(Math.abs(aligned.j5 - j6) < 1e-12);
    assert.equal(evaluate(r, r.j5, { ...load, Cx: -410, M: 1 }).chart.review, true);
    assert.equal(evaluate(r, r.j5 + 1, load).chart.review, true);
    const far = evaluate(r, r.j5, { ...load, Cz: -900 });
    assert.equal(InoSite.loadVerdicts(far.rows).worst, 2);
});

test('부하 곡선을 적용할 수 없는 입력은 구분하고 SCARA는 J4 기준을 유지한다', () => {
    const r = robot('R10-140');
    assert.equal(evaluate(r, r.j5, { ...point, Cz: -10 }).chart.review, false);
    const r11 = robot('R11');
    assert.equal(evaluate(r11, r11.j5, { ...point, M: 11.2, Cz: -10 }).chart.review, true);
    assert.equal(evaluate(r, 80, point).chart.review, true);
    assert.throws(() => evaluate(r, 0, point), RangeError);
    assert.throws(() => evaluate(r, r.j5, { ...point, M: 0 }), RangeError);
    const result = evaluate(robot('S4'), NaN, { ...point, M: 2, Cx: -30, Cy: 40, Izz: 0.01 });
    assert.equal(result.chart, undefined);
    assert.equal(result.rows.length, 2);
    assert.ok(Math.abs(result.i6 - 0.015) < 1e-12);
});
