import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { measureStepGeometry } from '../../3_ToolSelector/tool-mass.mjs';
import { findOpenStep, rememberOpenStep } from '../../2_3DSimulation/step-live-import.mjs';

const source = readFileSync(new URL('../../2_3DSimulation/main.js', import.meta.url), 'utf8');
const definitions = source.slice(source.indexOf('function getStepImportCacheKey('), source.indexOf('async function deleteStepImportCache('));

function reader(result, event = 'success') {
    const handlers = {};
    const request = { result, addEventListener(type, fn) { handlers[type] = fn; } };
    const transaction = {
        objectStore: () => ({ get() {
            queueMicrotask(() => {
                try { handlers[event]?.(); } catch (e) { handlers.thrown = e; }
            });
            return request;
        } }),
        addEventListener(type, fn) { handlers[type] = fn; }
    };
    const db = { transaction: () => transaction };
    const context = vm.createContext({
        state: { stepImportCacheDbPromise: Promise.resolve(db) }, window: { indexedDB: {} },
        STEP_IMPORT_CACHE_STORE_NAME: 'models', measureStepGeometry,
        Float32Array, Uint32Array, Uint16Array, ArrayBuffer, setTimeout, clearTimeout
    });
    vm.runInContext(definitions, context);
    return async (digest = 'SHA', engine) => {
        const pending = context.readStepImportCache('asset', digest, engine);
        const settled = await Promise.race([pending, new Promise(resolve => setImmediate(() => resolve('not settled')))]);
        assert.ifError(handlers.thrown);
        assert.notEqual(settled, 'not settled', 'Failed cache reads must not strand imports');
        return settled;
    };
}

const sourceDigest = 'SHA';
const stepMass = { source: 'occt-solid', solidCount: 1, volumeMm3: 20, centroidMm: [0, 0, 0],
    inertiaCentroidMm5: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
const chunk = { positions: new Float32Array(9), indices: new Uint32Array([0, 1, 2]),
    partId: 'cad-1', chunkIndex: 0, chunkCount: 2, stepMass };
const second = { ...chunk, chunkIndex: 1, stepMass: undefined };
const record = { sourceDigest, engine: 'xcaf', meshes: [chunk, second] };

test('손상된 STEP 캐시도 가져오기를 중단하지 않고 원본 재변환으로 진행한다', async () => {
    for (const meshes of [{}, [null], [], [chunk], [second], [chunk, chunk], [chunk, { ...second, partId: 'other' }],
        [chunk, { ...second, stepMass }], [{ ...chunk, stepMass: undefined }, second],
        [{ ...chunk, stepMass: { ...stepMass, volumeMm3: NaN } }, second]]) {
        assert.equal(await reader({ ...record, meshes })(), null);
    }
    for (const event of ['abort', 'error']) assert.equal(await reader(record, event)(), null);
});

test('전체 STEP과 일치하는 해시·부품 청크·닫힌 솔리드만 재사용한다', async () => {
    assert.equal(await reader(record)(), record);
    assert.equal(await reader(record)('OTHER'), null);
    assert.equal(await reader({ ...record, meshCount: 3 })(), null);
    for (const mass of [{ source: 'surface', solidCount: 0 }, stepMass]) {
        const atomic = { ...record, meshes: [{ ...chunk, chunkCount: undefined, chunkIndex: undefined, stepMass: mass }] };
        assert.equal(await reader(atomic)(), atomic);
    }
    const plain = { sourceDigest, engine: 'standard', meshes: [{ ...chunk, chunkIndex: undefined, chunkCount: undefined, stepMass: undefined }] };
    assert.equal(await reader(plain)(), plain);
    assert.equal(await reader(plain)('SHA', 'xcaf'), null);
    assert.equal(await reader(record)('SHA', 'large'), null);
    assert.equal(await reader(record)('SHA', 'xcaf'), record);
});

test('열린 XCAF 조립품은 원본·설정과 현재 형상이 모두 일치할 때만 다시 쓴다', () => {
    const key = { options: 'auto|xcaf-relative-v1', bytes: 128, hash: 'SHA', engine: 'xcaf' };
    const attribute = array => ({ array, version: 0 });
    const group = { name: 'assembly', children: record.meshes.map((mesh, i) => ({
        isMesh: true, userData: { stepShapeId: i + 1 },
        geometry: { index: attribute(mesh.indices), attributes: {
            position: attribute(mesh.positions), normal: attribute(new Float32Array(9))
        } }
    })) };
    const models = [{ children: [group] }];
    rememberOpenStep(group, { key, meshes: record.meshes });
    const reopened = findOpenStep(models, key);
    assert.equal(reopened.engine, 'xcaf');
    assert.equal(reopened.meshes.length, 2);
    assert.equal(reopened.meshes[0].positions, chunk.positions);
    assert.deepEqual(measureStepGeometry(reopened.meshes), stepMass);
    for (const changed of [{ hash: 'OTHER' }, { options: 'high' }, { bytes: 129 }])
        assert.equal(findOpenStep(models, { ...key, ...changed }), null);
    group.children[1].geometry.attributes.position.version++;
    assert.equal(findOpenStep(models, key), null);
});

test('구 탭이 DB 업그레이드를 차단해도 연속 캐시 조회는 즉시 원본으로 돌아간다', async () => {
    const handlers = {};
    let calls = 0;
    const state = {};
    const db = { closed: false, close() { this.closed = true; } };
    const context = vm.createContext({
        state, window: { indexedDB: { open() {
            calls++;
            return { result: db, addEventListener(type, fn) { handlers[type] = fn; } };
        } } },
        STEP_IMPORT_CACHE_DB_NAME: 'test', STEP_IMPORT_CACHE_VERSION: 6
    });
    vm.runInContext(definitions, context);
    const first = context.openStepImportCacheDb();
    handlers.blocked();
    assert.equal(await first, null);
    assert.equal(context.openStepImportCacheDb(), first);
    assert.equal(calls, 1);
    handlers.success();
    assert.equal(db.closed, true);
    const next = context.openStepImportCacheDb();
    assert.notEqual(next, first);
    handlers.success();
    assert.equal(await next, db);
    db.onversionchange();
    assert.equal(state.stepImportCacheDbPromise, null);
});
