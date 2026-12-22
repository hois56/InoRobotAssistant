import { test, expect } from '@playwright/test';
import { createEquipmentFixture } from './helpers/equipment-fixtures.mjs';

async function setup(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const res = await route.fetch();
        await route.fulfill({ response: res, body: await res.text() + '\nwindow.__equipment={state,equipmentApp,THREE,ensureWorkspaceModelId,createPrimitiveShapeRoot,getRobotToolMountFrame,updateUIStatus,readOlpSimulatorBit,writeOlpAddress,serializeWorkspaceSnapshot,restoreWorkspaceSnapshot,checkSceneCollisions,selectSceneModel,deleteSelectedModel,undoLastAction};' });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__equipment?.state.workspaceRecovery.ready);
    return errors;
}

test('오브젝트 복사본 설정: 원본 보존, 이송·파기·재파지, 반복 및 파일 복원', async ({ page }) => {
    const errors = await setup(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(() => window.__equipment.state.models.some(m=>m.userData.tcpFrame));
    const refs = await page.evaluate(() => {
        const a=window.__equipment,T=a.THREE,robot=a.state.models.find(m=>m.userData.tcpFrame);
        const ref=m=>'equipment-model:'+a.ensureWorkspaceModelId(m)+'/-1';
        const box=name=>a.createPrimitiveShapeRoot('box',{x:20,y:20,z:20},{name});
        const pad=box('패드');a.getRobotToolMountFrame(robot).add(pad);pad.position.x=1000;pad.userData.placement='tcp';pad.userData.attachmentHost=robot;
        const source=box('공급 원본');a.state.scene.add(source);source.position.copy(pad.localToWorld(new T.Vector3(0,0,20)));source.quaternion.copy(pad.getWorldQuaternion(new T.Quaternion()));
        a.state.models.push(pad,source);a.updateUIStatus();a.equipmentApp.ui.open(ref(source));
        return {source:ref(source),pad:ref(pad)};
    });
    const form=page.locator('#equipment-form');
    await form.locator('[name=type]').selectOption('OBJECT');
    const option=form.getByRole('checkbox',{name:'잡을 때 복사본 만들기'});
    await expect(option).toBeVisible({timeout:2500});await expect(option).not.toBeChecked();
    await option.check();await form.locator('[type=submit]').click();
    await expect(page.locator('#equipment-error')).toContainText('등록했습니다');
    const result=await page.evaluate(async refs=>{
        const a=window.__equipment,app=a.equipmentApp,defs=()=>a.state.equipmentDefinitions;
        let source=app.resolve(refs.source).object,pad=app.resolve(refs.pad).object;
        const pos=m=>m.getWorldPosition(new a.THREE.Vector3()),home=pos(source);
        const copies=()=>a.state.models.filter(m=>m.userData.pickupCopySource===refs.source);
        const vacuum=()=>defs().find(d=>d.id==='copy-vac');
        app.save({id:'copy-vac',type:'VACUUM',movingRef:refs.pad,vacuumMode:'WHOLE',feedbackGrip:617},{forward:614,reverse:615});
        let time=0;
        const tick=()=>{app.runtime.start();for(let n=0;n<8;n++)app.runtime.update(defs(),a.state.ioFunctionMappings,time+=16.8);app.runtime.stop();};
        const grip=on=>{a.writeOlpAddress('Out[614]',on?1:0);a.writeOlpAddress('Out[615]',on?0:1);tick();};
        const shift=amount=>{pad.position.x+=amount;pad.updateWorldMatrix(true,true);tick();};
        grip(true);const first=app.resolve(vacuum().runtime.heldRef)?.model,firstRef=vacuum().runtime.heldRef;
        const picked=!!first&&first!==source&&first.userData.pickupCopySource===refs.source&&a.readOlpSimulatorBit('IN',617)===1;
        if(!picked)return {picked};
        const noJump=pos(first).distanceTo(home);
        const previousCollision=a.state.collision.enabled;a.state.collision.enabled=true;
        const hasPair=(hits,x,y)=>hits.some(h=>h.objectA===x&&h.objectB===y||h.objectA===y&&h.objectB===x);
        const noFalseCollision=!hasPair(a.checkSceneCollisions({force:true}),first,source);
        const obstacle=a.createPrimitiveShapeRoot('box',{x:24,y:24,z:24},{name:'별도 고정 설비'});obstacle.position.copy(home);obstacle.position.x+=8;
        a.state.scene.add(obstacle);a.state.models.push(obstacle);
        const detectsFixture=hasPair(a.checkSceneCollisions({force:true}),first,obstacle);
        obstacle.removeFromParent();a.state.models.splice(a.state.models.indexOf(obstacle),1);a.state.collision.enabled=previousCollision;shift(80);
        const moved=pos(first).distanceTo(home),fixed=pos(source).distanceTo(home);
        tick();const onlyOne=copies().length;
        grip(false);const dropped=pos(first);shift(40);const put=pos(first).distanceTo(dropped);
        shift(-40);grip(true);const regrip=firstRef===vacuum().runtime.heldRef&&copies().length===1;
        grip(false);shift(-80);grip(true);const two=copies().length,distinct=firstRef!==vacuum().runtime.heldRef;
        const heldRef=vacuum().runtime.heldRef;
        const saved=JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));await a.restoreWorkspaceSnapshot(saved);
        source=app.resolve(refs.source).object;pad=app.resolve(refs.pad).object;
        const held=app.resolve(heldRef)?.model;
        const restored=copies().length===2&&held?.userData.placement==='grip-object'&&vacuum().runtime.heldRef===heldRef&&defs().find(d=>d.type==='OBJECT')?.copyOnPick===true;
        a.selectSceneModel(source);a.deleteSelectedModel();
        const guarded=!!app.resolve(refs.source)&&copies().length===2;
        a.selectSceneModel(held);a.deleteSelectedModel();
        const deleted=copies().length===1&&!vacuum().runtime.heldRef;
        a.undoLastAction();
        const undone=copies().length===2&&vacuum().runtime.heldRef===heldRef;
        let disposed=false;source.traverse(node=>node.geometry?.addEventListener('dispose',()=>disposed=true));
        app.resetObjects(refs.source);
        const reset=!copies().length&&!vacuum().runtime.heldRef,sourceIntact=!disposed&&pos(source).distanceTo(home)<1e-6;
        await a.restoreWorkspaceSnapshot(saved);
        app.remove(defs().find(d=>d.type==='OBJECT').id);
        await a.restoreWorkspaceSnapshot(JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot())));
        const deregistered=copies().length===2&&!vacuum().runtime.heldRef&&copies().every(m=>m.userData.placement==='scene'&&!app.isRegistered(m));
        return {picked,noJump,noFalseCollision,detectsFixture,moved,fixed,onlyOne,put,regrip,two,distinct,restored,guarded,deleted,undone,reset,sourceIntact,deregistered};
    },refs);
    expect(result.picked).toBe(true);expect(result.noJump).toBeCloseTo(0,5);expect(result.moved).toBeCloseTo(80,5);expect(result.fixed).toBeCloseTo(0,5);
    expect(result.onlyOne).toBe(1);expect(result.put).toBeCloseTo(0,5);expect(result.regrip).toBe(true);expect(result.two).toBe(2);expect(result.distinct).toBe(true);
    expect(result).toMatchObject({restored:true,noFalseCollision:true,detectsFixture:true,guarded:true,deleted:true,undone:true,reset:true,sourceIntact:true,deregistered:true});expect(errors).toEqual([]);
});

test('하위 부품을 복사해 독립 그리퍼로 잡고 오브젝트 원위치 시 복사본만 정리한다',async({page})=>{
    const errors=await setup(page);const id=await createEquipmentFixture(page,'GRIPPER');
    const result=await page.evaluate(id=>{
        const a=window.__equipment,app=a.equipmentApp,def=a.state.equipmentDefinitions.find(d=>d.id===id),reg=a.state.equipmentDefinitions.find(d=>d.type==='OBJECT');
        const work=app.resolve(reg.movingRef).model;
        const root=a.createPrimitiveShapeRoot('box',{x:1,y:1,z:1},{name:'조립체'});
        root.position.set(70,-40,20);root.rotation.z=0.35;a.state.scene.add(root);root.updateMatrixWorld(true);root.attach(work);
        root.userData.uploaded=true;root.userData.importedParts=[work];a.state.models.splice(a.state.models.indexOf(work),1);a.state.models.push(root);
        const partRef='equipment-model:'+a.ensureWorkspaceModelId(root)+'/0';app.save({...reg,movingRef:partRef,movingRefs:[partRef],copyOnPick:true});
        const home=work.getWorldPosition(new a.THREE.Vector3());app.runtime.start();app.runtime.manual.set(id,'FORWARD');
        for(let n=0;n<80;n++)app.runtime.update(a.state.equipmentDefinitions,[],n*17);app.runtime.stop();
        const copy=app.resolve(def.runtime.heldRef),picked=copy?.model!==root&&copy?.model.userData.pickupCopySource===partRef;
        app.resetObjects(partRef);
        return {picked,original:work.visible&&work.getWorldPosition(new a.THREE.Vector3()).distanceTo(home)<1e-7,reset:!def.runtime.heldRef&&!a.state.models.some(m=>m.userData.pickupCopySource)};
    },id);
    expect(result).toEqual({picked:true,original:true,reset:true});expect(errors).toEqual([]);
});
