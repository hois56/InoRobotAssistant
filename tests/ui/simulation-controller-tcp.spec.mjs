import { test, expect } from '@playwright/test';

test('R7H-90 controller TCP updates JOG and mounted geometry while preserving local mounting zero', async ({ page }) => {
  test.setTimeout(90000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: await response.text() + '\nwindow.__controllerTcp = {state,THREE,ensureVirtualControllerCore,registerVirtualControllerSession,handleVirtualControllerMessage,applyVirtualControllerFrameForController,getCurrentTcpPoseBase,getRobotWorldTcpPoint,getInterferenceZoneProbes,syncActiveTcpFrame,getJogReadoutPose,calculatePointArmParameters,disconnectVirtualController};' });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__controllerTcp);
  await page.locator('#model-select').selectOption('robot:IR-R7H-90');
  await page.waitForFunction(() => window.__controllerTcp.state.models.some(model => model.userData.tcpFrame));
  await page.locator('#jog-cartesian-frame').selectOption('wobj');
  const result = await page.evaluate(async () => {
    const a = window.__controllerTcp;
    const robot = a.state.activeArticulatedModel;
    robot.userData.activeTcpProfileIndex = 1;
    robot.userData.tcpProfiles[1].position.set(30, -20, 150);
    robot.userData.tcpProfiles[1].quaternion.setFromEuler(new a.THREE.Euler(0.2, -0.1, 0.3, 'ZYX'));
    a.syncActiveTcpFrame(robot);
    robot.userData.workObjects[1] = { index: 1, defined: true, position: [130, -70, 40], rotation: [10, -20, 30] };
    robot.userData.activeWorkObjectIndex = 1;
    const flange = robot.userData.flangeFrame;
    const wrist = flange.parent;
    window.__originalMount = { position: flange.position.toArray(), quaternion: flange.quaternion.toArray() };
    const tool = new a.THREE.Group();
    tool.position.set(10, 20, 30); flange.add(tool);
    const controller = a.state.virtualController;
    await a.ensureVirtualControllerCore(controller);
    a.registerVirtualControllerSession(controller);
    controller.targetRobotId = robot.userData.motionInstanceId;
    controller.source = 'bridge';
    controller.wanted = true;
    controller.status = 'streaming';
    controller.streamWatchdogTimer = 1;
    const joints = [20, -30, 40, -110, 60, 200];
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: { joints, tcp: [708, -292, 215, 0, 0, 180] } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    const tcpWorld = a.getRobotWorldTcpPoint(robot);
    // The first TCP after tool0 must match the mounted TCP even while streaming.
    const zone = { ...a.state.interferenceZones[0], monitoringObjectId: 0 };
    const monitoring = a.state.endMonitoringObjects[0];
    const original = monitoring.mtcpToolIds;
    monitoring.mtcpToolIds = ['tcp0'];
    const mtcp = a.getInterferenceZoneProbes(zone, robot)[0].center;
    monitoring.mtcpToolIds = original;
    const firstToolWorld = tool.getWorldPosition(new a.THREE.Vector3());
    const expectedToolWorld = () => {
      const profile = robot.userData.tcpProfiles[1];
      return robot.userData.tcpFrame.localToWorld(tool.position.clone().sub(profile.position)
        .applyQuaternion(profile.quaternion.clone().invert()));
    };
    const firstToolError = firstToolWorld.distanceTo(expectedToolWorld());
    const initialParentIntact = flange.parent === wrist;
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: { joints, tcp: [808, -192, 315, 20, 30, 40] } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    const toolShift = tool.getWorldPosition(new a.THREE.Vector3()).distanceTo(firstToolWorld);
    const secondToolError = tool.getWorldPosition(new a.THREE.Vector3()).distanceTo(expectedToolWorld());
    const changedReadout = a.getJogReadoutPose(robot, a.getCurrentTcpPoseBase(robot)).position.toArray();
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: { joints: [21, ...joints.slice(1)], tcp: [818, -192, 315, 20, 30, 40] } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    const movedToolWorld = tool.getWorldPosition(new a.THREE.Vector3());
    const motionShift = movedToolWorld.distanceTo(firstToolWorld);
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: { joints: [21, ...joints.slice(1)], tcp: [818, -192, 315, 20, 30, 40] } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    const repeatedMotionShift = tool.getWorldPosition(new a.THREE.Vector3()).distanceTo(movedToolWorld);
    // Program changes Wobj while joints are moving; Cartesian values jump but
    // Tool must still match the authored wrist transform at every sample.
    let maxWristError = 0;
    for (let i = 0; i < 6; i++) {
      a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: {
        joints: [22 + i, -29 + i, 41, -109, 61, 201],
        tcp: [9000 - i * 100, -8000 + i * 200, 7000, 120, 20, -30]
      } }), controller);
      a.applyVirtualControllerFrameForController(performance.now(), controller);
      wrist.updateWorldMatrix(true, false); flange.updateMatrix(); tool.updateMatrix();
      const expected = new a.THREE.Vector3().setFromMatrixPosition(wrist.matrixWorld.clone().multiply(flange.matrix).multiply(tool.matrix));
      maxWristError = Math.max(maxWristError, tool.getWorldPosition(new a.THREE.Vector3()).distanceTo(expected));
    }
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: { joints, tcp: [708, -292, 215, 0, 0, 180] } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    return { joints: robot.userData.joints.map(joint => joint.angle), arm: a.calculatePointArmParameters(robot), toolShift, firstToolError, secondToolError, changedReadout, motionShift, repeatedMotionShift, initialParentIntact, maxWristError,
      mountShift: flange.position.distanceTo(new a.THREE.Vector3().fromArray(window.__originalMount.position)),
      mountRotation: flange.quaternion.angleTo(new a.THREE.Quaternion().fromArray(window.__originalMount.quaternion)),
      distance: new a.THREE.Vector3().fromArray(tcpWorld).distanceTo(mtcp) };
  });
  expect(result.joints).toEqual([20, -30, 40, -110, 60, 200]);
  // J5 = 60° is wrist flipped: forward, elbow upward, flipped -> ArmType[3] 0.
  expect(result.arm).toEqual([0, -2, 2, 0]);
  expect(result.distance).toBeLessThan(1e-7);
  expect(result.initialParentIntact).toBe(true);
  expect(result.maxWristError).toBeLessThan(1e-7);
  expect(result.toolShift).toBeLessThan(1e-7);
  expect(result.changedReadout).toEqual([808, -192, 315]);
  expect(result.motionShift).toBeGreaterThan(1);
  expect(result.repeatedMotionShift).toBeLessThan(1e-7);
  expect(result.firstToolError).toBeLessThan(1e-7);
  expect(result.secondToolError).toBeLessThan(1e-7);
  expect(result.mountShift).toBeLessThan(1e-7);
  expect(result.mountRotation).toBeLessThan(1e-7);
  for (const [key, value] of Object.entries({ x: '708.00', y: '-292.00', z: '215.00' })) {
    await expect(page.locator('#tcp-' + key)).toHaveValue(value);
  }
  expect(Math.abs(Number(await page.locator('#tcp-rx').inputValue()))).toBeCloseTo(180, 2);
  expect(Number(await page.locator('#tcp-ry').inputValue())).toBeCloseTo(0, 2);
  expect(Number(await page.locator('#tcp-rz').inputValue())).toBeCloseTo(0, 2);
  const calibrated = await page.evaluate(() => {
    const a = window.__controllerTcp, robot = a.state.activeArticulatedModel;
    const controller = a.state.virtualController;
    const joints = [20, -30, 40, -110, 60, 200];
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'traceData', data: {
      joints, pos_x: 708.321, pos_y: -292.456, pos_z: 215.789, pos_a: 190, pos_b: 90, pos_c: 30
    } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
    return { joints: robot.userData.joints.map(joint => joint.angle), arm: a.calculatePointArmParameters(robot) };
  });
  expect(calibrated.joints).toEqual([20, -30, 40, -110, 60, 200]);
  expect(calibrated.arm).toEqual([0, -2, 2, 0]);
  for (const [key, value] of Object.entries({ x: '708.32', y: '-292.46', z: '215.79', rx: '30.00', ry: '90.00', rz: '190.00' })) {
    await expect(page.locator('#tcp-' + key)).toHaveValue(value);
  }
  await page.evaluate(() => {
    const a = window.__controllerTcp, controller = a.state.virtualController;
    a.handleVirtualControllerMessage(JSON.stringify({ type: 'robotState', data: {
      joints: [20, -30, 40, -110, 60, 200], tcp: [708.321, -292.456, 215.789, -170, 90, 30]
    } }), controller);
    a.applyVirtualControllerFrameForController(performance.now(), controller);
  });
  await expect(page.locator('#tcp-rz')).toHaveValue('-170.00');
  const restored = await page.evaluate(() => {
    const a = window.__controllerTcp, robot = a.state.activeArticulatedModel;
    a.disconnectVirtualController(a.state.virtualController);
    const original = window.__originalMount;
    return { positionError: robot.userData.flangeFrame.position.distanceTo(new a.THREE.Vector3().fromArray(original.position)),
      rotationError: robot.userData.flangeFrame.quaternion.angleTo(new a.THREE.Quaternion().fromArray(original.quaternion)),
      profile: robot.userData.tcpProfiles[1].position.toArray(), corrected: Boolean(robot.userData.controllerTcpPose) };
  });
  expect(restored.positionError).toBeLessThan(1e-8);
  expect(restored.rotationError).toBeLessThan(1e-7);
  expect(restored.profile).toEqual([30, -20, 150]);
  expect(restored.corrected).toBe(false);
  expect(errors).toEqual([]);
});
