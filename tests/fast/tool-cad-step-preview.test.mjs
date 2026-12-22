
import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareStepShellPreview, tessellateStepShellPreview } from '../../3_ToolSelector/step-shell-preview.mjs';

function fixture() {
  const outerFaces = Array.from({ length: 6000 }, (_, i) => '#' + (100 + i));
  return [
    'ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('AUTOMOTIVE_DESIGN'));", 'ENDSEC;', 'DATA;',
    "#1=PRODUCT('1','Demo '' part','',(#21));",
    "#2=SHAPE_REPRESENTATION('',(#6,#13),#20);",
    "#3=ADVANCED_BREP_SHAPE_REPRESENTATION('',(#7,#11),#20);",
    "#4=SHAPE_REPRESENTATION_RELATIONSHIP('','',#2,#3);",
    '#5=SHAPE_DEFINITION_REPRESENTATION(#22,#2);',
    "#6=AXIS2_PLACEMENT_3D('',#23,$,$);",
    "#7=BREP_WITH_VOIDS('outside',#8,(#9));",
    "#8=CLOSED_SHELL('',(" + outerFaces.join(',') + '));',
    "#9=ORIENTED_CLOSED_SHELL('',*,#10,.F.);",
    "#10=CLOSED_SHELL('',(#16));",
    "#11=MANIFOLD_SOLID_BREP('',#12);",
    "#12=CLOSED_SHELL('',(#17));",
    "#13=SHELL_BASED_SURFACE_MODEL('',(#14));",
    "#14=OPEN_SHELL('',(#18));",
    "#16=ADVANCED_FACE('',(#24),#25,.T.);",
    "#17=ADVANCED_FACE('',(#24),#25,.T.);",
    "#18=ADVANCED_FACE('',(#24),#25,.T.);",
    "#26=STYLED_ITEM('',(#27),#100);",
    ...outerFaces.map(id => id + "=ADVANCED_FACE('',(#24),#25,.T.);"),
    'ENDSEC;', 'END-ISO-10303-21;'
  ].join('\n');
}

test('빠른 표시용 STEP은 큰 외피면과 내부 공동, 남은 솔리드 및 표면 색상 참조를 보존한다', () => {
  const input = fixture(), preview = prepareStepShellPreview(input);
  assert.ok(preview);
  const { source, ...topology } = preview;
  assert.deepEqual(topology, { faceCount: 6003, shellCount: 11, solidCount: 1 });
  assert.match(input, /#7=BREP_WITH_VOIDS\('outside',#8,\(#9\)\);/); // immutable exact CAD
  assert.doesNotMatch(source, /#8=CLOSED_SHELL/);
  assert.match(source, /#7=SHELL_BASED_SURFACE_MODEL\('outside',\(#6100,#6101,#6102,#6103,#6104,#6105,#6106,#6107,#9\)\);/);
  assert.match(source, /#9=ORIENTED_CLOSED_SHELL\('',\*,#10,\.F\.\);/);
  assert.match(source, /#3=SHAPE_REPRESENTATION/);
  assert.match(source, /#11=MANIFOLD_SOLID_BREP/);
  assert.match(source, /#13=SHELL_BASED_SURFACE_MODEL/);
  assert.match(source, /#26=STYLED_ITEM\('',\(#27\),#100\);/);
  assert.equal((source.match(/ADVANCED_FACE/g) || []).length, 6003);
  const split = [...source.matchAll(/#61\d{2}=OPEN_SHELL\('',\(([^)]*)\)\)/g)]
    .flatMap(m => m[1].split(','));
  assert.deepEqual(split, Array.from({ length: 6000 }, (_, i) => '#' + (i + 100)));
});

test('배치·별도 단위·공유 외피·손실 또는 검증하지 않은 구조는 미리보기를 생략한다', () => {
  const input = fixture();
  for (const sample of [
    input.replace("PRODUCT('1'", "PRODUCT('1 MAPPED_ITEM'"),
    input.replace('(#7,#11),#20', '(#7,#11),#31'),
    input.replace('#11=MANIFOLD_SOLID_BREP(\'\',#12);', '#11=MANIFOLD_SOLID_BREP(\'\',#8);'),
    input.replace('#9=ORIENTED_CLOSED_SHELL(\'\',*,#10,.F.);', '#9=ORIENTED_CLOSED_SHELL(\'\',*,#10,.T.);'),
    input.replace('#100=ADVANCED_FACE', '#100=UNSUPPORTED_FACE'),
    input.replace('#26=STYLED_ITEM(\'\',(#27),#100);', "#26=STYLED_ITEM('',(#27),#8);"),
    input.replace('#6000,', '#5999,'),
    input.replace('ENDSEC;\nEND-ISO-10303-21;', 'ENDSEC;\nDATA;ENDSEC;\nEND-ISO-10303-21;'),
    "ISO-10303-21;HEADER;ENDSEC;DATA;#1=CLOSED_SHELL('',(#2));ENDSEC;END-ISO-10303-21;"
  ]) assert.equal(prepareStepShellPreview(sample), null);
});

test('브라우저 미리보기는 원본대로 조립된 면만 렌더링하고 질량 데이터를 반환하지 않는다', () => {
  const prepared = { source: 'temporary', faceCount: 100, shellCount: 8, solidCount: 3 };
  const count = { face: 100, shell: 12, solid: 3 };
  let close = 0, release = 0;
  const kernel = {
    importXCAFFromSTEP(input) {
      assert.equal(input, 'temporary');
      return {
        getRoots: () => [1],
        getLabelInfo: () => ({ shapeHandle: 42, isComponent: false }),
        close: () => close++
      };
    },
    subShapeHashes: (_shape, type) => new Array(count[type]),
    meshShape(shape, config) {
      assert.equal(shape, 42);
      assert.deepEqual(config, { linearDeflection: 20, angularDeflection: 1.35, relative: false });
      return { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint32Array(3),
        faceGroups: new Uint32Array(300) };
    },
    release: () => release++
  };
  const mesh = tessellateStepShellPreview(kernel, prepared);
  assert.equal(mesh.indices.length, 3);
  assert.equal(mesh.stepMass, undefined);
  assert.deepEqual(mesh.topology, { faces: 100, shells: 8, solids: 3 });
  count.face--;
  assert.throws(() => tessellateStepShellPreview(kernel, prepared), /incomplete/);
  assert.equal(release, 2);
  assert.equal(close, 2);
});
