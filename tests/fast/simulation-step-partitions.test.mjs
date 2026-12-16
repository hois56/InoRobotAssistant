import assert from 'node:assert/strict';
import test from 'node:test';
import { splitStepAssembly, joinStepPartitions, convertStepPartitions } from '../../2_3DSimulation/step-assembly-partitions.mjs';

function assembly() {
    const records = ["#1=AXIS2_PLACEMENT_3D('',#2,$,$);", "#2=CARTESIAN_POINT('',(0.,0.,0.));",
        "#3=REPRESENTATION_CONTEXT('','');", "#4=PRESENTATION_STYLE_ASSIGNMENT(());",
        "#5=SHELL_BASED_SURFACE_MODEL('',(#2));", "#6=AXIS2_PLACEMENT_3D('',#2,$,$);"];
    const styles = [];
    for (let id = 10; id <= 90; id += 10) {
        records.push(
            `#${id}=SHAPE_REPRESENTATION('',(${id === 10 ? '#6,#5' : '#1'}),#3);`,
            `#${id + 1}=SHAPE_REPRESENTATION_RELATIONSHIP('','',#${id},#${id + 2});`,
            `#${id + 2}=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${id + 3}${id === 10 ? ',#6' : ''}),#3);`,
            `#${id + 3}=MANIFOLD_SOLID_BREP('test;''#12345${'x'.repeat(3000)}',#2);`,
            `#${id + 4}=STYLED_ITEM('',(#4),#${id + 3});`
        );
        styles.push('#' + (id + 4));
    }
    records.push(`#100=MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION('',(${styles.join(',')}),#3);`);
    return "ISO-10303-21;HEADER;ENDSEC;DATA;\n" + records.join('\n') + "\nENDSEC;END-ISO-10303-21;";
}
const encode = text => new TextEncoder().encode(text).buffer;
const decode = buffer => new TextDecoder().decode(buffer);

test('STEP 분할은 원본, 공통 배치와 스타일 참조를 보존하고 혼합 곡면을 본체와 함께 처리한다', () => {
    for (const count of [2, 3]) {
        const input = encode(assembly());
        const files = splitStepAssembly(input, count).map(decode);
        assert.equal(decode(input), assembly());
        assert.equal(files.length, count);
        for (const [index, text] of files.entries()) {
            assert.equal(text.includes('#5=SHELL_BASED_SURFACE_MODEL'), index === 0);
            assert.equal(text.includes('#11=SHAPE_REPRESENTATION_RELATIONSHIP'), index === 0);
            assert.ok(text.includes("test;''#12345"));
            assert.ok(text.endsWith('ENDSEC;END-ISO-10303-21;'));
            const syntax = text.replace(/'(?:''|[^'])*'/g, '');
            const ids = new Set(Array.from(syntax.matchAll(/#(\d+)=/g), m => m[1]));
            for (const [, id] of syntax.matchAll(/#(\d+)/g)) assert.ok(ids.has(id), '#' + id);
            for (let k = 10; k <= 90; k += 10) {
                assert.ok(ids.has(String(k)));
                assert.equal(ids.has(String(k + 4)), ids.has(String(k + 3)));
            }
        }
        for (let k = 10; k <= 90; k += 10) {
            assert.equal(files.filter(text => text.includes('#' + (k + 3) + '=')).length, 1);
        }
    }
});

test('지원 밖의 STEP 구문이나 공유 데이터가 많은 구조는 분할하지 않는다', () => {
    const input = assembly();
    for (const value of [input.replace('#2=CARTESIAN_POINT', '#2=/* comment */ CARTESIAN_POINT'),
        input.replace('ADVANCED_BREP_SHAPE_REPRESENTATION', 'OTHER'),
        input.replace('#2=CARTESIAN_POINT', '#2000000=CARTESIAN_POINT'),
        input.replace("POINT(''", "POINT('" + 'x'.repeat(input.length) + "'"),
        input.slice(0, -10)]) {
        assert.equal(splitStepAssembly(encode(value), 3), undefined);
    }
});

function results() {
    const pose = [1, 0, 0, 4, 0, 1, 0, 2, 0, 0, 1, 0];
    const path = [{ id: 'base', name: 'Root' }];
    const slots = () => ['B', 'A'].map(id => [id, [...pose], id, path]);
    const mesh = (id, chunkIndex = 0, chunkCount = 1) => ({
        partId: id, partName: id, assemblyPath: path, chunkIndex, chunkCount
    });
    return [
        { slots: slots(), partCount: 1, meshCount: 2, meshes: [mesh('A', 0, 2), mesh('A', 1, 2)] },
        { slots: slots(), partCount: 1, meshCount: 1, meshes: [mesh('B')] }
    ];
}

test('STEP 결과는 원래 부품 순서로 합치고 누락, 중복, 배치 및 경로 불일치를 거부한다', () => {
    const { meshes, partCount } = joinStepPartitions(results());
    assert.equal(partCount, 2);
    assert.deepEqual(meshes.map(m => m.partId), ['B', 'A', 'A']);
    for (const mutate of [
        rows => rows.pop(),
        rows => rows.push(rows[1]),
        rows => rows[0].meshes.pop(),
        rows => rows[0].slots.push(rows[0].slots[0]),
        rows => rows[0].meshes[0].chunkCount++,
        rows => rows[1].slots[0][1][3]++,
        rows => { rows[1].meshes[0].partName = 'Other'; },
        rows => { rows[1].meshes[0].assemblyPath = []; },
        rows => { rows[1].meshes[0].partId = 'C'; }
    ]) {
        const rows = results();
        mutate(rows);
        assert.throws(() => joinStepPartitions(rows), Error, String(mutate));
    }
});

test('분할 작업이 중단되면 모든 작업을 정리하며 재시도용 원본을 유지한다', async () => {
    const active = new Set(), progress = [], fileBuffer = encode(assembly());
    const old = { self: globalThis.self, Worker: globalThis.Worker };
    try {
        globalThis.self = { location: { href: 'worker.js' } };
        globalThis.Worker = class {
            constructor() { active.add(this); }
            postMessage(message, transfer) {
                assert.ok(message.partition);
                structuredClone(message, { transfer });
                this.onmessage({ data: { type: 'mesh', mesh: {} } });
                if (active.size === 2) this.onmessage({ data: { type: 'error', message: 'failed' } });
            }
            terminate() { active.delete(this); }
        };
        await assert.rejects(convertStepPartitions({ fileBuffer }, 2, message => progress.push(message)), /failed/);
        assert.equal(active.size, 0);
        assert.deepEqual(progress, []);
        assert.equal(decode(fileBuffer), assembly());
    } finally {
        for (const [key, value] of Object.entries(old)) {
            if (value === undefined) delete globalThis[key];
            else globalThis[key] = value;
        }
    }
});
