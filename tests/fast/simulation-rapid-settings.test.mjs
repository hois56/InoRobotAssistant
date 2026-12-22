import assert from 'node:assert/strict';
import test from 'node:test';
import {OlpRuntime} from '../../2_3DSimulation/olp-runtime.mjs';

async function motions(text) {
    const seen = [];
    const project = {programPath:'main.pro', programFiles:['main.pro'], programs:[{path:'main.pro',text:`Start\n${text}\nEnd`}],
        pointRecords:[{kind:'jointPoint',sourceSymbol:'JP',index:0,name:'Target',values:[0,0,-30,0]}]};
    await new OlpRuntime(project, {move:async (_m,_p,_s,_project,_runtime,options) => seen.push(options)}).run();
    return seen;
}

test('RapidMove CP/PTP modes remain independent across commands', async () => {
    const seen = await motions('RapidMove(PTP, ON);\nRapidMove(CP, OFF);\nMovJ JP[0];\nRapidMove(ALL, OFF);\nMovJ JP[0];');
    assert.deepEqual(seen.map(o=>o.rapidMove), [{ptp:true,cp:false},{ptp:false,cp:false}]);
});

test('positive SetAcc overrides command Acc/Dec and OFF restores them', async () => {
    const seen = await motions('SetAcc(25, 35);\nSetAccRamp(20, 30);\nMovJ JP[0], Acc[90], Dec[80];\nSetAcc OFF;\nMovJ JP[0], Acc[90], Dec[80];');
    assert.deepEqual(seen.map(o=>[o.acceleration,o.deceleration]), [[25,35],[90,80]]);
    assert.deepEqual(seen[0].accelerationRamp,[20,30]);
});

test('Set ACC alias, 1..120%, and OFF use identical effective settings for motion and cycle report', async () => {
    const seen = await motions([
        'D[0] = 10;', 'Set ACC (D[0], 1);', 'Set Out[512], ON;', 'MovJ JP[0], Acc[95], Dec[85];',
        'SetAcc(120, 115);', 'MovJ JP[0], Acc[95], Dec[85];',
        'SetAcc(OFF);', 'MovJ JP[0], Acc[95], Dec[85];'
    ].join('\n'));
    for (const pick of [o => o, o => o.tactRecord]) {
        assert.deepEqual(seen.map(pick).map(o=>[o.acceleration,o.deceleration]), [[10,1],[120,115],[95,85]]);
    }
});

test('invalid SetAcc parameters never silently turn off or partially apply the override', async () => {
    for (const args of ['0,20','20,121','60','1,10,20','OFF,20','-4,10']) {
        await assert.rejects(motions(`SetAcc(${args});\nMovJ JP[0];`), /SetAcc/);
    }
});

test('SetAcc persists in this loaded project across starts, not across robots or project initialization', async()=>{
    const main = new OlpRuntime({}, {taskId:0});
    await main.executeLine('SetAcc(27,31);');
    assert.deepEqual(main.motionSettings.acceleration,[27,31]);
    const resume=()=>new OlpRuntime({}, {globalMemory:main.globalMemory});
    assert.deepEqual(resume().motionSettings.acceleration,[27,31]);
    assert.equal(new OlpRuntime({}).motionSettings.acceleration,null);
    const background=new OlpRuntime({}, {taskId:1,globalMemory:main.globalMemory});
    await background.executeLine('SetAcc(OFF);');
    assert.deepEqual(resume().motionSettings.acceleration,[27,31]);
    await resume().executeLine('SetAcc(OFF);');
    assert.equal(resume().motionSettings.acceleration,null);
    await main.executeLine('SetAcc(42,42);');
    await main.executeLine('Clear All;');
    assert.equal(resume().motionSettings.acceleration,null);
});

test('zone preview exposes effective rates and will not read across a SetAcc change', async()=>{
    const text='Start;\nMovJ JP[0], Acc[5], Dec[6];\nSetAcc(OFF);\nMovJ JP[0], Acc[10], Dec[20];\nEnd;';
    const p={programPath:'main.pro',programFiles:['main.pro'],programs:[{path:'main.pro',text}],pointRecords:[{kind:'jointPoint',index:0,name:'jp',values:[0,0,0,0]}]};
    const r=new OlpRuntime(p);
    r.currentFilePath='main.pro';r.currentLineNumber=1;
    await r.executeLine('SetAcc(30,40);');
    const preview=r.peekNextMotion();
    assert.deepEqual([preview.options.acceleration,preview.options.deceleration],[30,40]);
    r.currentLineNumber=2;
    assert.equal(r.peekNextMotion(),null);
    r.currentLineNumber=3;
    await r.executeLine('SetAcc(OFF);');
    const individual=r.peekNextMotion();
    assert.deepEqual([individual.options.acceleration,individual.options.deceleration],[10,20]);
});
