import {test} from 'node:test';
import assert from 'node:assert/strict';
import {s4CertificateResponse} from './s4-certificate-evidence.mjs';

const base='https://inovancerobot.com/6_Document/Certificate/';
const kcs=base+'KCs/SCARA/IR-S4-40215S-INT.pdf#page=1';
const high=base+'KCs/SCARA/High_protection/IR-S4-40Z15S-INT.pdf#page=1';
test('screenshot question defaults to standard, uses verified KCs filename, and cites all five scoped records',()=>{
    const r=s4CertificateResponse('S4 로봇 인증이 멀가 있어','','ko');
    assert.match(r.answer,/IR-S4-40Z15S-INT \(일반형\)/);
    assert.match(r.answer,/^1\. KCs.+24-AB2EQ-01036\n2\. CE.+\n3\. cSGSus.+\n4\. FCC Part 15B.+\n5\. 기능안전/m);
    assert.doesNotMatch(r.answer,/IR-S4-40Z12C-INT|ISO 14644/);
    assert.deepEqual(r.sources.map(x=>x.url),[kcs,base+'CE/DoC/DoC_Small_SCARA%266-axis%20cabinet.pdf#page=2',base+'cSGSus/cSGSus_SCARA.pdf#page=2',base+'FCC/EMC_SCARA%26Small_6-axis.pdf#page=2',base+'FS/FS_71_220_25_2081.pdf#page=6']);
    assert.deepEqual(r.sources.map(x=>x.title),r.sources.map(x=>decodeURIComponent(new URL(x.url).pathname.split('/').at(-1))));
    assert.equal(r.evidence.length,5);
});
test('specific KCs requests keep standard, cleanroom and 4MD configurations distinct',()=>{
    assert.deepEqual(s4CertificateResponse('IR-S4-40Z15S-INT 인증서 KCs','','ko').sources.map(x=>x.url),[kcs]);
    const clean=s4CertificateResponse('IR-S4-40Z12C-INT KCs 인증 있니?','','ko');
    assert.deepEqual(clean.sources,[]);
    assert.match(clean.answer,/클린형 전용 KCs 신고증명서는 공개 자료에서 확인되지 않아요/);
    const h=s4CertificateResponse('IR-S4-40Z15S-INT 고방진 KCs 인증서','','ko');
    assert.deepEqual(h.sources.map(x=>x.url),[high]);
    assert.match(h.answer,/26-AB3EQ-01097 \(IRCB501-4MD-INT\)/);
});
test('cleanroom CE does not borrow standard KCs, and no ISO cleanliness claim is inferred',()=>{
    const r=s4CertificateResponse('S4 클린형 어떤 인증 있어?','','ko');
    assert.match(r.answer,/IR-S4-40Z12C-INT \(클린형\)/);
    assert.match(r.answer,/CE EU 적합성 선언서/);
    assert.equal(r.sources.length,4);
    assert.ok(r.sources.every(x=>!x.url.includes('/KCs/')));
    const iso=s4CertificateResponse('S4 클린형 ISO 14644 인증서','','ko');
    assert.deepEqual(iso.sources,[]);
    assert.match(iso.answer,/ISO 14644 청정도 등급 인증서는 공개 자료에서 확인되지/);
    const fcc=s4CertificateResponse('S4 고방진 FCC 인증서','','ko');
    assert.deepEqual(fcc.sources,[]);
});
test('certificate questions retain appropriate context and do not swallow other models or tasks',()=>{
    assert.deepEqual(s4CertificateResponse('KCs는?', 'S4 로봇 인증 알려줘','ko').sources.map(x=>x.url),[kcs]);
    assert.deepEqual(s4CertificateResponse('S4는?', 'KCs 인증서가 있어?','ko').sources.map(x=>x.url),[kcs]);
    assert.equal(s4CertificateResponse('TS4 로봇 인증서','S4 CE 인증서','ko'),null);
    assert.equal(s4CertificateResponse('IR-S4-40Z19P-INT 인증서','','ko'),null);
    assert.equal(s4CertificateResponse('S4 S7 인증서','','ko'),null);
    assert.equal(s4CertificateResponse('S4 구성품과 CE 인증서','','ko'),null);
    assert.equal(s4CertificateResponse('S4 리치', 'S4 인증서','ko'),null);
});
test('recognizes all six locale variants',()=>{
    const cases=[['ko','S4 인증'],['en','Which certifications does S4 have?'],['zh-CN','S4 有哪些认证？'],['vi','S4 có chứng nhận nào?'],['tr','S4 hangi sertifikalara sahip?'],['ru','Какие сертификаты у S4?']];
    for(const [lang,q] of cases){
        const r=s4CertificateResponse(q,'',lang);
        assert.equal(r?.sources.length,5,q);
        assert.match(r.answer,/IR-S4-40Z15S-INT/u);
    }
});
