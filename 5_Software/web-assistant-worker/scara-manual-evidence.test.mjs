import test from 'node:test';
import assert from 'node:assert/strict';
import {isInScaraManualScope,scaraManualContext} from './scara-manual-evidence.mjs';

test('S7 and S10 technical specifications point to their respective table, not the S4 chapter',()=>{
 const s7=scaraManualContext('S7 J4 허용 부하 관성모멘트와 가반하중');
 const s10=scaraManualContext('Какой допустимый момент инерции J4 у S10?');
 assert.match(s7.evidence[0].url,/#page=85$/u);
 assert.match(s7.evidence[0].body,/Rated 0\.01 kg·m²; maximum 0\.12 kg·m².*rated 3 kg; maximum 7 kg/u);
 assert.match(s10.evidence[0].url,/#page=139$/u);
 assert.match(s10.evidence[0].body,/Rated 0\.02 kg·m²; maximum 0\.3 kg·m²/u);
 assert.equal(isInScaraManualScope({url:s7.evidence[0].url.replace('85','23')},s7),false);
 assert.equal(isInScaraManualScope(s7.evidence[0],s10),false);
 assert.equal(isInScaraManualScope(s10.evidence[0],s10),true);
});

test('variant, controller, cycle conditions, and unrelated prior context remain distinguished',()=>{
 const s7=scaraManualContext('7kg 스카라 스트로크, 사이클 타임, 컨트롤러');
 assert.match(s7.evidence[0].url,/#page=86$/u);
 assert.match(s7.evidence[0].body,/200 mm for standard models and 170 mm for cleanroom models.*IRCB501-4CD-INT.*2 kg payload/u);
 assert.deepEqual(scaraManualContext('S7 고방진 컨트롤러 모델').evidence,[]);
 assert.deepEqual(scaraManualContext('IR-S7-50Z02S-INT 관성').evidence,[]);
 assert.equal(scaraManualContext('R7H 설치 방향', 'S7 리치는?'),null);
 assert.deepEqual(scaraManualContext('J4 관성은?', 'S10 리치는?').families,[10]);
 assert.equal(scaraManualContext('S7 매뉴얼 다운로드 링크'),null);
});
