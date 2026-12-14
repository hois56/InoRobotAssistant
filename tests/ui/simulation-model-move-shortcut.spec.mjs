import { test, expect } from '@playwright/test';

async function setup(page) {
    test.setTimeout(60_000);
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace(/^init\(\);$/m, 'window.simulationReady = init();');
        await route.fulfill({ response, body: source + '\nwindow.modelMove = { state, THREE, createPrimitiveShapeRoot, updateUIStatus, getJogTargetRobot, setJointAngle, captureCurrentTcpTarget, requestRender, isModelOutlineSelectionTarget };' });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.simulationReady);
}

test('Space toggles the selection pivot once without changing model handles or editing text', async ({ page }) => {
    await setup(page);
    await page.evaluate(() => {
        const { state, createPrimitiveShapeRoot, updateUIStatus } = window.modelMove;
        const model = createPrimitiveShapeRoot('box', { x: 40, y: 40, z: 40 });
        state.scene.add(model);
        state.models.push(model);
        updateUIStatus();
    });

    const pivot = page.locator('#btn-selected-view-pivot');
    const controls = () => page.evaluate(() => {
        const { transformControls, placement } = window.modelMove.state;
        return { shown: transformControls.visible && transformControls.enabled,
            mode: transformControls.mode, placement: placement.active };
    });
    await expect(pivot).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    await expect(pivot).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#model-tree .model-tree-button').first().click();
    await page.keyboard.press('Space');
    await expect(pivot).toHaveAttribute('aria-pressed', 'false');
    expect(await controls()).toMatchObject({ shown: false });

    await page.locator('#model-position-x').focus();
    await page.keyboard.press('Space');
    await expect(pivot).toHaveAttribute('aria-pressed', 'false');
    await page.locator('[data-transform-mode="translate"]').click();
    const before = await controls();
    expect(before).toEqual({ shown: true, mode: 'translate', placement: true });
    await page.keyboard.down('Space');
    expect(await controls()).toEqual(before);
    await expect(pivot).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.up('Space');
    expect(await controls()).toEqual(before);
    await pivot.click();
    await expect(pivot).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('Space');
    await expect(pivot).toHaveAttribute('aria-pressed', 'true');
});

for (const [model, pose] of [['IR-R10H-120', [20, -40, 55, 25, 45, -10]], ['IR-S7-60Z20', [20, 35, -50, 15]]]) {
    test(`Space로 중심 회전 전환 후 JOG 핸들과 겹친 끝단을 선택하고 관절 움직임을 따른다 (${model})`, async ({ page }) => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await page.setViewportSize({ width: 1440, height: 960 });
        await setup(page);
        await page.locator('#model-select').selectOption('robot:' + model);
        await page.waitForFunction(() => window.modelMove.getJogTargetRobot()?.userData.tcpFrame);
        await page.evaluate(pose => {
            const a = window.modelMove, robot = a.getJogTargetRobot();
            pose.forEach((v, i) => a.setJointAngle(robot.userData.joints[i], v, false));
            a.captureCurrentTcpTarget(robot);
            a.requestRender();
        }, pose);
        const pivot = page.locator('#btn-selected-view-pivot');
        await expect(pivot).toHaveAttribute('aria-keyshortcuts', 'Space');
        await expect(page.locator('#base-gizmo-visible')).toBeChecked();
        await page.keyboard.press('Space');
        await expect(pivot).toHaveAttribute('aria-pressed', 'true');
        const project = part => page.evaluate(part => {
            const { state, THREE, getJogTargetRobot } = window.modelMove;
            const robot = getJogTargetRobot(), frame = robot.userData.flangeFrame;
            const base = robot.getObjectByName(robot.userData.manifest.base.name);
            const layer = state.baseJogTransformControls.children.find(c => c.isTransformControlsGizmo);
            const p = part === 'tip' ? frame.getWorldPosition(new THREE.Vector3())
                : part === 'arrow' ? layer.gizmo.translate.getObjectByName('X').localToWorld(new THREE.Vector3(0.55, 0, 0))
                : base.localToWorld(base.geometry.boundingBox.getCenter(new THREE.Vector3()));
            p.project(state.camera);
            const rect = state.renderer.domElement.getBoundingClientRect();
            return { x: rect.left + (1 + p.x) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
        }, part);
        const read = () => page.evaluate(() => {
            const { state, THREE, getJogTargetRobot, isModelOutlineSelectionTarget } = window.modelMove;
            const robot = getJogTargetRobot(), ref = state.selectedViewPivot.object;
            const tip = robot.userData.flangeFrame.getWorldPosition(new THREE.Vector3());
            const highlighted = [];
            robot.traverse(m => {
                if (m.isMesh && m.userData.robotAssetFolder && isModelOutlineSelectionTarget(m, robot)) highlighted.push(m.name);
            });
            return { name: ref?.name, highlighted, angle: state.camera.quaternion.toArray(),
                camera: state.camera.position.toArray(), dragging: state.baseJogGizmoDragging,
                joint: ref?.userData?.robotJointIndex, error: state.controls.target.distanceTo(tip), tip: tip.toArray(),
                whole: state.selectedModel === robot && !state.selectedModelPart && state.modelSelection.get(robot) === robot,
                jog: state.baseJogTransformControls.enabled, link: state.selectedViewPivot.robotLink?.name ?? null };
        });
        const tip = await project('tip');
        await page.mouse.move(tip.x, tip.y);
        expect(await page.evaluate(() => window.modelMove.state.baseJogTransformControls.axis)).toBe('XYZ');
        await page.mouse.click(tip.x, tip.y);
        const focused = await read();
        expect(focused).toMatchObject({ joint: pose.length - 1, whole: true, jog: true, highlighted: [focused.name] });
        expect(focused.error).toBeLessThan(1e-5);

        // Moving the camera in the middle of a drag feeds its own movement back into the next ray.
        const arrow = await project('arrow');
        await page.mouse.move(arrow.x, arrow.y);
        await page.mouse.down();
        await page.keyboard.press('Space');
        await expect(pivot).toHaveAttribute('aria-pressed', 'true');
        for (const dx of [2, 4, 6]) {
            await page.mouse.move(arrow.x - dx, arrow.y);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const during = await read();
            expect(during.dragging).toBe(true);
            during.camera.forEach((value, i) => expect(value).toBeCloseTo(focused.camera[i], 5));
        }
        await page.mouse.up();
        await expect.poll(async () => (await read()).error).toBeLessThan(1e-5);
        const dragged = await read();
        expect(dragged.link).toBe(focused.link);
        expect(dragged.tip[0]).toBeLessThan(focused.tip[0]);
        expect(dragged.whole).toBe(true);

        await page.mouse.move(800, 680);
        await page.mouse.down();
        await page.mouse.move(865, 690, { steps: 6 });
        await page.mouse.up();
        const rotated = await read();
        expect(rotated.angle).not.toEqual(focused.angle);
        expect(rotated.error).toBeLessThan(1e-5);
        await page.evaluate(() => {
            const a = window.modelMove, robot = a.getJogTargetRobot();
            a.setJointAngle(robot.userData.joints[0], 25, false);
            a.captureCurrentTcpTarget(robot);
            a.requestRender();
        });
        await expect.poll(async () => (await read()).error).toBeLessThan(1e-5);
        expect((await read()).tip).not.toEqual(focused.tip);
        await page.locator('#base-gizmo-visible').click();
        const base = await project('base');
        await page.mouse.click(base.x, base.y);
        const refocused = await read();
        expect(refocused).toMatchObject({ whole: true, jog: false, highlighted: [refocused.name] });
        expect(refocused.name).not.toEqual(focused.name);
        expect(refocused.error).toBeGreaterThan(100);
        await page.keyboard.press('Space');
        await expect(pivot).toHaveAttribute('aria-pressed', 'false');
        const off = await read();
        expect(off.link).toBeNull();
        expect(off.highlighted.length).toBeGreaterThan(1);
        expect(errors).toEqual([]);
    });
}
