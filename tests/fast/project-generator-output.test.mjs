import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { generateProjectSamples, repoRoot } from '../support/project-generator-samples.mjs';

const fixtureRoot = path.join(repoRoot, 'tests', 'fixtures', 'project-generator');

function plcFactors(model) {
  const plc = generateProjectSamples(model)['PLC_internal.pro'];
  return Array.from(plc.matchAll(/GetTorque\((\d+)\) \* ([\d.]+)/g), m => [Number(m[1]), m[2]]);
}

test('SPC25 INT model catalog and axis factors match the generated PLC', () => {
  const root = path.join(repoRoot, '4_ProjectGenerator');
  const resource = name => fs.readFileSync(path.join(root, 'Resources', name + '.csv'), 'utf8').trim();
  const models = ['Robot_model_6_axis','Robot_model_SCARA'].flatMap(name =>
    resource(name).split(/\r?\n/).filter(line => line.startsWith('IR-,')).map(line => line.replaceAll(',', '')));
  assert.equal(new Set(models).size, 28);
  const rows = resource('Robot_model_Torque').split(/\r?\n/).slice(1).map(row => row.split(','));
  assert.equal(rows.length, 136);
  for (const model of models) {
    assert.match(model, /-INT_\d{8}$/);
    const axes = rows.filter(row => row[0] === model);
    assert.equal(axes.length, model.startsWith('IR-R') ? 6 : 4, model);
    const expected = axes.map(([,axis,motor,ratio,peak,factor,type,percent],i) => {
      assert.equal(axis, 'J' + (i+1));
      const limit = Math.fround(Math.fround(+peak) * 1000) / (motor * ratio)
        * (+type ? 0.76923 : 1) * percent / 100;
      assert.equal(factor, (1000 / Math.min(3000, limit)).toFixed(6), model + axis);
      return [i+1, factor];
    });
    assert.deepEqual(plcFactors(model), expected, model);
  }
});

test('S60 and GS60 have distinct current factors and old projects retain their part number mapping', () => {
  const s60 = 'IR-S60-120Z40S5-A1LSSH-INT_01741335';
  const gs60 = 'IR-GS60-120Z40S5-C1LNSX-INT_01741178';
  assert.deepEqual(plcFactors(s60).map(x => x[1]), ['0.870496','0.912494','0.565012','0.907143']);
  assert.deepEqual(plcFactors(gs60).map(x => x[1]), ['0.609624','0.639366','0.450731','0.907143']);
  assert.deepEqual(plcFactors(gs60.replace('GS60','S60')), plcFactors(gs60));
  assert.match(generateProjectSamples(gs60)['main.pro'], /TLoad\.Mass = 60;/);
  for (const name of ['IR-R15H-145S5-C1NH_01741152','IR-R20H-120S5-INT','IR-R15H-145S5-C1NH-INT_01741446','IR-R20H-120S5-C1NH-INT_01741447']) {
    assert.deepEqual(plcFactors(name).map(x => x[1]), ['0.872858','0.872858','0.771039','0.593020','0.618180','0.970831']);
  }
});

test('프로젝트 생성기의 대표 로봇 프로그램과 데이터 결과가 기준과 일치한다', () => {
  const actual = generateProjectSamples();
  const expectedFiles = fs.readdirSync(fixtureRoot).filter(file => file.endsWith('.snapshot')).sort();
  const actualFiles = Object.keys(actual).map(file => `${file}.snapshot`).sort();

  assert.deepEqual(actualFiles, expectedFiles, '프로젝트 생성기 출력 파일 구성이 바뀌었습니다.');

  for (const [file, contents] of Object.entries(actual)) {
    const expected = fs.readFileSync(path.join(fixtureRoot, `${file}.snapshot`), 'utf8');
    assert.equal(contents, expected, `${file}의 생성 결과가 기준과 달라졌습니다. 결과를 검토한 뒤 의도된 변경일 때만 기준을 갱신하세요.`);
  }
});
