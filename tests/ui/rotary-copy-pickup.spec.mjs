import { test, expect } from '@playwright/test';

test('a rotary cylinder can carry a vacuum pickup copy without moving the source', async ({ page }) => {
 const errors = [];
 page.on('pageerror', error => errors.push(error.message));
 await page.route('**/2_3DSimulation/main.js*', async route => {
  const response = await route.fetch();
  await route.fulfill({ response, body: (await response.text()).replace('init();\n', 'window.__simulationReady = init();\n')
   + '\nwindow.__rotaryPickup={state,equipmentApp,THREE,createPrimitiveShapeRoot,ensureWorkspaceModelId,writeOlpAddress,readOlpSimulatorBit,serializeWorkspaceSnapshot,restoreWorkspaceSnapshot,getRobotToolMountFrame};' });
 });
 await page.goto('/2_3DSimulation/index.html');
 await page.waitForFunction(() => window.__rotaryPickup);
 await page.evaluate(() => window.__simulationReady);
 await page.locator('#model-select').selectOption('robot:IR-R10H-120');
 await page.waitForFunction(() => window.__rotaryPickup.state.models.some(model => model.userData.tcpFrame));
 const result = await page.evaluate(() => {
  const a=window.__rotaryPickup, app=a.equipmentApp, robot=a.state.models.find(model=>model.userData.tcpFrame);
  const box=(name,xyz)=>{
   const m=a.createPrimitiveShapeRoot('box',{x:20,y:20,z:20},{name});m.position.fromArray(xyz);
   a.state.scene.add(m);a.state.models.push(m);m.updateWorldMatrix(true,true);return m;
  };
  const pad=box('Rotary vacuum pad',[2000,0,300]), original=box('Source workpiece',[2008,0,280]);
  a.getRobotToolMountFrame(robot).attach(pad);pad.userData.attachmentHost=robot;pad.userData.placement='tcp';
  const ref=m=>'equipment-model:'+a.ensureWorkspaceModelId(m)+'/-1';
  const rotary=app.save({id:'rotary',type:'ROTARY_CYLINDER',movingRef:ref(pad),axis:'Z',rotationAngle:90,speed:180,feedbackEnd:515},{forward:520,reverse:521});
  app.save({id:'source',type:'OBJECT',movingRef:ref(original),copyOnPick:true});
  const vacuum=app.save({id:'vacuum',type:'VACUUM',movingRef:ref(pad),vacuumMode:'WHOLE'},{forward:512,reverse:513});
  const xyz=m=>m?.getWorldPosition(new a.THREE.Vector3()).toArray();
  const advance=t=>app.runtime.update(a.state.equipmentDefinitions,a.state.ioFunctionMappings,t);
  app.runtime.start();
  a.writeOlpAddress('Out[512]',1);
  advance(0);
  const copy=app.resolve(vacuum.runtime.heldRef)?.object;
  const before=xyz(copy);
  a.writeOlpAddress('Out[520]',1);
  for(let i=1;i<=45;i++) advance(i*1000/60);
  const moved=xyz(copy);
  const end=a.readOlpSimulatorBit('IN',515);
  a.writeOlpAddress('Out[513]',1);advance(800);
  app.runtime.stop();
  return { before, moved, released:xyz(copy), org:xyz(original), same:copy===original,
   angle:rotary.runtime.position, end, held:vacuum.runtime.heldRef, copyOwner:copy?.userData.equipmentOwner };
 });
 expect(result.same).toBe(false);
 expect(result.before).toBeDefined();
 const check=(numbers,expected)=>expected.forEach((n,i)=>expect(numbers[i]).toBeCloseTo(n,3));
 check(result.before,[2008,0,280]);check(result.moved,[2000,8,280]);
 check(result.released,result.moved);check(result.org,[2008,0,280]);
 expect(result.angle).toBeCloseTo(90);expect(result.end).toBe(1);
 expect(result.held).toBe('');expect(result.copyOwner).toBeUndefined();expect(errors).toEqual([]);
});

