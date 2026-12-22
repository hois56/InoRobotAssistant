import {test,expect} from '@playwright/test';

// Load a real OLP project, use the regular session/renderer, and compare the exact same
// J1 stroke (direction, entry/exit pose and speed) with three different modal settings.
test('OLP SetAcc changes actual playback, restores instruction settings with OFF, and exports effective rates',async({page})=>{
    test.setTimeout(90000);
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/2_3DSimulation/main.js*',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:await response.text()+'\nwindow.__acc={state,buildOlpProjectFromFiles,activateOlpProject,startOlpSession,setJointAngle,formatOlpTactCsv};'});
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(()=>window.__acc?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(()=>window.__acc.state.models.some(m=>m.userData.tcpFrame));
    const result=await page.evaluate(async()=>{
        const a=window.__acc,robot=a.state.models.find(m=>m.userData.tcpFrame);
        const start=[0,-30,40,0,20,0],end=[20,-30,40,0,20,0];
        const stroke='MovJ JP[1], V[100], Z[0], Acc[100], Dec[100];',back='MovJ JP[0], V[100], Z[0], Acc[100], Dec[100];';
        const lines=['Start;','RapidMove(ALL,OFF);','TimeStart(1);','SetAcc(100,100);',stroke,'SetAcc(OFF);',back,
            'Set ACC(1,1);',stroke,'SetAcc(OFF);',back,stroke,'TimeOut(1,D[0]);','End;'];
        const inputs={'Demo.prj':JSON.stringify({FileType:'RobotProjectConfigFile',IsMainActive:true,MultiTaskCount:0,MultiTaskInfos:[],ProgramFiles:['main.pro']}),
            'main.pro':lines.join('\n'),'Data/JP.pts':[start,end].map((v,i)=>`JP[${i}] = ${v.join(',')}; 1,0,0,0;\n`).join('')};
        const project=await a.buildOlpProjectFromFiles(Object.entries(inputs).map(([name,text])=>({name:name.split('/').at(-1),relativePath:'Demo/'+name,text:async()=>text})));
        a.activateOlpProject(project,{robot,enabled:true,connectBus:false});
        start.forEach((v,i)=>a.setJointAngle(robot.userData.joints[i],v,false));
        await a.startOlpSession({robot});
        const log=a.state.olp.tactLogs.get(robot.userData.motionInstanceId), moves=(log?.moves??[]).map(({seconds,acceleration,deceleration,estimated,failed,target})=>({seconds,acceleration,deceleration,estimated,failed,target}));
        return {moves,pose:robot.userData.joints.map(j=>j.angle),phase:a.state.olp.executions.get(robot.userData.motionInstanceId)?.phase,
            csv:log?a.formatOlpTactCsv(log):null,status:a.state.olp.status};
    });
    expect(errors).toEqual([]);
    expect(result.status).not.toBe('error');
    expect(result.moves.length).toBe(5);
    expect(result.moves.every(m=>!m.estimated&&!m.failed)).toBe(true);
    const [full,,slow,,restored]=result.moves;
    expect([full,slow,restored].map(({acceleration,deceleration})=>[acceleration,deceleration])).toEqual([[100,100],[1,1],[100,100]]);
    expect(slow.seconds).toBeGreaterThan(full.seconds*2);
    expect(restored.seconds).toBeCloseTo(full.seconds,2);
    expect(result.csv).toContain(',1,1,');
    [20,-30,40,0,20,0].forEach((v,i)=>expect(result.pose[i]).toBeCloseTo(v,5));
    test.info().annotations.push({type:'timing',description:JSON.stringify({full:full.seconds,one:slow.seconds,off:restored.seconds})});
    console.log('SetAcc simulated J1 stroke (s):',full.seconds,slow.seconds,restored.seconds);
});

test('SCARA actual Cartesian MovL and JumpL respond to modal acceleration without shifting the taught point',async({page})=>{
    test.setTimeout(100000);
    await page.route('**/2_3DSimulation/main.js*',async route=>{
        const response=await route.fetch();
        await route.fulfill({response,body:await response.text()+'\nwindow.__acc={state,buildOlpProjectFromFiles,activateOlpProject,startOlpSession,setJointAngle,getOlpCurrentPosition};'});
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(()=>window.__acc?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(()=>window.__acc.state.models.some(m=>m.userData.tcpFrame));
    for(const kind of ['MovL','JumpL']) {
        const r=await page.evaluate(async kind=>{
            const a=window.__acc,robot=a.state.models.find(m=>m.userData.tcpFrame);
            [-25,70,-90,10].forEach((v,i)=>a.setJointAngle(robot.userData.joints[i],v,false));
            const start=a.getOlpCurrentPosition('point',{robot}),end=[...start];end[0]-=16;
            const go=i=>`${kind} P[${i}], Speed[1200], Tool[0], Wobj[0], Acc[100], Dec[100]${kind==='JumpL'?', H[5]':''};`;
            const programs={'Demo.prj':JSON.stringify({FileType:'RobotProjectConfigFile',IsMainActive:true,ProgramFiles:['main.pro']}),
                'Data/P.pts':[start,end].map((q,i)=>`P[${i}] = ${q.join(',')}; 1,0,0,0;`).join('\n'),
                'main.pro':['Start;','RapidMove(ALL,OFF);','TimeStart(1);','SetAcc(100,100);',go(1),'SetAcc(OFF);',go(0),'SetAcc(1,1);',go(1),'SetAcc(OFF);',go(0),go(1),'TimeOut(1,D[0]);','End;'].join('\n')};
            const project=await a.buildOlpProjectFromFiles(Object.entries(programs).map(([name,text])=>({name:name.split('/').at(-1),relativePath:'Demo/'+name,text:async()=>text})));
            a.activateOlpProject(project,{robot,enabled:true,connectBus:false});
            await a.startOlpSession({robot});
            const log=a.state.olp.tactLogs.get(robot.userData.motionInstanceId),actual=a.getOlpCurrentPosition('point',{robot});
            return {error:a.state.olp.executions.get(robot.userData.motionInstanceId)?.error??'', status:a.state.olp.status,
                moves:(log?.moves??[]).map(({seconds,acceleration,estimated,failed})=>({seconds,acceleration,estimated,failed})),
                delta:Math.hypot(...end.slice(0,3).map((v,i)=>v-actual[i]))};
        },kind);
        expect(r.error).toBe('');
        expect(r.status).not.toBe('error');
        expect(r.moves).toHaveLength(5);
        expect(r.moves.every(m=>!m.estimated&&!m.failed)).toBe(true);
        const [full,,slow,,off]=r.moves;
        expect([full,slow,off].map(m=>m.acceleration)).toEqual([100,1,100]);
        expect(slow.seconds).toBeGreaterThan(full.seconds*1.5);
        expect(off.seconds).toBeCloseTo(full.seconds,2);
        expect(r.delta).toBeLessThan(.1);
        console.log(kind,'100%/1%/OFF simulated seconds:',full.seconds,slow.seconds,off.seconds);
    }
});
