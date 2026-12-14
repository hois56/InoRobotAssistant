import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import { parseStl } from '../../2_3DSimulation/stl-core.mjs';
import { positionFingerprint } from '../../2_3DSimulation/studio-geometry.mjs';
import { studioParts } from '../../2_3DSimulation/studio-parts/catalog.mjs';
import { decodeStudioPart, registerStudioPart, loadStudioParts, studioPart,
    loadR16Motor, isStandaloneSurface } from '../../2_3DSimulation/studio-parts.mjs';
import { robotFasteners, fastenerSurface } from '../../2_3DSimulation/studio-fasteners.mjs';
import { SCARA_CONDUIT_FITTINGS, splitScaraGlandGeometry } from '../../2_3DSimulation/scara-conduit.mjs';
import * as THREE from '../../3_ToolSelector/vendor/three/three.module.js';

const root = new URL('../../2_3DSimulation/', import.meta.url);
const models = JSON.parse(readFileSync(new URL('models/models.json', root)));
const stl = (folder, joint) => parseStl(readFileSync(new URL('models/' + folder + '/P' + joint + '.stl', root))).geometry;
function unpack(name) {
    const bytes = gunzipSync(readFileSync(new URL('studio-parts/' + name + '.bin.gz', root)));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
}

function includeSwivel(box, folder, joint, source) {
    const fitting = joint === 'J2' && SCARA_CONDUIT_FITTINGS[folder];
    // Compare the assembled link. The moving gland and its inner stem
    // remain on the original swivel, not on the replacement casting.
    if (fitting && !fitting.cableFaces) {
        const pivot = models.find(m => m.folder === folder).structure[0];
        const raw = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(source, 3));
        const { moving } = splitScaraGlandGeometry(THREE, raw, pivot, fitting);
        moving.computeBoundingBox();
        box.union(moving.boundingBox);
    }
}

test('정밀 형상은 해당 STL의 위치와 일치하고 조립 후 면적과 법선 방향을 유지한다', () => {
    for (const [folder, parts] of Object.entries(studioParts)) {
        for (const [joint, [name, faces, x, z, fingerprint]] of Object.entries(parts)) {
            const id = folder + '/' + joint;
            const source = stl(folder, joint.slice(1)).attributes.position.array;
            assert.equal(source.length, faces * 9, id);
            assert.equal(positionFingerprint(source), fingerprint, id);
            const separateFoot = joint === 'J2' && SCARA_CONDUIT_FITTINGS[folder].cableFaces;
            const part = decodeStudioPart(unpack(name), x, z, separateFoot ? 3 : 4);
            const p = part.attributes.position.array, n = part.attributes.normal.array, order = part.index.array;
            const reference = new THREE.Box3().setFromArray(source), box = new THREE.Box3();
            const point = new THREE.Vector3();
            for (const vertex of order) box.expandByPoint(point.fromArray(p, vertex * 3));
            includeSwivel(box, folder, joint, source);
            for (const edge of ['min', 'max']) {
                const diff = box[edge].distanceTo(reference[edge]);
                assert.ok(diff < 0.2, id + ' ' + edge + ' displacement: ' + diff + ' mm');
            }
            assert.ok(order.length > faces * 3, id);
            assert.equal(part.groups.reduce((s, g) => s + g.count, 0), order.length, id);
            for (let i = 0; i < order.length; i += 3) {
                const a = order[i] * 3, b = order[i + 1] * 3, c = order[i + 2] * 3;
                const u = p[b] - p[a], v = p[b + 1] - p[a + 1], w = p[b + 2] - p[a + 2];
                const r = p[c] - p[a], s = p[c + 1] - p[a + 1], t = p[c + 2] - p[a + 2];
                const nx = v * t - w * s, ny = w * r - u * t, nz = u * s - v * r;
                const dot = nx * (n[a] + n[b] + n[c]) + ny * (n[a + 1] + n[b + 1] + n[c + 1])
                    + nz * (n[a + 2] + n[b + 2] + n[c + 2]);
                if (!(nx * nx + ny * ny + nz * nz > 0 && dot >= 0)) assert.fail(id + ' face ' + i / 3);
            }
        }
    }
});

test('R16 모터는 빈 받침에만 추가하고 장착면 아래의 축은 제외한다', async t => {
    const cradle = stl('IR-R16-210', 1);
    const fetch = t.mock.method(globalThis, 'fetch', async url => {
        assert.ok(url.pathname.endsWith('/studio-parts/r16-motor.bin.gz'));
        return new Response(readFileSync(new URL('studio-parts/r16-motor.bin.gz', root)));
    });
    const motor = await loadR16Motor(cradle);
    assert.ok(isStandaloneSurface(motor));
    assert.ok(!isStandaloneSurface(cradle));
    const box = new THREE.Box3().setFromArray(motor.attributes.position.array);
    assert.ok(box.min.distanceTo(new THREE.Vector3(-102.5, -65, 0)) < 0.01);
    assert.ok(box.max.distanceTo(new THREE.Vector3(65, 65, 217.5)) < 0.01);
    assert.ok(motor.index.count > 100000 * 3);
    cradle.attributes.position.array[0] += 1;
    assert.equal(await loadR16Motor(cradle), null);
    assert.equal(fetch.mock.callCount(), 1);
});

test('손상된 정밀 부품과 다른 버전의 원본은 건너뛰고 변경된 형상에 캐시를 재사용하지 않는다', async t => {
    const folder = 'IR-S7-50Z20';
    const packed = unpack('s7-arm-225');
    assert.equal(decodeStudioPart(packed.slice(0, 5), 0, 0, 1), null);
    assert.equal(decodeStudioPart(packed.slice(0, -2), 0, 0, 1), null);
    assert.equal(decodeStudioPart(unpack('s7-cover'), 0, 0, 1), null);
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        new Response(readFileSync(new URL('studio-parts/s7-arm-225.bin.gz', root))));
    const geometry = stl(folder, 1);
    const mesh = { name: 'J1', geometry, userData: { robotAssetFolder: folder } };
    const robot = { userData: { joints: [{ group: { children: [mesh] } }] } };
    const p = geometry.attributes.position;
    const old = p.array[0];
    p.array[0] += 2;
    registerStudioPart(mesh, geometry);
    await loadStudioParts(robot);
    assert.equal(fetch.mock.callCount(), 0);
    p.array[0] = old;
    registerStudioPart(mesh, geometry);
    await loadStudioParts(robot);
    assert.equal(fetch.mock.callCount(), 1);
    assert.ok(studioPart(geometry));
    const replay = { attributes: { ...geometry.attributes }, index: geometry.index };
    assert.equal(studioPart(replay), studioPart(geometry));
    assert.equal(studioPart({ ...replay, index: { version: 0 } }), null);
    p.version = 1;
    assert.equal(studioPart(geometry), null);
});

test('웹 서버가 정밀 부품의 gzip을 HTTP 압축으로 처리해도 파일을 한 번만 해제한다', async t => {
    const folder = 'IR-S7-50Z20';
    const name = 's7-arm-225';
    const payload = unpack(name);
    const gzip = readFileSync(new URL('studio-parts/' + name + '.bin.gz', root));
    const bodies = [payload, gzip];
    t.mock.method(globalThis, 'fetch', async () =>
        new Response(bodies.shift(), { headers: { 'Content-Encoding': 'gzip' } }));
    for (let i = 0; i < 2; i++) {
        const geometry = stl(folder, 1);
        const mesh = { name: 'J1', geometry, userData: { robotAssetFolder: folder } };
        registerStudioPart(mesh, geometry);
        await loadStudioParts({ userData: { joints: [{ group: { children: [mesh] } }] } });
        assert.ok(studioPart(geometry));
    }
});

test('스카라 전 기종의 끝단 및 후면 나사 머리와 안쪽 홈은 둘레의 도장면과 구별된다', () => {
    for (const { folder, structure, robotType } of models.filter(m => m.folder)) {
        if (robotType !== 'scara') continue;
        const layout = robotFasteners(folder, 'J2', structure[0], structure[1]);
        const p = stl(folder, 2).attributes.position.array;
        const heads = [...new Set([...layout.grid.values()].flat())];
        assert.ok(heads.filter(h => h[3] === -3).length >= 3, folder);
        if (/^IR-G?S60-/.test(folder)) assert.equal(heads.filter(h => h[3] === -1).length, 6, folder);
        for (const [x, y, z, , , radius] of heads) {
            const kinds = new Set();
            for (let i = 0; i < p.length; i += 9) {
                if (Math.abs(p[i] - x) > radius + 1 || Math.abs(p[i + 1] - y) > radius + 1 || Math.abs(p[i + 2] - z) > 7) continue;
                const finish = fastenerSurface(layout, p, i, i + 3, i + 6);
                if (finish) kinds.add(finish);
            }
            assert.deepEqual(kinds, new Set(['fastener', 'recess']), folder + ' at ' + [x, y, z]);
            const seat = [x + radius + 1, y, z, x + radius + 2, y, z, x + radius + 1, y + 1, z];
            assert.equal(fastenerSurface(layout, seat, 0, 3, 6), undefined);
        }
    }
});
