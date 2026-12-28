import { test, expect } from '@playwright/test';

async function setup(page) {
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    const source = (await response.text()).replace(/^init\(\);/m, 'window.__navigationReady = init();');
    await route.fulfill({ response, body: `${source}\nwindow.__navigationSpeed = { state, THREE, createPrimitiveShapeRoot, selectSceneModel, updateUIStatus, recreateMainOrbitControls, setSelectedViewPivotEnabled, openViewWindow,
      saveMotionProjectNow, captureViewPreset, applyViewPreset, applyWorkspaceCameraState, handle3DImport, drawSimulationFrame };` });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__navigationSpeed);
  await page.evaluate(() => window.__navigationReady);
}

test('상단 제목과 하단 상태를 드래그로 선택해도 3D 회전이 끝까지 이어진다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page);
  const title = page.locator('#topbar .app-title');
  const status = page.locator('#stat-status');
  const rotation = () => page.evaluate(() => window.__navigationSpeed.state.camera.quaternion.toArray());
  for (const [start, end] of [[title, status], [status, title]]) {
    await start.hover();
    await page.mouse.down();
    await end.hover();
    await page.mouse.up();
    expect(await page.evaluate(() => getSelection().containsNode(window.__navigationSpeed.state.renderer.domElement, true))).toBe(true);

    await page.mouse.move(720, 450);
    await page.mouse.down();
    await page.mouse.move(760, 450, { steps: 4 });
    const halfway = await rotation();
    await page.mouse.move(810, 450, { steps: 4 });
    await page.mouse.up();
    expect(await rotation()).not.toEqual(halfway);
  }
});

async function measureNavigation(page) {
  const start = await page.evaluate(() => {
    const { state: { controls, camera, renderer } } = window.__navigationSpeed;
    const rect = renderer.domElement.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2,
      target: controls.target.toArray(), radius: controls.getDistance(), position: camera.position.toArray() };
  });
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(start.x + 40, start.y);
  await page.mouse.up({ button: 'right' });
  return page.evaluate(start => {
    const { THREE, state: { controls, camera, renderer } } = window.__navigationSpeed;
    const before = camera.position.clone();
    // A wheel notch past the original pivot also moves the temporary target.
    // Measure both translations at the end of the right drag.
    const pan = before.distanceTo(new THREE.Vector3().fromArray(start.position));
    const targetPan = controls.target.distanceTo(new THREE.Vector3().fromArray(start.target));
    renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    return { ...start, pan, targetPan, step: camera.position.distanceTo(before) };
  }, start);
}

for (const steps of [16, 22]) test(`확대한 채 캐시와 사용자 뷰에서 복원해도 휠·우클릭 이동량과 회전 반경이 유지된다 (${steps}칸)`, async ({ page }) => {
  test.setTimeout(90_000);
  await setup(page);
  await page.evaluate(() => {
    const a = window.__navigationSpeed, { state } = a;
    const model = a.createPrimitiveShapeRoot('box', { x: 400, y: 300, z: 200 });
    state.scene.add(model); state.models.push(model); a.updateUIStatus(); a.selectSceneModel(model);
  });
  await page.locator('#btn-reset-view').click();
  await page.locator('[data-view-reset]').click();
  const initial = await measureNavigation(page);
  const closeUp = await page.evaluate(async steps => {
    const a = window.__navigationSpeed, { state } = a;
    // Undo the measuring notch, then zoom to just before or beyond the pivot.
    for (let i = 0; i <= steps; i++) state.renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    state.viewPresets[0] = a.captureViewPreset(0);
    await a.saveMotionProjectNow();
    return { position: state.camera.position.toArray(), radius: state.controls.getDistance() };
  }, steps);
  if (steps === 16) expect(closeUp.radius / initial.radius).toBeCloseTo(.04, 6);
  const zoomBack = () => page.evaluate(steps => {
    const { renderer, controls } = window.__navigationSpeed.state;
    // measureNavigation already moved one notch back.
    for (let i = 1; i < steps; i++) renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    return controls.getDistance();
  }, steps);
  await page.reload();
  await page.locator('#btn-workspace-restore').click();
  await page.waitForFunction(() => window.__navigationSpeed?.state.workspaceRecovery.ready);
  const restored = await measureNavigation(page);
  expect.soft(await zoomBack(), 'cache').toBeCloseTo(initial.radius, 5);
  await page.locator('#btn-reset-view').click();
  await page.locator('[data-view-reset]').click();
  await page.evaluate(() => window.__navigationSpeed.applyViewPreset(0, { durationSeconds: 0 }));
  const preset = await measureNavigation(page);
  expect.soft(await zoomBack(), 'preset').toBeCloseTo(initial.radius, 5);
  for (const [name, result] of Object.entries({ restored, preset })) {
    result.position.forEach((v, i) => expect.soft(v, name).toBeCloseTo(closeUp.position[i], 5));
    expect.soft(result.radius, name).toBeCloseTo(closeUp.radius, 5);
    expect.soft(result.pan, name).toBeCloseTo(initial.pan, 5);
    expect.soft(result.targetPan, name).toBeCloseTo(initial.pan, 5);
    expect.soft(result.step, name).toBeCloseTo(initial.step, 5);
  }
});

test('작은 회전 반경이 남은 상태에서 대형 모델을 추가하거나 이전 프로젝트를 열어도 조작이 느려지지 않는다', async ({ page }) => {
  await setup(page);
  const view = { position: [0, -10, 0], target: [0, 0, 0], up: [0, 0, 1], zoom: 1 };
  await page.evaluate(async view => {
    const a = window.__navigationSpeed;
    a.applyWorkspaceCameraState(view);
    const stl = 'solid base\nfacet normal 0 -1 0\nouter loop\nvertex 0 0 0\nvertex 1000 0 0\nvertex 0 0 500\nendloop\nendfacet\nendsolid base';
    await a.handle3DImport({ file: new File([stl], 'base.stl'), placement: 'scene',
      skipAssetPersistence: true, suppressHistory: true, throwOnError: true });
  }, view);
  const imported = await measureNavigation(page);
  await page.evaluate(view => window.__navigationSpeed.applyWorkspaceCameraState(view), view);
  const legacy = await measureNavigation(page);
  for (const result of [imported, legacy]) {
    expect.soft(result.radius).toBeCloseTo(10, 6);
    expect.soft(result.pan).toBeGreaterThan(10);
    expect.soft(result.targetPan).toBeCloseTo(result.pan, 5);
    expect.soft(result.step).toBeGreaterThan(30);
  }
});

test('선택 중심 휠은 조밀한 모델 전체를 매번 교차 검사하지 않고 실제 표면에서 멈춘다', async ({ page }) => {
  await setup(page);
  const results = await page.evaluate(() => {
    const a = window.__navigationSpeed, { THREE: T, state: s } = a;
    const plane = new T.PlaneGeometry(900, 900, 150, 150).rotateX(Math.PI / 2);
    const model = new T.Mesh(plane, new T.MeshBasicMaterial({ side: T.DoubleSide }));
    model.userData.uploaded = true;
    s.scene.add(model); s.models.push(model);
    a.setSelectedViewPivotEnabled(true);
    const canvas = s.renderer.domElement, r = canvas.getBoundingClientRect();
    const wheel = () => canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
    return [plane, plane.toNonIndexed()].map(geometry => {
      model.geometry = geometry;
      model.position.y = 0;
      a.applyWorkspaceCameraState({ position: [0, -1000, 0], target: [0, 0, 0] });
      wheel();
      const position = geometry.attributes.position, read = position.getX;
      let reads = 0;
      position.getX = function (...args) { reads++; return read.apply(this, args); };
      for (let i = 0; i < 16; i++) wheel();
      position.getX = read;
      const stop = s.camera.position.y;
      model.position.y = 20;
      wheel();
      return { stop, moved: s.camera.position.y, reads };
    });
  });
  for (const result of results) {
    expect.soft(result.stop).toBeCloseTo(-.2, 5);
    expect.soft(result.moved).toBeCloseTo(19.8, 5);
    expect.soft(result.reads).toBeLessThan(150 * 150 * 6);
  }
});

async function measureWheelQuality(page) {
  return page.evaluate(() => {
    const a = window.__navigationSpeed, { state: s, THREE: T } = a;
    const renderer = s.renderer, render = renderer.render, frames = a.frames = [];
    const before = s.camera.position.clone();
    renderer.render = function (world, ...args) {
      if (world === s.scene) frames.push(this.toneMapping === T.ACESFilmicToneMapping);
      return render.call(this, world, ...args);
    };
    renderer.domElement.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
    a.drawSimulationFrame(renderer, s.camera, true);
    const moving = frames.at(-1);
    a.drawSimulationFrame(renderer, s.camera, true, null);
    const capture = frames.at(-1);
    frames.length = 0;
    return { moved: !s.camera.position.equals(before), moving, capture, setting: s.highQuality };
  });
}

for (const folder of ['IR-R300-270', 'IR-PL130-320S7']) {
  test(`${folder}: 고품질에서 휠로 축소해도 로봇이 일반 화질로 바뀌지 않는다`, async ({ page }) => {
    test.setTimeout(90000);
    await setup(page);
    await page.locator('#model-select').selectOption(`robot:${folder}`);
    await page.waitForFunction(() => window.__navigationSpeed.state.models.some(m => m.userData.tcpFrame));
    expect(await measureWheelQuality(page)).toEqual({ moved: true, moving: true, capture: true, setting: true });
  });
}

test('부하가 큰 장면에서는 조작 중에만 가볍게 그리고 캡처와 마지막 프레임은 고품질로 유지한다', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const { state: s, createPrimitiveShapeRoot } = window.__navigationSpeed;
    const model = createPrimitiveShapeRoot('box', { x: 200, y: 300, z: 100 });
    s.scene.add(model); s.models.push(model);
    s.largeModelPerformanceMode = true;
  });
  expect(await measureWheelQuality(page)).toEqual({ moved: true, moving: false, capture: true, setting: true });
  await expect.poll(() => page.evaluate(() => window.__navigationSpeed.frames.at(-1))).toBe(true);
});

test('선택 중심 회전 중 빈 공간에서도 휠 이동량이 줄지 않는다', async ({ page }) => {
  await setup(page);
  const distances = await page.evaluate(() => {
    const a = window.__navigationSpeed, { state } = a;
    a.setSelectedViewPivotEnabled(true);
    state.camera.position.set(0, -1000, 0); state.controls.target.set(0, 0, 0);
    a.recreateMainOrbitControls(); state.controls.update();
    const canvas = state.renderer.domElement, rect = canvas.getBoundingClientRect();
    const measure = distance => {
      state.camera.position.set(0, -distance, 0); state.controls.target.set(0, 0, 0); state.controls.update();
      const before = state.camera.position.clone();
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100,
        clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
        bubbles: true, cancelable: true }));
      return state.camera.position.distanceTo(before);
    };
    return [measure(1000), measure(10), measure(1000)];
  });
  distances.forEach(distance => expect(distance).toBeCloseTo(60, 6));
});

test('뷰 초기화는 가까운 거리에서 남은 휠·팬 속도 기준도 갱신한다', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    const a = window.__navigationSpeed, { state } = a;
    const model = a.createPrimitiveShapeRoot('box', { x: 400, y: 300, z: 200 });
    state.scene.add(model); state.models.push(model); a.updateUIStatus(); a.selectSceneModel(model);
    a.setSelectedViewPivotEnabled(true);
    state.camera.position.set(0, -10, 0); state.controls.target.set(0, 0, 0);
    a.recreateMainOrbitControls(); state.controls.update();
    const canvas = state.renderer.domElement, rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100,
      clientX: rect.left + rect.width * .98, clientY: rect.top + rect.height * .98,
      bubbles: true, cancelable: true }));
  });
  await page.locator('#btn-reset-view').click();
  await page.locator('[data-view-reset]').click();
  const zoom = await page.evaluate(() => {
    const { state } = window.__navigationSpeed;
    const canvas = state.renderer.domElement, rect = canvas.getBoundingClientRect();
    const before = state.camera.position.clone(), distance = state.controls.getDistance();
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100,
      clientX: rect.left + rect.width * .98, clientY: rect.top + rect.height * .98,
      bubbles: true, cancelable: true }));
    return { distance, moved: state.camera.position.distanceTo(before) };
  });
  expect(zoom.moved).toBeCloseTo(zoom.distance * .06, 5);
  const moves = [];
  for (const recreate of [false, true]) {
    await page.locator('#btn-reset-view').click();
    await page.locator('[data-view-reset]').click();
    const start = await page.evaluate(recreate => {
      const a = window.__navigationSpeed, { state } = a;
      if (recreate) a.recreateMainOrbitControls();
      const rect = state.renderer.domElement.getBoundingClientRect();
      return { x: rect.left + rect.width * .75, y: rect.top + rect.height * .75, target: state.controls.target.toArray() };
    }, recreate);
    await page.mouse.move(start.x, start.y); await page.mouse.down({ button: 'right' });
    await page.mouse.move(start.x + 35, start.y + 12, { steps: 4 }); await page.mouse.up({ button: 'right' });
    moves.push(await page.evaluate(target => window.__navigationSpeed.state.controls.target.distanceTo(
      new window.__navigationSpeed.THREE.Vector3().fromArray(target)), start.target));
  }
  expect(moves[0]).toBeGreaterThan(1);
  expect(moves[0]).toBeCloseTo(moves[1], 5);
});

for (const selectedPivot of [false, true]) test(`근접 작업 후 .inosim을 열면 첫 휠부터 저장 뷰에 맞춘다 (선택 중심 ${selectedPivot ? '켬' : '끔'})`, async ({ page }) => {
  await setup(page);
  await page.waitForFunction(() => window.__navigationSpeed.state.workspaceRecovery.ready);
  // Capture the real save output in memory instead of invoking an OS file picker.
  await page.evaluate(() => {
    const { state } = window.__navigationSpeed;
    state.camera.position.set(0, -1000, 0); state.controls.target.set(0, 0, 0); state.controls.update();
    window.showSaveFilePicker = undefined;
    window.saveAs = blob => { window.__savedNavigationProject = blob; };
    document.getElementById('btn-workspace-save').click();
  });
  await page.waitForFunction(() => window.__savedNavigationProject instanceof Blob);
  const project = Buffer.from(await page.evaluate(async () =>
    Array.from(new Uint8Array(await window.__savedNavigationProject.arrayBuffer()))));
  await page.evaluate(enabled => {
    const a = window.__navigationSpeed, { state } = a;
    a.setSelectedViewPivotEnabled(enabled);
    state.camera.position.set(0, -10, 0); state.controls.target.set(0, 0, 0);
    a.recreateMainOrbitControls(); state.controls.update();
  }, selectedPivot);
  const scroll = async deltaY => {
    const { x, y, start } = await page.evaluate(() => {
      const { state } = window.__navigationSpeed;
      const r = state.renderer.domElement.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, start: state.camera.position.y };
    });
    await page.mouse.move(x, y); await page.mouse.wheel(0, deltaY);
    await page.waitForFunction(y => window.__navigationSpeed.state.camera.position.y !== y, start);
    return (await page.evaluate(() => window.__navigationSpeed.state.camera.position.y)) - start;
  };
  expect(await scroll(100)).toBeCloseTo(-0.6, 6);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#input-workspace-load').setInputFiles({
    name: 'wide-workspace.inosim', mimeType: 'application/zip', buffer: project
  });
  await page.waitForFunction(() => Math.abs(window.__navigationSpeed.state.camera.position.y + 1000) < 1e-8);
  expect(await scroll(-100)).toBeCloseTo(60, 6);
  expect(await scroll(100)).toBeCloseTo(-60, 6);
});

test('고정 뷰에서는 휠만 빨라지고 다른 뷰와 드래그 감도는 유지된다', async ({ page }) => {
  await setup(page);
  const result = await page.evaluate(() => {
    const { state, openViewWindow } = window.__navigationSpeed;
    openViewWindow(0);
    const cell = state.viewWindow.cells.get(0);
    const { camera, controls, canvas } = cell;
    const main = state.camera.position.clone();
    const scale = () => camera.isOrthographicCamera ? 1 / camera.zoom : controls.getDistance();
    const measure = modifiers => {
      const start = scale();
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, ...modifiers, bubbles: true, cancelable: true }));
      return scale() / start;
    };
    return { normal: measure({}), fine: measure({ shiftKey: true }), fast: measure({ ctrlKey: true }),
      speed: controls.zoomSpeed, mainShift: main.distanceTo(state.camera.position) };
  });
  expect(result.normal).toBeCloseTo(0.95 ** 1.5, 6);
  expect(result.fine).toBeCloseTo(0.95 ** 0.15, 6);
  expect(result.fast).toBeCloseTo(0.95 ** 3, 6);
  expect(result.speed).toBe(1);
  expect(result.mainShift).toBe(0);
});
