import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedProductResponse as reply,isCertificationQuestion as cert} from './product-evidence.mjs';
test('screenshot naming lists two complete models and every part in order',()=>{
 const r=reply('로봇 형번 뜻이 뭐야');
 assert.match(r.answer,/IR-S7-50Z20S-INT[\s\S]*7\. \*\*INT\*\*[\s\S]*IR-R4H-54S-INT[\s\S]*6\. \*\*INT\*\*/);
 assert.match(r.answer,/Z20[\s\S]*200 mm[\s\S]*6\. \*\*S/);
 assert.equal(r.sources.length,2);
 assert.doesNotMatch(reply('IR-S4-40Z15S-INT 형번 뜻').answer,/다관절/);
});
test('screenshot certificate intent overrides a previous model naming question',()=>{
 const r=reply('다관절 4kg짜리 인증이 뭐가 있어?','로봇 형번 뜻이 뭐야');
 for(const key of ['01057','01059','CE','cSGSus','FCC','Category 3'])assert.ok(r.answer.includes(key),key);
 assert.equal(r.sources.length,6);
 assert.ok(r.sources.every(x=>x.url.includes('/Certificate/')&&x.url.includes('#page=')));
});
test('configuration, scope and references do not cross models',()=>{
 assert.equal(reply('스카라 4kg 인증','R4H 인증'),null);
 assert.equal(reply('6축 7kg 인증','R4H 인증'),null);
 assert.equal(reply('IR-R4-56P-INT 인증'),null);
 assert.equal(reply('IR-R4H-54S-INT IRCB999-6ED 인증').sources.length,0);
 assert.match(reply('IR-R4H-54S-INT 고방진 KCs').answer,/01119/);
 assert.equal(reply('IR-R4H-54S-INT 고방진 FCC').sources.length,0);
 assert.match(reply('FCC는?','IR-R4H-54S-INT 인증').answer,/FCC Part 15B/);
 assert.equal(cert('다관절 4kg짜리 인증이 뭐가 있어?'),true);
 assert.equal(cert('다관절 4kg짜리 라인업이 뭐가 있어?'),false);
 assert.equal(cert('로그인 인증 번호'),false);
});

test('explicit cabinet scope never substitutes another suffix and survives certification follow-ups',()=>{
 for(const [robot,cabinet,type] of [
  ['IR-R4-56S-INT','IRCB501-6LD-ABC','CE'],
  ['IR-R4H-54S-INT','IRCB501-6ND-ABC','KCs'],
  ['IR-R4-56S-INT','IRCB501-6LD-INT-ABC','CE'],
  ['IR-R4-56S-INT','IRCB501-6LD-INT_ABC','CE'],
  ['IR-R4-56S-INT','IRCB501-6LD','CE']
 ]){
  const r=reply(robot+' '+cabinet+' '+type);
  assert.ok(r.answer.includes(cabinet));
  assert.equal(r.sources.length,0);
  assert.doesNotMatch(r.answer,/26-AB3EQ|24-AB2EQ|DoC/);
 }
 assert.match(reply('IR-R4-56S-INT IRCB501-6LD-INT CE').answer,/DoC.*IRCB501-6LD-INT/);
 assert.match(reply('IR-R4H-54S-INT IRCB501-6ND-INT KCs').answer,/01119/);
 assert.match(reply('IR-R4H-54S-INT 6ND KCs').answer,/01119/);
 assert.equal(reply('IR-R4-56S-INT IRCB501-6LD-INT IRCB501-6ND-ABC CE').sources.length,0);
 assert.equal(reply('CE?', 'IR-R4-56S-INT IRCB501-6LD-ABC').sources.length,0);
 assert.match(reply('KCs?', 'IR-R4H-54S-INT IRCB501-6ND-INT').answer,/01119/);
 assert.match(reply('6LD KCs?', 'IR-R4H-54S-INT IRCB501-6ND-INT').answer,/01059/);
});
