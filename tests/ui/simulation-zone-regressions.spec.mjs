import { expect, test } from '@playwright/test';

async function openScene(page) {
  test.setTimeout(90000);
  page.setDefaultTimeout(30000);
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + `
      window.zoneTest = { state, THREE, getCurrentTcpPoseBase, getRobotControllerBaseFrame,
        getRobotToolMountFrame, getInterferenceZoneProbes, getInterferenceZoneWorkObjectReference,
        updateInterferenceZoneVisuals, openInterferenceZoneEditor, getInterferenceZoneBounds,
        evaluateInterferenceZones, applyVirtualControllerInputs, readOlpSimulatorBit,
        applyInterferenceZoneControllerResult, applyInterferenceToolControllerResult,
        ensureRobotWorkObjects, ensureRobotTcpProfiles, cloneInterferenceZones };
    ` });
  });
  await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.zoneTest?.state.workspaceRecovery.ready);
  const hq = page.locator('#btn-high-quality');
  if (await hq.getAttribute('aria-pressed') === 'true') await hq.click();
  await page.locator('#model-select').selectOption('robot:IR-S4-40Z15');
  await page.waitForFunction(() => window.zoneTest.state.activeArticulatedModel?.userData.tcpFrame);
  await page.locator('#btn-jog-base-mode').click();
  const z = page.locator('#tcp-z');
  await page.locator('#loading-overlay').waitFor({state:'hidden'});
  await z.click();
  await z.press('Control+a');
  await page.keyboard.insertText('-100');
  await expect(z).toHaveValue('-100');
  await z.press('Tab');
  await expect.poll(() => z.inputValue().then(Number)).toBe(-100);
}

const editor = (page, id = 0) => page.evaluate(i => zoneTest.openInterferenceZoneEditor(i), id);
const point = (page, key) => page.locator('[data-interference-point="' + key + '"]').evaluateAll(es => es.map(e => Number(e.value)));
const getPoint = (page, key) => page.locator('[data-interference-get-point="' + key + '"]').click();

test('SCARA current points use the selected robot base after placement', async ({ page }) => {
  await openScene(page);
  await page.evaluate(() => {
    const r = zoneTest.state.activeArticulatedModel;
    r.position.set(120, -80, 70);
    r.rotation.z = Math.PI / 2;
    r.updateMatrixWorld(true);
  });
  await editor(page);
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 320, height: 540 });
  await page.locator('#interference-zone-next').click();
  for (const k of ['p1', 'p2', 'datum']) {
    if (k === 'datum') await page.locator('#interference-zone-method').selectOption('datumOffset');
    await getPoint(page, k);
    expect.soft(await point(page, k)).toEqual([400, 0, -100]);
  }
  await page.locator('#interference-zone-close').click();
  await page.setViewportSize(viewport);
  await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
  await page.locator('#btn-add-robot-model-choice').click();
  await page.waitForFunction(() => zoneTest.state.models.filter(m => m.userData.tcpFrame).length === 2);
  await editor(page);
  await page.locator('#interference-zone-target-robot').selectOption({ index: 1 });
  await page.locator('#interference-zone-next').click();
  await getPoint(page, 'p1');
  expect(await point(page, 'p1')).toEqual([400, 0, -100]);
});

test('controller zone and active tool import in either order, irrespective of zone number', async ({ page }) => {
  await openScene(page);
  for (const firstTool of [true, false]) {
    const result = await page.evaluate(first => {
      const a = zoneTest, s = a.state, robot = s.activeArticulatedModel, c = s.virtualController;
      c.targetRobotId = robot.userData.motionInstanceId;
      const zoneNumber = first ? 3 : 4;
      const slot = first ? 0 : 1;
      robot.userData.activeTcpProfileIndex = slot;
      const work = a.ensureRobotWorkObjects(robot)[1];
      Object.assign(work, { defined:true, position: [0, 0, 0], rotation:[0,0,0] });
      const z = s.interferenceZones[zoneNumber];
      Object.assign(z, { activate:true, triggerAlarmAndStop:false });
      const tool = () => a.applyInterferenceToolControllerResult({ success:true, toolNumber:slot,
        tool: { type:2, zPos:0, ballR:100 } }, c);
      const zone = wobjNum => a.applyInterferenceZoneControllerResult({ success:true, zoneNumber,
        zone: { wobjNum, setType:0, input:-1, output:-1, scope:0, isAlert:0, safeL:0,
          diagonal:[455,-5,-105,465,5,-95] } }, c);
      if (first) tool();
      zone(1);
      const selected = s.interferenceZones[zoneNumber].coordinateReference.workObjectIndex;
      zone(0);
      if (!first) tool();
      a.evaluateInterferenceZones();
      const current = s.interferenceZones[zoneNumber];
      const probe = a.getInterferenceZoneProbes(current, robot)[0];
      const mesh = s.endMonitoringVisuals.find(v => v.zoneIds.has(zoneNumber))?.group.children[0];
      const fill = s.interferenceVisuals.find(v => v.zoneId === zoneNumber).fill;
      const base = a.getRobotControllerBaseFrame(robot);
      const toBase = (object, z) => base.worldToLocal(object.localToWorld(new a.THREE.Vector3(0, 0, z)))
        .toArray().map(Math.round);
      const halfHeight = fill.geometry.parameters.depth / 2;
      const data = [selected, current.coordinateReference.workObjectIndex, current.monitoringObjectId, probe.radius,
        mesh?.geometry.parameters.radius, s.interferenceRuntime[zoneNumber].status,
        toBase(fill, -halfHeight), toBase(fill, halfHeight), toBase(mesh, 0)];
      current.monitoringObjectId = 5;
      zone(0);
      return [...data, s.interferenceZones[zoneNumber].monitoringObjectId];
    }, firstTool);
    expect.soft(result).toEqual([1, 0, firstTool ? 0 : 1, 100, 100, 'danger',
      [460, 0, -105], [460, 0, -95], [400, 0, -100], 5]);
  }
});

test('MTCP display matches the selected tool profiles and their offsets', async ({ page }) => {
  await openScene(page);
  const markers = await page.evaluate(() => {
    const a = zoneTest, s = a.state, robot = s.activeArticulatedModel;
    const profiles = a.ensureRobotTcpProfiles(robot);
    [1, 2, 3].forEach(index => profiles[index].position.set(index * 60, 0, 0));
    Object.assign(s.endMonitoringObjects[0], {type:'mtcp', mtcpToolIds:['tool0','tcp0','tcp1','tcp2']});
    Object.assign(s.interferenceZones[0], {activate:true, monitoringObjectId:0});
    a.updateInterferenceZoneVisuals();
    return s.endMonitoringVisuals[0].group.children.map(m => m.position.x);
  });
  expect(markers).toEqual([0, 60, 120, 180]);
});

test('a rotated Wobj preserves the physical zone and allows both point methods to be edited', async ({ page }) => {
  await openScene(page);
  for (const method of ['diagonal','datumOffset']) {
    await page.evaluate(method => {
      const a = zoneTest, s = a.state, robot = s.activeArticulatedModel;
      const work = a.ensureRobotWorkObjects(robot);
      for (const i of [1,2]) Object.assign(work[i], { defined:true, position:[0,0,0], rotation:[0,0,i===1?0:45] });
      const z = s.interferenceZones[0];
      Object.assign(z, {activate:true,coordinateReference:{robotId:robot.userData.motionInstanceId,workObjectIndex:1}});
      Object.assign(z.geometry,{method,axes:null,p1:[350,-90,40],p2:[450,10,60],datum:[350,-90,40],offset:[100,100,20]});
      a.openInterferenceZoneEditor(0);
    }, method);
    await page.locator('#interference-zone-coordinate-wobj').selectOption('2');
    await page.locator('#interference-zone-next').click();
    await expect(page.locator('#interference-zone-done')).toBeVisible({timeout:1500});
    await page.locator('#interference-zone-done').click();
    const result = await page.evaluate(() => {
      const a = zoneTest, s = a.state, zone = a.cloneInterferenceZones(s.interferenceZones)[0];
      const b = a.getInterferenceZoneBounds(zone,false), v=s.interferenceVisuals[0].fill;
      const center = v.getWorldPosition(new a.THREE.Vector3());
      return [b.max.map((x,i)=>Math.round(x-b.min[i])),center.toArray().map(Math.round),zone.coordinateReference.workObjectIndex];
    });
    expect(result).toEqual([[100,100,20],[400,-40,50],2]);
  }
});

test('invalid and blank zone values never silently overwrite settings', async ({ page }) => {
  await openScene(page);
  await page.evaluate(() => window.InoRobotI18n.setLocale('zh-CN'));
  await editor(page);
  const monitor = page.locator('#interference-zone-monitoring-object');
  await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
  await expect(monitor.locator('option:checked')).toHaveText('Current TCP (point)');
  await expect(page.locator('#interference-zone-target-robot option:checked')).toHaveText('All robots');
  await monitor.selectOption('15');
  await page.evaluate(() => window.InoRobotI18n.setLocale('ko'));
  await expect(monitor).toHaveValue('15');
  const next = page.locator('#interference-zone-next');
  await page.locator('#interference-zone-in-enabled').check();
  const signal = page.locator('#interference-zone-in-signal');
  const enter = async (field, value) => {
    await field.click();
    await field.press('Control+a');
    if (value) await page.keyboard.insertText(value);
    else await field.press('Backspace');
    await field.press('Tab');
    await expect(field).toHaveValue(value);
  };
  for (const value of ['256','-1','0.5','']) {
    await enter(signal, value);
    await next.click();
    await expect(next).toBeVisible({timeout:900});
    await expect(page.locator('#interference-zone-validation')).toBeVisible();
  }
  await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
  await expect(page.locator('#interference-zone-validation')).toContainText('I/O signal');
  await enter(signal, '255');
  await expect(page.locator('#interference-zone-validation')).toBeHidden();
  await page.evaluate(() => window.InoRobotI18n.setLocale('ko'));
  await next.click();
  const x = page.locator('[data-interference-point="p2"][data-axis="0"]');
  const done = page.locator('#interference-zone-done');
  for (const value of ['10001','-10001','','0']) {
    await enter(x, value);
    await done.click();
    await expect(done).toBeVisible({timeout:900});
    await expect(page.locator('#interference-zone-validation')).toBeVisible();
  }
  await page.locator('#interference-zone-previous').click();
  await next.click();
  await enter(x, '100');
  await done.click();
  await expect(done).toBeHidden();
  expect(await page.evaluate(() => zoneTest.state.interferenceZones[0].inSignal)).toBe(255);

  await page.locator('[data-panel-toggle="interference-zone-panel"]').click();
  await page.locator('[data-end-monitoring-edit]').first().click();
  const target = page.locator('#end-monitoring-dialog');
  await target.locator('#end-monitoring-type').selectOption('sphere');
  const radius = target.locator('#end-monitoring-sphere-radius');
  for (const value of ['10001', '-1', '']) {
    await enter(radius, value);
    await target.locator('#end-monitoring-done').click();
    await expect(target.locator('#end-monitoring-validation')).toBeVisible();
    expect(await page.evaluate(() => zoneTest.state.endMonitoringObjects[0].type)).toBe('mtcp');
  }
  await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
  await expect(target.locator('#end-monitoring-validation')).toContainText(/sphere radius/i);
  await expect(radius).toHaveValue('');
  await enter(radius, '105');
  await expect(target.locator('#end-monitoring-validation')).toBeHidden();
  await expect(target).not.toContainText(/[가-힣]/);
  await expect(target.locator('h2')).toHaveText('TCP detection range 0 setup');
  await expect(radius).toHaveValue('105');
  await target.locator('#end-monitoring-done').click();
  expect(await page.evaluate(() => zoneTest.state.endMonitoringObjects[0].sphere.radius)).toBe(105);
});

test('offline inputs stay local and zone signals use the full configured range', async ({ page }) => {
  await openScene(page);
  await page.locator('#btn-io-simulator').click();
  const bit = page.locator('[data-io-simulator-entry="IN:bit:12"]');
  await expect.soft(bit).toBeEnabled({timeout:1200});
  if (await bit.isEnabled()) {
    await bit.click();
    await expect(bit).toHaveAttribute('aria-pressed','true');
    await bit.click();
  }
  for (const n of [15,16,64,65,255]) {
    const observed = await page.evaluate(n => {
      const a = zoneTest,s = a.state,z = s.interferenceZones[0];
      if(s.virtualController.wanted) throw Error('must be offline');
      Object.assign(z,{activate:true,inSignal:n,outSignal:n,triggerAlarmAndStop:false});
      const sample = v => {
        a.applyVirtualControllerInputs({[n]:v});
        a.evaluateInterferenceZones();
        return [a.readOlpSimulatorBit('IN',n),s.interferenceRuntime[0].status,a.readOlpSimulatorBit('OUT',n)];
      };
      return [sample(0),sample(1),sample(0)];
    },n);
    expect.soft(observed,String(n)).toEqual([[0,'active',1],[1,'inactive',1],[0,'active',1]]);
  }
});

test('reimport refreshes an automatically linked tool without replacing a manual selection', async ({ page }) => {
  await openScene(page);
  const result = await page.evaluate(() => {
    const a = zoneTest, s = a.state, robot = s.activeArticulatedModel, c = s.virtualController;
    const sent = [];
    Object.assign(c, { wanted:true, status:'streaming', source:'bridge', controllerKind:'virtual',
      targetRobotId:robot.userData.motionInstanceId,
      socket:{readyState:WebSocket.OPEN,send:raw => sent.push(JSON.parse(raw)),close(){}} });
    const zoneNumber = 2;
    const receive = () => a.applyInterferenceZoneControllerResult({success:true,zoneNumber,
      zone:{ wobjNum:0, setType:0, input:-1, output:-1, scope:0, isAlert:0, safeL:0,
        diagonal:[455,-5,-105,465,5,-95] }}, c);
    s.interferenceZones[zoneNumber].activate = true;
    const samples = [100, 30].map(radius => {
      // Normalize as a project reopen or undo/redo would.
      s.interferenceZones = a.cloneInterferenceZones(s.interferenceZones);
      receive();
      const command = sent.findLast(item => item.type === 'readInterferenceTool');
      sent.length = 0;
      if (command) a.applyInterferenceToolControllerResult({success:true,toolNumber:command.toolNumber,
        tool:{type:2, zPos:0, ballR:radius}}, c);
      a.evaluateInterferenceZones();
      const mesh = s.endMonitoringVisuals.find(v => v.zoneIds.has(zoneNumber))?.group.children[0];
      return [command?.toolNumber,mesh?.geometry.parameters.radius,s.interferenceRuntime[zoneNumber].status];
    });
    s.interferenceZones[zoneNumber].monitoringObjectId = 5;
    receive();
    return {samples,manual:s.interferenceZones[zoneNumber].monitoringObjectId,
      extra:sent.filter(item=>item.type==='readInterferenceTool')};
  });
  expect(result.samples).toEqual([[0,100,'danger'],[0,30,'active']]);
  expect(result.manual).toBe(5);
  expect(result.extra).toEqual([]);
});
