import test from 'node:test';
import assert from 'node:assert/strict';
import {familyCertificateResponse as f} from './family-certificate-evidence.mjs';
const lookup=(q,p='',lang='ko')=>f(q,p,lang);
const specs=[
 ['S7-50',null,'24-AB2EQ-01037',false],['S7-60',null,'24-AB2EQ-01038',false],['S7-70',null,'24-AB2EQ-01039',false],
 ['S10-60',null,'24-AB2EQ-01040',false],['S10-70',null,'24-AB2EQ-01041',false],['S10-80',null,'24-AB2EQ-01042',false],
 ['S7-50','4MD','26-AB3EQ-01100',false],['S7-60','4MD','26-AB3EQ-01101',false],['S7-70','4MD','26-AB3EQ-01102',false],
 ['S10-60','4MD','26-AB3EQ-01103',false],['S10-60','4ED','26-AB3EQ-01104',true],
 ['S10-70','4MD','26-AB3EQ-01105',false],['S10-70','4ED','26-AB3EQ-01106',true],
 ['S10-80','4MD','26-AB3EQ-01107',true],['S10-80','4ED','26-AB3EQ-01108',false],
];
for(const [prefix,cab,num,alt] of specs)test(num,()=>{
 const model='IR-'+prefix+'Z20S-INT',r=lookup(`${model} ${cab||''} KCs`);
 assert.equal(r.sources.length,1);assert.ok(r.answer.includes(num));assert.ok(r.answer.includes(cab||'제어반 미표기'));
 assert.deepEqual(r.sources[0],{title:model+(alt?'_2':'')+'.pdf',url:
  'https://inovancerobot.com/6_Document/Certificate/KCs/SCARA/'+(cab?'High_protection/':'')+model+(alt?'_2':'')+'.pdf#page=1'});
});
test('all matching reaches, with no invented controller',()=>{
 assert.equal(lookup('7kg 스카라 KCs').sources.length,3);assert.equal(lookup('S10 고방진 KCs').sources.length,6);
 assert.equal(lookup('S10 4CD KCs').sources.length,0);assert.equal(lookup('S7 4ED KCs').sources.length,0);
});
test('actual conformity type and scope by page',()=>{
 for(const family of ['S7','S10']){
  const eu=lookup(family+' CE');assert.match(eu.answer,/적합성 선언/);assert.match(eu.answer,/4CD/);assert.match(eu.sources[0].url,/DoC.*#page=2/);
  const md=lookup(family+' IRCB501-4MD-INT CE');assert.match(md.answer,/전체 CE 적합성 선언은 아님/);assert.match(md.sources[0].url,/MD_Small_SCARA.pdf#page=2/);
  assert.equal(lookup(family+' 4MD RoHS').sources.length,0);assert.equal(lookup(family+' 4ED CE').sources.length,0);
  assert.match(lookup(family+' FCC').answer,/승인서가 아님/);assert.match(lookup(family+' cSGSus').sources[0].url,/cSGSus_SCARA.pdf#page=2/);
  assert.match(lookup(family+' 4MD 기능안전').sources[0].url,/2081.pdf#page=6/);
 }
});
test('clean and conflicting identifiers',()=>{
 assert.equal(lookup('IR-S7-60Z17C-INT KCs').sources.length,0);
 assert.match(lookup('IR-S7-60Z17C-INT CE').answer,/클린형/);
 for(const q of ['S10 클린형 FCC','S10 클린형 기능안전','IR-S7-60Z20S-INT 클린형 KCs','S10 IRCB501-4AD-INT CE','S10 ATEX 인증'])assert.equal(lookup(q).sources.length,0,q);
});
test('context isolation, no invented configuration, guard other intents',()=>{
 assert.equal(lookup('4MD는?', 'IR-S10-80Z20S-INT KCs').sources[0].title,'IR-S10-80Z20S-INT_2.pdf');
 assert.match(lookup('S7 CE','S4 4MD KCs').answer,/4CD/);
 for(const q of ['S4 인증','S70 CE','S10-99Z20S-INT CE','GS10 CE','S10과 S7 CE','S7 CAD 어디서 받아?','R7H 인증'])assert.equal(lookup(q),null,q);
 assert.match(lookup('S10 KCs랑 ISO 9001 인증').answer,/ISO 9001/);
});
test('six site languages, no localized or invented filenames',()=>{
 const ref=lookup('S10 CE').sources[0];for(const lang of ['ko','en','vi','tr','ru','zh-CN'])assert.deepEqual(lookup('S10 CE','',lang).sources[0],ref);
});
