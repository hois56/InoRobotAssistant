import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hardwareFaqEvidence as ask} from './hardware-faq.mjs';
const body=(q,p)=>ask(q,p).map(x=>x.body).join(' ');
const pages=(q,p)=>ask(q,p).map(x=>Number(new URL(x.url).hash.slice(6)));
test('R7H repeatability is model-specific, with PDF page rather than printed-page link',()=>{
  assert.deepEqual(pages('IR-R7H-90S-INT 반복정밀도?'),[25]);
  assert.match(body('IR-R7H-90S-INT 반복정밀도?'),/±0\.02 mm/);
  assert.doesNotMatch(body('IR-R7H-90S-INT 반복정밀도?'),/70S|±0\.015/);
  assert.equal(ask('R7H repeatability')[0].title,'IR-R7H Series User Guide - Manipulator.PDF');
});
test('no invented absolute accuracy or R7H variant',()=>{
  assert.deepEqual(ask('R7H absolute accuracy?'),[]);
  assert.deepEqual(ask('R7H-150S-INT repeatability?'),[]);
});
test('R7H matching controller and mounting caveat',()=>{
  assert.deepEqual(pages('R7H 설치 방향 및 컨트롤러?'),[26]);
  assert.match(body('R7H 천장 설치되나'),/recalibration/);
  assert.match(body('R7H 어떤 제어기야'),/IRCB501-6LD-INT/);
});
test('S25 normal is default; capacity rated and max are different',()=>{
  const src=ask('S25 가반하중?'); assert.deepEqual(pages('S25 가반하중?'),[24]);
  assert.match(src[0].body,/rated load 10 kg; maximum load 25 kg/);
  assert.doesNotMatch(src[0].body,/Z36C|IR-S35-/u);
  assert.match(decodeURIComponent(src[0].url),/6_Document\/Hardware_manual\/SCARA\/EN\/IR-S25&S35-INT Series User Guide - Manipulator.pdf#page=24$/u);
});
test('S25/S35 clean strokes are not interchangeable',()=>{
  assert.match(body('S25 클린형 스트로크'),/360 mm/);
  assert.match(body('S35 클린형 스트로크'),/350 mm/);
  assert.deepEqual(pages('S35 클린형 스트로크'),[28]);
  assert.doesNotMatch(body('S35 클린형 스트로크'),/Z42S|120Z35C|360 mm/u);
});
test('S35 standard 1200 mm accuracy differs from other standard reaches',()=>{
  const b=body('S35-120Z42S-INT repeatability and weight');
  assert.match(b,/J1\+J2 ±0\.08 mm, J3 ±0\.01 mm, J4 ±0\.01°/);assert.match(b,/80\.5 kg/);assert.doesNotMatch(b,/80Z42S|100Z42S/);
});
test('do not fill absent SKU table cells with adjacent model/variant',()=>{
  assert.deepEqual(ask('IR-S25-120Z36C-INT 반복정밀도'),[]);
  assert.deepEqual(ask('S35-120Z35C-INT 하중'),[]);
  assert.deepEqual(ask('S25-100Z36C-INT 일반형 스트로크'),[]);
  assert.deepEqual(ask('S25-80Z42S-FOO 하중?'),[]);
  assert.deepEqual(ask('S35 일반형 설치 방향'),[]);
});
test('IRCB501 standard I/O and axes; exclude high protection and unknown cabinet variants',()=>{
  assert.deepEqual(pages('IRCB501-4AD-INT 디지털 입출력하고 외부축?'),[18,19]);
  assert.match(body('IRCB501-6LD-INT digital outputs?'),/16 inputs and 16 NPN outputs/);
  assert.match(body('IRCB501-4ED-INT cables?'),/encoder cable, power line and I\/O cable/);
  assert.deepEqual(ask('IRCB501-6ND-INT 입출력'),[]); assert.deepEqual(ask('IRCB501 고방진 컨트롤러 디지털 입출력'),[]);
});
test('followups keep model/variant, new model does not inherit old query model',()=>{
  assert.deepEqual(pages('그럼 J3 스트로크는?','S25 클린형 가반하중 얼마?'),[26]);
  assert.deepEqual(pages('그럼 IR-R7H-70S-INT는?','S25 일반형 반복정밀도?'),[25]);
  assert.deepEqual(ask('S4 무게는?','S25 본체 중량은?'),[]);
});
test('unrelated model-only/text + unqualified general requests get no facts',()=>{
  for(const q of ['S25','S25 price','7kg 스카라 도면','컨트롤러 전원 케이블','S2500 repeatability','XIR-S2500 specs'])assert.deepEqual(ask(q),[]);
});
test('multilingual technical terms, exact numbers',()=>{
  for(const q of ['R7H-70S-INT 重复定位精度','R7H-70S-INT độ chính xác','R7H-70S-INT tekrarlanabilirlik','R7H-70S-INT повторяемость'])assert.match(body(q),/±0\.015 mm/);
});
test('comparison supports distinct series and both S25 variants without duplicate links',()=>{
  assert.deepEqual(pages('S25 일반형 클린형 스트로크'),[25,26]);
  assert.deepEqual(pages('S25 S35 rated load'),[24,26]);
});
