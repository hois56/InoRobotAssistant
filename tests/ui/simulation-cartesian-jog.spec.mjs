import { test, expect } from '@playwright/test';

async function setup(page) {
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}
let attempts = 0;
const solveAttempt = solveRobotIKAttempt;
solveRobotIKAttempt = (...args) => { attempts++; return solveAttempt(...args); };
let outputUpdates = 0;
const updateOutputs = syncWorkOriginOutputStates;
syncWorkOriginOutputStates = () => { outputUpdates++; return updateOutputs(); };
window.__cartesianJog = { state, THREE, attempts: () => attempts, updates: () => outputUpdates,
  getJogTargetRobot, getCurrentTcpPoseBase, getCartesianJogFrame,
  setJointAngle, captureCurrentTcpTarget, setBaseJogGizmoEnabled, beginBaseJogGizmoDrag,
  applyBaseJogGizmoTarget, endBaseJogGizmoDrag, captureMotionPointCoordinates };` });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__cartesianJog);
  await page.locator('#inorobot-language-select').selectOption('ko');
  await page.locator('#model-select').selectOption('robot:IR-R10H-120');
  await page.waitForFunction(() => window.__cartesianJog.getJogTargetRobot()?.userData.tcpFrame);
  await page.evaluate(() => {
    const a = window.__cartesianJog, robot = a.getJogTargetRobot();
    // Sample the actual stroke, including its orientation in the selected frame.
    a.arcPoint = (ring, fraction) => {
      const { radialSegments, tubularSegments } = ring.geometry.parameters;
      const mid = new a.THREE.Vector3();
      for (let i = 0; i < radialSegments; i++) {
        const index = i * (tubularSegments + 1) + Math.round(tubularSegments * fraction);
        mid.add(new a.THREE.Vector3().fromBufferAttribute(ring.geometry.attributes.position, index));
      }
      return mid.divideScalar(radialSegments);
    };
    [20, -40, 55, 25, 45, -10].forEach((angle, i) => a.setJointAngle(robot.userData.joints[i], angle, false));
    robot.position.set(200, -100, 40);
    robot.rotation.set(0.1, -0.2, 0.3);
    Object.assign(robot.userData.workObjects[1], { defined: true, position: [200, 100, 50], rotation: [0, 0, 90] });
    robot.userData.activeWorkObjectIndex = 1;
    a.captureCurrentTcpTarget(robot);
  });
  for (const id of ['base-move-step', 'base-rotate-step']) {
    await page.locator(`#${id}`).focus();
    await page.locator(`#${id}`).fill('0.5');
    await expect(page.locator(`#${id}`)).toHaveValue('0.5');
  }
}

async function snapshot(page) {
  return page.evaluate(() => {
    const a = window.__cartesianJog, robot = a.getJogTargetRobot();
    const pose = a.getCurrentTcpPoseBase(robot);
    return { position: pose.position.toArray(), quaternion: pose.quaternion.toArray(),
      frame: a.getCartesianJogFrame(robot, pose).quaternion.toArray(),
      target: robot.userData.baseJogTarget.position.toArray() };
  });
}

for (const mode of ['translate', 'rotate']) {
  test(`직교 핸들은 잡을 수 있는 위치에서만 강조되고 드래그된다 (${mode})`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 960 });
    await setup(page);
    const toggle = page.getByRole('checkbox', { name: '핸들러 표시' });
    await expect(page.locator('#btn-base-gizmo, .base-gizmo-mode')).toHaveCount(0);
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(toggle).not.toBeChecked();
    expect(await page.evaluate(() => window.__cartesianJog.state.baseJogTransformControls.visible)).toBe(false);
    await toggle.check();
    await expect(toggle).toBeChecked();
    const samples = await page.evaluate(mode => {
      const { state, THREE } = window.__cartesianJog;
      const controls = state.baseJogTransformControls;
      const target = controls.object;
      const center = target.getWorldPosition(new THREE.Vector3());
      // View the three shafts from the positive octant so each has empty
      // space on both sides beyond the joint. Crossings are tested separately.
      const eye = mode === 'translate' ? new THREE.Vector3(1, 1, 1) : new THREE.Vector3(1, -1, 0.85);
      eye.applyQuaternion(target.getWorldQuaternion(new THREE.Quaternion()));
      state.controls.target.copy(center);
      state.camera.position.copy(center).addScaledVector(eye, 1200);
      state.controls.update();
      controls.updateMatrixWorld(true);
      const canvas = state.renderer.domElement.getBoundingClientRect();
      const layers = controls.children.find(child => child.isTransformControlsGizmo).gizmo;
      if (!layers.rotate.visible || !layers.translate.visible) throw Error('Missing combined handles');
      const gizmo = layers[mode];
      function screen(handle, local) {
        const p = handle.localToWorld(local).project(state.camera);
        return new THREE.Vector2(canvas.x + (p.x + 1) * canvas.width / 2, canvas.y + (1 - p.y) * canvas.height / 2);
      }
      if (mode === 'rotate') {
        // Sample the rotation stroke and its four-pixel grab margin, then open space beyond it.
        return [['Z', 0.5], ['X', 0.85], ['Y', 0.30]].flatMap(([axis, fraction]) => {
          const ring = gizmo.getObjectByName(axis);
          const point = screen(ring, window.__cartesianJog.arcPoint(ring, fraction));
          const outward = point.clone().sub(screen(ring, new THREE.Vector3())).normalize();
          const offset = px => point.clone().addScaledVector(outward, px);
          return [[axis, offset(4)], [axis, point], [null, offset(36)]];
        });
      }
      return ['X', 'Y', 'Z'].flatMap((name, index) => {
        const handle = gizmo.getObjectByName(name);
        const at = distance => screen(handle, new THREE.Vector3().setComponent(index, distance));
        const shaft = at(0.48), head = at(0.54);
        const direction = head.clone().sub(shaft).normalize();
        const normal = new THREE.Vector2(-direction.y, direction.x);
        const beside = distance => shaft.clone().addScaledVector(normal, distance);
        return [[name, beside(4)], [name, shaft], [name, at(0.39)], [name, head],
          [null, at(-0.65)], [null, beside(12)], [null, beside(-12)]];
      });
    }, mode);
    const handleStyles = () => page.evaluate(() => {
      const controls = window.__cartesianJog.state.baseJogTransformControls;
      const gizmo = controls.children.find(child => child.isTransformControlsGizmo).gizmo;
      return ['translate', 'rotate'].flatMap(kind => gizmo[kind].children
        .filter(handle => handle.isMesh && handle.visible)
        .map(h => [kind, h.name, h.material.color.toArray(), h.material.opacity, h.children[0]?.material.opacity]));
    });
    const idleStyles = await handleStyles();
    expect(idleStyles.filter(([, name]) => name.length === 1)).toHaveLength(6);
    const expectFocus = (axis, selectedMode) => expect.poll(handleStyles).toEqual(
      idleStyles.map(([kind, name, rgb, opacity, rim]) => {
        const selected = name === axis && kind === selectedMode;
        const dim = axis && !selected;
        return [kind, name, selected ? rgb.map(c => c * 0.58) : rgb,
          dim ? opacity * 0.38 : opacity, dim && rim ? expect.closeTo(rim * 0.38, 2) : rim];
      })
    );
    async function expectHover([axis, point, expectedMode = mode]) {
      await page.mouse.move(point.x, point.y);
      const hovered = await page.evaluate(() => window.__cartesianJog.state.baseJogTransformControls.axis);
      expect(hovered, `hover at ${point.x}, ${point.y}`).toBe(axis);
      if (axis) expect(await page.evaluate(() => window.__cartesianJog.state.baseJogTransformControls.mode)).toBe(expectedMode);
      await expectFocus(axis, expectedMode);
    }
    for (const sample of samples) await expectHover(sample);
    await expectHover(samples[0]);
    await expectHover([null, { x: 10, y: 10 }]);
    const strokeRadius = axis => page.evaluate(({ mode, axis }) => {
      const { state, THREE } = window.__cartesianJog;
      const controls = state.baseJogTransformControls;
      // Read the rendered mesh. A manual matrix update reapplies the stock
      // Three.js highlight without running the simulator's onBeforeRender.
      const layer = controls.children.find(child => child.isTransformControlsGizmo);
      const geometry = layer.gizmo[mode].getObjectByName(axis).geometry;
      const point = i => new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, i);
      if (mode === 'translate') return point(0).setComponent('XYZ'.indexOf(axis), 0).length();
      const { radialSegments, tubularSegments } = geometry.parameters;
      return point(0).distanceTo(point(radialSegments / 2 * (tubularSegments + 1))) / 2;
    }, { mode, axis });
    // Press a visible handle before the empty click hands the gesture to camera navigation.
    for (const [axis, point] of [samples[0], samples.find(([name]) => name === null)]) {
      const before = await snapshot(page);
      await page.mouse.move(point.x, point.y);
      const idle = axis && await strokeRadius(axis);
      await page.mouse.down();
      const dragging = await page.evaluate(() => window.__cartesianJog.state.baseJogGizmoDragging);
      if (axis) {
        await expect.poll(() => strokeRadius(axis)).toBeGreaterThan(idle * 1.25);
        await expectFocus(axis, mode);
      }
      await page.mouse.move(point.x + 8, point.y - 3, { steps: 3 });
      const grip = () => page.evaluate(() => {
        const target = window.__cartesianJog.state.baseJogGizmoTarget;
        return [...target.position.toArray(), ...target.quaternion.toArray()];
      });
      const held = await grip();
      await page.mouse.up();
      if (axis) await expect.poll(() => strokeRadius(axis)).toBeCloseTo(idle, 5);
      expect(dragging).toBe(axis !== null);
      const after = await snapshot(page);
      if (axis) {
        // The TCP keeps its new pose, but BASE handles realign with the robot base.
        const released = [...held.slice(0, 3), ...before.frame];
        expect(await grip()).toEqual(released.map(value => expect.closeTo(value, 7)));
        const component = mode === 'translate' ? 'position' : 'quaternion';
        expect(after[component]).not.toEqual(before[component]);
      } else {
        expect(after.position).toEqual(before.position);
        expect(after.quaternion).toEqual(before.quaternion);
      }
    }
  });
}

for (const frame of ['base', 'wobj', 'tool']) {
  test(`회전 후 3D 핸들은 베이스에서 축을 재정렬하고 Tool·Wobj에서는 회전 방향을 유지한다 (${frame})`, async ({ page }) => {
    await setup(page);
    await page.locator('#jog-cartesian-frame').selectOption(frame);
    const held = await page.evaluate(() => {
      const a = window.__cartesianJog, { THREE, state } = a;
      const c = state.baseJogTransformControls;
      const robot = a.getJogTargetRobot();
      const before = a.getCurrentTcpPoseBase(robot);
      c.setMode('rotate'); c.axis = 'Z';
      a.beginBaseJogGizmoDrag();
      const start = c.object.quaternion.clone();
      c.object.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(8.3)));
      a.applyBaseJogGizmoTarget();
      const grip = c.object.quaternion.clone();
      a.endBaseJogGizmoDrag();
      const after = a.getCurrentTcpPoseBase(robot);
      const expected = state.jogCartesianFrame === 'base' ? start : grip;
      return { angle: THREE.MathUtils.radToDeg(grip.angleTo(start)),
        tcpAngle: THREE.MathUtils.radToDeg(after.quaternion.angleTo(before.quaternion)),
        releaseError: c.object.quaternion.angleTo(expected), grip: expected.toArray() };
    });
    expect(held.angle).toBeCloseTo(8.3, 4);
    expect(Math.abs(held.tcpAngle - 8.3)).toBeLessThan(0.001);
    expect(held.releaseError).toBeLessThan(1e-7);
    const toggle = page.locator('#base-gizmo-visible');
    await toggle.uncheck();
    await toggle.check();
    const result = await page.evaluate(grip => {
      const a = window.__cartesianJog, { state, THREE } = a;
      const c = state.baseJogTransformControls, robot = a.getJogTargetRobot();
      const rotation = new THREE.Quaternion().fromArray(grip);
      const error = () => c.object.quaternion.angleTo(rotation);
      const errors = [error()];
      c.setMode('translate'); c.axis = 'X';
      a.beginBaseJogGizmoDrag();
      errors.push(error());
      const start = c.object.position.clone();
      const axis = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
      c.object.position.addScaledVector(axis, 1.23);
      a.applyBaseJogGizmoTarget();
      a.endBaseJogGizmoDrag();
      errors.push(error());
      const expected = start.clone();
      if (state.jogCartesianFrame === 'base') expected.x = Math.round((start.x + 1.23) * 10) / 10;
      else expected.addScaledVector(axis, 1.2);
      return { errors, position: expected.distanceTo(c.object.position),
        tcp: expected.distanceTo(a.getCurrentTcpPoseBase(robot).position) };
    }, held.grip);
    expect(Math.max(...result.errors)).toBeLessThan(0.00002);
    expect(result.position).toBeLessThan(0.0001);
    expect(result.tcp).toBeLessThan(0.001);
    await page.locator('#jog-cartesian-frame').selectOption(frame === 'base' ? 'wobj' : 'base');
    expect(await page.evaluate(() => {
      const a = window.__cartesianJog;
      return a.state.baseJogGizmoTarget.quaternion.angleTo(a.getCartesianJogFrame(a.getJogTargetRobot()).quaternion);
    })).toBeLessThan(1e-7);
  });
}

test('6축 핸들은 최대 신장에서 한 눈금 벗어나도 재탐색 없이 멈추고 복귀 입력을 즉시 반영한다', async ({ page }) => {
  await setup(page);
  const runs = await page.evaluate(() => {
    const a = window.__cartesianJog, robot = a.getJogTargetRobot(), { state } = a;
    const { joints, tcpFrame } = robot.userData, c = state.baseJogTransformControls;
    const samples = [];
    // The base in setup() is translated and rotated. The active tool can also
    // rotate independently of the flange and extend past the wrist's reach.
    for (const tool of [false, true]) {
      joints.forEach(j => a.setJointAngle(j, 0, false));
      if (tool) {
        tcpFrame.position.set(40, -35, 240);
        tcpFrame.rotation.set(0.3, 0.4, -1.1);
      }
      a.captureCurrentTcpTarget(robot);
      c.setMode('translate');
      c.axis = 'X';
      a.beginBaseJogGizmoDrag();
      const start = c.object.position.clone();
      const move = dx => {
        c.object.position.copy(start);
        c.object.position.x += dx;
        a.applyBaseJogGizmoTarget();
      };
      // R10H-120 at the zero pose reaches another 396.7709 mm along BASE X.
      for (let cycle = 0; cycle < 2; ++cycle) {
        move(390);
        move(396.7);
        const edge = c.object.position.clone();
        const angles = joints.map(j => j.angle);
        const attempts = a.attempts();
        for (const dx of [396.8, 407, 450, 407, 396.8]) move(dx);
        const pose = a.getCurrentTcpPoseBase(robot);
        const sample = {
          edge: edge.x - start.x, drift: pose.position.distanceTo(edge),
          held: c.object.position.distanceTo(edge), attempts: a.attempts() - attempts,
          changed: joints.some((j, i) => j.angle !== angles[i]),
          error: pose.quaternion.angleTo(state.baseJogGizmoStartTarget.quaternion)
        };
        move(396.6);
        sample.back = a.getCurrentTcpPoseBase(robot).position.x - start.x;
        move(0);
        sample.restored = a.getCurrentTcpPoseBase(robot).position.distanceTo(start);
        samples.push(sample);
      }
      a.endBaseJogGizmoDrag();
    }
    return samples;
  });
  for (const result of runs) {
    expect(result.edge).toBeCloseTo(396.7, 6);
    expect(result.drift).toBeLessThan(0.001);
    expect(result.held).toBe(0);
    expect(result.changed).toBe(false);
    expect(result.error).toBeLessThan(Math.PI / 180000);
    expect(result.back).toBeCloseTo(396.6, 2);
    expect(result.restored).toBeLessThan(0.001);
    expect(result.attempts).toBe(0);
  }
});

test('6축 핸들 이동은 계산 중간 자세를 작업 원점 출력에 반영하지 않는다', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(() => {
    const a = window.__cartesianJog, robot = a.getJogTargetRobot();
    const c = a.state.baseJogTransformControls;
    c.setMode('translate');
    c.axis = 'X';
    a.beginBaseJogGizmoDrag();
    const updates = a.updates();
    const start = c.object.position.x;
    c.object.position.x -= 75;
    a.applyBaseJogGizmoTarget();
    const distance = start - a.getCurrentTcpPoseBase(robot).position.x;
    const count = a.updates() - updates;
    a.endBaseJogGizmoDrag();
    return { distance, count };
  });
  expect(Math.abs(result.distance - 75)).toBeLessThan(0.051);
  expect(result.count).toBe(1);
});

test('3D 핸들 드래그는 0.1 mm·0.1° 단위로 움직이고 놓아도 목표값을 유지한다', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(() => {
    const a = window.__cartesianJog, { state, THREE } = a, robot = a.getJogTargetRobot();
    const c = state.baseJogTransformControls, proxy = state.baseJogGizmoTarget;
    const xyz = () => a.getCurrentTcpPoseBase(robot).position;
    const start = xyz(), goal = Math.round(start.x * 10) / 10 + 0.2;
    c.setMode('translate'); c.axis = 'X';
    a.beginBaseJogGizmoDrag();
    const samples = [];
    const sample = () => samples.push([document.querySelector('#tcp-x').value,
      robot.userData.baseJogTarget.position.x, proxy.position.x, xyz().x]);
    for (const offset of [-0.009, 0.006, 0.049, 0.051, -0.001]) {
      proxy.position.x = goal + offset;
      a.applyBaseJogGizmoTarget();
      sample();
    }
    a.endBaseJogGizmoDrag();
    sample();
    const before = a.getCurrentTcpPoseBase(robot);
    c.setMode('rotate'); c.axis = 'Z';
    a.beginBaseJogGizmoDrag();
    const initial = proxy.quaternion.clone();
    const angles = [];
    const angle = q => THREE.MathUtils.radToDeg(q.angleTo(before.quaternion));
    for (const degrees of [0.109, 0.097, 0.149, 0.151, 0.193]) {
      proxy.quaternion.copy(initial).multiply(new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 0, 1), THREE.MathUtils.degToRad(degrees)));
      a.applyBaseJogGizmoTarget();
      angles.push([angle(robot.userData.baseJogTarget.quaternion), angle(a.getCurrentTcpPoseBase(robot).quaternion)]);
    }
    a.endBaseJogGizmoDrag();
    angles.push([angle(robot.userData.baseJogTarget.quaternion), angle(a.getCurrentTcpPoseBase(robot).quaternion)]);
    return { samples, goal, angles, drift: xyz().distanceTo(before.position) };
  });
  for (const [readout, target, handle, actual] of result.samples) {
    expect(readout, JSON.stringify(result)).toBe(result.goal.toFixed(2));
    expect(target).toBeCloseTo(result.goal, 7);
    expect(handle).toBeCloseTo(result.goal, 7);
    expect(Math.abs(actual - result.goal)).toBeLessThan(0.001);
  }
  result.angles.forEach(([command, actual], i) => {
    const expected = i < 4 ? 0.1 : 0.2;
    expect(command).toBeCloseTo(expected, 4);
    expect(Math.abs(actual - expected)).toBeLessThan(0.001);
  });
  expect(result.drift).toBeLessThan(0.001);
});

test('직선 축을 따라 교차점으로 이동하면 앞에 보이는 회전 호를 잡는다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await setup(page);
  for (const axis of ['Y', 'X', 'Z']) {
    const points = await page.evaluate(axis => {
      const { state, THREE, arcPoint } = window.__cartesianJog;
      const controls = state.baseJogTransformControls;
      const center = controls.object.getWorldPosition(new THREE.Vector3());
      const index = 'XYZ'.indexOf(axis);
      // Look through the midpoint of the rotation arc at its matching straight axis.
      const eye = new THREE.Vector3(1, 1, 1).setComponent(index, -1)
        .applyQuaternion(controls.object.getWorldQuaternion(new THREE.Quaternion()));
      state.controls.target.copy(center);
      state.camera.position.copy(center).addScaledVector(eye, 1100);
      state.controls.update();
      controls.updateMatrixWorld(true);
      const { translate, rotate } = controls.children.find(c => c.isTransformControlsGizmo).gizmo;
      const move = translate.getObjectByName(axis), ring = rotate.getObjectByName(axis);
      const rect = controls.domElement.getBoundingClientRect();
      function screen(handle, local) {
        const p = handle.localToWorld(local).project(state.camera);
        return [rect.x + (1 + p.x) * rect.width / 2, rect.y + (1 - p.y) * rect.height / 2];
      }
      return { shaft: screen(move, new THREE.Vector3().setComponent(index, 0.15)),
        crossing: screen(ring, arcPoint(ring, 0.5)) };
    }, axis);
    const read = () => page.evaluate(axis => {
      const controls = window.__cartesianJog.state.baseJogTransformControls;
      const { translate, rotate } = controls.children.find(c => c.isTransformControlsGizmo).gizmo;
      return [controls.mode, controls.axis,
        rotate.getObjectByName(axis).children[0].renderOrder > translate.getObjectByName(axis).renderOrder];
    }, axis);
    await page.mouse.move(...points.shaft);
    const from = await read();
    await page.mouse.move(...points.crossing);
    expect({ from, to: await read() }).toEqual({ from: ['translate', axis, true], to: ['rotate', axis, true] });
    await page.mouse.down();
    expect(await page.evaluate(() => window.__cartesianJog.state.baseJogTransformControls.dragging)).toBe(true);
    await page.mouse.up();
  }
});

test('시점을 돌려도 회전 호의 양 끝과 중앙이 직교 축에 고정된다', async ({ page }) => {
  await setup(page);
  const motion = await page.evaluate(() => {
    const { state, THREE, arcPoint } = window.__cartesianJog;
    const controls = state.baseJogTransformControls;
    const target = controls.object;
    const center = target.getWorldPosition(new THREE.Vector3());
    const frame = target.getWorldQuaternion(new THREE.Quaternion());
    const rings = controls.children.find(c => c.isTransformControlsGizmo).gizmo.rotate;
    state.controls.target.copy(center);
    let reference, drift = 0;
    for (const elevation of [0, 0.4]) {
      for (let degrees = 0; degrees <= 360; degrees++) {
        const angle = THREE.MathUtils.degToRad(degrees);
        const eye = new THREE.Vector3(Math.cos(angle), Math.sin(angle), elevation).applyQuaternion(frame);
        state.camera.position.copy(center).addScaledVector(eye, 1200);
        state.controls.update();
        controls.updateMatrixWorld(true);
        const stroke = [];
        for (const name of ['X', 'Y', 'Z']) {
          const ring = rings.getObjectByName(name);
          // Remove camera-dependent scale and translation before comparing the actual mesh.
          for (const fraction of [0, 0.5, 1]) stroke.push(arcPoint(ring, fraction).applyQuaternion(ring.quaternion));
        }
        reference ??= stroke;
        stroke.forEach((p, i) => { drift = Math.max(drift, p.distanceTo(reference[i])); });
      }
    }
    return drift;
  });
  expect(motion).toBeLessThan(1e-6);
});

test('직교 JOG의 ¼원은 두 이동축의 연결점에 맞고 정면에서 겹친 축을 가리지 않는다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await setup(page);
  const axes = ['X', 'Y', 'Z'];
  for (const view of [[1, 1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, -1], [1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    await page.mouse.move(10, 10);
    const result = await page.evaluate(view => {
      const { state, THREE, arcPoint } = window.__cartesianJog;
      const controls = state.baseJogTransformControls;
      const center = controls.object.getWorldPosition(new THREE.Vector3());
      const eye = new THREE.Vector3(...view).applyQuaternion(controls.object.getWorldQuaternion(new THREE.Quaternion()));
      state.controls.target.copy(center);
      state.camera.position.copy(center).addScaledVector(eye, 1200);
      state.controls.update();
      controls.updateMatrixWorld(true);
      const layer = controls.children.find(c => c.isTransformControlsGizmo);
      const { translate, rotate } = layer.gizmo;
      const axes = ['X', 'Y', 'Z'];
      const rect = controls.domElement.getBoundingClientRect();
      const samples = [];
      function sample(mode, handle, p) {
        const v = handle.localToWorld(p).project(state.camera);
        samples.push([mode, handle.name, rect.x + (1 + v.x) * rect.width / 2, rect.y + (1 - v.y) * rect.height / 2]);
      }
      for (const mode of ['translate', 'rotate']) {
        if (layer.helper[mode].children.some(h => [...axes, 'AXIS'].includes(h.name))) throw Error('Unexpected axis guide');
      }
      for (const name of axes) {
        const move = translate.getObjectByName(name);
        const ring = rotate.getObjectByName(name);
        const joint = move.children.find(c => c.geometry.type === 'SphereGeometry');
        if (!joint || joint.position.length() >= move.geometry.parameters.height) throw Error('Missing inner joint');
        if (move.visible) {
          sample('translate', move, joint.position.clone());
          sample('translate', move, new THREE.Vector3().setComponent(axes.indexOf(name), 0.15));
        }
        if (Math.abs(ring.geometry.parameters.arc - Math.PI / 2) > 1e-6) throw Error('Not a quarter circle');
        const ends = [0, 1].map(t => arcPoint(ring, t));
        for (const other of axes.filter(axis => axis !== name)) {
          const node = translate.getObjectByName(other).children.find(c => c.geometry.type === 'SphereGeometry');
          if (!ends.some(p => p.distanceTo(node.position) < 1e-5)) throw Error(name + ' misses ' + other);
        }
        if (ring.material.opacity > 0.05) sample('rotate', ring, arcPoint(ring, 0.5));
      }
      return samples;
    }, view);
    expect(result.filter(([mode]) => mode === 'rotate').map(([, axis]) => axis))
      .toEqual(axes.filter((_, i) => view[i] !== 0));
    for (const [mode, axis, x, y] of result) {
      await page.mouse.move(x, y);
      expect(await page.evaluate(() => {
        const c = window.__cartesianJog.state.baseJogTransformControls;
        return [c.mode, c.axis];
      }), 'view ' + view + ', ' + mode + ' ' + axis).toEqual([mode, axis]);
    }
  }
});

async function expectDelta(page, before, distance = 0, degrees = 0) {
  const after = await snapshot(page);
  const errors = await page.evaluate(({ before, after, distance, degrees }) => {
    const T = window.__cartesianJog.THREE;
    const frame = new T.Quaternion().fromArray(before.frame);
    const expectedPosition = new T.Vector3().fromArray(before.position)
      .add(new T.Vector3(distance, 0, 0).applyQuaternion(frame));
    const rotation = new T.Quaternion().setFromAxisAngle(new T.Vector3(1, 0, 0), T.MathUtils.degToRad(degrees));
    const expectedRotation = frame.clone().multiply(rotation).multiply(frame.clone().invert())
      .multiply(new T.Quaternion().fromArray(before.quaternion));
    return { position: expectedPosition.distanceTo(new T.Vector3().fromArray(after.position)),
      rotation: expectedRotation.angleTo(new T.Quaternion().fromArray(after.quaternion)) };
  }, { before, after, distance, degrees });
  // Numeric edits start from readouts rounded to 0.01 mm.
  expect(errors.position, JSON.stringify({ before, after, errors })).toBeLessThan(0.015);
  expect(errors.rotation).toBeLessThan(0.0001);
}

for (const frame of ['base', 'tool', 'wobj']) {
  test(`직교 ${frame}: 버튼·숫자·3D 핸들이 선택 좌표계의 축을 따른다`, async ({ page }, testInfo) => {
    test.setTimeout(90000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await setup(page);
    await expect(page.locator('#btn-jog-base-mode')).toHaveText('직교');
    await expect(page.locator('#jog-cartesian-frame option')).toHaveText(['베이스', 'Tool', 'Wobj']);
    const original = await snapshot(page);
    const taught = await page.evaluate(() => {
      const a = window.__cartesianJog, robot = a.getJogTargetRobot();
      return a.captureMotionPointCoordinates(robot, a.getCurrentTcpPoseBase(robot));
    });
    await page.locator('#jog-cartesian-frame').selectOption(frame);
    expect((await snapshot(page)).position).toEqual(original.position);
    expect(await page.evaluate(() => {
      const a = window.__cartesianJog, robot = a.getJogTargetRobot();
      return a.captureMotionPointCoordinates(robot, a.getCurrentTcpPoseBase(robot));
    })).toEqual(taught);

    let before = await snapshot(page);
    await page.locator('[data-base-jog="move"][data-axis="x"][data-direction="1"]').click();
    await expectDelta(page, before, 0.5);

    before = await snapshot(page);
    const field = page.locator('#tcp-x');
    const current = Number(await field.inputValue());
    await field.focus();
    await field.fill(String(current + 0.1));
    await field.fill(String(current + 0.4));
    await field.press('Tab');
    await expectDelta(page, before, 0.4);
    if (frame === 'tool') await expect(field).toHaveValue('0.00');

    before = await snapshot(page);
    await page.evaluate(() => {
      const a = window.__cartesianJog;
      a.setBaseJogGizmoEnabled(true);
      a.state.baseJogTransformControls.translationSnap = 1;
      a.state.baseJogTransformControls.axis = 'X';
      a.beginBaseJogGizmoDrag();
      const target = a.state.baseJogGizmoTarget;
      target.position.add(new a.THREE.Vector3(1.25, 0, 0).applyQuaternion(target.quaternion));
      a.applyBaseJogGizmoTarget(); a.endBaseJogGizmoDrag();
      a.state.baseJogTransformControls.translationSnap = null;
    });
    // BASE uses absolute grid snapping; Tool/Wobj snap the drag displacement.
    await expectDelta(page, before, frame === 'base' ? Math.round(before.position[0] + 1.25) - before.position[0] : 1);

    before = await snapshot(page);
    await page.locator('[data-base-jog="rotate"][data-axis="x"][data-direction="1"]').click();
    await expectDelta(page, before, 0, 0.5);

    before = await snapshot(page);
    await page.evaluate(() => {
      const a = window.__cartesianJog;
      a.setBaseJogGizmoEnabled(true); a.state.baseJogTransformControls.setMode('rotate');
      a.beginBaseJogGizmoDrag();
      a.state.baseJogGizmoTarget.quaternion.multiply(new a.THREE.Quaternion()
        .setFromAxisAngle(new a.THREE.Vector3(1, 0, 0), Math.PI / 360));
      a.applyBaseJogGizmoTarget(); a.endBaseJogGizmoDrag();
    });
    await expectDelta(page, before, 0, 0.5);
    await page.screenshot({ path: testInfo.outputPath(`jog-${frame}.png`) });
    expect(errors).toEqual([]);
  });
}
