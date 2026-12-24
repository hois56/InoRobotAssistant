import { test, expect } from '@playwright/test';

async function openSimulation(page, model = 'IR-S7-60Z20') {
    await page.setViewportSize({ width: 1600, height: 1000 });
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + '\nwindow.__teach={state,THREE,ensureMotionProgram,captureRobotMotionStep,showMotionProgramPanel,renderMotionProgramPanel,requestRender,teachingPointWorldPose,collectTeachingPoints,getRobotControllerBaseFrame,getCurrentTcpPoseBase,setJointAngle,serializeWorkspaceSnapshot,restoreWorkspaceSnapshot,handleOlpFolderImport,renderOlpSelectedFile,getOlpProject,applyRobotTravelAxis,selectTeachingPoint,updateTeachingPointDisplay,captureViewPreset,applyViewPreset,updateMainViewTransition,fitCameraToBounds,resetMainOrbitControlDistances};' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__teach?.state.workspaceRecovery.ready);
    if (!model) return;
    await page.locator('#model-select').selectOption(`robot:${model}`);
    await page.waitForFunction(() => window.__teach.state.activeProgramRobot?.userData.tcpFrame);
    await page.evaluate(() => window.__teach.showMotionProgramPanel());
}

// Set up a close camera view without a point-specific UI command.
async function closeUpPoint(page) {
    await page.evaluate(() => {
        const a = window.__teach, scene = a.state.teachingPoints.scene;
        const center = scene.points.find(point => point.key === scene.selectedKey)?.position || scene.points[0].position;
        a.fitCameraToBounds(new a.THREE.Box3().expandByPoint(center).expandByScalar(60));
        a.resetMainOrbitControlDistances(a.state.controls, { preserveTarget: true });
    });
}

test('티칭 위치는 기본으로 켜지고 텍스트 표시는 한 개의 콤보박스로 선택한다', async ({ page }) => {
    await openSimulation(page, null);
    await expect(page.locator('#program-toggle-teaching-points')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#teaching-point-labels, #teaching-point-xray, #teaching-point-fit')).toHaveCount(0);
    await expect(page.locator('#teaching-point-label-mode option')).toHaveText(['ID만', '라벨명만', '둘다', '표시안함']);
    await expect(page.locator('#teaching-point-label-mode')).toHaveValue('id');
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__teach.state.activeProgramRobot?.userData.tcpFrame);
    await page.evaluate(() => {
        const a = window.__teach, robot = a.state.activeProgramRobot, program = a.ensureMotionProgram(robot);
        program.steps = [a.captureRobotMotionStep(robot)];
        a.showMotionProgramPanel(); a.renderMotionProgramPanel(); a.requestRender();
    });
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(1);
    await expect(page.locator('#teaching-point-controls')).toBeVisible();
    await expect(page.locator('#teaching-point-label-mode')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.locator('#teaching-point-controls :is(input, button)')).toHaveCount(0);
});

test('프로그램 패널의 티칭 위치 조작은 우선 로봇 뒤에 붙고 속도 입력칸은 100에 맞는다', async ({ page }, testInfo) => {
    await openSimulation(page);
    await page.evaluate(async () => { await document.fonts.ready; });
    const panel = page.locator('#program-panel');
    const toggle = panel.locator('#program-toggle-teaching-points');
    const mode = panel.getByRole('combobox', { name: '포인트 표시 방식' });
    const priority = panel.locator('#program-robot-avoidance-priority');
    const status = panel.locator('#program-robot-avoidance-status');
    const speed = panel.locator('#program-speed-override');
    await expect(panel.getByText('포인트 표시 방식', { exact: true })).toHaveCount(0);
    await expect(status).toBeAttached();
    await expect(speed).toHaveValue('100');
    await expect(speed.locator('..')).toContainText('%');

    const checkControls = async (width, sameRow) => {
        await panel.evaluate((el, w) => { el.style.width = w == null ? '' : w + 'px'; }, width);
        const { x: px, width: pw } = await panel.boundingBox();
        const [a, b, c] = await Promise.all([priority.boundingBox(), toggle.boundingBox(), mode.boundingBox()]);
        if (sameRow) {
            expect(b.y + b.height / 2).toBeCloseTo(a.y + a.height / 2, 0);
            expect(b.x).toBeGreaterThan(a.x + a.width);
            expect(b.x - (a.x + a.width)).toBeLessThan(13);
        }
        expect(c.y + c.height / 2).toBeCloseTo(b.y + b.height / 2, 0);
        expect(c.x).toBeGreaterThan(b.x + b.width);
        for (const control of [a, b, c]) {
            expect(control.x).toBeGreaterThanOrEqual(px);
            expect(control.x + control.width).toBeLessThanOrEqual(Math.min(px + pw, page.viewportSize().width));
        }
    };
    await checkControls(452, true);
    await expect(speed).toHaveCSS('appearance', 'textfield');
    await speed.focus();
    await expect(speed).toHaveAttribute('type', 'text');
    const numericFit = await speed.evaluate(input => {
        const css = getComputedStyle(input), group = document.createElement('canvas').getContext('2d');
        group.font = css.font;
        return { width: input.getBoundingClientRect().width, available: input.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
            digits: group.measureText('100').width };
    });
    expect(numericFit.width).toBeLessThan(36);
    expect(numericFit.available).toBeGreaterThanOrEqual(numericFit.digits);
    await panel.screenshot({ path: testInfo.outputPath('compact-program-panel.png') });
    await speed.fill(''); await speed.fill('101'); await speed.blur(); await expect(speed).toHaveValue('100');
    await speed.fill(''); await speed.fill('99'); await speed.blur(); await expect(speed).toHaveValue('99');
    await toggle.click(); await expect(mode).toBeHidden();
    await toggle.click(); await expect(mode).toBeVisible();
    await checkControls(620, true);
    await page.setViewportSize({ width: 360, height: 780 });
    await checkControls(null, false);
});

test('이전 작업공간에서 가려진 위치는 항상 보이고 글자만 숨긴 상태를 복구한다', async ({ page }) => {
    await openSimulation(page);
    await page.evaluate(async () => {
        const a = window.__teach, robot = a.state.activeProgramRobot, program = a.ensureMotionProgram(robot);
        const step = a.captureRobotMotionStep(robot);
        step.label = 'Pick'; program.steps = [step]; program.selectedStepId = step.id;
        const snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        snapshot.teachingPoints = { enabled: true, labels: false, xray: false, labelMode: 'both' };
        await a.restoreWorkspaceSnapshot(snapshot); a.showMotionProgramPanel(); a.requestRender();
    });
    const mode = page.locator('#teaching-point-label-mode');
    await expect(mode).toHaveValue('none');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(1);
    expect(await page.evaluate(() => {
        const s = window.__teach.state.teachingPoints.scene;
        return [s.labels.length, s.detailLabel, s.material.depthTest, s.selection.visible, s.selection.material.depthTest, s.axes.material.depthTest];
    })).toEqual([0, null, false, true, false, false]);
    await mode.selectOption('both');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('P[0] · Pick');
    expect(await page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel.material.depthTest)).toBe(false);
    await mode.selectOption('none');
    const restored = await page.evaluate(async () => {
        const a = window.__teach, snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        await a.restoreWorkspaceSnapshot(snapshot); a.requestRender();
        return snapshot.teachingPoints;
    });
    expect(restored).toEqual({ enabled: true, labels: false, xray: true, labelMode: 'none' });
    await expect(mode).toHaveValue('none');
});

test('근접 화면에서 뷰 전환 시 회전 중심과 우클릭·휠 감도가 새 뷰를 따른다', async ({ page }) => {
    test.setTimeout(90_000);
    await openSimulation(page);
    await page.evaluate(() => {
        const a = window.__teach, { state } = a, robot = state.activeProgramRobot;
        const program = a.ensureMotionProgram(robot);
        program.steps = [a.captureRobotMotionStep(robot)];
        program.selectedStepId = program.steps[0].id;
        a.renderMotionProgramPanel(); a.requestRender();
        state.controls.target.set(100, 150, 200);
        state.camera.position.set(100, -2850, 200);
        state.controls.update();
        state.viewPresets[0] = a.captureViewPreset(0);
    });
    await page.waitForFunction(() => window.__teach.state.teachingPoints.scene?.points.length === 1);
    const readView = () => page.evaluate(() => {
        const { camera, controls, renderer } = window.__teach.state;
        const rect = renderer.domElement.getBoundingClientRect();
        return { x: rect.x + rect.width * .45, y: rect.y + rect.height * .65,
            target: controls.target.toArray(), angle: controls.getAzimuthalAngle(), radius: controls.getDistance(),
            perPixel: 2 * controls.getDistance() * Math.tan(camera.fov * Math.PI / 360) / rect.height,
            radiansPerPixel: 2 * Math.PI / rect.height };
    });
    const drag = async (start, button) => {
        await page.mouse.move(start.x, start.y);
        await page.mouse.down({ button });
        await page.mouse.move(start.x + 50, start.y);
        await page.mouse.up({ button });
        return readView();
    };
    await closeUpPoint(page);
    const fit = await readView();
    const rotated = await drag(fit, 'left');
    rotated.target.forEach((value, i) => expect.soft(value).toBeCloseTo(fit.target[i], 5));
    for (const mode of ['instant', 'complete', 'interrupt']) {
        await closeUpPoint(page);
        await page.evaluate(mode => {
            const a = window.__teach, now = performance.now();
            const canvas = a.state.renderer.domElement;
            canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, cancelable: true }));
            a.applyViewPreset(0, { durationSeconds: mode === 'instant' ? 0 : 2, timestamp: now });
            if (mode === 'complete') a.updateMainViewTransition(now + 2000);
            if (mode === 'interrupt') {
                a.updateMainViewTransition(now + 1000);
                a.state.viewTransition.session = { status: 'paused' };
            }
        }, mode);
        const before = await readView();
        expect(before.radius).toBeGreaterThan(fit.radius * 2);
        const panned = await drag(before, 'right');
        const moved = Math.hypot(...panned.target.map((v, i) => v - before.target[i]));
        expect.soft(moved, mode).toBeCloseTo(50 * before.perPixel, 4);
        const after = await drag(panned, 'left');
        expect.soft(Math.abs(after.angle - panned.angle), mode).toBeCloseTo(50 * panned.radiansPerPixel, 4);
        await page.mouse.wheel(0, 100);
        await expect.poll(async () => (await readView()).radius).toBeGreaterThan(after.radius);
        expect.soft((await readView()).radius - after.radius, mode).toBeCloseTo(before.radius * .06, 4);
    }
});

test('티칭 글자는 선택 전후에 텍스처와 같은 비율로 표시된다', async ({ page }) => {
    await openSimulation(page);
    const ratios = await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot, p = a.ensureMotionProgram(r);
        const first = a.captureRobotMotionStep(r); first.label = '긴 라벨 Pickup Position';
        p.steps = [first]; p.selectedStepId = first.id; a.state.teachingPoints.enabled = true;
        const ratios = [];
        for (const labelMode of ['id', 'label', 'both']) {
            a.state.teachingPoints.labelMode = labelMode; a.updateTeachingPointDisplay();
            const scene = a.state.teachingPoints.scene;
            ratios.push(...[...scene.labels, scene.detailLabel].filter(Boolean).map(label => ({
                texture: label.material.map.image.width / label.material.map.image.height,
                sprite: label.scale.x / label.scale.y
            })));
        }
        return ratios;
    });
    for (const ratio of ratios) expect(ratio.sprite).toBeCloseTo(ratio.texture, 7);
});

test('티칭 마커 선택·편집·삭제·복구는 원본과 로봇 자세를 보존한다', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await openSimulation(page);
    await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot, p = a.ensureMotionProgram(r);
        const first = a.captureRobotMotionStep(r); first.label = 'Pick';
        const second = { ...structuredClone(first), id: 'second', pointIndex: 1, label: 'Place' };
        second.tcp.position[0] += 100;
        p.steps = [first, second]; p.selectedStepId = first.id;
        a.renderMotionProgramPanel(); a.requestRender();
    });
    await expect(page.locator('#program-toggle-teaching-points')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(2);
    await expect(page.locator('#teaching-point-select, #teaching-point-details')).toHaveCount(0);
    const initial = await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot;
        return { joints: r.userData.joints.map(j => j.angle), steps: JSON.stringify(a.ensureMotionProgram(r).steps),
            position: a.state.teachingPoints.scene.points[0].position.toArray(),
            expected: r.userData.tcpFrame.getWorldPosition(new a.THREE.Vector3()).toArray() };
    });
    expect(Math.hypot(...initial.position.map((v, i) => v - initial.expected[i]))).toBeLessThan(0.01);
    await page.locator('[data-program-step-id="second"] .program-step-line-number').click();
    expect(await page.evaluate(() => window.__teach.ensureMotionProgram(window.__teach.state.activeProgramRobot).selectedStepId)).toBe('second');
    await page.locator('#teaching-point-label-mode').selectOption('both');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('P[1] · Place');
    await closeUpPoint(page);
    await page.waitForTimeout(100);
    const location = await page.evaluate(() => {
        const a = window.__teach, s = a.state.teachingPoints.scene, rect = a.state.renderer.domElement.getBoundingClientRect();
        const p = s.points[0].position.clone().project(a.state.camera);
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2,
            camera: a.state.camera.position.toArray(), target: a.state.controls.target.toArray() };
    });
    await page.locator('#program-panel').evaluate(panel => { panel.style.visibility = 'hidden'; });
    await page.mouse.click(location.x, location.y);
    await page.locator('#program-panel').evaluate(panel => { panel.style.visibility = ''; });
    const viewAfter = await page.evaluate(() => ({ camera: window.__teach.state.camera.position.toArray(), target: window.__teach.state.controls.target.toArray() }));
    for (const key of ['camera', 'target']) viewAfter[key].forEach((value, index) => expect(value).toBeCloseTo(location[key][index], 7));
    expect(await page.evaluate(() => window.__teach.ensureMotionProgram(window.__teach.state.activeProgramRobot).selectedStepId)).not.toBe('second');
    const after = await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot;
        return { joints: r.userData.joints.map(j => j.angle), steps: JSON.stringify(a.ensureMotionProgram(r).steps) };
    });
    expect(after.joints).toEqual(initial.joints); expect(after.steps).toEqual(initial.steps);
    await page.screenshot({ path: test.info().outputPath('teaching-points-ui.png') });
    const restored = await page.evaluate(async () => {
        const a = window.__teach, snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        await a.restoreWorkspaceSnapshot(snapshot); a.requestRender();
        return snapshot.teachingPoints;
    });
    expect(restored).toEqual({ enabled: true, labels: true, xray: true, labelMode: 'both' });
    await expect(page.locator('#teaching-point-label-mode')).toHaveValue('both');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(2);
    await page.evaluate(() => {
        const a = window.__teach, p = a.ensureMotionProgram(a.state.activeProgramRobot);
        p.steps[0].tcp.position[0] += 25; p.steps.splice(1, 1); a.requestRender();
    });
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(1);
    await page.locator('#program-toggle-teaching-points').click();
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene === null)).toBe(true);
    expect(errors).toEqual([]);
});

for (const model of ['IR-S7-60Z20', 'IR-R10H-120']) test(`OLP P·LP·JP 표시와 좌표 변환 (${model})`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await openSimulation(page, model);
    const result = await page.evaluate(async () => {
        const a = window.__teach, r = a.state.activeProgramRobot;
        r.userData.joints.forEach((joint, i) => a.setJointAngle(joint, [20, -40, -30, 10, 15, -20][i], false));
        const joints = r.userData.joints.map(j => j.angle);
        await a.handleOlpFolderImport([
            new File(['Start\nEnd'], 'main.pro', { type: 'text/plain' }),
            new File(['P[0]=500,100,50,20,0,0;0,0,0,1;0,0,0,0,0,0;Name=Pick;\nLP[0]=600,100,50,0,0,0;0,0,0,1;0,0,0,0,0,0;Name=Place;'], 'P.pts', { type: 'text/plain' }),
            new File([`JP[0]=${joints.join(',')};`], 'JP.pts', { type: 'text/plain' })
        ]);
        a.state.olp.selectedFile = 'P.pts'; a.renderOlpSelectedFile();
        a.state.teachingPoints.enabled = true; a.updateTeachingPointDisplay();
        const p = a.state.teachingPoints.scene.points;
        const keys = p.map(point => point.key);
        const world = p[0].position.toArray();
        const expected = a.getRobotControllerBaseFrame(r).localToWorld(new a.THREE.Vector3(500, 100, 50)).toArray();
        a.state.olp.selectedFile = 'JP.pts'; a.renderOlpSelectedFile(); a.updateTeachingPointDisplay();
        const jp = a.state.teachingPoints.scene.points[0];
        const actualTcp = r.userData.tcpFrame.getWorldPosition(new a.THREE.Vector3());
        const jpError = jp.position.distanceTo(actualTcp);
        const jpRotationError = jp.quaternion.angleTo(r.userData.tcpFrame.getWorldQuaternion(new a.THREE.Quaternion()));
        const finalJoints = r.userData.joints.map(j => j.angle);
        a.state.olp.selectedFile = 'P.pts'; a.renderOlpSelectedFile(); a.updateTeachingPointDisplay();
        return { keys, world, expected, jpError, jpRotationError, joints, finalJoints };
    });
    expect(new Set(result.keys).size).toBe(2); expect(result.world).toEqual(result.expected);
    expect(result.jpError).toBeLessThan(0.01); expect(result.jpRotationError).toBeLessThan(0.0001);
    expect(result.finalJoints).toEqual(result.joints);
    await page.locator('[data-olp-point-row]').nth(1).click();
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('LP[0]');
    expect(errors).toEqual([]);
});

test('재배치·외부 축·회전 Wobj의 티칭 위치와 다국어 표시', async ({ page }) => {
    await openSimulation(page);
    const result = await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot, p = a.ensureMotionProgram(r);
        const step = a.captureRobotMotionStep(r);
        step.tcp.position = [10, 20, 30]; step.externalAxes = [50, 0, 0, 0, 0, 90];
        r.position.set(100, 200, 0); r.quaternion.setFromAxisAngle(new a.THREE.Vector3(0, 0, 1), Math.PI / 2);
        r.updateMatrixWorld(true);
        const point = a.collectTeachingPoints(r.userData.motionInstanceId, [step]).points[0];
        const root = new a.THREE.Matrix4().compose(new a.THREE.Vector3(150, 200, 0),
            new a.THREE.Quaternion().setFromAxisAngle(new a.THREE.Vector3(0, 0, 1), Math.PI), r.scale);
        const frame = a.getRobotControllerBaseFrame(r);
        const localFrame = new a.THREE.Matrix4().compose(frame.position, frame.quaternion, frame.scale);
        const expected = new a.THREE.Vector3(10, 20, 30).applyMatrix4(root.multiply(localFrame));
        const externalError = a.teachingPointWorldPose(r, point).position.distanceTo(expected);
        r.userData.activeWorkObjectIndex = 1;
        Object.assign(r.userData.workObjects[1], { defined: true, position: [200, 300, 400], rotation: [0, 0, 90] });
        const workExpected = new a.THREE.Vector3(180, 310, 430);
        const workError = a.teachingPointWorldPose(r, point).position.distanceTo(workExpected);
        const olp = { source: 'P.pts', joint: false, record: { values: [10, 20, 30, 0, 0, 0], externalAxes: step.externalAxes } };
        const olpError = a.teachingPointWorldPose(r, olp).position.distanceTo(workExpected);
        p.steps = [step]; p.selectedStepId = step.id; a.state.teachingPoints.enabled = true; a.requestRender();
        return { externalError, workError, olpError };
    });
    expect(result.externalError).toBeLessThan(0.01); expect(result.workError).toBeLessThan(0.01); expect(result.olpError).toBeLessThan(0.01);
    await page.locator('#inorobot-language-select').selectOption('en');
    await expect(page.locator('#program-toggle-teaching-points')).toContainText('Teaching positions');
    await expect(page.locator('#teaching-point-label-mode')).toHaveAccessibleName('Point label format');
    await expect(page.locator('#teaching-point-label-mode option[value="both"]')).toHaveText('Both');
    await expect(page.locator('#teaching-point-label-mode option[value="none"]')).toHaveText('Hide text');
    await expect(page.locator('#teaching-point-controls')).not.toContainText('legacy.');
});

test('OLP ID·라벨 표시 선택은 기본 이름 중복을 없애고 작은 도구 모음으로 유지된다', async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await openSimulation(page, 'IR-R10H-120');
    await page.evaluate(async () => {
        const a = window.__teach;
        await a.handleOlpFolderImport([
            new File(['Start\nEnd'], 'main.pro', { type: 'text/plain' }),
            new File(['P[0]=400,100,500,0,0,0;\nP[1]=450,100,500,0,0,0;Name=픽업 위치;'], 'P.pts', { type: 'text/plain' })
        ]);
        a.state.olp.selectedFile = 'P.pts'; a.renderOlpSelectedFile();
        a.state.teachingPoints.enabled = true; a.requestRender();
    });
    const group = page.locator('.olp-group-button');
    await group.click();
    await expect(page.locator('#teaching-point-controls')).toBeVisible();
    await expect(page.locator('#teaching-point-select, #teaching-point-details')).toHaveCount(0);
    const controls = await page.locator('#teaching-point-controls').boundingBox();
    expect(controls.height).toBeLessThan(100);
    await group.click();
    await page.locator('[data-olp-point-row]').nth(0).click();
    await group.click();
    await page.locator('#teaching-point-label-mode').selectOption('both');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('P[0]');
    expect(await page.evaluate(() => window.__teach.getOlpProject().pointFiles[0].records[0].name)).toBe('P0');
    await page.locator('#teaching-point-label-mode').selectOption('label');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel)).toBeNull();
    expect(await page.evaluate(() => window.__teach.state.teachingPoints.scene.selection.visible)).toBe(true);
    await group.click();
    await page.locator('[data-olp-point-row]').nth(1).click();
    await group.click();
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('픽업 위치');
    await page.locator('#teaching-point-label-mode').selectOption('id');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('P[1]');
    await page.locator('#teaching-point-label-mode').selectOption('both');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel?.userData.text)).toBe('P[1] · 픽업 위치');
    await closeUpPoint(page);
    await page.screenshot({ path: test.info().outputPath('teaching-labels-ui.png') });
    await page.locator('#teaching-point-label-mode').selectOption('none');
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene.detailLabel)).toBeNull();
    expect(await page.evaluate(() => window.__teach.state.teachingPoints.scene.labels.length)).toBe(0);
    expect(await page.evaluate(() => window.__teach.state.teachingPoints.scene.selection.visible)).toBe(true);
    expect(errors).toEqual([]);
});

test('같은 위치의 포인트는 정보 목록 없이 반복 클릭하여 각각 선택한다', async ({ page }) => {
    await openSimulation(page);
    await page.evaluate(() => {
        const a = window.__teach, r = a.state.activeProgramRobot, p = a.ensureMotionProgram(r);
        const first = a.captureRobotMotionStep(r); first.id = 'overlap-first';
        const second = { ...structuredClone(first), id: 'overlap-second', pointIndex: 1 };
        p.steps = [first, second]; p.selectedStepId = first.id;
        a.state.teachingPoints.enabled = true;
        a.renderMotionProgramPanel(); a.requestRender();
    });
    await expect.poll(() => page.evaluate(() => window.__teach.state.teachingPoints.scene?.points.length)).toBe(2);
    await closeUpPoint(page);
    await page.locator('#program-panel').evaluate(panel => { panel.style.visibility = 'hidden'; });
    const at = await page.evaluate(() => {
        const a = window.__teach, rect = a.state.renderer.domElement.getBoundingClientRect();
        const p = a.state.teachingPoints.scene.points[0].position.clone().project(a.state.camera);
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    });
    for (const id of ['overlap-second', 'overlap-first']) {
        await page.mouse.click(at.x, at.y);
        await expect.poll(() => page.evaluate(() => window.__teach.ensureMotionProgram(window.__teach.state.activeProgramRobot).selectedStepId)).toBe(id);
    }
});
