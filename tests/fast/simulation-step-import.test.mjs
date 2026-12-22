import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const workerSource = readFileSync(new URL('../../2_3DSimulation/step-import-worker.js', import.meta.url), 'utf8');

test('Tool 하중 계산은 세부 부품만 사용하고 기존 조립품의 재질 설정을 이어받는다', () => {
    const source = readFileSync(new URL('../../2_3DSimulation/main.js', import.meta.url), 'utf8');
    const context = vm.createContext({
        getImportedModelParts: model => model.parts,
        normalizeToolLoadProperties: value => value,
        TOOL_LOAD_MATERIALS: { aluminum: { densityKgPerMm3: 0.0000027 } },
        uiText: value => value
    });
    vm.runInContext(['modelTreeDisplayName', 'displayNameForModelPart', 'getToolLoadPartRoots', 'getToolLoadPartKey', 'getToolLoadPartSettings'].map(name => source.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0]).join('\n'), context);
    const model = { parts: [{ userData: { modelPartAggregate: true, cadPartKey: 'old' } },
        { userData: { cadPartKey: 'body', cadParentPartKey: 'old' } },
        { userData: { cadPartKey: 'rod', cadParentPartKey: 'old' } }],
        userData: { toolLoadProperties: { partMaterials: { old: { densityKgPerMm3: 0.0000078 }, rod: { densityKgPerMm3: 0.000003 } } } } };
    assert.equal(context.getToolLoadPartRoots(model).length, 2);
    assert.deepEqual(Array.from(context.getToolLoadPartSettings(model), setting => setting.densityKgPerMm3), [0.0000078, 0.000003]);
});

test('하나의 STEP 좌표 노드에 속한 여러 실제 부품을 이름과 개별 ID로 구분한다', () => {
    const context = vm.createContext({});
    vm.runInContext(workerSource.match(/function indexStepHierarchy\([\s\S]*?\n\}/)[0], context);
    const root = { name: '', children: [{ name: 'Coordinate frame', children: [{ name: 'Coordinate frame', meshes: [0, 1, 2] }] }] };
    const meshes = [{ name: 'Cylinder body' }, { name: 'Cylinder rod' }, { name: 'Cylinder rod' }];
    const parts = context.indexStepHierarchy(root, meshes);
    assert.equal(new Set([...parts.values()].map(part => part.partId)).size, 3);
    assert.deepEqual([...parts.values()].map(part => part.partName), meshes.map(mesh => mesh.name));
    assert.ok([...parts.values()].every(part => part.parentPartId === 'cad-part-0-0'));
    assert.equal(parts.get(1).assemblyPath.at(-1).id, 'cad-part-0-0');
    const single = context.indexStepHierarchy({ children: [{ name: 'Original part', meshes: [0] }] }, meshes).get(0);
    assert.equal(single.partId, 'cad-part-0');
    assert.equal(single.partName, 'Original part');
    assert.equal(single.parentPartId, undefined);
});

function fixture({ heapBytes = 1024, assembly = false, failPart = false } = {}) {
    const messages = [];
    const timers = new Map();
    const calls = { init: 0, released: 0, disposed: 0, parameters: [], direct: 0, closed: 0 };
    let handler;
    let failImport = false;
    const mesh = {
        positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0]),
        indices: new Uint32Array([2, 0, 1, 0, 3, 1]),
        faceGroups: new Uint32Array([0, 3, 101, 3, 3, 102])
    };
    const kernel = {
        importStep() { calls.direct += 1; if (failImport) throw new Error('invalid STEP'); return 1; },
        meshShape(shape, parameters) { calls.parameters.push(parameters); if (failPart && shape === 12) throw new Error('part failed'); return mesh; },
        release() {},
        releaseAll() { calls.released += 1; },
        getRawModule() { return { HEAPU8: { byteLength: heapBytes } }; },
        [Symbol.dispose]() { calls.disposed += 1; }
    };
    if (assembly) kernel.importXCAFFromSTEP = () => ({
        getRoots: () => [1],
        getChildren: label => label === 1 ? [2, 3] : [],
        getLabelInfo: label => ({ name: label === 1 ? 'Assembly' : 'Bolt', shapeHandle: label === 1 ? 10 : 10 + label, hasColor: true, color: [1, 0, 0] }),
        close() { calls.closed += 1; }
    });
    const context = vm.createContext({
        Float32Array, Uint8Array, Uint16Array, Uint32Array, ArrayBuffer, DataView, TextDecoder, Symbol, performance,
        console, setTimeout(callback) { const id = timers.size + 1; timers.set(id, callback); return id; },
        clearTimeout(id) { timers.delete(id); },
        __loadLargeModule: async () => ({ OcctKernel: { init: async () => { calls.init += 1; return kernel; } } }),
        self: {
            addEventListener(_type, callback) { handler = callback; },
            postMessage(message, transfer) { messages.push(structuredClone(message, { transfer })); }
        }
    });
    vm.runInContext(workerSource.replace('import(LARGE_OCCT_MODULE_URL)', '__loadLargeModule()')
        .replace(/import\('\.\/step-assembly-partitions\.mjs[^']*'\)/, '__loadPartitions()'), context);
    const parse = (id = 1) => handler({ data: {
        type: 'parse', engine: 'large', requestId: id, fileBuffer: new ArrayBuffer(8),
        fileName: 'fixture.step', parameters: { linearDeflectionAbsolute: 0.125, angularDeflection: 0.25 }
    } });
    return { context, calls, messages, timers, mesh, kernel, parse, fail: () => { failImport = true; } };
}

test('STEP 연속 가져오기는 엔진을 재사용하고 매번 형상을 정리한다', async () => {
    const { parse, calls, messages, timers } = fixture();
    await parse(1);
    await parse(2);
    assert.equal(calls.init, 1);
    assert.equal(calls.released, 2);
    assert.equal(calls.disposed, 0);
    assert.equal(timers.size, 1);
    assert.equal(messages.filter(message => message.type === 'done').length, 2);
    for (const { timings } of messages.filter(message => message.type === 'done')) {
        for (const phase of ['engineInitMs', 'readingMs', 'tessellationMs', 'packingMs', 'totalMs']) {
            assert.ok(Number.isFinite(timings[phase]) && timings[phase] >= 0, phase);
        }
    }
    for (const parameters of calls.parameters) {
        assert.equal(parameters.linearDeflection, 0.125);
        assert.equal(parameters.angularDeflection, 0.25);
    }
    [...timers.values()][0]();
    assert.equal(calls.disposed, 1);
    await parse(3);
    assert.equal(calls.init, 2);
});

test('세부 부품의 기존 색상 경로는 같은 색 묶음과 크기별 청크 순서를 보존한다', () => {
    const { context } = fixture();
    const mesh = color => ({ color, attributes: { position: { array: new Float32Array(9) } }, index: { array: new Uint32Array([0, 1, 2]) } });
    const meshes = [mesh([1, 0, 0]), mesh([0, 0, 1]), mesh([1, 0, 0])];
    const root = { children: [{ name: 'Coordinate frame', meshes: [0, 1, 2] }] };
    const parts = context.indexStepHierarchy(root, meshes);
    assert.deepEqual(Array.from(context.indexLegacyStepMeshes(meshes, parts), ([index, value]) => [index, value]), [[0, 0], [2, 0], [1, 1]]);
    meshes[0].attributes.position.array = new Float32Array(1572864);
    assert.deepEqual(Array.from(context.indexLegacyStepMeshes(meshes, parts), ([index, value]) => [index, value]), [[0, 0], [2, 1], [1, 2]]);
});

test('대용량 조립 STEP는 직접 변환 성공 여부와 관계없이 부품 구분을 보존한다', async () => {
    const { parse, calls, messages } = fixture({ assembly: true });
    await parse();
    const meshes = messages.filter(message => message.type === 'mesh').map(message => message.mesh);
    assert.equal(calls.direct, 0);
    assert.equal(new Set(meshes.map(mesh => mesh.partId)).size, 2);
    assert.deepEqual(meshes.map(mesh => mesh.partName), ['Bolt', 'Bolt']);
    assert.deepEqual(meshes.map(mesh => mesh.color), [[1, 0, 0], [1, 0, 0]]);
    assert.equal(calls.closed, 1);
    assert.equal(messages.at(-1).segmented, true);
});

test('STEP 미리보기는 모든 형상을 먼저 전송하고 삼각분할로 손상되지 않은 솔리드를 측정한다', async () => {
    const { context, kernel, messages, mesh } = fixture({ assembly: true });
    const triangulated = new Set();
    const measured = [];
    kernel.copy = id => id + 100;
    kernel.meshShape = id => { triangulated.add(id); return mesh; };
    kernel.getSubShapes = id => [id];
    kernel.isValid = id => { measured.push(id); return !triangulated.has(id); };
    kernel.getVolume = () => 20;
    kernel.getCenterOfMass = () => ({ x: 2, y: 3, z: 4 });
    kernel.getInertia = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
    await context.handleStepImportMessage({ data: { type: 'parse', requestId: 77, engine: 'large',
        previewBeforeMass: true, fileBuffer: new ArrayBuffer(8) } });
    const chunks = messages.filter(m => m.type === 'mesh').map(m => m.mesh);
    assert.equal(chunks.length, 2);
    assert.ok(chunks.every(m => m.stepMass.source === 'pending'));
    assert.ok(messages.findIndex(m => m.phase === 'mass') > messages.findLastIndex(m => m.type === 'mesh'));
    assert.equal(messages.at(-1).type, 'done');
    assert.deepEqual(messages.at(-1).measurements.map(([id, mass]) => [id, mass.volumeMm3]),
        chunks.map(m => [m.partId, 20]));
    assert.ok(measured.every(id => !triangulated.has(id)));
});

test('저메모리·일부 또는 전체 복사 실패 시 선측정하되 인라인·지연 물성을 섞지 않는다', async () => {
    for (const [deviceMemory, fail] of [[2, []], [8, [1]], [8, [2]], [8, [1, 2]]]) {
        const { context, kernel, messages, mesh } = fixture({ assembly: true });
        context.self.navigator = { deviceMemory };
        const triangulated = new Set();
        let copies = 0;
        kernel.copy = id => {
            if (fail.includes(++copies)) throw new Error('copy failed');
            return id + 100;
        };
        kernel.meshShape = id => { triangulated.add(id); return mesh; };
        kernel.getSubShapes = id => [id];
        kernel.isValid = id => !triangulated.has(id);
        kernel.getVolume = id => id % 100;
        kernel.getCenterOfMass = () => ({ x: 0, y: 0, z: 0 });
        kernel.getInertia = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
        await context.handleStepImportMessage({ data: { type: 'parse', requestId: 78, engine: 'large',
            previewBeforeMass: true, fileBuffer: new ArrayBuffer(8) } });
        assert.equal(copies, deviceMemory < 4 ? 0 : 2);
        assert.equal(messages.at(-1).type, 'done');
        const chunks = messages.filter(m => m.type === 'mesh').map(m => m.mesh);
        assert.equal(chunks.length, 2);
        if (deviceMemory < 4) {
            assert.deepEqual(chunks.map(m => m.stepMass.volumeMm3), [12, 13]);
            assert.equal(messages.at(-1).measurements, undefined);
        } else {
            assert.ok(chunks.every(m => m.stepMass.source === 'pending'));
            assert.deepEqual(messages.at(-1).measurements.map(([id, value]) => [id, value.volumeMm3]),
                chunks.map((m, i) => [m.partId, 12 + i]));
        }
        assert.equal(messages.some(m => m.phase === 'mass'), deviceMemory >= 4 && fail.length < 2);
    }
});

test('조립 STEP의 일부 부품 변환 실패를 성공으로 보고하지 않는다', async () => {
    const { parse, calls, messages } = fixture({ assembly: true, failPart: true });
    await parse();
    assert.equal(messages.at(-1).type, 'error');
    assert.equal(messages.some(message => message.type === 'done'), false);
    assert.equal(calls.closed, 1);
});

test('R35처럼 빈 배치 참조가 있는 STEP은 실제 부품의 ID와 면을 유지한다', async () => {
    const { parse, kernel, messages, mesh } = fixture({ assembly: true });
    kernel.meshShape = id => id === 12 ? { positions: new Float32Array(), indices: new Uint32Array() } : mesh;
    kernel.getShapeType = () => 'compound';
    kernel.subShapeHashes = id => id === 12 ? [] : [101, 102];
    await parse();
    assert.equal(messages.at(-1).type, 'done');
    assert.equal(messages.at(-1).emptyPartCount, 1);
    const meshes = messages.filter(item => item.type === 'mesh').map(item => item.mesh);
    assert.deepEqual(meshes.map(item => item.partId), ['cad-xcaf-0-1']);
    assert.equal(meshes[0].indices.length, 6);
});

test('면이 있는 부품의 빈 변환 결과와 형상이 전혀 없는 STEP은 계속 실패한다', async () => {
    for (const hasFace of [true, false]) {
        const { kernel, parse, messages } = fixture({ assembly: true });
        kernel.meshShape = () => ({ positions: new Float32Array(), indices: new Uint32Array() });
        kernel.getShapeType = () => 'compound';
        kernel.subShapeHashes = () => hasFace ? [101] : [];
        await parse();
        assert.equal(messages.at(-1).type, 'error');
        assert.equal(messages.some(item => item.type === 'done'), false);
    }
});

test('중첩 조립 참조는 반복 부품의 ID와 부모 회전·이동을 보존한다', () => {
    const { context } = fixture();
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
    const document = {
        getRoots: () => [1],
        getChildren: label => ({ 1: [2, 3], 20: [4] }[label] || []),
        getLabelInfo: label => ({ name: label === 40 ? 'Bolt' : '', isComponent: [2, 3, 4].includes(label), shapeHandle: label === 40 ? 100 : null }),
        getReferredLabel: label => ({ 2: 20, 3: 20, 4: 40 }[label]),
        getLocation: label => label === 2 ? [0, -1, 0, 100, 1, 0, 0, 0, 0, 0, 1, 0]
            : label === 4 ? [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30] : identity
    };
    const parts = context.collectXcafParts(document);
    assert.equal(parts.length, 2);
    assert.notEqual(parts[0].partId, parts[1].partId);
    assert.equal(parts[0].partName, 'Bolt');
    assert.deepEqual(Array.from(parts[0].placement), [0, -1, 0, 80, 1, 0, 0, 10, 0, 0, 1, 30]);
    assert.deepEqual(Array.from(parts[1].placement), [1, 0, 0, 10, 0, 1, 0, 20, 0, 0, 1, 30]);
    const getInfo = document.getLabelInfo;
    document.getLabelInfo = label => ({ ...getInfo(label), name: label === 4 ? 'NAUO42' : label === 40 ? 'Bolt' : '' });
    assert.equal(context.collectXcafParts(document)[0].partName, 'Bolt');
});

test('STEP 변환 실패 후에는 엔진을 폐기하고 다음 요청에서 초기화한다', async () => {
    const { parse, calls, messages, timers, fail } = fixture();
    await parse(1);
    fail();
    await parse(2);
    assert.equal(calls.init, 1);
    assert.equal(calls.disposed, 1);
    assert.equal(timers.size, 0);
    assert.match(messages.at(-1).message, /invalid STEP/);
    await parse(3);
    assert.equal(calls.init, 2);
});

test('STEP 메시 분할은 좌표·법선·삼각형 순서와 면 정보를 그대로 보존한다', () => {
    const { context, mesh } = fixture();
    const ranges = [{ first: 0, last: 0 }, { first: 1, last: 1 }];
    const lookup = new Uint32Array(mesh.positions.length / 3);
    const result = context.createLargeMeshChunk(mesh, ranges, true, lookup);
    assert.deepEqual([...result.positions], [0, 10, 0, 0, 0, 0, 10, 0, 0, 0, 0, 10]);
    assert.deepEqual([...result.normals], [0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0]);
    assert.deepEqual([...result.indices], [0, 1, 2, 1, 3, 2]);
    assert.deepEqual(JSON.parse(JSON.stringify(result.brepFaces)), [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
    assert.ok(lookup.every(value => value === 0));
    const next = context.createLargeMeshChunk(mesh, [{ first: 1, last: 1 }], true, lookup);
    assert.deepEqual([...next.indices], [0, 1, 2]);
    assert.deepEqual([...next.positions], [0, 0, 0, 0, 0, 10, 10, 0, 0]);
});

test('STEP 면 범위는 입력 형식, 여러 메시 병합과 대용량 분할에서 삼각형 번호를 유지한다', () => {
    const { context } = fixture();
    const plain = value => JSON.parse(JSON.stringify(value));
    // OCCT face groups arrive as flat (start, count, face) triples, objects or nested triples.
    assert.deepEqual(plain(context.modernFaceRanges(new Uint32Array([0, 6, 0, 6, 9, 1]))), [{ first: 0, last: 1 }, { first: 2, last: 4 }]);
    assert.deepEqual(plain(context.modernFaceRanges([{ first: 0, last: 1 }, { start: 2, count: 3 }])), [{ first: 0, last: 1 }, { first: 2, last: 4 }]);
    assert.deepEqual(plain(context.modernFaceRanges([[0, 3, 0], [3, 6, 1]])), [{ first: 0, last: 0 }, { first: 1, last: 2 }]);

    const bucket = context.createBucket([0.5, 0.5, 0.5]);
    const entry = () => ({ positions: new Float32Array(18), indices: new Uint16Array(6), normals: new Float32Array(18),
        brepFaces: [{ first: 0, last: 1 }], positionLength: 18, indexLength: 6, normalLength: 18, vertexCount: 6 });
    context.appendEntry(bucket, entry());
    context.appendEntry(bucket, entry());
    assert.deepEqual(plain(bucket.brepFaces), [{ first: 0, last: 1 }, { first: 2, last: 3 }]);

    const square = {
        positions: new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        faceGroups: vm.runInContext('new Int32Array([0, 3, 0, 3, 3, 0])', context)
    };
    const grouping = context.groupLargeMeshTriangleRanges(square);
    assert.equal(grouping.preservesFaces, true);
    assert.equal(grouping.groups.length, 1);
    const chunk = context.createLargeMeshChunk(square, grouping.groups[0], grouping.preservesFaces);
    assert.deepEqual([...chunk.indices], [0, 1, 2, 0, 2, 3]);
    assert.deepEqual(plain(chunk.brepFaces), [{ first: 0, last: 0 }, { first: 1, last: 1 }]);

    // Without face groups a large mesh is split into ordered, non-overlapping triangle ranges.
    const fallback = context.groupLargeMeshTriangleRanges({ positions: new Float32Array(9), indices: new Uint32Array(60000 * 3), normals: new Float32Array(9), faceGroups: null });
    assert.equal(fallback.preservesFaces, false);
    assert.equal(fallback.groups.length, 2);
    assert.ok(fallback.groups[0][0].last < fallback.groups[1][0].first);
});

test('동시에 전달된 STEP 요청도 하나의 엔진에서 순서대로 처리한다', async () => {
    const { parse, calls, messages } = fixture();
    await Promise.all([parse(1), parse(2), parse(3)]);
    assert.equal(calls.init, 1);
    assert.deepEqual(messages.filter(message => message.type === 'done').map(message => message.requestId), [1, 2, 3]);
});

test('큰 WASM 힙은 가져오기 직후 정리하여 계속 보관하지 않는다', async () => {
    const { parse, calls, timers } = fixture({ heapBytes: 513 * 1024 * 1024 });
    await parse(1);
    assert.equal(calls.disposed, 1);
    assert.equal(timers.size, 0);
    await parse(2);
    assert.equal(calls.init, 2);
});

test('바이트 배열을 노출하지 않는 변환기도 실제 WASM 메모리 크기로 정리한다', async () => {
    const { parse, calls, kernel } = fixture();
    kernel.getRawModule = () => ({ HEAPF32: { byteLength: 600 * 1024 * 1024 } });
    await parse();
    assert.equal(calls.disposed, 1);
});

test('대형 STEP 병렬 변환 실패 시 원본 전체를 한 번만 다시 읽고 일반 부품만 전달한다', async () => {
    const { context, messages, kernel } = fixture({ assembly: true });
    const original = new ArrayBuffer(8);
    Object.defineProperty(original, 'byteLength', { value: 80 * 1024 * 1024 });
    const inputs = [], attempts = [];
    const read = kernel.importXCAFFromSTEP;
    kernel.importXCAFFromSTEP = buffer => { inputs.push(buffer); return read(buffer); };
    context.self.navigator = { hardwareConcurrency: 8, deviceMemory: 8 };
    context.Worker = class {};
    context.console = { warn() {} };
    context.__loadPartitions = async () => ({
        convertStepPartitions(message, count) {
            attempts.push([message.fileBuffer, count]);
            throw new Error('failed partition');
        }
    });
    await context.handleStepImportMessage({ data: {
        type: 'parse', engine: 'large', requestId: 7, fileBuffer: original
    } });
    assert.deepEqual(attempts, [[original, 3]]);
    assert.deepEqual(inputs, [original]);
    assert.deepEqual(messages.filter(m => m.type === 'mesh').map(m => m.mesh.partId), ['cad-xcaf-0-0', 'cad-xcaf-0-1']);
    assert.equal(messages.at(-1).type, 'done');
    assert.equal(messages.at(-1).partCount, 2);
    assert.equal(messages.at(-1).requestId, 7);
});

test('배열 일괄 복사는 중첩 배열과 정점 인덱스 오프셋의 기존 결과를 보존한다', () => {
    const { context } = fixture();
    for (const source of [[1, 2, 3], new Uint32Array([1, 2, 3]), [[1, 2], [3]], [1, [2, 3]]]) {
        assert.equal(context.numericArrayLength(source), 3);
        for (const offset of [0, 7]) {
            const target = new Uint32Array(5);
            assert.equal(context.copyNumbers(source, target, 1, offset), 4);
            assert.deepEqual([...target], [0, 1 + offset, 2 + offset, 3 + offset, 0]);
        }
    }
    for (const source of [[-0, -1e-100, 1], new Float32Array([-0, 0, 1])]) {
        const target = new Float32Array(3);
        context.copyNumbers(source, target, 0);
        assert.equal(Object.is(target[0], -0), false);
        const expected = Float32Array.from(source, value => Number(value) + 0);
        assert.deepEqual(target, expected);
    }
});

test('희소 정점의 Map 경로와 빠른 경로는 면 정보가 없어도 같은 결과를 만든다', () => {
    const { context, mesh } = fixture();
    const ranges = [{ first: 0, last: 1 }];
    const fallback = context.createLargeMeshChunk(mesh, ranges, false);
    const fast = context.createLargeMeshChunk(mesh, ranges, false, new Uint32Array(mesh.positions.length / 3));
    for (const property of ['positions', 'indices', 'normals']) assert.deepEqual(fast[property], fallback[property]);
    assert.equal(fast.brepFaces, null);
});

test('대용량 STEP 색상 조회는 동일 이름의 부품을 구별하고 JSON만 읽은 뒤 이름과 임시 파일을 정리한다', () => {
    const { context } = fixture();
    const json = Buffer.from(JSON.stringify({
        scene: 0, scenes: [{ nodes: [0, 1] }],
        nodes: [{ name: '__inorobot_color_1', mesh: 0 }, { name: '__inorobot_color_2', mesh: 1 }],
        meshes: [
            { primitives: [{ indices: 0, material: 0 }] },
            { primitives: [{ indices: 1, material: 1 }] }
        ],
        materials: [
            { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
            { pbrMetallicRoughness: { baseColorFactor: [0, 0, 0, 1] } }
        ], accessors: [{ count: 6 }, { count: 3 }]
    }));
    const glb = Buffer.alloc(20 + json.length + 1024 * 1024);
    glb.writeUInt32LE(0x46546c67, 0); glb.writeUInt32LE(2, 4); glb.writeUInt32LE(glb.length, 8);
    glb.writeUInt32LE(json.length, 12); glb.writeUInt32LE(0x4e4f534a, 16); json.copy(glb, 20);
    const names = new Map([[1, 'Same name'], [2, 'Same name']]);
    const reads = []; let unlinked = 0, closed = 0;
    const fs = {
        open: () => ({}), close: () => { closed++; }, unlink: () => { unlinked++; },
        read(_stream, target, offset, length, position) { reads.push(length); target.set(glb.subarray(position, position + length), offset); return length; }
    };
    const document = {
        setName(label, name) { names.set(label, name); },
        exportGLTF(options) {
            assert.deepEqual([...names.values()], ['__inorobot_color_1', '__inorobot_color_2']);
            const result = options.fs.readFile('/colors.glb'); options.fs.unlink('/colors.glb'); return result;
        }
    };
    const styles = context.readXcafSurfaceStyles({ getRawModule: () => ({ FS: fs }) }, document, new Map(names), {});
    assert.deepEqual(JSON.parse(JSON.stringify(styles.get('1'))), [{ color: [1, 0, 0], indexCount: 6 }]);
    assert.deepEqual(JSON.parse(JSON.stringify(styles.get('2'))), [{ color: [0, 0, 0], indexCount: 3 }]);
    assert.deepEqual([...names.values()], ['Same name', 'Same name']);
    assert.deepEqual(reads, [20, json.length]);
    assert.equal(unlinked, 1); assert.equal(closed, 1);
});

test('대용량 STEP의 서로 다른 면 색상은 형상과 면 스냅 범위를 바꾸지 않고 전달한다', () => {
    const { context, mesh, messages } = fixture();
    const part = { partId: 'cad-1', color: [0.75, 0.78, 0.84] };
    const styles = [{ color: [1, 0, 0], indexCount: 3 }, { color: [0, 0, 1], indexCount: 3 }];
    const colored = context.resolveLargeStepSurfaceColors(mesh, part, styles);
    context.postLargeMeshChunks(mesh, { fileName: 'colors.step' }, 1, colored);
    const result = messages.find(message => message.type === 'mesh').mesh;
    assert.deepEqual(result.materialGroups, [
        { start: 0, count: 3, color: [1, 0, 0] }, { start: 3, count: 3, color: [0, 0, 1] }
    ]);
    assert.deepEqual(result.brepFaces, [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
    assert.throws(() => context.resolveLargeStepSurfaceColors(mesh, part, styles.slice(1)), /surface|face/i);
});
