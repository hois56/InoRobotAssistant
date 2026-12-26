import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseStl } from '../../2_3DSimulation/stl-core.mjs';
import { detailPanel, panelFinishes } from '../../2_3DSimulation/studio-hardware.mjs';
import { robotPanel } from '../../2_3DSimulation/studio-panel-layouts.mjs';
import * as THREE from '../../3_ToolSelector/vendor/three/three.module.js';

const root = new URL('../../2_3DSimulation/models/', import.meta.url);
const models = JSON.parse(readFileSync(new URL('models.json', root))).filter(m => m.folder);

function checkPanel({ folder, structure }, part) {
    const panel = robotPanel(folder, part, structure[0]);
    if (!panel) return null;
    const file = folder + '/' + part.replace('J', 'P') + '.stl';
    const { geometry } = parseStl(readFileSync(new URL(file, root)));
    const source = { ...geometry, groups: [] };
    const original = source.attributes.position.array.slice();
    const result = detailPanel(source, null, panel, 1, null, THREE);
    assert.ok(result, file);
    assert.deepEqual(source.attributes.position.array, original);
    const { positions, normals, indices, groups, finishes } = result;
    assert.equal(positions.length, normals.length);
    assert.ok(indices.every(i => i < positions.length / 3), file);
    let end = 0;
    const roles = new Set();
    for (const group of groups) {
        assert.equal(group.start, end);
        assert.equal(group.count % 3, 0);
        assert.ok(group.count > 0);
        end += group.count;
        if (!group.materialIndex) continue;
        const { parent, kind } = finishes[group.materialIndex - 1];
        assert.equal(parent, 0);
        assert.ok(panelFinishes[kind]);
        roles.add(kind);
    }
    assert.equal(end, indices.length);
    if (panel.jack) {
        checkContacts(result, panel, file);
        checkScaraPorts(result, panel, folder, part);
    }
    // Each new port, lamp or screw has a central pole in its own panel frame.
    // Require the actual geometry at each position, including upside-down TS arms.
    const [origin, u, v, w] = panel.axes;
    const centers = [];
    for (let i = original.length; i < positions.length; i += 3) {
        const project = axis => axis[0] * (positions[i] - origin[0]) + axis[1] * (positions[i + 1] - origin[1])
            + axis[2] * (positions[i + 2] - origin[2]);
        assert.ok(Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) < 1e-5);
        centers.push([project(u), project(v), project(w)]);
    }
    const checkCenter = (x, y, z) => assert.ok(centers.some(([a, b, h]) =>
        Math.hypot(a - x, b - y, h - z) < 0.002), file + ' at ' + [x, y, z].join(', '));
    if (panel.lamp) {
        const [x, y, r] = panel.lamp;
        checkCenter(x, y, r + (r === 12 ? 5 : 10.5));
    }
    if (folder.startsWith('IR-S4-') || (folder.startsWith('IR-TS') && part === 'J2')) {
        // The shell must reach the bottom of the 2 mm cutout in the cover.
        const [x, y, , vertical] = panel.io;
        for (const side of [-4, 4]) {
            assert.ok(centers.some(([a, b, h]) => h <= -1.99 && Math.abs((vertical ? a - x : b - y) - side) < 0.01
                && Math.abs(vertical ? b - y : a - x) < 11), file + ' D-sub shell');
        }
    }
    if (panel.panHead) {
        for (const [x, y, seat = 0] of panel.bolts) checkCenter(x, y, seat + 0.93);
    }
    for (const [x, y, r, seat = 0] of panel.air ?? []) {
        checkCenter(x, y, Math.max(0, seat) + 0.2);
    }
    return roles;
}

function checkScaraPorts({ positions, indices, groups, finishes }, panel, folder, part) {
    const [o, u, v, w] = panel.axes.map(a => new THREE.Vector3(...a));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const mesh = new THREE.Mesh(geometry);
    const ray = new THREE.Raycaster();
    const sample = (x, y) => {
        ray.set(o.clone().addScaledVector(u, x).addScaledVector(v, y).addScaledVector(w, 30), w.clone().negate());
        const hit = ray.intersectObject(mesh, false)[0];
        assert.ok(hit, [folder, part, x, y].join(' '));
        const group = groups.find(g => hit.faceIndex * 3 < g.start + g.count);
        return { height: 30 - hit.distance, kind: finishes[group.materialIndex - 1]?.kind };
    };
    const [x, y, , vertical, lift = 0] = panel.io;
    const ts = folder.startsWith('IR-TS');
    const small = /^IR-T?S(4|5|7|10)-/.test(folder);
    if (small) {
        // Sample off centre so that the CAD's 0.1 mm pilot holes cannot pass.
        const depth = (a, b) => lift + 3.4 - sample(x + (vertical ? b : a), y + (vertical ? -a : b)).height;
        for (const count of [8, 7]) {
            const b = (count === 8 ? 1.5 : -1.5) * (ts ? -1 : 1);
            const row = Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * 3);
            assert.equal(row.filter(a => depth(a + 0.32, b) > 0.65).length, count, folder + ' ' + part);
            for (const a of row.slice(1)) assert.ok(Math.abs(depth(a - 1.5, b + 0.13)) < 0.02);
        }
    }
    for (const [a, b, r, seat = 0] of panel.air) {
        const bore = sample(a + r * 0.4, b);
        assert.equal(bore.kind, 'recess', folder + ' ' + part + ' bore ' + [a, b]);
        assert.ok(bore.height <= Math.max(0, seat) + 0.21, folder + ' ' + part + ' bore depth');
        let gray;
        if (part === 'J2') gray = ts ? b === 2 : b < 0;
        else if (ts) gray = b === -31.5;
        else if (/^IR-S(25|35)-/.test(folder)) gray = b === -183;
        else gray = a <= 12;
        assert.equal(sample(a + r + 0.7, b).kind, gray ? 'airGray' : 'airBlue', folder + ' ' + part + ' fitting ' + [a, b]);
    }
    if (part === 'P0') assert.equal(panel.glands.length, 2, folder);
    if (part === 'P0' && /^IR-S(25|35)-/.test(folder)) {
        assert.ok(sample(-41.5, -283).height < 1, folder + ' cleanroom-only fitting');
    }
    for (const [x, y, , , lip] of panel.glands ?? []) {
        const entry = sample(x + 1, y);
        assert.equal(entry.kind, 'recess', folder + ' cable entry');
        assert.ok(entry.height <= (lip === 15 ? 26.3 : lip === 12 ? 20.7 : 13.3));
    }
    const [a, b, rotated] = panel.jack;
    const across = d => sample(a + (rotated ? d : 0), b + (rotated ? 0 : d)).kind;
    assert.equal(across(8), 'steel', folder + ' ' + part + ' RJ45 rim');
    assert.equal(across(7.3), 'socket', folder + ' ' + part + ' RJ45 insert');
    assert.equal(across(9.6), 'jack', folder + ' ' + part + ' RJ45 flange');
    assert.equal(across(0), 'jackLining', folder + ' ' + part + ' RJ45 interior');
    if (panel.lamp) assert.equal(sample(...panel.lamp).kind, 'lens');
}

test('스카라 표시등은 주황색이고 공압 해제 링은 청색과 회색이다', () => {
    assert.equal(panelFinishes.lens.color, 0xff8200);
    const blue = new THREE.Color(panelFinishes.airBlue.color);
    const gray = new THREE.Color(panelFinishes.airGray.color);
    assert.ok(blue.b > blue.g && blue.g > blue.r);
    assert.ok(Math.abs(gray.b - gray.r) < 0.1);
});

function checkContacts({ indices, positions, groups, finishes }, { jack, axes }, file) {
    const [x, y, vertical, lift = 0] = jack;
    const [origin, u, v, w] = axes;
    const fingers = new Set();
    for (const { start, count, materialIndex } of groups) {
        if (finishes[materialIndex - 1]?.kind !== 'contact') continue;
        for (let j = start; j < start + count; ++j) {
            const i = 3 * indices[j];
            const project = axis => axis.reduce((s, a, k) => s + a * (positions[i + k] - origin[k]), 0);
            const cross = vertical ? project(u) - x : project(v) - y;
            const lane = Math.round(cross / 1.02 + 3.5);
            assert.ok(Math.abs(cross - (lane - 3.5) * 1.02) < 0.235, file + ' gold between contacts');
            if (project(w) > lift + 3.35) fingers.add(lane);
        }
    }
    assert.deepEqual([...fingers].sort(), [0, 1, 2, 3, 4, 5, 6, 7], file);
}

test('스카라 양쪽 패널의 공압 포트와 케이블 인입부가 열려 있고 접점과 장착 방향을 유지한다', () => {
    for (const model of models.filter(m => m.robotType === 'scara')) {
        for (const part of ['P0', 'J2']) {
            const roles = checkPanel(model, part);
            for (const kind of ['nickel', 'steel', 'socket', 'recess', 'contact']) {
                assert.ok(roles.has(kind), [model.folder, part, kind].join(' '));
            }
            assert.equal(roles.has('lens'), part === 'J2' && !model.folder.startsWith('IR-TS'));
        }
    }
});

test('6축 모델에서 실제 단자가 있는 부위 및 관절 볼트에만 재질을 추가한다', () => {
    for (const model of models.filter(m => m.robotType === 'six-axis')) {
        const matches = ['P0', 'J1', 'J3', 'J4'].map(part => checkPanel(model, part));
        if (!matches.some(Boolean) && model.name.includes('(임시)')) continue;
        assert.ok(matches.some(Boolean), model.folder);
        if (matches[0]) assert.ok(matches[0].has('contact'), model.folder);
        for (const roles of matches.filter(Boolean)) {
            assert.ok(roles.has('steel') || roles.has('nickel'), model.folder);
            assert.ok(!roles.has('lens'));
        }
    }
    assert.equal(robotPanel('IR-R50-250', 'P0'), null);
    assert.equal(robotPanel('unlisted', 'J2', 225), null);
});

test('R16·R25·R35의 팔꿈치 원형 홈은 깊이 0.5 mm를 유지하며 옆면과 윗면이 맞물린다', () => {
    for (const folder of ['IR-R16-210', 'IR-R25-178', 'IR-R35-185']) {
        const panel = robotPanel(folder, 'J3');
        const { geometry } = parseStl(readFileSync(new URL(folder + '/P3.stl', root)));
        const result = detailPanel({ ...geometry, groups: [] }, null, panel, 1, null, THREE);
        const p = result.positions, start = geometry.attributes.position.array.length;
        const front = panel.axes[0][1] - panel.disk[3];
        for (const [x, z, radius] of panel.pockets) {
            const edge = new Map();
            let center = false;
            for (let i = start; i < p.length; i += 3) {
                const r = Math.hypot(p[i] - x, p[i + 2] - z);
                if (Math.abs(r - radius) < 0.001 && Math.abs(p[i + 1] - front) < 0.001) {
                    const key = p[i] + ',' + p[i + 2];
                    edge.set(key, (edge.get(key) ?? 0) + 1);
                }
                if (r < 0.001 && Math.abs(p[i + 1] - front - 0.5) < 0.001) center = true;
            }
            assert.equal(edge.size, 48, folder);
            assert.ok([...edge.values()].every(count => count === 2), folder);
            assert.ok(center, folder);
        }
    }
});

test('R25의 평평한 장착판과 핀 사이 절연체는 금속 접점과 분리된다', () => {
    const panel = robotPanel('IR-R25-178', 'P0');
    const position = new Float32Array([
        -238, 89, 58.5, -238, 89.5, 146.5, -238, 89.5, 43.5,
        -255.4, 70, 95, -255.4, 73, 95, -255.4, 73, 90.25,
        -260.7, 76.4, 95, -260.7, 77, 94.6, -260.7, 77, 95.4
    ]);
    const source = { attributes: { position: { array: position }, normal: { array: new Float32Array(27) } }, groups: [] };
    const result = detailPanel(source, null, panel, 1);
    assert.deepEqual(result.groups.map(g => g.count), [3, 3, 3]);
    assert.deepEqual(result.finishes.map(f => f.kind), ['socket', 'contact']);
    assert.deepEqual([...result.indices], [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('빈 패널에는 포트나 램프 형상을 만들지 않는다', () => {
    const panel = robotPanel('IR-S7-60Z20', 'J2', 325);
    const attributes = { position: { array: new Float32Array(9) }, normal: { array: new Float32Array(9) } };
    assert.equal(detailPanel({ attributes, groups: [] }, null, panel, 1), null);
});

test('S4·S7·S10 J2 끝단의 흰색 테두리가 고품질에서 매끄럽게 이어진다', () => {
    for (const { folder, structure: [pivot, length] } of models.filter(m => /^IR-S(4|7|10)-/.test(m.folder))) {
        const { geometry } = parseStl(readFileSync(new URL(folder + '/P2.stl', root)));
        const panel = robotPanel(folder, 'J2', pivot);
        const { positions, indices } = detailPanel({ ...geometry, groups: [] }, null, panel, 1);
        const height = length === 175 ? 243.3 : length === 275 ? 241.5 : 239.02;
        const radius = length === 175 ? 22.05 : 32.063;
        const ring = new Set();
        for (const index of indices) {
            const i = 3 * index;
            if (Math.abs(positions[i + 2] - height) > 0.001) continue;
            const x = positions[i] - pivot - length, y = positions[i + 1];
            if (Math.abs(Math.hypot(x, y) - radius) < 0.01) ring.add(Math.atan2(y, x));
        }
        const angles = [...ring].sort((a, b) => a - b);
        assert.ok(angles.length >= 96, folder);
        angles.push(angles[0] + 2 * Math.PI);
        for (let i = 1; i < angles.length; i++) {
            const error = radius * (1 - Math.cos((angles[i] - angles[i - 1]) / 2));
            assert.ok(error < 0.01, folder + ' chord error: ' + error);
        }
    }
});

// Signed offsets from I/O to network in the panel's local frame, in mm.
// Use the installed options in the project's INT STEP assemblies, including
// both ends of the optional network link on IR-R10H-120S-INT_3D.stp.
// R4H rear view follows the supplied correction and Fig. 4-9 (PDF p.53).
// The wrist is viewed with its air ports on the opposite side in the guide.
test('INT 베이스와 손목의 네트워크 단자 방향과 간격을 유지한다', () => {
    for (const [name, baseGap, wristGap] of [
        ['R4H-54', 35, -22], ['R7H-70', 35, 22], ['R7H-90', 35, 22], ['R10H-120', 43.5, 22]
    ]) {
        for (const [part, gap] of [['P0', baseGap], ['J4', wristGap]]) {
            const { circular } = robotPanel('IR-' + name, part);
            const [u, v] = circular.find(([, , pins]) => pins !== 8);
            const [x, y] = circular.find(([, , pins]) => pins === 8);
            assert.ok(Math.abs(x - u) < 0.01 && Math.abs(y - v - gap) < 0.01, name + '/' + part);
        }
    }
});

function panelProbe(folder, part) {
    const id = folder + '/' + part;
    const panel = robotPanel(folder, part);
    assert.ok(panel, id);
    const { geometry } = parseStl(readFileSync(new URL(folder + '/' + part.replace('J', 'P') + '.stl', root)));
    const result = detailPanel({ ...geometry, groups: [] }, null, panel, 1, null, THREE);
    const { positions, indices, finishes, groups } = result;
    const surface = new THREE.BufferGeometry();
    surface.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    surface.setIndex(new THREE.BufferAttribute(indices, 1));
    const mesh = new THREE.Mesh(surface);
    const [o, u, v, w] = panel.axes.map(a => new THREE.Vector3(...a));
    const ray = new THREE.Raycaster();
    const probe = (x, y, origin = o, right = u, vertical = v, normal = w) => {
        ray.set(origin.clone().addScaledVector(right, x).addScaledVector(vertical, y)
            .addScaledVector(normal, 55), normal.clone().negate());
        const hit = ray.intersectObject(mesh, false)[0];
        assert.ok(hit, id);
        const g = groups.find(g => hit.faceIndex * 3 < g.start + g.count);
        return [finishes[g.materialIndex - 1]?.kind, 55 - hit.distance];
    };
    return { probe, geometry, positions, indices, groups, finishes, o, u, v, w };
}

test('다관절 공압 및 OIL 마개는 R7H 노출 높이와 일자 홈 깊이를 유지하고 각인을 가리지 않는다', () => {
    for (const [name, count] of [['R4-56', 5], ['R4H-54', 5],
        ['R10-110', 7], ['R10H-120', 7], ['R11-90', 7]]) {
        const folder = 'IR-' + name;
        for (const part of ['J3', 'J4']) {
            const { probe } = panelProbe(folder, part);
            const { caps: plugs, lettering } = robotPanel(folder, part);
            const oil = part === 'J3';
            assert.equal(plugs?.length, part === 'J3' ? 1 : count, name);
            if (lettering) {
                const [u, v, bottom] = lettering;
                const engraving = Array.from({ length: 41 }, (_, i) => probe(u - 4 + i * 0.2, v));
                const letters = engraving.filter(([kind, z]) => kind === 'oxide' && Math.abs(z - bottom) < 0.02);
                assert.ok(letters.length >= 4, name + ' OIL');
            }
            for (const [x, y] of plugs) {
                const [metal, top] = probe(x + 1.65, y + 1.65);
                const [slot, depth] = probe(x + (oil ? 2 : 0), y + (oil ? 0 : 2));
                assert.equal(metal, 'nickel', name);
                assert.equal(slot, 'steel', name);
                assert.ok(Math.abs(top - depth - 1.5) < 0.02, name);
                // Average around the 9 mm bore to account for the curved casting.
                // R7H-70 and -90 measure 2.35 mm for OIL and 1.69–1.83 mm for air.
                const rim = Array.from({ length: 12 }, (_, i) => {
                    const angle = i * Math.PI / 6;
                    return probe(x + 4.75 * Math.cos(angle), y + 4.75 * Math.sin(angle))[1];
                });
                const exposure = top - rim.reduce((sum, z) => sum + z, 0) / rim.length;
                assert.ok(Math.abs(exposure - (oil ? 2.35 : 1.76)) < 0.1,
                    name + '/' + part + ' at ' + [x, y] + ' exposure ' + exposure);
            }
        }
    }
});

test('다관절 좌측 덮개와 R25·R35 후면 덮개 체결부에 육각 볼트가 보인다', () => {
    for (const name of ['R4-56', 'R4H-54', 'R10-110', 'R10H-120', 'R11-90']) {
        const { probe } = panelProbe('IR-' + name, 'P0');
        const r4 = name.startsWith('R4');
        for (const [x, z] of r4 ? [[38.5, 22], [34.5, 119.5]] : [[54.75, 19.5], [46.75, 148.5]]) {
            for (const sign of [-1, 1]) {
                const y = r4 ? 82 - z * Math.tan(Math.PI / 120) : 109.496;
                const hit = dx => probe(sign * x + dx, z, new THREE.Vector3(0, y, 0),
                    new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0));
                assert.equal(hit(0.1)[0], 'recess', name);
                assert.equal(hit(2.2)[0], 'fastener', name);
            }
        }
    }
    for (const name of ['R25-178', 'R35-185']) {
        const { probe } = panelProbe('IR-' + name, 'P0');
        for (const [xs, ys] of [[[-77.5, -27.5], [93, 152]], [[-101.5, 101.5], [19, 170]]]) {
            for (const x of xs) for (const y of ys) {
                assert.equal(probe(x + 0.1, y)[0], 'recess', name);
                assert.equal(probe(x + 2.2, y)[0], 'fastener', name);
            }
        }
    }
});

test('INT 베이스와 팔에서 기종별 원형 단자와 복원한 사각 커넥터의 모든 접점이 개방되어 보인다', () => {
    const configurations = [
        ['R4-56', [19], [12]], ['R4H-54', [19, 8], [12, 8]],
        ['R7H-70', [19, 8], [17, 8]], ['R7H-90', [19, 8], [17, 8]],
        ['R10-110', [19], [12]], ['R11-90', [19], [12]], ['R10H-120', [19, 8], [17, 8]],
        ['R15H-145', [26], [26]], ['R20H-120', [26], [26]],
        ['R10-140', [19, 8], [19]], ['R16-210', [19], [19]], ['R25-178', [19], [19]], ['R35-185', [], null]
    ];
    for (const [name, base, arm] of configurations) {
        const folder = 'IR-' + name;
        for (const [part, counts] of [['P0', base], [arm?.[0] === 19 ? 'J3' : 'J4', arm]]) {
            if (!counts) continue;
            const panel = robotPanel(folder, part);
            const id = folder + '/' + part;
            assert.deepEqual(panel?.circular?.map(port => port[2]) ?? [], counts, id);
            if (part === 'P0') {
                const combined = ['R4-56', 'R4H-54', 'R10-110', 'R11-90', 'R10H-120', 'R10-140'];
                const power = ['R16-210', 'R25-178', 'R35-185'].includes(name) ? [40, 42] : combined.includes(name) ? [72] : [];
                assert.deepEqual((panel.power ?? []).map(port => port[2]), power, id);
            }
            const { probe, geometry, positions, indices, groups, finishes, o, u, v, w } = panelProbe(folder, part);
            for (const [x, y] of panel.screws ?? []) {
                // A hex socket is recessed along a diagonal as well as on the axes.
                assert.equal(probe(x + 0.71, y + 0.71)[0], 'recess', id + ' hex drive');
                assert.equal(probe(x + 1.94, y)[0], 'fastener', id + ' head');
            }
            for (const [x, y, pins, seat = 0] of panel.power ?? []) {
                for (const side of [-1, 1]) {
                    const [, height] = probe(x + 0.1, y + side * (pins === 42 ? 52 : 62));
                    assert.ok(height > seat + 40, id + ' R7H lever');
                }
            }
            for (const [x, y, r, lift = 0] of panel.quick ?? []) {
                const [kind, floor] = probe(x + r * 0.4, y);
                assert.equal(kind, 'recess', id + ' air');
                assert.ok(Math.abs(floor - lift - 0.24) < 0.01);
            }
            // The bottom of every turned contact has one axial vertex.
            const usage = new Map();
            for (const group of groups) {
                if (finishes[group.materialIndex - 1]?.kind !== 'contact') continue;
                for (const index of indices.subarray(group.start, group.start + group.count)) {
                    if (index * 3 < geometry.attributes.position.array.length) continue;
                    usage.set(index, (usage.get(index) ?? 0) + 1);
                }
            }
            const centers = [];
            for (const [index, n] of usage) {
                if (n < 12) continue;
                const p = new THREE.Vector3().fromArray(positions, 3 * index).sub(o);
                centers.push([u.dot(p), v.dot(p), w.dot(p)]);
            }
            for (const [x, y, pins] of [...(panel.circular ?? []), ...(panel.power ?? [])]) {
                const contacts = centers.filter(([a, b]) => pins >= 40
                    ? Math.abs(a - x) < 14 && Math.abs(b - y) < 26
                    : Math.hypot(a - x, b - y) < (pins === 19 || pins === 26 ? 9 : 4.5));
                assert.equal(contacts.length, pins, id + ' ' + pins);
                if (pins === 8) {
                    // CAT5A has a cross divider. Only the R10-140 brake release has a centre contact.
                    const brake = name === 'R10-140' && part === 'P0';
                    assert.equal(probe(x + 0.04, y)[0], brake ? 'contact' : 'oxide', id + ' 8-pin centre');
                }
                for (const [a, b, z] of contacts) {
                    const [kind, height] = probe(a + 0.04, b);
                    assert.equal(kind, 'contact', id + ' ' + [a, b]);
                    assert.ok(Math.abs(z - height) < 0.02, id);
                }
            }
        }
    }
});
