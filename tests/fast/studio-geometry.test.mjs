import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { refineCadSurface } from '../../2_3DSimulation/studio-geometry.mjs';
import { parseStl } from '../../2_3DSimulation/stl-core.mjs';

function cylinder(sides, alternate) {
    const positions = [], indices = [];
    for (let i = 0; i < sides; ++i) {
        const t = i * Math.PI * 2 / sides;
        for (const z of [0, 100]) positions.push(40 * Math.cos(t), 40 * Math.sin(t), z);
        const a = i * 2, b = (a + 2) % (sides * 2);
        if (alternate && (i & 1)) indices.push(a, b, a + 1, b, b + 1, a + 1);
        else indices.push(a, b, b + 1, a, b + 1, a + 1);
    }
    const center = sides * 2;
    positions.push(0, 0, 0, 0, 0, 100);
    for (let a = 0; a < center; a += 2) {
        const b = (a + 2) % center;
        indices.push(center, b, a, center + 1, a + 1, b + 1);
    }
    return { positions: new Float32Array(positions), indices: new Uint16Array(indices) };
}

test('고품질 원통은 대각선 방향과 무관하게 둥글며 뚜껑의 직각 모서리와 이음새를 보존한다', () => {
    const sides = 16;
    for (const alternate of [false, true]) {
        const source = cylinder(sides, alternate);
        const flat = Float32Array.from({ length: source.indices.length * 3 }, (_, k) =>
            source.positions[source.indices[Math.floor(k / 3)] * 3 + k % 3]);
        const mesh = alternate ? refineCadSurface(flat, null, null, null, 5000)
            : refineCadSurface(source.positions, source.indices, null, null, 5000);
        const { indices, positions, normals, offsets } = mesh;
        assert.equal(offsets.length, sides * 4 + 1);
        assert.equal(offsets.at(-1), indices.length);
        const wall = new Set(), caps = new Set();
        let worst = 0;
        for (let j = 0; j < indices.length; j++) {
            const i = indices[j] * 3;
            const [x, y, z] = positions.subarray(i, i + 3);
            const [nx, ny, nz] = normals.subarray(i, i + 3);
            const key = [x, y, z].join(',');
            if (j < offsets[sides * 2]) {
                const k = indices[j % 3 === 2 ? j - 2 : j + 1] * 3;
                assert.ok(Math.abs(nz) < 1e-5 && x * nx + y * ny > 39.99);
                worst = Math.max(worst, Math.abs(40 - Math.hypot((x + positions[k]) / 2, (y + positions[k + 1]) / 2)));
                if (Math.min(Math.abs(z), Math.abs(z - 100)) < 1e-6) wall.add(key);
            } else {
                // Sub-nanometre rounding at z=0 must not classify the bottom
                // as the top. Still require the exact same XYZ seam below.
                assert.ok(Math.abs(z - (nz < 0 ? 0 : 100)) < 1e-6);
                assert.deepEqual([nx, ny, Math.abs(nz)], [0, 0, 1]);
                if (x || y) caps.add(key);
            }
        }
        assert.ok(worst < 0.025, 'chord error in mm: ' + worst);
        assert.ok(wall.size >= 8 * sides);
        assert.deepEqual(wall, caps);
    }
});

test('CAD 원색과 평면의 직각 경계, 서로 한 점만 닿는 부품을 유지한다', () => {
    const points = new Float32Array([
        0,0,0, 1,0,0, 0,1,0,
        1,0,0, 0,0,0, 0,0,1,
        0,0,0, -1,0,0, 0,-1,0.3
    ]);
    const colors = Float32Array.from(points, (_, i) => Number(Math.floor(i / 9) === i % 3));
    const result = refineCadSurface(points, null, null, colors, 100);
    assert.deepEqual(result.positions, points);
    assert.deepEqual(result.colors, colors);
    assert.deepEqual([...result.normals.slice(0, 3)], [0, 0, 1]);
    assert.deepEqual([...result.normals.slice(9, 12)], [0, 1, 0]);
    assert.ok(result.normals[19] > 0.28 && result.normals[20] > 0.95);
    assert.deepEqual([...result.offsets], [0, 3, 6, 9]);
});

test('세분화 한도를 넘거나 입력이 잘못되면 원본을 유지하고 다음 부품을 정상 처리한다', () => {
    const { positions, indices } = cylinder(16, false);
    const original = positions.slice();
    assert.equal(refineCadSurface(positions, indices, null, null, 65), null);
    assert.equal(refineCadSurface(positions, [0,1,2,3,4,999], null, null, 100), null);
    assert.equal(refineCadSurface(positions, indices, null, [1,1,1], 100), null);
    const next = refineCadSurface(positions, indices, null, null, 5000);
    assert.ok(next.indices.length > indices.length);
    assert.deepEqual(positions, original);
});

test('S7 스핀들의 얇은 모따기에 닿는 두 테두리의 반지름 오차를 제한한다', () => {
    const file = new URL('../../2_3DSimulation/models/IR-S7-50Z20/P4.stl', import.meta.url);
    const p = parseStl(readFileSync(file)).geometry.attributes.position.array;
    const axis = 500, radius = 20;
    const { positions, indices, offsets } = refineCadSurface(p, null, null, null, 600_000, axis);
    const onWall = i => Math.abs(Math.hypot(p[i] - axis, p[i + 1]) - radius) < 0.005;
    for (const height of [390.5, 399.5]) {
        const onRim = (a, i) => Math.abs(a[i + 2] - height) < 1e-5;
        let samples = 0, worst = 0;
        for (let f = 0; f < p.length / 9; f++) {
            const tri = [9 * f, 9 * f + 3, 9 * f + 6];
            if (!tri.every(onWall) || tri.filter(i => onRim(p, i)).length !== 2) continue;
            for (let j = offsets[f]; j < offsets[f + 1]; j++) {
                const i = indices[j] * 3;
                const k = indices[j % 3 === 2 ? j - 2 : j + 1] * 3;
                if (!onRim(positions, i) || !onRim(positions, k)) continue;
                const x = (positions[i] + positions[k]) / 2 - axis;
                const y = (positions[i + 1] + positions[k + 1]) / 2;
                worst = Math.max(worst, Math.abs(radius - Math.hypot(x, y)));
                samples++;
            }
        }
        assert.ok(samples > 0 && worst < 0.025, 'rim at ' + height + ' mm, error: ' + worst);
    }
});

test('S7의 얇은 홈과 스핀들, R7H 팔에서 새 삼각형이 원본의 반대 방향으로 접히지 않는다', () => {
    function face(p, a, b, c) {
        const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
        const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
        return [y * w - z * v, z * u - x * w, x * v - y * u];
    }
    for (const [name, axis] of [['IR-S7-50Z20/P1'], ['IR-S7-50Z20/P4', 500], ['IR-R7H-90/P4']]) {
        const file = new URL('../../2_3DSimulation/models/' + name + '.stl', import.meta.url);
        const p = parseStl(readFileSync(file)).geometry.attributes.position.array;
        const { positions, normals, indices, offsets } = refineCadSurface(p, null, null, null, 600_000, axis, 0, name.startsWith('IR-R'));
        assert.ok(positions.every(Number.isFinite) && normals.every(Number.isFinite));
        assert.ok(indices.length > p.length / 3);
        assert.equal(offsets.length, p.length / 9 + 1);
        for (let f = 0; f < p.length / 9; ++f) {
            const a = f * 9;
            const n = face(p, a, a + 3, a + 6);
            assert.ok(offsets[f + 1] >= offsets[f] + 3);
            for (let j = offsets[f]; j < offsets[f + 1]; j += 3) {
                const v = face(positions, indices[j] * 3, indices[j + 1] * 3, indices[j + 2] * 3);
                const dot = n[0] * v[0] + n[1] * v[1] + n[2] * v[2];
                assert.ok(dot >= -1e-10, name + ' face ' + f);
            }
        }
    }
});


test('TS5 J2 도색 경계의 얇은 면을 보존하면서 주변 곡면을 계속 세분화한다', () => {
    // Two corners from the assembled lower cover share a weld cell but
    // remain distinct in float32. Collapsing this face used to drop the link.
    const p = new Float32Array([
        333.05957, -26.2948723, 130.7, 322.11798, -38.319157, 145.7, 333.05957, -26.2948742, 130.7,
        0, 0, 0, 5, 10, 30, 10, 0, 0
    ]);
    const g = refineCadSurface(p, null, null, null, 500, NaN, 275, true);
    assert.equal(g.offsets[1], 3);
    assert.ok(g.offsets[2] > 6);
    for (let i = 0; i < 3; i++) {
        const k = g.indices[i] * 3;
        assert.deepEqual(g.positions.subarray(k, k + 3), p.subarray(i * 3, i * 3 + 3));
    }
});

test('S25 J2 로고 위 곡면에서 이웃한 삼각형 사이의 반사 방향이 급변하지 않는다', () => {
    const file = new URL('../../2_3DSimulation/models/IR-S25-80Z42/P2.stl', import.meta.url);
    const p = parseStl(readFileSync(file)).geometry.attributes.position.array;
    const { positions, normals, indices } = refineCadSurface(p, null, null, null, 600_000, NaN, 450);
    // Interpolate the visible side along the sloping shoulder above the logo.
    const samples = new Map();
    for (let j = 0; j < indices.length; j += 3) {
        const a = indices[j] * 3, b = indices[j + 1] * 3, c = indices[j + 2] * 3;
        if (positions[a + 1] > -55 || normals[a + 1] > -0.45) continue;
        const u = positions[b] - positions[a], v = positions[c] - positions[a];
        const w = positions[b + 2] - positions[a + 2], q = positions[c + 2] - positions[a + 2];
        const det = u * q - v * w;
        if (Math.abs(det) < 1e-5) continue;
        const low = Math.max(375, Math.ceil(Math.min(positions[a], positions[b], positions[c])));
        const high = Math.min(650, Math.max(positions[a], positions[b], positions[c]));
        for (let x = low; x <= high; ++x) {
            const dx = x - positions[a], dz = 311 - (x - 450) / 10 - positions[a + 2];
            const s = (dx * q - v * dz) / det, t = (u * dz - dx * w) / det;
            if (s >= 0 && t >= 0 && s + t <= 1) {
                samples.set(x, (1 - s - t) * normals[a + 2] + s * normals[b + 2] + t * normals[c + 2]);
            }
        }
    }
    assert.equal(samples.size, 276);
    let worst = 0;
    for (let x = 380; x <= 645; x++) {
        worst = Math.max(worst, Math.abs(samples.get(x - 5) - 2 * samples.get(x) + samples.get(x + 5)));
    }
    assert.ok(worst < 0.015, 'normal second difference over 5 mm: ' + worst);
});

test('다관절 팔꿈치와 손목의 얇은 단차에서도 원형 테두리 양쪽을 같은 곡선으로 세분화한다', () => {
    for (const [name, axis, x, z, radius, height, samples] of [
        ['IR-R25-178/P3', 1, 170, 1340, 95, -73, 96],
        ['IR-R25-178/P3', 1, 266, 1480, 26, -91, 64],
        ['IR-R35-185/P6', 0, 0, 1480, 25, 1133.495, 128]
    ]) {
        const file = new URL('../../2_3DSimulation/models/' + name + '.stl', import.meta.url);
        const p = parseStl(readFileSync(file)).geometry.attributes.position.array;
        const g = refineCadSurface(p, null, null, null, 600_000, NaN, 0, true);
        const level = (a, i) => Math.abs(a[i + axis] - height) < 0.015;
        const radial = (a, i) => Math.hypot(a[i + 1 - axis] - x, a[i + 2] - z);
        const sides = [new Set(), new Set()];
        let worst = 0;
        for (let f = 0; f < p.length / 9; ++f) {
            const face = [9 * f, 9 * f + 3, 9 * f + 6];
            const rim = face.filter(i => level(p, i) && Math.abs(radial(p, i) - radius) < 0.015);
            if (rim.length !== 2 || face.every(i => level(p, i))) continue;
            const side = sides[Number(face.some(i => p[i + axis] > height + 0.015))];
            for (let j = g.offsets[f]; j < g.offsets[f + 1]; ++j) {
                const a = g.indices[j] * 3, b = g.indices[j % 3 === 2 ? j - 2 : j + 1] * 3;
                if (!level(g.positions, a) || !level(g.positions, b)) continue;
                const u = (g.positions[a + 1 - axis] + g.positions[b + 1 - axis]) / 2 - x;
                const v = (g.positions[a + 2] + g.positions[b + 2]) / 2 - z;
                worst = Math.max(worst, Math.abs(radius - Math.hypot(u, v)));
                side.add(g.positions.subarray(a, a + 3).join(','));
                side.add(g.positions.subarray(b, b + 3).join(','));
            }
        }
        assert.ok(worst < 0.085, name + ' rim error (mm): ' + worst);
        assert.ok(sides[0].size >= samples, name + ' rim samples: ' + sides[0].size);
        assert.deepEqual(sides[0], sides[1]);
    }
});

test('다관절의 평평한 도장면에는 나사 홈의 삼각형 명암이 번지지 않고 육각 면은 각을 유지한다', () => {
    const file = new URL('../../2_3DSimulation/models/IR-R10H-120/P2.stl', import.meta.url);
    const p = parseStl(readFileSync(file)).geometry.attributes.position.array;
    const g = refineCadSurface(p, null, null, null, 600_000, NaN, 0, true);
    // This long sliver runs from the screw recess to the elbow shoulder.
    const face = 2388;
    assert.ok(g.offsets[face + 1] > g.offsets[face]);
    for (let i = g.offsets[face]; i < g.offsets[face + 1]; ++i) {
        assert.ok(g.normals[3 * g.indices[i] + 1] < -0.99, 'R10H elbow highlight');
    }
    const hex = cylinder(6, false);
    const result = refineCadSurface(hex.positions, hex.indices, null, null, 5000, NaN, 0, true);
    assert.equal(result.indices.length, hex.indices.length);
    for (let i = 0; i < hex.indices.length; ++i) {
        const a = result.indices[i] * 3, b = hex.indices[i] * 3;
        assert.deepEqual(result.positions.subarray(a, a + 3), hex.positions.subarray(b, b + 3));
    }
});
