import { test, expect } from '@playwright/test';

async function setup(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${(await response.text()).replace('init();\n', 'window.__simulationReady = init();\n')}\nwindow.__pivotTest = { state, THREE, createPrimitiveShapeRoot, updateUIStatus, selectSceneModel, selectSceneModelPart, updateSelectedViewPivot, requestRender };` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__pivotTest);
    await page.evaluate(() => window.__simulationReady);
    await page.evaluate(() => {
        const a = window.__pivotTest;
        const model = a.createPrimitiveShapeRoot('box', { x: 80, y: 80, z: 80 });
        const other = a.createPrimitiveShapeRoot('box', { x: 40, y: 40, z: 40 });
        model.add(other.children[0]);
        model.children[1].position.x = 200;
        model.userData.primitiveShape = false;
        model.userData.importedParts = [...model.children];
        model.userData.importedParts.forEach((part, index) => {
            part.userData.modelPartId = `pivot-part-${index}`;
            part.userData.modelPartName = `부품 ${index + 1}`;
        });
        model.position.set(500, 200, 100);
        a.state.scene.add(model); a.state.models.push(model); a.updateUIStatus();
        a.state.camera.position.set(0, -800, 450);
        a.state.controls.target.set(0, 0, 0); a.state.controls.update();
        a.requestRender();
    });
    return errors;
}

async function dragView(page, button, dx, dy = 0) {
    const { x, y } = await page.evaluate(() => {
        const rect = window.__pivotTest.state.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    await page.mouse.up({ button });
}

async function readOrbit(page) {
    return page.evaluate(() => {
        const { controls, camera } = window.__pivotTest.state;
        return { target: controls.target.toArray(), eye: camera.position.toArray(), radius: controls.getDistance() };
    });
}

async function wheelSteps(page, steps) {
    await page.evaluate(steps => {
        const canvas = window.__pivotTest.state.renderer.domElement;
        const r = canvas.getBoundingClientRect();
        for (let i = 0; i < Math.abs(steps); i++) canvas.dispatchEvent(new WheelEvent('wheel', {
            clientX: r.left + .65 * r.width, clientY: r.top + .65 * r.height,
            deltaY: Math.sign(steps) * 100, cancelable: true, bubbles: true
        }));
    }, steps);
}

test('전체 보기 직후 첫 회전과 확대·이동을 왕복한 뒤의 회전은 같은 중심을 쓴다', async ({ page }) => {
    await setup(page);
    await page.locator('#btn-reset-view').click();
    await page.locator('[data-view-reset]').click();
    const fit = await readOrbit(page);
    await dragView(page, 'left', 40);
    const first = await readOrbit(page);
    await page.locator('#btn-reset-view').click();
    await page.locator('[data-view-reset]').click();
    for (const steps of [19, 24]) {
        await wheelSteps(page, -steps);
        await dragView(page, 'right', 42, -14);
        await wheelSteps(page, steps - 6);
        await dragView(page, 'right', -42, 14);
        await wheelSteps(page, 6);
    }
    const returned = await readOrbit(page);
    await dragView(page, 'left', 40);
    const last = await readOrbit(page);
    const error = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    expect(error(returned.eye, fit.eye)).toBeLessThan(1e-5);
    expect.soft(error(first.target, fit.target)).toBeLessThan(1e-5);
    expect.soft(error(last.target, fit.target)).toBeLessThan(1e-5);
    expect.soft(error(first.eye, last.eye)).toBeLessThan(1e-5);
});

test('회전 중심을 지나 확대하고 대략 복귀하면 남겨 둔 팬 이동만큼만 중심이 옮겨진다', async ({ page }) => {
    await setup(page);
    const before = await readOrbit(page);
    await wheelSteps(page, -22);
    await dragView(page, 'right', 46, 12);
    await wheelSteps(page, 21);
    await dragView(page, 'right', -43, -12);
    const returned = await readOrbit(page);
    await dragView(page, 'left', 35);
    const after = await readOrbit(page);
    const expected = await page.evaluate(() => {
        const { camera, renderer } = window.__pivotTest.state;
        return 3 * 2 * Math.hypot(800, 450) * Math.tan(camera.fov * Math.PI / 360) / renderer.domElement.clientHeight;
    });
    expect(after.radius).toBeCloseTo(before.radius * .94, 5);
    expect(after.target[0]).toBeCloseTo(-expected, 5);
    expect(after.target[1]).toBeCloseTo(0, 5);
    expect(after.target[2]).toBeCloseTo(0, 5);
    expect(after.target).toEqual(returned.target);
});

test('선택 중심을 켜도 우클릭을 다시 누를 때 직전 팬을 취소하지 않는다', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const a = window.__pivotTest;
        a.selectSceneModelPart(a.state.models[0], a.state.models[0].children[0]);
    });
    await page.locator('#btn-selected-view-pivot').click();
    const initial = await readOrbit(page);
    await wheelSteps(page, -5);
    await dragView(page, 'right', 40, -15);
    await dragView(page, 'right', -40, 15);
    await wheelSteps(page, 5);
    const back = await readOrbit(page);
    await dragView(page, 'left', 30);
    const rotated = await readOrbit(page);
    initial.eye.forEach((v, i) => expect.soft(back.eye[i]).toBeCloseTo(v, 5));
    initial.target.forEach((v, i) => expect.soft(rotated.target[i]).toBeCloseTo(v, 5));
    expect(rotated.radius).toBeCloseTo(initial.radius, 5);
});

test('확대·축소를 왕복해도 모델 뒤쪽의 벽이 회전 중심을 가져가지 않는다', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const a = window.__pivotTest;
        const wall = a.createPrimitiveShapeRoot('box', { x: 6000, y: 20, z: 6000 });
        wall.position.set(500, 2600, -3000);
        a.state.scene.add(wall); a.state.models.push(wall);
    });
    for (const selected of [false, true]) {
        if (selected) {
            await page.evaluate(() => {
                const a = window.__pivotTest;
                a.selectSceneModelPart(a.state.models[0], a.state.models[0].children[0]);
            });
            await page.locator('#btn-selected-view-pivot').click();
        }
        await page.evaluate(selected => {
            const { controls, camera } = window.__pivotTest.state;
            const x = selected ? 500 : 0;
            controls.target.set(x, 200, 140);
            camera.position.set(x, -800, 140);
            controls.update();
        }, selected);
        await wheelSteps(page, -5);
        await wheelSteps(page, 5);
        await dragView(page, 'left', 32);
        const after = await readOrbit(page);
        expect.soft(after.radius, 'selected=' + selected).toBeCloseTo(1000, 5);
        expect.soft(after.target[1]).toBeCloseTo(200, 5);
    }
});

test('선택 중심 토글은 초기화 오른쪽에 있고 모델·부품·이동을 따르며 OFF는 현재 뷰를 유지한다', async ({ page }) => {
    const errors = await setup(page);
    const toggle = page.locator('#btn-selected-view-pivot');
    await expect(page.locator('#btn-reset-view + #btn-selected-view-pivot')).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toHaveText('');
    await expect(toggle.locator('i')).toHaveClass(/fa-crosshairs/);
    const initial = await page.evaluate(() => {
        const a = window.__pivotTest;
        const offset = a.state.camera.position.clone().sub(a.state.controls.target).toArray();
        a.selectSceneModel(a.state.models[0]); a.updateSelectedViewPivot();
        return { offset, target: a.state.controls.target.toArray() };
    });
    expect(initial.target).toEqual([0, 0, 0]);
    await toggle.click(); await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveClass(/active/); await expect(toggle).toHaveText('');
    const focused = await page.evaluate(() => {
        const a = window.__pivotTest; a.updateSelectedViewPivot();
        const center = new a.THREE.Box3().setFromObject(a.state.models[0]).getCenter(new a.THREE.Vector3());
        return { error: a.state.controls.target.distanceTo(center), offset: a.state.camera.position.clone().sub(center).toArray() };
    });
    expect(focused.error).toBeLessThan(1e-6);
    focused.offset.forEach((value, index) => expect(value).toBeCloseTo(initial.offset[index], 5));
    await page.locator('button[data-model-part-id="pivot-part-1"]').click();
    await page.waitForFunction(() => Math.abs(window.__pivotTest.state.controls.target.x - 700) < 1e-6);
    const moved = await page.evaluate(() => {
        const a = window.__pivotTest, before = a.state.camera.position.clone();
        a.state.models[0].position.x += 50; a.updateSelectedViewPivot();
        return { target: a.state.controls.target.toArray(), delta: a.state.camera.position.clone().sub(before).toArray() };
    });
    expect(moved.target).toEqual([750, 200, 120]); expect(moved.delta).toEqual([50, 0, 0]);
    const beforeOff = await page.evaluate(() => ({ camera: window.__pivotTest.state.camera.position.toArray(), target: window.__pivotTest.state.controls.target.toArray() }));
    await toggle.click(); await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).not.toHaveClass(/active/); await expect(toggle).toHaveText('');
    const afterOff = await page.evaluate(() => {
        const a = window.__pivotTest;
        a.selectSceneModel(a.state.models[0]); a.state.models[0].position.x += 100; a.updateSelectedViewPivot();
        return { camera: a.state.camera.position.toArray(), target: a.state.controls.target.toArray() };
    });
    expect(afterOff).toEqual(beforeOff);
    // No selection and sketch mode must not move either camera or pivot.
    await page.evaluate(() => window.__pivotTest.selectSceneModel(null)); await toggle.click();
    expect(await page.evaluate(() => {
        const a = window.__pivotTest, before = a.state.camera.position.clone();
        a.state.sketch.active = true; a.selectSceneModel(a.state.models[0]); a.updateSelectedViewPivot(true);
        const delta = a.state.camera.position.distanceTo(before); a.state.sketch.active = false;
        return delta;
    })).toBe(0);
    expect(errors).toEqual([]);
});

test('OFF의 기본 회전은 이동한 뷰 중심 대신 월드 원점을 사용한다', async ({ page }) => {
    await setup(page);
    const before = await page.evaluate(() => {
        const { state } = window.__pivotTest;
        state.controls.target.set(300, 200, 100);
        state.camera.position.set(900, -800, 600); state.controls.update();
        const rect = state.renderer.domElement.getBoundingClientRect();
        return { radius: state.camera.position.distanceTo(state.controls.target), x: rect.x + rect.width * .55, y: rect.y + rect.height * .75 };
    });
    await page.mouse.move(before.x, before.y); await page.mouse.down();
    await page.mouse.move(before.x + 70, before.y + 20, { steps: 8 }); await page.mouse.up();
    const after = await page.evaluate(() => ({ target: window.__pivotTest.state.controls.target.toArray(),
        radius: window.__pivotTest.state.camera.position.distanceTo(window.__pivotTest.state.controls.target) }));
    expect(after.target).toEqual([0, 0, 0]);
    expect(after.radius).toBeCloseTo(before.radius, 5);
    await page.mouse.move(before.x, before.y); await page.mouse.down({ button: 'right' });
    await page.mouse.move(before.x + 40, before.y + 15, { steps: 6 }); await page.mouse.up({ button: 'right' });
    const panned = await page.evaluate(() => window.__pivotTest.state.controls.target.toArray());
    expect(panned).not.toEqual([0, 0, 0]);
    await page.mouse.move(before.x, before.y); await page.mouse.down();
    await page.mouse.move(before.x - 35, before.y + 12, { steps: 6 }); await page.mouse.up();
    const rotatedAfterPan = await page.evaluate(() => window.__pivotTest.state.controls.target.toArray());
    rotatedAfterPan.forEach((value, index) => expect(value).toBeCloseTo(panned[index], 6));
});

test('OFF에서 휠 확대 후 회전해도 확대된 위치와 중심을 유지한다', async ({ page }) => {
    await setup(page);
    const start = await page.evaluate(() => {
        const { state } = window.__pivotTest;
        state.controls.target.set(300, 200, 100);
        state.camera.position.set(900, -800, 600); state.controls.update();
        const rect = state.renderer.domElement.getBoundingClientRect();
        return { x: rect.x + rect.width * .55, y: rect.y + rect.height * .75 };
    });
    await page.mouse.move(start.x, start.y); await page.mouse.wheel(0, -100);
    const zoomed = await page.evaluate(() => ({ target: window.__pivotTest.state.controls.target.toArray(),
        radius: window.__pivotTest.state.camera.position.distanceTo(window.__pivotTest.state.controls.target) }));
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 55, start.y + 18, { steps: 6 }); await page.mouse.up();
    const rotated = await page.evaluate(() => ({ target: window.__pivotTest.state.controls.target.toArray(),
        radius: window.__pivotTest.state.camera.position.distanceTo(window.__pivotTest.state.controls.target) }));
    rotated.target.forEach((value, index) => expect(value).toBeCloseTo(zoomed.target[index], 6));
    expect(rotated.radius).toBeCloseTo(zoomed.radius, 5);
});

for (const { label, steps, offset = 0, selectAt, background } of [
    { label: '회전 중심 직전', steps: 16 },
    { label: '회전 중심 통과', steps: 17 },
    { label: '화면 중앙이 빈 경우', steps: 17, offset: 70 },
    { label: '부품 사이로 먼 배경이 보이는 경우', steps: 17, offset: 70, background: true },
    { label: '선택 부품 표면까지 확대', steps: 16, selectAt: 'before' },
    { label: '확대 직후 Space로 선택 중심 켜기', steps: 16, selectAt: 'after' },
]) {
    test(`근접 확대 후 제자리에서 시선만 돌지 않고 모델을 중심으로 회전한다 (${label})`, async ({ page }) => {
        const errors = await setup(page);
        if (selectAt) {
            await page.evaluate(() => {
                const { state, selectSceneModelPart } = window.__pivotTest;
                selectSceneModelPart(state.models[0], state.models[0].children[0]);
            });
            if (selectAt === 'before') await page.locator('#btn-selected-view-pivot').click();
        }
        const start = await page.evaluate(({ steps, offset, selectAt, background }) => {
            const { state, THREE } = window.__pivotTest;
            const { camera, controls } = state, canvas = state.renderer.domElement;
            const rect = canvas.getBoundingClientRect();
            const x = 500 - offset, y = selectAt === 'before' ? 200 : 0;
            if (background) {
                const wall = window.__pivotTest.createPrimitiveShapeRoot('box', { x: 1000, y: 20, z: 500 });
                wall.position.set(x, 1000, 0);
                state.scene.add(wall); state.models.push(wall);
            }
            camera.position.set(x, y - 1000, 140);
            controls.target.set(x, y, 140);
            controls.update();
            for (let i = 0; i < steps; i++) canvas.dispatchEvent(new WheelEvent('wheel', {
                clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
                deltaY: -100, bubbles: true, cancelable: true
            }));
            // The first box faces the camera at y=160. Its centre is 40 mm farther away.
            camera.updateMatrixWorld(true);
            const point = new THREE.Vector3(500, 160, 140).project(camera);
            return { x: rect.left + rect.width * (1 + point.x) / 2, y: rect.top + rect.height / 2,
                camera: camera.position.toArray(), quaternion: camera.quaternion.toArray(),
                focus: [x, selectAt ? 200 : 160, 140] };
        }, { steps, offset, selectAt, background });
        if (selectAt === 'after') await page.keyboard.press('Space');
        if (selectAt) await expect(page.locator('#btn-selected-view-pivot')).toHaveAttribute('aria-pressed', 'true');
        await page.mouse.move(start.x, start.y);
        await page.mouse.down();
        const pressed = await page.evaluate(() => window.__pivotTest.state.camera.position.toArray());
        await page.mouse.move(start.x + 36, start.y + 12, { steps: 6 });
        await page.mouse.up();
        const result = await page.evaluate(start => {
            const { state, THREE } = window.__pivotTest;
            const focus = new THREE.Vector3().fromArray(start.focus);
            return { error: state.controls.target.distanceTo(focus),
                angle: state.camera.quaternion.angleTo(new THREE.Quaternion().fromArray(start.quaternion)),
                radius: state.controls.getDistance() };
        }, start);
        pressed.forEach((v, i) => expect(v).toBeCloseTo(start.camera[i], 5));
        expect(result.angle).toBeGreaterThan(0.1);
        expect(result.error).toBeLessThan(1e-5);
        expect(result.radius).toBeCloseTo(start.focus[1] - start.camera[1], 5);
        if (background) {
            // The new centre still falls in a gap. Starting a second drag in
            // empty space must not replace the recovered depth with the wall.
            await page.mouse.move(start.x, start.y - 200); await page.mouse.down();
            await page.mouse.move(start.x - 30, start.y - 200, { steps: 3 }); await page.mouse.up();
            const next = await page.evaluate(() => window.__pivotTest.state.controls.target.toArray());
            next.forEach((v, i) => expect(v).toBeCloseTo(start.focus[i], 5));
        }
        expect(errors).toEqual([]);
    });
}

test('ON의 실제 회전은 선택 중심을 사용하고 우클릭 팬과 기존 마우스 설정을 유지한다', async ({ page }) => {
    const errors = await setup(page);
    await page.evaluate(() => window.__pivotTest.selectSceneModel(window.__pivotTest.state.models[0]));
    await page.locator('#btn-selected-view-pivot').click();
    const before = await page.evaluate(() => {
        const { state } = window.__pivotTest;
        return { camera: state.camera.position.toArray(), target: state.controls.target.toArray(), distance: state.camera.position.distanceTo(state.controls.target) };
    });
    const canvas = await page.evaluate(() => {
        const rect = window.__pivotTest.state.renderer.domElement.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    });
    const start = { x: canvas.x + canvas.width * .52, y: canvas.y + canvas.height * .74 };
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.mouse.move(start.x + 70, start.y + 30, { steps: 8 }); await page.mouse.up();
    const rotated = await page.evaluate(() => {
        const { state } = window.__pivotTest;
        return { camera: state.camera.position.toArray(), target: state.controls.target.toArray(), distance: state.camera.position.distanceTo(state.controls.target) };
    });
    expect(rotated.target).toEqual(before.target); expect(rotated.camera).not.toEqual(before.camera);
    expect(rotated.distance).toBeCloseTo(before.distance, 5);
    await page.mouse.move(start.x, start.y); await page.mouse.down({ button: 'right' });
    await page.mouse.move(start.x + 60, start.y + 25, { steps: 8 }); await page.mouse.up({ button: 'right' });
    const panned = await page.evaluate(() => {
        const { state, THREE } = window.__pivotTest;
        return { target: state.controls.target.toArray(), distance: state.camera.position.distanceTo(state.controls.target),
            contract: state.controls.mouseButtons.RIGHT === THREE.MOUSE.PAN && state.controls.screenSpacePanning && !state.controls.enableDamping && state.controls.rotateSpeed === 1 && state.controls.panSpeed === 1 && state.controls.zoomSpeed === 1 };
    });
    expect(panned.target).not.toEqual(rotated.target); expect(panned.distance).toBeCloseTo(before.distance, 5);
    expect(panned.contract).toBe(true);
    await page.locator('#btn-reset-view').click();
    await page.locator('[data-view-reset]').click();
    expect(await page.evaluate(() => {
        const a = window.__pivotTest, center = new a.THREE.Box3().setFromObject(a.state.selectedModel).getCenter(new a.THREE.Vector3());
        return a.state.controls.target.distanceTo(center);
    })).toBeLessThan(1e-6);
    expect(errors).toEqual([]);
});
