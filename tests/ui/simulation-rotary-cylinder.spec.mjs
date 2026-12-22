import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const step = readFileSync(new URL('../../2_3DSimulation/test-assets/Tool/Dual_VAC_Tool_lowered.step', import.meta.url));
async function boot(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({response, body: (await response.text()).replace('init();\n','window.__simReady = init();\n') +
            '\nwindow.__rotary = {state, THREE, equipmentApp, ensureWorkspaceModelId, createPrimitiveShapeRoot, updateUIStatus, getImportedModelParts, setJointAngle, readOlpSimulatorBit, writeOlpAddress, serializeWorkspaceSnapshot, restoreWorkspaceSnapshot};'});
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__rotary);
    await page.evaluate(() => window.__simReady);
    return errors;
}
const near = (a, b) => a.forEach((v,i) => expect(v).toBeCloseTo(b[i], 5));
async function numberField(locator,value) {
    // The simulator switches the number editor to text on focus.
    await locator.fill('');await locator.fill(String(value));await expect(locator).toHaveValue(String(value));
}

test('로터리 실린더를 UI에서 등록하고 음수 회전·양방향 IO·완료 센서·독립 매핑·복원을 확인한다', async ({page}) => {
    test.setTimeout(90000);
    const errors = await boot(page);
    await page.evaluate(() => {
        const a=window.__rotary;
        const model=a.createPrimitiveShapeRoot('box',{x:60,y:30,z:20},{name:'Rotary fixture'});
        model.position.set(130,70,20);a.state.scene.add(model);a.state.models.push(model);a.updateUIStatus();
    });
    const tree = page.locator('#model-tree button[data-model-tree-id]').filter({hasText:'Rotary fixture'});
    await tree.click({button:'right'});await page.locator('#model-motion-settings').click();
    const f=page.locator('#equipment-form');
    await f.locator('[name=type]').selectOption('ROTARY_CYLINDER');
    await expect(f.locator('[name=travel]')).toHaveValue('90');
    await expect(f.locator('[name=axis] option:enabled')).toHaveText(['X','Y','Z']);
    await f.locator('[name=axis]').selectOption('Z');
    await numberField(f.locator('[name=travel]'),0);await f.locator('[type=submit]').click();
    await expect(page.locator('#equipment-error')).toContainText('0.1');
    await expect(f.locator('[name=id]')).toHaveValue('');
    await numberField(f.locator('[name=travel]'),-90);await numberField(f.locator('[name=speed]'),360);
    for(const [key,address] of Object.entries({forwardAddress:512,reverseAddress:513,feedbackHome:514,feedbackEnd:515}))
        await numberField(f.locator('[name='+key+']'),address);
    await f.locator('[type=submit]').click();await expect(page.locator('#equipment-error')).toContainText('저장했습니다');
    await expect(f.locator('[name=travel]')).toHaveValue('-90');
    const id=await f.locator('[name=id]').inputValue();
    const heading=()=>page.evaluate(()=>{const a=window.__rotary,d=a.state.equipmentDefinitions[0];
        return new a.THREE.Vector3(1,0,0).applyQuaternion(a.equipmentApp.resolve(d.movingRef).object.quaternion).toArray();});
    const feedback=()=>page.evaluate(()=>[514,515].map(n=>window.__rotary.readOlpSimulatorBit('IN',n)));
    await page.locator('#equipment-close').click();
    await page.locator('#btn-io-simulator').click();await page.locator('[data-io-simulator-range=fieldbus]').click();
    await page.locator('[data-io-simulator-direction=OUT]').first().click();
    const bit=n=>page.locator('[data-io-simulator-entry="OUT:bit:'+n+'"]');
    await bit(512).click();await expect.poll(feedback).toEqual([0,1]);near(await heading(),[0,-1,0]);
    await bit(512).click();await bit(513).click();await expect.poll(feedback).toEqual([1,0]);near(await heading(),[1,0,0]);
    await bit(513).click();
    await page.locator('#io-function-mapping-button').click();
    await page.locator('#io-function-mapping-action').selectOption('ROTARY_CYLINDER');
    await expect(page.locator('#io-function-mapping-direction')).toBeDisabled();
    await expect(page.locator('#io-function-mapping-grip-target')).toHaveValue('equipment:'+id);
    await numberField(page.locator('#io-function-mapping-address'),522);
    await page.locator('#io-function-mapping-add').click();
    const row=page.locator('[data-io-function-mapping-field=action]').last();
    await expect(row).toHaveValue('ROTARY_CYLINDER');
    const rowContainer=row.locator('..');await rowContainer.locator('[data-io-function-mapping-field=equipmentCommand]').selectOption('FORWARD');
    await page.locator('#io-function-mapping-close').click();
    await page.evaluate(()=>window.__rotary.writeOlpAddress('Out[522]',1));await expect.poll(feedback).toEqual([0,1]);
    const saved=await page.evaluate(async()=>{
        const a=window.__rotary,snapshot=JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        await a.restoreWorkspaceSnapshot(snapshot);
        const d=a.state.equipmentDefinitions[0],o=a.equipmentApp.resolve(d.movingRef).object;
        return {angle:d.rotationAngle,position:d.runtime.position,x:new a.THREE.Vector3(1,0,0).applyQuaternion(o.quaternion).toArray()};
    });
    expect(saved.angle).toBe(-90);expect(saved.position).toBe(90);near(saved.x,[0,-1,0]);
    // Reopen the stored definition; a signed input must not become a positive travel magnitude.
    await tree.click({button:'right'});await page.locator('#model-motion-settings').click();
    await page.locator('#equipment-registered > summary').click();
    await page.locator('#equipment-list [data-equipment-id="'+id+'"] [data-equipment-command=EDIT]').click();
    await expect(f.locator('[name=travel]')).toHaveValue('-90');
    await expect(page.locator('[data-equipment-status="'+id+'"]').first()).toContainText('-90.0°');
    await numberField(f.locator('[name=travel]'),90);await f.locator('[type=submit]').click();
    near(await heading(),[0,1,0]);
    await f.locator('[name=axis]').selectOption('Y');await f.locator('[type=submit]').click();
    near(await heading(),[0,0,-1]);
    const controls=page.locator('#equipment-current-controls');
    await controls.locator('[data-equipment-command=RESET]').click();await expect.poll(feedback).toEqual([1,0]);near(await heading(),[1,0,0]);
    expect(errors).toEqual([]);
});

test('실제 STEP 툴 부품은 로봇 자세를 따라가며 선택한 부품의 중심 또는 지정한 편심 축 주위로만 회전한다', async({page})=>{
    test.setTimeout(90000);
    const errors=await boot(page);
    await page.locator('#model-select').selectOption('robot:IR-R10H-120');
    await page.waitForFunction(()=>window.__rotary.state.models.some(m=>m.userData.tcpFrame));
    await page.locator('#input-import-3d').setInputFiles({name:'Pneumatic.step',mimeType:'application/octet-stream',buffer:step});
    await page.locator('#import-placement').selectOption('tcp');await page.locator('#btn-confirm-import').click();
    await page.waitForFunction(()=>window.__rotary.state.models.some(m=>m.userData.workspaceAssetId&&m.userData.uploaded));
    const v=await page.evaluate(()=>{
        const a=window.__rotary,T=a.THREE,app=a.equipmentApp,tool=a.state.models.find(m=>m.userData.uploaded);
        const parts=a.getImportedModelParts(tool),rotor=parts[10],neighbor=parts[11],body=tool.userData.attachmentHost,modelId=a.ensureWorkspaceModelId(tool);
        const def=app.save({id:'rotor',type:'ROTARY_CYLINDER',movingRef:'equipment-model:'+modelId+'/10',axis:'Y',rotationAngle:-90});
        const orient=o=>{tool.updateWorldMatrix(true,true);return tool.matrixWorld.clone().invert().multiply(o.matrixWorld);};
        const initial=orient(rotor),fixed=orient(neighbor);
        const center=new T.Vector3(...def.origins.rotaryCenter),referencePoint=center.clone().add(new T.Vector3(13,8,4));
        const local=referencePoint.clone().applyMatrix4(initial.clone().invert()),localCenter=center.clone().applyMatrix4(initial.clone().invert());
        body.userData.joints.forEach((j,i)=>a.setJointAngle(j,[30,15,-20,32,25,-15][i],false));
        def.runtime.position=90;app.runtime.apply(def,0);
        const expected=referencePoint.clone().sub(center).applyAxisAngle(new T.Vector3(0,1,0),-Math.PI/2).add(center);
        const actual=local.clone().applyMatrix4(orient(rotor));
        const centerError=localCenter.clone().applyMatrix4(orient(rotor)).distanceTo(center);
        const stationary=orient(neighbor).elements.map((x,i)=>x-fixed.elements[i]);
        app.runtime.reset([def]);const reset=orient(rotor).elements.map((x,i)=>x-initial.elements[i]);
        const eccentric=app.save({...def,axis:'Y',rotationAngle:90,pivot:[center.x+10,null,null]});
        eccentric.runtime.position=90;app.runtime.apply(eccentric,0);
        const eccentricCenter=localCenter.clone().applyMatrix4(orient(rotor));
        const expectedCenter=center.clone().add(new T.Vector3(10,0,10));
        return {center:center.toArray(),positionError:actual.distanceTo(expected),centerError,stationary,reset,
            eccentricCenter:eccentricCenter.toArray(),expectedCenter:expectedCenter.toArray()};
    });
    expect(Math.max(...v.center.map(Math.abs))).toBeGreaterThan(1);
    expect(v.positionError).toBeLessThan(1e-5);expect(v.centerError).toBeLessThan(1e-5);
    expect(Math.max(...v.stationary.map(Math.abs),...v.reset.map(Math.abs))).toBeLessThan(1e-5);
    near(v.eccentricCenter,v.expectedCenter);expect(errors).toEqual([]);
});
