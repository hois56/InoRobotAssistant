import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const workerSource = readFileSync(new URL('../../2_3DSimulation/step-import-worker.js', import.meta.url), 'utf8');
const mainSource = readFileSync(new URL('../../2_3DSimulation/main.js', import.meta.url), 'utf8');
const encode = text => new TextEncoder().encode(text).buffer;
const fixtureStep = `ISO-10303-21;HEADER;FILE_DESCRIPTION(('ignore; PRODUCT(''text'')'),'2;1');ENDSEC;DATA;
/* PRODUCT('fake','fake','CAD_Lightweight merged part',()); */
#11=PRODUCT('same','합친 부품','CAD_Lightweight merged part',(#900));
#12=PRODUCT('same','합친 부품','CAD_Lightweight merged part v2',(#900));
#13=PRODUCT('same','합친 부품','',(#900));
#21=PRODUCT_DEFINITION_FORMATION('','',#11);#22=PRODUCT_DEFINITION_FORMATION('','',#12);
#23=PRODUCT_DEFINITION_FORMATION('','',#13);
#31=PRODUCT_DEFINITION('design','',#21,#901);#32=PRODUCT_DEFINITION('design','',#22,#901);#33=PRODUCT_DEFINITION('design','',#23,#901);
#41=NEXT_ASSEMBLY_USAGE_OCCURRENCE('1','O''Brien \\X2\\D569CE5C\\X0\\','',#50,#31,$);
#42=NEXT_ASSEMBLY_USAGE_OCCURRENCE('2','합친 부품','',#50,#32,$);
#43=NEXT_ASSEMBLY_USAGE_OCCURRENCE('3','합친 부품','',#50,#33,$);
#99=CARTESIAN_POINT('PRODUCT; not metadata',(1.2345678901234567,-0.,3.));ENDSEC;END-ISO-10303-21;`;

function fixture(nativeReader = null) {
    const messages = []; let handler;
    const context = vm.createContext({ Float32Array, Uint8Array, Uint16Array, Uint32Array, ArrayBuffer,
        DataView, TextEncoder, TextDecoder, Symbol, performance, console, setTimeout, clearTimeout,
        importScripts() {}, occtimportjs: async () => ({ ReadStepFile: nativeReader }),
        self: { addEventListener(_type, callback) { handler = callback; },
            postMessage(message, transfer) { messages.push(structuredClone(message, { transfer })); } }
    });
    vm.runInContext(workerSource, context);
    return { context, messages, parse: fileBuffer => handler({ data: { type: 'parse', requestId: 1, fileBuffer } }) };
}

test('CAD_Lightweight marker는 PRODUCT/NAUO 참조로 식별하고 같은 이름의 일반 제품은 변경하지 않는다', () => {
    const { context } = fixture(); const original = encode(fixtureStep);
    const prepared = context.prepareMergedStepImport(original);
    const tagged = new TextDecoder().decode(prepared.fileBuffer);
    assert.equal(prepared.mergedTags.size, 4);
    assert.equal(prepared.mergedTags.get('__CADLW_OCC_41__').name, "O'Brien 합친");
    assert.equal(prepared.mergedTags.get('__CADLW_OCC_42__').name, '합친 부품');
    assert.match(tagged, /#13=PRODUCT\('same','합친 부품','',/);
    assert.match(tagged, /#43=NEXT_ASSEMBLY_USAGE_OCCURRENCE\('3','합친 부품'/);
    assert.match(tagged, /1\.2345678901234567,-0\.,3\./);
    assert.equal(new TextDecoder().decode(original), fixtureStep, 'Original transferred source remains unchanged');
    assert.match(tagged, /ignore; PRODUCT\(''text''\)/);
});

test('일반 STEP은 사전 검사에서 원본을 재사용하고 이스케이프된 병합 표시는 계속 인식한다', () => {
    const { context } = fixture();
    const plain = encode("#3=PRODUCT('part','plain','',(#900)); #4=DIRECTION('',(0.,1.,0.));");
    const untagged = context.prepareMergedStepImport(plain);
    assert.equal(untagged.fileBuffer, plain);
    assert.equal(untagged.mergedTags.size, 0);
    const escaped = encode("#5=PRODUCT('part','named','\\X2\\0043\\X0\\AD_Lightweight merged part',(#900));");
    const tagged = context.prepareMergedStepImport(escaped);
    assert.equal(tagged.mergedTags.get('__CADLW_PRODUCT_5__').name, 'named');
});

test('표시명이 같은 합친 제품들은 occurrence별 ID를 유지하고 일반 여러 솔리드는 계속 구분한다', () => {
    const { context } = fixture(); const { mergedTags } = context.prepareMergedStepImport(encode(fixtureStep));
    const root = { children: [
        { name: '__CADLW_OCC_41__', children: [{ name: 'Solid A', meshes: [0] }, { name: 'Solid B', meshes: [1] }] },
        { name: '__CADLW_OCC_42__', meshes: [2, 3] },
        { name: '합친 부품', meshes: [4, 5] }
    ] };
    const parts = context.indexStepHierarchy(root, [], mergedTags);
    assert.equal(parts.get(0).partId, parts.get(1).partId);
    assert.equal(parts.get(2).partId, parts.get(3).partId);
    assert.notEqual(parts.get(0).partId, parts.get(2).partId);
    assert.equal(parts.get(0).parentPartId, undefined);
    assert.equal(parts.get(0).mergedAtomic, true);
    assert.notEqual(parts.get(4).partId, parts.get(5).partId);
    assert.equal(parts.get(4).parentPartId, 'cad-part-2');
});

function nativeMesh(color, offset = 0) {
    return { color, attributes: {
        position: { array: new Float32Array([offset, 0, 0, offset + 1, 0, 0, offset, 1, 0]) },
        normal: { array: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]) }
    }, index: { array: new Uint32Array([0, 1, 2]) }, brep_faces: [{ first: 0, last: 0 }] };
}

test('표준 Worker는 표시명이 같은 합친 제품마다 색상을 유지한 실제 메시 한 개를 보낸다', async () => {
    const { parse, messages } = fixture(bytes => {
        const text = new TextDecoder().decode(bytes);
        assert.match(text, /__CADLW_PRODUCT_11__/);
        return { success: true, root: { children: [
            { name: '__CADLW_OCC_41__', meshes: [0, 1] },
            { name: '__CADLW_OCC_42__', meshes: [2, 3] },
            { name: '합친 부품', meshes: [4, 5] }
        ] }, meshes: [nativeMesh([1, 0, 0]), nativeMesh([0, 0, 1], 10), nativeMesh([0, 1, 0], 20),
            nativeMesh([0, 0, 0], 30), nativeMesh([1, 1, 1], 40), nativeMesh([1, 1, 1], 50)] };
    });
    await parse(encode(fixtureStep));
    assert.equal(messages.at(-1).type, 'done');
    const meshes = messages.filter(message => message.type === 'mesh').map(message => message.mesh);
    const atomic = meshes.filter(mesh => mesh.mergedAtomic);
    assert.equal(atomic.length, 2); assert.equal(meshes.length, 4);
    assert.equal(new Set(atomic.map(mesh => mesh.partId)).size, 2);
    assert.deepEqual([...atomic[0].colors.slice(0, 3)], [1, 0, 0]);
    assert.deepEqual([...atomic[0].colors.slice(9, 12)], [0, 0, 1]);
    assert.deepEqual(atomic[0].brepFaces, [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
    assert.deepEqual([...atomic[0].positions.slice(9, 12)], [10, 0, 0]);
    assert.equal(atomic[0].materialGroups, undefined);
    assert.equal(atomic[0].parentPartId, undefined);
});

test('합친 메시의 공유 꼭짓점은 서로 다른 면 색상을 섞지 않고 삼각형·스냅 순서를 유지한다', () => {
    const { context } = fixture();
    const entry = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]),
        indices: new Uint32Array([0, 1, 2, 0, 3, 1]), normals: new Float32Array(12).fill(1),
        positionLength: 12, indexLength: 6, normalLength: 12,
        brepFaces: [{ first: 0, last: 0, color: [1, 0, 0] }, { first: 1, last: 1, color: [0, 0, 1] }] };
    const merged = context.packAtomicMergedStep([entry], { partId: 'one', partName: 'Merged' });
    assert.equal(merged.positions.length, 18);
    assert.deepEqual([...merged.positions.slice(0, 3)], [...merged.positions.slice(9, 12)]);
    assert.deepEqual([...merged.colors.slice(0, 3)], [1, 0, 0]);
    assert.deepEqual([...merged.colors.slice(9, 12)], [0, 0, 1]);
    assert.deepEqual([...merged.indices], [0, 1, 2, 3, 4, 5]);
    assert.deepEqual(JSON.parse(JSON.stringify(merged.brepFaces)), [{ first: 0, last: 0 }, { first: 1, last: 1 }]);
});

test('대용량 XCAF도 marked 제품의 색상별 자식 형상을 한 개 부품·한 메시로 내보낸다', async () => {
    const { context, messages } = fixture();
    const document = { getRoots: () => [1], getChildren: label => label === 1 ? [2, 3] : [],
        getLabelInfo: label => ({ name: label === 1 ? '__CADLW_OCC_42__' : 'Solid', shapeHandle: 100 + label,
            hasColor: label !== 1, color: label === 2 ? [1, 0, 0] : [0, 0, 1] }), close() {} };
    const mesh = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        normals: new Float32Array(9).fill(1), indices: new Uint32Array([0, 1, 2]), faceGroups: new Uint32Array([0, 3, 99]) };
    const shapes = [];
    context.ensureLargeOcctKernel = async () => ({ importXCAFFromSTEP: () => document,
        meshShape(handle) { shapes.push(handle); return mesh; }, getRawModule: () => ({}), release() {}, releaseAll() {} });
    context.setTimeout = () => 1;
    await context.parseLargeStepFile({ fileBuffer: encode(fixtureStep) }, 1);
    assert.deepEqual(shapes, [102, 103]);
    const meshes = messages.filter(message => message.type === 'mesh');
    assert.equal(meshes.length, 1);
    const output = meshes[0].mesh;
    assert.equal(output.partName, '합친 부품');
    assert.equal(output.mergedAtomic, true);
    assert.deepEqual([...output.colors], [1,0,0, 1,0,0, 1,0,0, 0,0,1, 0,0,1, 0,0,1]);
    assert.equal(output.largeModelChunk, undefined);
    assert.equal(messages.at(-1).meshCount, 1);
});

test('Renderer와 새 가져오기 캐시는 단일 메시의 면별 색상을 유지한다', () => {
    // Mesh format 12 prevents reusing earlier flattened merged-face results.
    assert.ok(Number(mainSource.match(/const STEP_IMPORT_CACHE_VERSION = (\d+);/)?.[1]) >= 5);
    const getKey = vm.runInNewContext('(' + mainSource.match(/function getStepImportCacheKey\([^]*?\n\}/)[0] + ')');
    const key = getKey({ name: 'merged.step', size: 10, lastModified: 1 }, {});
    assert.ok(Number(key.match(/^step-mesh-v(\d+)-/)?.[1]) >= 12);
    class Geometry { constructor() { this.attributes = {}; } setAttribute(name, value) { this.attributes[name] = value; } setIndex(value) { this.index = value; } computeBoundingBox() {} computeBoundingSphere() {} }
    class Attribute { constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; } }
    class Mesh { constructor(geometry, material) { this.geometry = geometry; this.material = material; this.userData = {}; } }
    const material = { color: { values: [], fromArray(values) { this.values = values; }, toArray() { return this.values; }, setRGB(...values) { this.values = values; } } };
    const context = vm.createContext({ THREE: { BufferGeometry: Geometry, BufferAttribute: Attribute, Mesh }, Float32Array, Uint32Array, ArrayBuffer,
        createImportedPlacementMaterial: () => material, getValidatedStepBrepFaces: mesh => mesh.userData.stepBrepFaces,
        raycastStepMesh() {} });
    vm.runInContext(['createStepMeshFromWorker', 'stepMeshCacheBytes'].map(name => mainSource.match(new RegExp(`function ${name}\\([^]*?\\n\\}`))[0]).join('\n'), context);
    const definition = { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array([0, 1, 2]), colors: new Float32Array(9),
        color: [1, 1, 1], partId: 'one', partName: 'Merged', mergedAtomic: true };
    const mesh = context.createStepMeshFromWorker(definition, 0, 'tool');
    assert.equal(mesh.raycast, context.raycastStepMesh);
    assert.equal(mesh.geometry.attributes.color.array, definition.colors);
    assert.equal(mesh.material.vertexColors, true); assert.equal(Array.isArray(mesh.material), false);
    assert.equal(mesh.userData.cadParentPartKey, undefined);
    assert.equal(context.stepMeshCacheBytes([definition]), 120);
});

test('병합 제품에 실제 STEP 면 스타일 재정의가 있을 때만 XCAF로 승격한다', async () => {
    const { context, messages, parse } = fixture(() => { throw new Error('Standard engine must not flatten these colors'); });
    const withOverride = fixtureStep.replace('ENDSEC;END-ISO-10303-21;', "#100=OVER_RIDING_STYLED_ITEM('',(#200),#300,#400);ENDSEC;END-ISO-10303-21;");
    const decoy = fixtureStep.replace('ENDSEC;END-ISO-10303-21;', "/* #100=OVER_RIDING_STYLED_ITEM('',(#200),#300,#400); */ #101=PRODUCT('literal OVER_RIDING_STYLED_ITEM', '', '', ());ENDSEC;END-ISO-10303-21;");
    assert.equal(context.prepareMergedStepImport(encode(decoy)).hasMergedFaceStyles, false);
    assert.equal(context.prepareMergedStepImport(encode(withOverride)).hasMergedFaceStyles, true);
    assert.notEqual(context.prepareMergedStepImport(encode(withOverride.replace(/CAD_Lightweight merged part(?: v2)?/g, 'Ordinary part'))).hasMergedFaceStyles, true);
    let adopted = null;
    context.parseLargeStepFile = async (message, requestId, prepared) => {
        adopted = { engine: message.engine, requestId, tags: prepared.mergedTags.size, source: new TextDecoder().decode(prepared.fileBuffer) };
    };
    await parse(encode(withOverride));
    assert.equal(adopted.engine, 'xcaf');
    assert.equal(adopted.requestId, 1);
    assert.equal(adopted.tags, 4);
    assert.match(adopted.source, /__CADLW_PRODUCT_11__/);
    assert.match(adopted.source, /#100=OVER_RIDING_STYLED_ITEM/);
    assert.equal(messages.some(message => message.type === 'error'), false);
});
