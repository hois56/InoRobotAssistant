import test from 'node:test';
import assert from 'node:assert/strict';
import {hardwareComponentContext} from './hardware-components.mjs';

const publicModels=new Set([
    'IR-S4-40Z15S-INT','IR-S4-40Z12C-INT','IR-S7-50Z20S-INT','IR-TS4-35Z15S-INT',
    'IR-R10-110S-INT','IR-R10-140S-INT','IR-R10H-120S-INT'
]);
const context=(q,p='')=>hardwareComponentContext(q,p,publicModels);
const first=(q,p)=>context(q,p)?.sources[0];
const page=x=>new URL(x.url).hash;

test('S4 family shorthand gets the correct Components table in six languages',()=>{
    for(const question of [
        'S4 구성품','What are the components of an S4?','S4 有哪些组成部件？',
        'Các bộ phận của S4 là gì?', 'S4 bileşenleri nelerdir?', 'Какие компоненты у S4?'
    ]){
        const evidence=first(question);
        assert.equal(evidence?.title,'IR-S4&S7&S10 Series User Guide - Manipulator.pdf',question);
        assert.equal(page(evidence),'#page=20',question);
        assert.match(evidence.body,/IR-S4 manipulator.*2\.2\.2 Components.*19–20/u);
        assert.match(evidence.body,/J3 screw shaft.*power and signal cables/u);
        assert.match(evidence.body,/not a shipment list/u);
    }
});

test('package questions separate physical components from items actually supplied',()=>{
    const general=context('로봇 패키지 구성품이 어떻게 돼?','IR-R10-140S-INT reach?');
    assert.equal(general.kind,'general-package');
    assert.deepEqual(general.sources.map(page),['#page=40','#page=30']);
    assert.match(general.sources[0].body,/describes the cabinet, not the contents of every robot order/u);
    assert.match(general.sources[1].body,/against the packing list/u);
    for(const text of ['S4 패키지 구성품', 'IR-S4-40Z12C-INT package contents']){
        const specific=context(text);
        assert.equal(specific.kind,'named-package');
        assert.deepEqual(specific.sources.map(page),['#page=20','#page=30']);
    }
});

test('explicit current family wins and adjacent questions can use known context without jumping families',()=>{
    assert.equal(page(first('S4 구성품','S7 매뉴얼 링크')),'#page=20');
    assert.equal(page(first('구성품은?','S4 모델명')),'#page=20');
    assert.equal(page(first('S4는?','로봇 패키지 구성품이 어떻게 돼?')),'#page=20');
    assert.equal(page(first('4키로 스카라 구성품')),'#page=20');
    assert.equal(page(first('S7 구성품')),'#page=81');
    assert.equal(page(first('S10 구성품')),'#page=135');
    assert.match(first('IR-TS4-35Z15S-INT 구성품').title,/IR-TS Series/);
    assert.deepEqual(context('S4, S7 구성품').sources.map(page),['#page=20','#page=81']);
    assert.deepEqual(context('R10 구성품').sources.map(page),['#page=18','#page=19']);
    assert.equal(page(first('IR-R10-110S-INT 구성품')),'#page=18');
    assert.equal(page(first('R10-140 구성품')),'#page=19');
    assert.equal(page(first('IRCB501-6ND-INT 구성품')),'#page=17');
});

test('unknown and unrelated queries do not substitute a different family',()=>{
    assert.deepEqual(context('IR-S4-99Z99S-INT 구성품'),{kind:'unidentified',sources:[]});
    assert.deepEqual(context('S99 구성품','S4 리치'),{kind:'unidentified',sources:[]});
    assert.equal(context('S4 도면 다운로드'),null);
    assert.equal(context('S4 견적'),null);
});
