import { test, expect } from '@playwright/test';

async function checkDimensionLabels(labels, axes) {
  const boxes = await labels.evaluateAll(elements => elements.map(element => {
    const rect = element.getBoundingClientRect();
    const bounds = element.parentElement.getBoundingClientRect();
    return {
      axis: element.dataset.axis || element.textContent[0].toLowerCase(),
      inside: rect.left >= bounds.left && rect.top >= bounds.top &&
        rect.right <= bounds.right && rect.bottom <= bounds.bottom,
      left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom
    };
  }));
  expect(boxes.map(b => b.axis)).toEqual(axes);
  for (const [index, box] of boxes.entries()) {
    expect.soft(box.inside, JSON.stringify(box)).toBe(true);
    for (const other of boxes.slice(index + 1)) {
      expect.soft(Math.max(box.left - other.right, other.left - box.right,
        box.top - other.bottom, other.top - box.bottom), JSON.stringify([box, other])).toBeGreaterThanOrEqual(3);
    }
  }
}

test('축소한 도형과 화면 모서리의 배치 치수칸을 따로 선택할 수 있다', async ({ page }) => {
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}
      window.__dimensions = { state, THREE, createPrimitiveShapeRoot, createSketchFeatureRoot,
        updatePrimitiveDimensionOverlay, capturePlacementDimensionOrigin };` });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__dimensions?.state.workspaceRecovery.ready);
  const labels = page.locator('.primitive-dimension-label:visible');
  for (const type of ['box', 'cylinder', 'sketch', 'placement']) {
    await page.evaluate(type => {
      const api = window.__dimensions;
      const { state, THREE } = api;
      const model = type === 'sketch'
        ? api.createSketchFeatureRoot({ type: 'rectangle', start: { x: 0, y: 0 }, end: { x: 10, y: 10 } }, 10)
        : api.createPrimitiveShapeRoot(type === 'cylinder' ? type : 'box', { x: 10, y: 10, z: 10 });
      state.scene.add(model);
      state.models.push(model);
      state.selectedModel = model;
      state.primitiveShapeOverlay.dimensionMode = true;
      state.camera = new THREE.OrthographicCamera(-2000, 2000, 2000, -2000, 1, 10000);
      state.camera.position.set(0, 0, 5000);
      state.camera.updateMatrixWorld();
      if (type === 'sketch' || type === 'placement') model.position.set(1999, -1999, 0);
      if (type === 'placement') {
        Object.assign(state.placement, { active: true, model });
        api.capturePlacementDimensionOrigin();
        model.position.add(new THREE.Vector3(-1, 2, 3));
      }
      api.updatePrimitiveDimensionOverlay();
    }, type);
    await checkDimensionLabels(labels, type === 'cylinder' ? ['x', 'z'] : ['x', 'y', 'z']);
    if (type === 'box') {
      for (const axis of ['x', 'y', 'z']) {
        const label = page.locator(`.primitive-dimension-label[data-axis="${axis}"]`);
        await label.click({ timeout: 2500 });
        await expect(label.locator('input')).toBeFocused();
        await checkDimensionLabels(labels, ['x', 'y', 'z']);
        await label.locator('input').press('Escape');
      }
    }
  }
});

test('P1·P2 선택 후 직선과 직각 치수 전환은 기존 점과 측정 표시를 유지한다', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}\nwindow.__measurementMode = { state, THREE, handleMeasurementSnapSelection };` });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__measurementMode?.state.renderer);
  await page.locator('[data-panel-toggle="measurement-panel"]').click();
  await page.evaluate(() => {
    const a = window.__measurementMode;
    const mesh = new a.THREE.Mesh(new a.THREE.BoxGeometry(10, 10, 10), new a.THREE.MeshBasicMaterial());
    mesh.userData.uploaded = true;
    a.state.scene.add(mesh);
    a.state.models.push(mesh);
    for (const coords of [[0, 0, 0], [30, -40, 120]]) {
      const point = new a.THREE.Vector3(...coords);
      a.handleMeasurementSnapSelection({ mesh, localPoint: point, worldPoint: point, type: 'vertex' });
    }
    window.__originalMeasurementPoints = [...a.state.measurement.points];
  });
  await expect(page.locator('#measurement-diagonal-result')).toContainText('130');
  for (const mode of ['orthogonal', 'diagonal', 'orthogonal']) {
    await page.locator(`[name="measurement-display-mode"][value="${mode}"]`).check();
    expect(await page.evaluate(() => {
      const m = window.__measurementMode.state.measurement;
      return { samePoints: m.points.every((p, i) => p === window.__originalMeasurementPoints[i]),
        points: m.points.map(p => p?.worldPoint.toArray()),
        values: [m.result?.diagonal, m.result?.orthogonalX, m.result?.orthogonalY, m.result?.orthogonalZ],
        complete: m.statusMessage === '측정 완료' };
    })).toEqual({ samePoints: true, points: [[0, 0, 0], [30, -40, 120]], values: [130, 30, 40, 120], complete: true });
    if (mode === 'orthogonal') {
      await expect(page.locator('#measurement-orthogonal-result')).toBeVisible();
      await expect(page.locator('#measurement-orthogonal-result')).toContainText('X = 30');
      await expect(page.locator('#measurement-orthogonal-result')).toContainText('Y = 40');
      await expect(page.locator('#measurement-orthogonal-result')).toContainText('Z = 120');
      await checkDimensionLabels(page.locator('.measurement-overlay-label:visible'), ['x', 'y', 'z']);
      expect(await page.evaluate(() => ['x', 'y', 'z'].every(axis => window.__measurementMode.state.measurement.lines[axis]?.visible))).toBe(true);
    } else {
      await expect(page.locator('#measurement-diagonal-result')).toContainText('130');
      await expect(page.locator('#measurement-orthogonal-result')).toBeHidden();
    }
  }
  expect(errors).toEqual([]);
});
