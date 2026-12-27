import { test, expect } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

async function fillNumber(page, selector, value) {
    const input = page.locator(selector);
    await input.click(); // Shared numeric editing changes the input type on focus.
    await input.fill(value);
    await input.blur();
    await expect(input).toHaveValue(value);
}

async function setup(page, model = 'IR-S7-60Z20', { pickOnMainCanvas = false } = {}) {
    // Keep both projected edges clear of the docked program panel without
    // changing camera distance, vertical field of view or the target model.
    await page.setViewportSize({ width: pickOnMainCanvas ? 1920 : 1600, height: 1000 });
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}
window.__curveTest = { THREE, state, setJointAngle, captureRobotMotionStep, ensureMotionProgram, getCurrentTcpPoseBase,
getRobotControllerBaseFrame, curveTrajectoryApp, collectCurveTrajectoryFeatures, applyCurveTrajectory, captureSceneSnapshot, undoLastAction,
createPrimitiveShapeRoot, serializeMotionProject, openViewWindow, getPositionPointRecords, formatPositionPointRecord,
buildCurvePositionData, getMotionSession, motionStepTargetPose, handleOlpFolderImport, getOlpProject, restorePositionPointHistory,
OlpRuntime, runOlpMove, getOlpCurrentPosition, getRobotToolMountFrame, preflightRobotMotion, setCollisionMode, COLLISION_MODE,
applyTestTcpProfile, loadTestModelAssetFile, importTestModelFile, TEST_MODEL_ASSET_PATHS, standardWorkPose, previewStandardTeaching,
applyStandardTeaching, applyPlanningJointAngles, getCollisionModels, solveRobotIK, solveMovlSamples, getRobotBodyBaseMesh,
runActiveRobotProgram, updateMotionSessions, serializeMotionProgramFile, restoreMotionProgramFileData };` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__curveTest);
    await page.waitForFunction(() => window.__curveTest.state.workspaceRecovery.ready);
    await page.selectOption('#model-select', `robot:${model}`);
    await page.waitForFunction(() => window.__curveTest.state.models.some(m => m.userData.tcpFrame));
    await expect(page.locator('#model-select')).toHaveValue('');
    const initialState = await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.models.find(m => m.userData.tcpFrame);
        const initial = robot.userData.joints.length === 4 ? [-30, 70, -50, -40] : [20, -35, 60, 15, 35, 20];
        initial.forEach((angle, i) => a.setJointAngle(robot.userData.joints[i], angle, false));
        const pose = a.getCurrentTcpPoseBase(robot), base = a.getRobotControllerBaseFrame(robot);
        const curve = new a.THREE.Group();
        curve.name = 'Trajectory fixture'; curve.userData.modelName = curve.name;
        curve.userData.sketchProfiles = [{ id: 'line', type: 'line', start: [0, 0], end: [-30, 30] }];
        curve.add(new a.THREE.Line(new a.THREE.BufferGeometry().setFromPoints([new a.THREE.Vector3(), new a.THREE.Vector3(-30, 30, 0)]), new a.THREE.LineBasicMaterial({ color: 0xffffff })));
        curve.position.copy(base.localToWorld(pose.position.clone()));
        curve.quaternion.copy(base.getWorldQuaternion(new a.THREE.Quaternion()));
        a.state.scene.add(curve); a.state.models.push(curve);
        const program = a.ensureMotionProgram(robot);
        const prior = a.captureRobotMotionStep(robot, { motion: 'MOVJ', pointIndex: 1 });
        program.steps = [prior]; a.state.activeProgramRobot = robot;
        program.positions = [a.captureRobotMotionStep(robot, { motion: 'MOVJ', pointIndex: 2, label: 'Reserved' })];
        document.getElementById('program-panel').classList.remove('panel-user-hidden');
        return { initial, first: pose.position.toArray(), prior: prior.id };
    });
    await page.locator('#program-curve-trajectory').click();
    return initialState;
}

async function clickFixtureCurve(page) {
    const point = await page.evaluate(() => {
        const a = window.__curveTest, model = a.state.models.find(m => m.userData.sketchProfiles);
        // The fixture starts at the TCP flange. Hide the wrist while selecting this test curve.
        a.state.activeProgramRobot.visible = false;
        model.updateWorldMatrix(true, true);
        const center = model.localToWorld(new a.THREE.Vector3(-15, 15, 0));
        a.state.camera.position.copy(center).add(new a.THREE.Vector3(50, -180, -250));
        a.state.controls.target.copy(center); a.state.controls.update();
        a.state.camera.updateMatrixWorld(true);
        const p = center.project(a.state.camera), rect = a.state.renderer.domElement.getBoundingClientRect();
        return { x: rect.left + (1 + p.x) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    await page.mouse.click(point.x, point.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    await page.evaluate(() => { window.__curveTest.state.activeProgramRobot.visible = true; });
}

for (const model of ['IR-S7-60Z20', 'IR-R10H-120']) test(`표준화 티칭 · ${model} · 공정 순서, 왕복 이동과 실행 취소`, async ({page}, testInfo) => {
    await setup(page, model);
    await page.locator('#trajectory-mode-standard').click();
    await fillNumber(page, '#teach-count', '2');
    await page.locator('#teach-capture').click();
    await page.locator('#teach-source').selectOption('1');
    await page.locator('#teach-use').click();
    await page.locator('#teach-up').click();
    await page.locator('#teach-generate').click();
    await expect(page.locator('#teach-status')).toContainText('✓', {timeout: 6000});
    await page.locator('#curve-trajectory-panel').screenshot({path:testInfo.outputPath('teaching.png')});
    await page.locator('#teach-apply').click();
    const result = await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot, program = a.ensureMotionProgram(robot);
        a.preflightRobotMotion(robot,program.steps);
        return {indices:program.steps.map(s=>s.pointIndex), motions:program.steps.slice(2,9).map(s=>s.motion),
            positions:program.positions.map(p=>p.label), angles:robot.userData.joints.map(j=>j.angle)};
    });
    expect(result.indices).toEqual([1,0,200,201,210,211,210,201,200,100,101,110,111,110,101,100,0]);
    expect(result.motions).toEqual(['MOVJ','MOVJ','MOVJ','MOVL','MOVL','MOVJ','MOVJ']);
    expect(result.positions).toContain('P2_Pre_work');
    expect(result.angles).toEqual(model.includes('S7') ? [-30,70,-50,-40] : [20,-35,60,15,35,20]);
    await page.evaluate(() => window.__curveTest.undoLastAction());
    expect(await page.evaluate(() => window.__curveTest.getPositionPointRecords().map(r=>r.index))).toEqual([1,2]);
});

for (const locale of ['ko', 'en']) test(`${locale}: 숫자 설정을 클릭하고 편집해도 입력칸과 주변 배치를 유지한다`, async ({ page }, testInfo) => {
    // Each numeric field is checked before focus, while editing and after blur.
    test.setTimeout(90000);
    await setup(page);
    await page.evaluate(locale => window.InoRobotI18n.setLocale(locale), locale);
    const layout = input => input.evaluate(element => {
        const grid = element.closest('.trajectory-settings'), origin = grid.getBoundingClientRect();
        const rect = node => {
            const box = node.getBoundingClientRect();
            return [box.x - origin.x, box.y - origin.y, box.width, box.height].map(value => Math.round(value * 100) / 100);
        };
        return { grid: [origin.width, origin.height], fields: [...grid.querySelectorAll('label, input, select')].map(rect) };
    });
    const checkInput = async input => {
        const before = await layout(input);
        await input.click();
        await expect(input).toHaveAttribute('type', 'text');
        expect(await layout(input), await input.getAttribute('id')).toEqual(before);
        await input.fill(await input.getAttribute('id') === 'trajectory-first' ? '100' : '5');
        expect(await layout(input), '값 입력 중 배치').toEqual(before);
        await input.blur();
        await expect(input).toHaveAttribute('type', 'number');
        expect(await layout(input), '입력 종료 후 배치').toEqual(before);
    };
    await checkInput(page.locator('#trajectory-step'));
    await checkInput(page.locator('#trajectory-first'));
    await page.locator('#curve-trajectory-panel summary').click();
    await page.selectOption('#trajectory-mode', 'chord');
    for (const input of await page.locator('#curve-trajectory-panel details input:not([type=checkbox])').all()) await checkInput(input);
    await page.locator('#trajectory-step').click();
    await page.locator('#curve-trajectory-panel').screenshot({ path: testInfo.outputPath(`stable-numeric-settings-${locale}.png`) });
});

test('고급 설정은 선택에 맞게 설명하고 초기화해도 곡선과 기본 설정을 유지한다', async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await setup(page);
    await clickFixtureCurve(page);
    const panel = page.locator('#curve-trajectory-panel');
    await fillNumber(page, '#trajectory-step', '8');
    await fillNumber(page, '#trajectory-first', '120');
    await panel.locator('summary').click();
    await expect(panel.locator('.trajectory-group')).toHaveCount(4);
    await expect(page.locator('#trajectory-tolerance')).toBeHidden();
    const sample = page.locator('#trajectory-sample');
    const coarse = await sample.getAttribute('points');
    await page.selectOption('#trajectory-mode', 'chord');
    await expect(sample).not.toHaveAttribute('points', coarse);
    await expect(page.locator('#trajectory-mode-help')).toContainText('두 점');
    await fillNumber(page, '#trajectory-tolerance', '0.02');
    await page.check('#trajectory-reverse');
    await page.selectOption('#trajectory-orientation', 'surface');
    await expect(page.locator('#trajectory-orientation-help')).toContainText('원통');
    for (const lang of ['en','zh-CN','ru','tr','vi','ko']) {
        await page.evaluate(lang => window.InoRobotI18n.setLocale(lang), lang);
        const guide = await panel.locator('details').innerText();
        if (lang !== 'ko') expect(guide).not.toMatch(/[가-힣]|legacy\./);
        expect(await page.locator('#trajectory-body').evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await expect(page.locator('#trajectory-tolerance')).toHaveValue('0.02');
    }
    await panel.locator('summary').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await panel.screenshot({ path: testInfo.outputPath('curve-guide.png') });
    await page.selectOption('#trajectory-orientation', 'fixed');
    await fillNumber(page, '#trajectory-approach', '10');
    await page.click('#trajectory-generate');
    await expect(page.locator('#trajectory-apply')).toBeEnabled();
    await page.click('#trajectory-reset');
    await expect(page.locator('#trajectory-apply')).toBeDisabled();
    await expect(page.locator('#trajectory-approach')).toHaveValue('0');
    await expect(page.locator('#trajectory-reverse')).not.toBeChecked();
    await expect(page.locator('#trajectory-tolerance')).toHaveValue('0.1');
    await expect(page.locator('#trajectory-tolerance')).toBeHidden();
    await expect(page.locator('#trajectory-step')).toHaveValue('8');
    await expect(page.locator('#trajectory-first')).toHaveValue('120');
    await expect(panel.locator('[data-selected-curve]')).toHaveCount(1);
    await page.click('#trajectory-generate');
    await expect(page.locator('#trajectory-status')).toContainText('P[120] ~ P[126]');
});

async function expectCanvasTargets(page, points) {
    const covered = await page.evaluate(targets => {
        const canvas = window.__curveTest.state.renderer.domElement;
        return targets.filter(({ x, y }) => document.elementFromPoint(x, y) !== canvas);
    }, points);
    expect(covered, '곡선 선택 좌표가 다른 패널에 가려져 있습니다.').toEqual([]);
}

async function setupBox(page, { fixedView = false, model } = {}) {
    await setup(page, model, { pickOnMainCanvas: !fixedView });
    const points = await page.evaluate(() => {
        const a = window.__curveTest;
        const box = a.createPrimitiveShapeRoot('box', { x: 160, y: 120, z: 100 }, { name: 'Click edges' });
        box.position.set(1500, 0, 200); a.state.scene.add(box); a.state.models.push(box);
        a.state.camera.position.set(1850, -500, 550); a.state.controls.target.set(1500, 0, 250); a.state.controls.update();
        a.state.camera.updateMatrixWorld(true);
        a.curveTrajectoryApp.close(); a.curveTrajectoryApp.open();
        const curves = a.collectCurveTrajectoryFeatures(box);
        const z = Math.max(...curves.flatMap(c => c.points.map(p => p[2])));
        const y = Math.min(...curves.flatMap(c => c.points.map(p => p[1])));
        const bottom = Math.min(...curves.flatMap(c => c.points.map(p => p[2])));
        const back = Math.max(...curves.flatMap(c => c.points.map(p => p[1])));
        const front = curves.find(c => c.points.every(p => Math.abs(p[2] - z) < 0.01 && Math.abs(p[1] - y) < 0.01));
        const side = curves.find(c => c !== front && c.points.every(p => Math.abs(p[2] - z) < 0.01) && c.points.some(p => p.every((v,i) => Math.abs(v - front.points[1][i]) < 0.01)));
        const hidden = curves.find(c => c.points.every(p => Math.abs(p[2] - bottom) < 0.01 && Math.abs(p[1] - back) < 0.01));
        const rect = a.state.renderer.domElement.getBoundingClientRect();
        const screen = (curve, ratio = 0.5) => { const p = new a.THREE.Vector3(...curve.points[0]).lerp(new a.THREE.Vector3(...curve.points.at(-1)), ratio).project(a.state.camera);
            return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 }; };
        const topCenter = new a.THREE.Vector3(1500, 0, z).project(a.state.camera);
        return { front: screen(front), side: screen(side), hidden: screen(hidden, 0.25), frontWorld: front.points,
            face: { x: rect.left + (topCenter.x + 1) * rect.width / 2, y: rect.top + (1 - topCenter.y) * rect.height / 2 },
            hiddenWorld: hidden.points,
            camera: a.state.camera.position.toArray(), selectedModel: a.state.selectedModel?.uuid };
    });
    if (!fixedView) await expectCanvasTargets(page, [points.front, points.side, points.face, points.hidden]);
    return points;
}

test('기준면 자세와 접근·이탈점은 미리보기에서 계산하고 경로 검사 후 로봇을 복원한다', async ({ page }) => {
    const points = await setupBox(page, {model:'IR-R10H-120'});
    await page.mouse.click(points.face.x, points.face.y);
    await page.locator('#curve-trajectory-panel summary').click();
    await page.selectOption('#trajectory-orientation','tangent');
    await fillNumber(page, '#trajectory-approach', '12');
    await fillNumber(page, '#trajectory-depart', '18');
    const result = await page.evaluate(() => {
        const a = window.__curveTest, route = a.curveTrajectoryApp.generate();
        if (!route) throw Error(document.querySelector('#trajectory-status').textContent);
        const base = a.getRobotControllerBaseFrame(route.robot).getWorldQuaternion(new a.THREE.Quaternion());
        const z = route.rotations.map(q => new a.THREE.Vector3(0,0,1).applyQuaternion(q).applyQuaternion(base).z);
        return {z, start:route.points[0][2]-route.points[1][2], end:route.points.at(-1)[2]-route.points.at(-2)[2],
            angles:route.robot.userData.joints.map(j=>j.angle)};
    });
    expect(result.start).toBeCloseTo(12);
    expect(result.end).toBeCloseTo(18);
    expect(result.z.every(z=>z < -0.999)).toBeTruthy();
    await page.click('#trajectory-check');
    await expect(page.locator('#trajectory-status')).toContainText(/도달 불가|충돌 또는 축 제한/);
    expect(await page.evaluate(()=>window.__curveTest.state.activeProgramRobot.userData.joints.map(j=>j.angle))).toEqual(result.angles);
});

test('원통 옆면의 법선을 추종하고 미리보기와 같은 MOVC 프로그램과 위치를 내보낸다', async ({ page }, testInfo) => {
    const before = await setup(page,'IR-R10H-120',{pickOnMainCanvas:true});
    const face = await page.evaluate(() => {
        const a = window.__curveTest;
        const cylinder = a.createPrimitiveShapeRoot('cylinder',{x:160,z:160});
        cylinder.position.set(1500,0,200);
        a.state.scene.add(cylinder);
        a.state.models.push(cylinder);
        a.state.camera.position.set(1500,-600,300);
        a.state.controls.target.set(1500,0,280);
        a.state.controls.update();
        a.state.camera.updateMatrixWorld(true);
        const p = new a.THREE.Vector3(1500,-80,280).project(a.state.camera);
        const rect = a.state.renderer.domElement.getBoundingClientRect();
        return {x:rect.left+(1+p.x)*rect.width/2, y:rect.top+(1-p.y)*rect.height/2};
    });
    await expectCanvasTargets(page,[face]);
    await page.mouse.click(face.x,face.y);
    const rings = page.locator('#trajectory-curves [data-selected-curve]');
    await expect(rings).toHaveCount(2);
    await rings.last().locator('button').click();
    await page.locator('#curve-trajectory-panel summary').click();
    await page.selectOption('#trajectory-orientation','surface');
    await page.check('#trajectory-fit');
    await page.check('#trajectory-reverse');
    await fillNumber(page,'#trajectory-approach','12');
    await fillNumber(page,'#trajectory-depart','18');
    const result = await page.evaluate(() => {
        const a = window.__curveTest, route = a.curveTrajectoryApp.generate();
        if (!route) throw Error(document.querySelector('#trajectory-status').textContent);
        const base = a.getRobotControllerBaseFrame(route.robot).getWorldQuaternion(new a.THREE.Quaternion());
        const dot = route.points.map(([x,y],i) => new a.THREE.Vector3(0,0,1)
            .applyQuaternion(route.rotations[i]).applyQuaternion(base).dot(new a.THREE.Vector3(1500-x,-y,0).normalize()));
        const radii = route.points.map(([x,y]) => Math.hypot(x-1500,y));
        window.saveAs = blob => { window.curveZip = blob; };
        return {minDot:Math.min(...dot), radii, program:route.program, count:route.points.length};
    });
    expect(result.minDot).toBeGreaterThan(0.99999);
    expect(result.radii[0]).toBeCloseTo(92);
    expect(result.radii.at(-1)).toBeCloseTo(98);
    expect(result.program.arcs).toBeGreaterThan(0);
    await page.click('#trajectory-export');
    await page.waitForFunction(() => window.curveZip);
    const files = await page.evaluate(async () => {
        const zip = await JSZip.loadAsync(await window.curveZip.arrayBuffer());
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        return {source:await zip.file('main.pro').async('string'), pts:await zip.file('P.pts').async('string'),
            joints:robot.userData.joints.map(j=>j.angle), positions:a.ensureMotionProgram(robot).positions.length};
    });
    expect(files.source).toEqual(result.program.text);
    const ids = [...files.pts.matchAll(/^P\[(\d+)\]/gm)].map(m=>Number(m[1]));
    expect(ids).toEqual(Array.from({length:result.count},(_,i)=>3+i));
    expect([...files.source.matchAll(/P\[(\d+)\]/g)].every(m=>ids.includes(Number(m[1])))).toBe(true);
    expect(files.joints).toEqual(before.initial);
    expect(files.positions).toBe(1);
    await page.locator('#curve-trajectory-panel').screenshot({path:testInfo.outputPath('surface-program.png')});
    const imported = await page.evaluate(async ({source,pts}) => {
        const a = window.__curveTest;
        a.curveTrajectoryApp.close();
        await a.handleOlpFolderImport([new File([source],'main.pro'),new File([pts],'P.pts')],{connectBus:false});
        const project = a.getOlpProject();
        const commands = [];
        const runtime = new a.OlpRuntime(project,{move:motion=>{ commands.push(motion); }});
        await runtime.run();
        return {ids:project.pointRecords.map(p=>p.index), arcs:commands.filter(m=>m==='MOVC').length};
    },files);
    expect(imported.ids).toEqual(ids);
    expect(imported.arcs).toEqual(result.program.arcs);
});

test('표준화 티칭 · 3D에서 찍기는 네 원통 윗면의 가장자리에서도 중심에 스냅한다', async ({page}) => {
    await setup(page, 'IR-R7H-90', {pickOnMainCanvas:true});
    await page.evaluate(async () => {
        const a = window.__curveTest;
        const file = await a.loadTestModelAssetFile(a.TEST_MODEL_ASSET_PATHS.scene);
        await a.importTestModelFile(file, 'scene', {file, placement:'scene', testModel:true,
            transform:{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}, throwOnError:true});
        a.curveTrajectoryApp.close();
        a.curveTrajectoryApp.open();
    });
    await page.locator('#trajectory-mode-standard').click();
    await fillNumber(page, '#teach-count', '4');
    const marker = page.locator('#simulation-snap-marker');
    for (const [x,y] of [[470,-400],[470,400],[-300,500],[-300,-500]]) {
        await page.locator('#teach-pick').click();
        const point = await page.evaluate(([x,y]) => {
            const a = window.__curveTest, {activeProgramRobot, camera, controls, renderer} = a.state;
            const base = a.getRobotControllerBaseFrame(activeProgramRobot);
            const center = base.localToWorld(new a.THREE.Vector3(x,y,210));
            camera.position.copy(center).add(new a.THREE.Vector3(0,-5,400));
            controls.target.copy(center); controls.update(); camera.updateMatrixWorld(true);
            const p = base.localToWorld(new a.THREE.Vector3(x+13,y,210)).project(camera);
            const r = renderer.domElement.getBoundingClientRect();
            return [r.left+(1+p.x)*r.width/2, r.top+(1-p.y)*r.height/2];
        },[x,y]);
        await page.mouse.move(...point);
        await expect(marker).toBeVisible();
        await expect(marker).toHaveAttribute('data-snap-type','circle-center');
        if (y === -400) await page.screenshot({path:test.info().outputPath('work-center.png')});
        await page.mouse.click(...point);
        await expect(page.locator('#teach-list')).toContainText([x,y,210].map(v=>v.toFixed(1)).join(' / '));
        await expect(marker).toBeHidden();
    }
});

test('표준화 티칭 · 평면 트레이와 3×3 중앙 물체 윗면을 수직 왕복한다', async ({page}) => {
    test.setTimeout(180000);
    await setup(page,'IR-R7H-90');
    await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        a.curveTrajectoryApp.close();
        a.state.models.find(m=>m.name==='Trajectory fixture').visible = false;
        const program = a.ensureMotionProgram(robot);
        program.steps.length = program.positions.length = 0;
        a.applyPlanningJointAngles(robot,[0,0,0,0,-90,0]);
    });
    await page.locator('#btn-test-model').click();
    await page.locator('#btn-educational-test-model').click();
    await expect(page.locator('#btn-test-model')).toBeEnabled({timeout:120000});
    const result = await page.evaluate(async () => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        a.setCollisionMode(a.COLLISION_MODE.OFF);
        const rows = [[650,350,176],[650,-350,216]].map((xyz,i) => {
            const point = a.getRobotControllerBaseFrame(robot).localToWorld(new a.THREE.Vector3(...xyz));
            return {no:i+1,work:a.standardWorkPose(robot,null,{point})};
        });
        if (a.state.models.filter(m=>m.userData.modelName==='Square_object_40x40x40.step').length!==9)
            throw Error('3×3 objects missing');
        const plan = await a.previewStandardTeaching(rows,{axis:'base',distance:30},()=>{});
        a.applyStandardTeaching(plan);
        const program = a.ensureMotionProgram(robot);
        a.preflightRobotMotion(robot,program.steps);
        a.runActiveRobotProgram();
        const session = a.getMotionSession(robot);
        if (!session) throw Error('Motion did not start');
        for (let ms=0; ms<=120000 && a.getMotionSession(robot); ms+=20) a.updateMotionSessions(session.startAt+ms);
        return {status:program.status, count:program.steps.length, points:plan.records.map(p=>[p.index,...p.values.slice(0,3)]),
            home:a.getCurrentTcpPoseBase(robot).position.toArray().map(v=>Math.round(v)||0)};
    });
    expect(result.points).toEqual(expect.arrayContaining([[110,650,350,206],[111,650,350,176],[210,650,-350,246],[211,650,-350,216]]));
    expect(result.count).toBe(16);
    expect(result.status).toBe('completed');
    expect(result.home).toEqual([470,0,652]);
});

test('표준화 티칭 · R7H 고정 베이스는 겹쳐도 로봇 암과 TCP, Tool은 네 원통의 프레임을 피한다', async ({page}) => {
    test.setTimeout(210000);
    await setup(page, 'IR-R7H-90');
    const result = await page.evaluate(async () => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        a.curveTrajectoryApp.close();
        const fixture = a.state.models.find(m=>m.name === 'Trajectory fixture');
        fixture.visible = false;
        const program = a.ensureMotionProgram(robot);
        program.steps.length = 0;
        program.positions.length = 0;
        [0,0,0,0,-90,0].forEach((v,i) => a.setJointAngle(robot.userData.joints[i],v,false));
        for (const placement of ['scene','tcp']) {
            const file = await a.loadTestModelAssetFile(a.TEST_MODEL_ASSET_PATHS[placement]);
            await a.importTestModelFile(file, placement, {file, placement, attachmentRobot: robot, testModel:true,
                transform: placement === 'scene' ? {position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]} : undefined, throwOnError:true});
        }
        a.applyTestTcpProfile(robot);
        const home = {position:new a.THREE.Vector3(581,0,440), quaternion:new a.THREE.Quaternion(-1,0,0,0)};
        if (!a.solveRobotIK(robot,home,{positionTolerance:0.001,rotationTolerance:0.00001}).success) throw Error('Home IK');
        const rows = [[467.878,-398.730],[470.886,398.842],[-300.665,500.898],[-300.828,-499.885]].map(([x,y],i) => {
            const point = a.getRobotControllerBaseFrame(robot).localToWorld(new a.THREE.Vector3(x,y,210));
            const work = a.standardWorkPose(robot, null, {point});
            return {no:i+1,work};
        });
        const preview = (input = rows) => a.previewStandardTeaching(input, {axis:'base',distance:30}, () => {});
        a.setCollisionMode(a.COLLISION_MODE.STOP);
        const blocked = await preview().then(()=>'', error=>error.message);
        a.setCollisionMode(a.COLLISION_MODE.OFF);
        const fixed = {...rows[2], work:{...rows[2].work, allowToolSpin:false}};
        const locked = await preview([fixed]).then(()=>'', error=>error.message);
        const plan = await preview();
        a.applyStandardTeaching(plan);
        const file = a.serializeMotionProgramFile();
        const {warnings} = a.restoreMotionProgramFileData(JSON.parse(JSON.stringify(file)));
        if (warnings.length) throw Error(warnings.join(', '));
        const restored = a.ensureMotionProgram(robot);
        const steps = restored.steps;
        a.preflightRobotMotion(robot,steps);
        const system = a.state.collision.system;
        const models = a.getCollisionModels();
        const tool = models.find(m=>m.userData.attachmentHost === robot);
        const obstacles = models.filter(m=>m !== robot && m !== tool);
        const base = a.getRobotBodyBaseMesh(robot);
        const hits = new Set();
        let samples = 0;
        // Independently recheck the generated program at half-degree MOVJ
        // resolution, using the playback IK for the linear approach/retreat.
        for (let i=1; i<steps.length; i++) {
            const prev = steps[i-1], next = steps[i];
            const inspect = () => {
                samples++;
                const tcp = robot.userData.tcpFrame.getWorldPosition(new a.THREE.Vector3());
                const label = prev.label+'→'+next.label;
                if (system.isPointInside(obstacles,tcp)) hits.add('TCP '+label);
                for (const hit of system.checkAll([robot,tool,...obstacles], {
                    pairFilter:(m,n)=>(m===robot||m===tool) && obstacles.includes(n),
                    meshPairFilter:(m,mesh)=>mesh !== base, allowWarmHitReuse:false
                })) {
                    const part = hit.objectA === robot ? hit.meshA.name : 'Tool';
                    hits.add(part+' '+label+' '+hit.meshB.name);
                }
                return true;
            };
            if (next.motion === 'MOVL') {
                // Playback snaps the last sample to the stored joint angles
                // before checking contact (the iterative IK has a tolerance).
                let sample = 0;
                a.solveMovlSamples(robot,a.motionStepTargetPose(next,robot),next.label,{
                    minSamples:10,
                    isStateSafe() {
                        if (++sample === 10) a.applyPlanningJointAngles(robot,next.joints);
                        return inspect();
                    }
                });
                if (sample !== 10) throw Error('Unexpected MOVL sample count: '+sample);
                continue;
            }
            const start = robot.userData.joints.map(j=>j.angle);
            const count = Math.max(2, Math.ceil(Math.max(...next.joints.map((v,j)=>Math.abs(v-start[j]))) * 2));
            for (let k=1; k<=count; k++) {
                a.applyPlanningJointAngles(robot,next.joints.map((v,j)=>start[j]+(v-start[j])*k/count));
                inspect();
            }
        }
        a.runActiveRobotProgram();
        const session = a.getMotionSession(robot);
        if (!session) throw Error('Motion did not start');
        for (let ms=0; ms<=120000 && a.getMotionSession(robot); ms+=20) {
            a.updateMotionSessions(session.startAt+ms);
        }
        return {file,blocked,locked,hits:[...hits],count:steps.length, trace:plan.path.length, samples, turns:plan.toolTurns,
            playback:restored.status, home:a.getCurrentTcpPoseBase(robot).position.toArray(),
            safe:steps.filter(s=>s.label.endsWith('_Safe')).map(s=>s.tcp.position),
            work:steps.filter(s=>s.label.endsWith('_Work')).map(s=>s.tcp.position)};
    });
    const {file, ...report} = result;
    await writeFile(test.info().outputPath('arm-check.json'), JSON.stringify(report,null,2));
    expect(result.blocked).toContain('Home');
    expect(result.locked).toContain('P3');
    expect(result.turns.map(t=>t.no)).toEqual([3,4]);
    expect(result.playback).toBe('completed');
    expect(result.home.map(Math.round).map(v=>v || 0)).toEqual([581,0,440]);
    expect(result.count).toBe(30);
    expect(result.trace).toBeGreaterThan(result.count);
    expect(result.hits).toEqual([]);
    expect(result.safe.every(([, , z])=>z > 400)).toBe(true);
    expect(result.work).toEqual([[467.878,-398.730,210],[470.886,398.842,210],[-300.665,500.898,210],[-300.828,-499.885,210]]);
    await writeFile(test.info().outputPath('InoRobot-Program-R7H.json'), JSON.stringify(file,null,2));
});

test('표준화 티칭 · Work와 Pre-work 사이의 Tool 충돌을 검사하고 로봇을 복원한다', async ({page}) => {
    await setup(page);
    await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        const tool = a.createPrimitiveShapeRoot('box',{x:12,y:12,z:12},{name:'Tool'});
        a.getRobotToolMountFrame(robot).add(tool);
        tool.position.set(45,0,-20);
        tool.userData.attachmentHost = robot;
        tool.userData.placement = 'tcp';
        const obstacle = a.createPrimitiveShapeRoot('box',{x:16,y:16,z:6},{name:'Obstacle'});
        obstacle.position.copy(tool.getWorldPosition(new a.THREE.Vector3())).z += 15;
        a.state.scene.add(obstacle);
        a.state.models.push(tool,obstacle);
        a.setCollisionMode(a.COLLISION_MODE.STOP);
    });
    await page.locator('#trajectory-mode-standard').click();
    await page.locator('#teach-capture').click();
    await page.locator('#teach-generate').click();
    await expect(page.locator('#teach-status')).toContainText('직선 이동 불가');
    await expect(page.locator('#teach-apply')).toBeDisabled();
    for (const mode of ['DISPLAY','OFF']) {
        await page.evaluate(mode => window.__curveTest.setCollisionMode(window.__curveTest.COLLISION_MODE[mode]), mode);
        await page.locator('#teach-generate').click();
        await expect(page.locator('#teach-status')).toContainText('직선 이동 불가');
        await expect(page.locator('#teach-apply')).toBeDisabled();
    }
    expect(await page.evaluate(()=>window.__curveTest.state.activeProgramRobot.userData.joints.map(j=>j.angle))).toEqual([-30,70,-50,-40]);
});

test('표준화 티칭 · 충돌 OFF에서도 Tool이 없는 TCP가 얇은 판을 통과할 수 없다', async ({page}) => {
    await setup(page);
    await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        // Keep the sheet clear of J4 at Home to isolate the TCP chord check.
        a.applyTestTcpProfile(robot, [150,0,-100]);
        const obstacle = a.createPrimitiveShapeRoot('box',{x:50,y:50,z:0.4},{name:'Sheet'});
        obstacle.position.copy(robot.userData.tcpFrame.getWorldPosition(new a.THREE.Vector3())).z += 10.5;
        a.state.scene.add(obstacle);
        a.state.models.push(obstacle);
        a.setCollisionMode(a.COLLISION_MODE.OFF);
    });
    await page.locator('#trajectory-mode-standard').click();
    await page.locator('#teach-capture').click();
    await page.locator('#teach-generate').click();
    await expect(page.locator('#teach-status')).toContainText('직선 이동 불가');
    await expect(page.locator('#teach-apply')).toBeDisabled();
});

test('표준화 티칭 · 모델 표면 지정과 도달 불가 차단, 곡선 모드 복귀', async ({page}) => {
    const points = await setupBox(page);
    await page.locator('#trajectory-mode-standard').click();
    await page.locator('#teach-pick').click();
    const marker = page.locator('#simulation-snap-marker');
    await page.mouse.click(points.face.x+32, points.face.y);
    await expect(page.locator('#teach-pick')).toHaveAttribute('aria-pressed','true');
    await expect(page.locator('#teach-list')).not.toContainText('BASE');
    await expect(marker).toBeHidden();
    await page.mouse.move(points.face.x+6, points.face.y);
    await expect(marker).toBeVisible();
    await expect(marker).toHaveAttribute('data-snap-type','rectangle-center');
    await page.mouse.click(points.face.x+6, points.face.y);
    await expect(page.locator('#teach-list')).toContainText('BASE');
    await page.locator('#teach-generate').click();
    await expect(page.locator('#teach-status')).toContainText('이동 불가');
    await expect(page.locator('#teach-apply')).toBeDisabled();
    await page.locator('#trajectory-mode-curve').click();
    await page.mouse.click(points.face.x, points.face.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(4);
});

test('표준화 티칭 · OLP 공정 번호를 유지하고 승인한 P.pts만 갱신한다', async ({ page }) => {
    await setup(page);
    const original = await page.evaluate(async () => {
        const a = window.__curveTest;
        a.curveTrajectoryApp.close();
        const points = ['Safe','Wait','Pre_work','Work'].map((key,i) =>
            `P[${[300,301,310,311][i]}]=0,0,0,0,0,0;0,0,0,0;0,0,0,0,0,0;Name=P3_${key};Notes="T1_W0";`).join('\n');
        await a.handleOlpFolderImport([new File(['Start\nEnd'], 'main.pro'), new File([points], 'P.pts')], {connectBus:false});
        return a.getOlpProject().files.get('P.pts').text;
    });
    await page.locator('[data-panel-toggle="position-points-panel"]').click();
    await page.locator('[data-pts-trajectory]').click();
    await page.locator('#trajectory-mode-standard').click();
    await expect(page.locator('#teach-list')).toContainText('P3');
    await page.locator('#teach-capture').click();
    await page.selectOption('#teach-axis','tool');
    await page.locator('#teach-generate').click();
    await expect(page.locator('#teach-status')).toContainText('✓');
    await expect(page.locator('#teach-apply')).toBeDisabled();
    await page.locator('#teach-confirm').check();
    await page.locator('#teach-apply').click();
    const result = await page.evaluate(() => {
        const a = window.__curveTest, project = a.getOlpProject();
        const after = project.files.get('P.pts').text;
        a.restorePositionPointHistory();
        return [after, project.files.get('P.pts').text, project.files.get('main.pro').text];
    });
    expect(result[0]).not.toBe(original);
    expect(result[0]).toContain('Name=P3_Work;Notes="T1_W0";');
    expect(result[1]).toBe(original);
    expect(result[2].trim()).toBe('Start\nEnd');
});

test('OLP 시뮬레이터에서 세 점 MOVC를 해석하고 마지막 위치까지 이동한다', async ({ page }) => {
    await setup(page,'IR-R7H-90');
    const result = await page.evaluate(async () => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        const start = a.getOlpCurrentPosition('point',{robot});
        const pointRecords = [[0,0],[-1,1],[-2,0]].map(([x,y],i)=>({
            kind:'point',sourceSymbol:'P',index:i+1,values:[start[0]+x,start[1]+y,...start.slice(2)]
        }));
        const project = { programs:[], programFiles:[], pointRecords };
        const runtime = new a.OlpRuntime(project);
        runtime.robot = robot;
        const command = runtime.parseMotion('MovC P[1],P[2],P[3],V[10],Z[0],Tool[0],Wobj[0];');
        await a.runOlpMove(command.motion,command.pointExpression,command.speed,project,runtime,command.options);
        const end = a.getOlpCurrentPosition('point',{robot});
        return end.slice(0,3).map((value,i)=>value-pointRecords[2].values[i]);
    });
    expect(Math.hypot(...result)).toBeLessThan(0.1);
});

test('선택한 곡선은 두꺼운 강조선으로 유지하고 순서 표시는 작게 표시한다', async ({ page }, testInfo) => {
    const points = await setupBox(page);
    await page.mouse.click(points.front.x, points.front.y);
    await page.mouse.move(5, 5);
    await page.waitForFunction(() => {
        const group = window.__curveTest.state.scene.children.find(g => g.userData.curveTrajectoryPreview);
        const lines = group?.children.filter(child => child.userData.trajectoryHighlight === 'selected');
        return lines?.length && lines.every(line => line.material.resolution.x > 100 && line.material.resolution.y > 100);
    });
    const visuals = await page.evaluate(() => {
        const a = window.__curveTest, group = a.state.scene.children.find(g => g.userData.curveTrajectoryPreview);
        const lines = group.children.filter(child => child.userData.trajectoryHighlight === 'selected');
        const marker = group.children.find(child => child.isSprite);
        const height = a.state.renderer.domElement.getBoundingClientRect().height;
        return { widths: lines.map(line => line.material.linewidth), resolutions: lines.map(line => line.material.resolution.toArray()),
            markerPixels: marker.scale.y * a.state.camera.projectionMatrix.elements[5] * height / 2 };
    });
    expect(Math.max(...visuals.widths)).toBeGreaterThanOrEqual(3);
    expect(visuals.resolutions.every(([width, height]) => width > 100 && height > 100)).toBe(true);
    expect(visuals.markerPixels).toBeGreaterThanOrEqual(16);
    expect(visuals.markerPixels).toBeLessThanOrEqual(24);
    await page.screenshot({ path: testInfo.outputPath('compact-selected-curve.png') });
});

test('면을 클릭하면 외곽선만 연결 순서로 선택하고 다시 클릭하면 해제한다', async ({ page }, testInfo) => {
    const points = await setupBox(page);
    await page.mouse.move(points.face.x, points.face.y);
    await page.mouse.click(points.face.x, points.face.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(4);
    await page.locator('#trajectory-generate').click();
    await expect(page.locator('#trajectory-apply'), await page.locator('#trajectory-status').textContent()).toBeEnabled();
    await page.screenshot({ path: testInfo.outputPath('selected-face-boundary.png') });
    await page.mouse.click(points.face.x, points.face.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(0);
    await expect(page.locator('#trajectory-apply')).toBeDisabled();
    await page.mouse.click(points.front.x, points.front.y);
    await page.mouse.click(points.face.x, points.face.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(4);
    await page.locator('#trajectory-clear').click();
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(0);
});

for (const kind of ['cad', 'mesh', 'sketch']) test(`${kind} 모델도 변환된 면의 외곽선만 선택한다`, async ({ page }) => {
    await setup(page, undefined, { pickOnMainCanvas: true });
    const points = await page.evaluate(kind => {
        const cadFace = kind === 'cad';
        const a = window.__curveTest, root = new a.THREE.Group();
        root.name = 'Transformed face'; root.userData.modelName = root.name;
        if (kind === 'sketch') root.userData.sketchProfiles = [{ id: 'line', type: 'line', start: [-80,-60], end: [80,-60] }];
        let geometry;
        if (cadFace) {
            const shape = new a.THREE.Shape();
            shape.moveTo(-80, -60); shape.lineTo(80, -60); shape.lineTo(80, 60); shape.lineTo(-80, 60); shape.closePath();
            const hole = new a.THREE.Path(); hole.absarc(0, 0, 20, 0, Math.PI * 2, true); shape.holes.push(hole);
            geometry = new a.THREE.ShapeGeometry(shape, 24);
        } else geometry = new a.THREE.BoxGeometry(160, 120, 100).toNonIndexed();
        const mesh = new a.THREE.Mesh(geometry, new a.THREE.MeshBasicMaterial({ color: 0xaaaaaa, side: a.THREE.DoubleSide }));
        if (cadFace) mesh.userData.stepBrepFaces = [{ first: 0, last: geometry.index.count / 3 - 1 }];
        root.add(mesh); root.position.set(1500, 0, 400); root.rotation.set(0.2, -0.1, 0.3); root.scale.set(1.2, 0.8, 1.3);
        a.state.scene.add(root); a.state.models.push(root); root.updateWorldMatrix(true, true);
        const center = root.localToWorld(new a.THREE.Vector3(0, 0, cadFace ? 0 : 50));
        const normal = new a.THREE.Vector3(0, 0, 1).applyQuaternion(root.quaternion);
        a.state.camera.position.copy(center).addScaledVector(normal, 550);
        a.state.controls.target.copy(center); a.state.controls.update(); a.state.camera.updateMatrixWorld(true);
        const rect = a.state.renderer.domElement.getBoundingClientRect();
        const screen = (x, y) => {
            const p = root.localToWorld(new a.THREE.Vector3(x, y, cadFace ? 0 : 50)).project(a.state.camera);
            return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
        };
        return { face: screen(50, 0), otherTriangle: screen(-50, 0), edge: screen(0, -60) };
    }, kind);
    await expectCanvasTargets(page, [points.face, points.otherTriangle, points.edge]);
    await page.mouse.click(points.face.x, points.face.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(kind === 'cad' ? 5 : 4);
    await page.mouse.click(points.otherTriangle.x, points.otherTriangle.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(0);
    if (kind === 'sketch') {
        await page.mouse.click(points.face.x, points.face.y);
        await page.mouse.click(points.edge.x, points.edge.y);
        await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(3);
        await page.locator('#trajectory-generate').click();
        await expect(page.locator('#trajectory-apply'), await page.locator('#trajectory-status').textContent()).toBeEnabled();
    }
});

test('3D 모서리를 바로 클릭해 순서대로 선택하고 드래그와 숨은 모서리는 선택하지 않는다', async ({ page }, testInfo) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const points = await setupBox(page);
    await page.mouse.move(points.front.x, points.front.y);
    expect(await page.evaluate(() => window.__curveTest.state.scene.children
        .find(group => group.userData.curveTrajectoryPreview)?.children.some(child => child.userData.trajectoryHighlight === 'hover'))).toBe(true);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(0);
    await page.mouse.click(points.front.x, points.front.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    await page.mouse.click(points.side.x, points.side.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(2);
    const selected = await page.evaluate(() => {
        const a = window.__curveTest;
        return { camera: a.state.camera.position.toArray(), selectedModel: a.state.selectedModel?.uuid,
            markers: a.state.scene.children.find(group => group.userData.curveTrajectoryPreview).children.filter(child => child.isSprite).length };
    });
    selected.camera.forEach((value, index) => expect(value).toBeCloseTo(points.camera[index], 6));
    expect(selected.selectedModel).toBe(points.selectedModel);
    expect(selected.markers).toBe(2);
    await page.mouse.move(points.hidden.x, points.hidden.y);
    const hiddenHighlighted = await page.evaluate(points => {
        const a = window.__curveTest;
        return a.state.scene.children.find(group => group.userData.curveTrajectoryPreview).children.some(line => {
            if (!line.userData.trajectoryHighlight) return false;
            const start = new a.THREE.Vector3().fromBufferAttribute(line.geometry.getAttribute('instanceStart'), 0);
            const end = new a.THREE.Vector3().fromBufferAttribute(line.geometry.getAttribute('instanceEnd'), 0);
            return points.every(point => start.distanceTo(new a.THREE.Vector3(...point)) < 0.01 || end.distanceTo(new a.THREE.Vector3(...point)) < 0.01);
        });
    }, points.hiddenWorld);
    expect(hiddenHighlighted).toBe(false);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath('direct-3d-curve-selection.png') });
    await page.mouse.click(points.front.x, points.front.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    await page.mouse.move(points.front.x, points.front.y);
    await page.mouse.down(); await page.mouse.move(points.front.x + 50, points.front.y + 20, { steps: 5 }); await page.mouse.up();
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    const rotated = await page.evaluate(() => window.__curveTest.state.camera.position.toArray());
    expect(rotated).not.toEqual(selected.camera);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(points.front.x + 80, points.front.y + 40, { steps: 5 });
    await page.mouse.up({ button: 'right' });
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    const panned = await page.evaluate(() => window.__curveTest.state.controls.target.toArray());
    expect(panned).not.toEqual([1500, 0, 250]);
    const beforeZoom = await page.evaluate(() => window.__curveTest.state.camera.position.distanceTo(window.__curveTest.state.controls.target));
    await page.mouse.wheel(0, -120);
    await expect.poll(() => page.evaluate(() => window.__curveTest.state.camera.position.distanceTo(window.__curveTest.state.controls.target))).toBeLessThan(beforeZoom);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('#curve-trajectory-panel')).toBeHidden();
    expect(errors).toEqual([]);
});

for (const detached of [false, true]) test(`${detached ? '분리 창' : '페이지'} 고정 뷰도 해당 카메라의 곡선을 클릭해 선택한다`, async ({ page }) => {
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    const fixture = await setupBox(page, { fixedView: true });
    await page.evaluate(() => {
        const a = window.__curveTest;
        a.state.viewPresets[0] = null; a.openViewWindow(0);
        a.state.camera.position.set(-1000, -1000, 500);
        a.state.controls.target.set(0, 0, 0); a.state.controls.update();
    });
    let popup;
    if (detached) {
        const opened = page.waitForEvent('popup');
        await page.locator('#view-window-popout').click(); popup = await opened;
        popup.on('pageerror', error => errors.push(error.message));
    }
    const viewport = popup || page;
    await expect(viewport.locator('.view-window-canvas')).toBeVisible();
    const point = await page.evaluate(points => {
        const a = window.__curveTest, cell = a.state.viewWindow.cells.get(0);
        cell.camera.updateMatrixWorld(true);
        const p = new a.THREE.Vector3(...points[0]).lerp(new a.THREE.Vector3(...points.at(-1)), 0.5).project(cell.camera);
        const rect = cell.canvas.getBoundingClientRect();
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    }, fixture.frontWorld);
    await viewport.mouse.click(point.x, point.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(1);
    const facePoint = await page.evaluate(() => {
        const a = window.__curveTest, cell = a.state.viewWindow.cells.get(0);
        const p = new a.THREE.Vector3(1500, 0, 300).project(cell.camera), rect = cell.canvas.getBoundingClientRect();
        return { x: rect.left + (p.x + 1) * rect.width / 2, y: rect.top + (1 - p.y) * rect.height / 2 };
    });
    await viewport.mouse.click(facePoint.x, facePoint.y);
    await expect(page.locator('#trajectory-curves [data-selected-curve]')).toHaveCount(4);
    await viewport.keyboard.press('Escape');
    await expect(page.locator('#curve-trajectory-panel')).toBeHidden();
    if (popup) await popup.close();
    expect(errors).toEqual([]);
});

test('곡선에서 만든 위치값은 이동 명령을 추가하지 않고 P.pts 목록에 저장한다', async ({ page }) => {
    await setup(page);
    await clickFixtureCurve(page);
    await page.locator('#trajectory-generate').click();
    await page.click('#trajectory-check');
    await expect(page.locator('#trajectory-status')).toContainText('검출되지 않았습니다.');
    await page.evaluate(() => { window.__curveTest.state.activeProgramRobot.userData.collisionEnabled = false; });
    await page.click('#trajectory-check');
    await expect(page.locator('#trajectory-status')).toContainText('충돌 검사 대상');
    await page.evaluate(() => { window.__curveTest.state.activeProgramRobot.userData.collisionEnabled = true; });
    await page.locator('#trajectory-apply').click();
    await expect(page.locator('#curve-trajectory-panel')).toBeHidden({ timeout: 65000 });
    const program = await page.evaluate(() => window.__curveTest.ensureMotionProgram(window.__curveTest.state.activeProgramRobot));
    expect(program.steps).toHaveLength(1);
    expect(program.positions).toHaveLength(7);
    await expect(page.locator('#position-points-panel')).toBeVisible();
    await expect(page.locator('[data-pts-row]')).toHaveCount(8);
});

for (const model of ['IR-S7-60Z20', 'IR-R10H-120']) {
    test(`${model}: 위치 미리보기와 P.pts 저장·내보내기·실행 취소는 이동 명령과 로봇 자세를 보존한다`, async ({ page }, testInfo) => {
        test.setTimeout(90000);
        const errors = []; page.on('pageerror', error => errors.push(error.message));
        const before = await setup(page, model);
        await expect(page.locator('#curve-trajectory-panel')).not.toContainText('legacy.');
        await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
        await expect(page.locator('#trajectory-generate')).toHaveText('Preview positions');
        await expect(page.locator('#trajectory-move-guide')).toContainText('Click a row');
        await expect(page.locator('[data-pts-trajectory]')).toHaveText('Auto trajectory');
        await expect(page.locator('#curve-trajectory-panel')).not.toContainText('legacy.');
        await page.evaluate(() => window.InoRobotI18n.setLocale('ko'));
        await expect(page.locator('#curve-trajectory-panel details')).not.toHaveAttribute('open');
        await expect(page.locator('#trajectory-first')).toHaveValue('3');
        await fillNumber(page, '#trajectory-first', '100');
        await clickFixtureCurve(page);
        await page.click('#trajectory-generate');
        await expect(page.locator('#trajectory-apply'), await page.locator('#trajectory-status').textContent()).toBeEnabled();
        await expect(page.locator('#trajectory-values tr')).toHaveCount(6);
        await expect(page.locator('#trajectory-status')).toContainText('P[100] ~ P[105]');
        await page.locator('#trajectory-preview').scrollIntoViewIfNeeded();
        await page.locator('#curve-trajectory-panel').screenshot({ path: testInfo.outputPath('trajectory-panel.png') });
        await page.click('#trajectory-apply');
        await expect(page.locator('#curve-trajectory-panel'), await page.locator('#trajectory-status').textContent()).toBeHidden({ timeout: 65000 });
        const after = await page.evaluate(() => {
            const a = window.__curveTest, robot = a.state.activeProgramRobot;
            return { steps: a.ensureMotionProgram(robot).steps, positions: a.ensureMotionProgram(robot).positions, angles: robot.userData.joints.map(j => j.angle),
                saved: JSON.parse(JSON.stringify(a.serializeMotionProject())).robots[0].positions,
                records: a.getPositionPointRecords(), code: a.ensureMotionProgram(robot).positions.slice(1).map(point => a.formatPositionPointRecord(robot, point)),
                history: a.state.undoStack.at(-1)?.label };
        });
        expect(after.steps).toHaveLength(1);
        expect(after.steps[0].id).toBe(before.prior);
        expect(after.positions).toHaveLength(7);
        expect(after.positions[0].pointIndex).toBe(2);
        expect(after.positions.slice(1).map(s => s.pointIndex)).toEqual([100,101,102,103,104,105]);
        expect(after.code.every((line, index) => line.includes(`P[${100 + index}]`) && line.includes(`Curve_${100 + index}`))).toBe(true);
        const first = after.records.find(record => record.index === 100);
        first.values.slice(0, 3).forEach((value, index) => expect(value).toBeCloseTo(before.first[index], 5));
        expect(after.angles).toEqual(before.initial);
        expect(after.saved.map(s => s.id)).toEqual(after.positions.map(s => s.id));
        expect(after.history).toBe('자동 궤적 생성');
        await page.evaluate(() => { window.showSaveFilePicker = undefined; });
        const downloaded = page.waitForEvent('download');
        await page.locator('[data-pts-export]').click();
        const download = await downloaded;
        expect(download.suggestedFilename()).toBe('P.pts');
        const file = await readFile(await download.path(), 'utf8');
        expect(file).toContain('P[100]'); expect(file).toContain('Curve_105');
        expect(file).not.toContain('MOVL');
        expect(errors).toEqual([]);
        await page.evaluate(() => window.__curveTest.undoLastAction());
        expect(await page.evaluate(() => window.__curveTest.ensureMotionProgram(window.__curveTest.state.activeProgramRobot).steps.map(s => s.id))).toEqual([before.prior]);
        expect(await page.evaluate(() => window.__curveTest.ensureMotionProgram(window.__curveTest.state.activeProgramRobot).positions.map(s => s.pointIndex))).toEqual([2]);
    });
}

test('저장 전 전체 궤적을 행과 화살표로 즉시 이동해도 미리보기 자세와 원본을 보존한다', async ({ page }, testInfo) => {
    test.setTimeout(90000);
    await setup(page, 'IR-R10H-120');
    await clickFixtureCurve(page);
    await fillNumber(page, '#trajectory-step', '3');
    await page.locator('#curve-trajectory-panel summary').click();
    await fillNumber(page, '#trajectory-rz', '10');
    await page.click('#trajectory-generate');
    const rows = page.locator('#trajectory-values tr');
    await expect(rows).toHaveCount(16);
    const initial = await page.evaluate(() => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        a.state.programSpeedOverride = 1;
        const route = a.curveTrajectoryApp.generate();
        const rows = document.querySelector('#trajectory-values');
        rows.addEventListener('click', () => {
            const session = a.getMotionSession(robot);
            rows.lastElementChild.click();
            a.moveCheck = [session.steps[0].motion, session.steps[0].speed, session.fixedSpeedOverride,
                session === a.getMotionSession(robot), document.querySelector('#trajectory-apply').disabled];
        }, { once: true });
        return { records: route.records, saved: a.getPositionPointRecords(), steps: a.ensureMotionProgram(robot).steps };
    });
    const move = async (index, key) => {
        const row = rows.nth(index);
        if (key) await page.keyboard.press(key);
        else await row.locator('td').nth(1).click();
        await expect(row).toHaveAttribute('aria-selected', 'true');
        await expect(page.locator('#trajectory-apply')).toBeEnabled();
        const actual = await page.evaluate(() => {
            const a = window.__curveTest, robot = a.state.activeProgramRobot;
            const current = a.captureRobotMotionStep(robot);
            return { tcp: current.tcp, steps: a.ensureMotionProgram(robot).steps, saved: a.getPositionPointRecords(),
                speed: a.state.programSpeedOverride, moving: Boolean(a.getMotionSession(robot)) };
        });
        expect(actual.moving).toBe(false);
        expect(actual.speed).toBe(1);
        expect(actual.saved).toEqual(initial.saved);
        expect(actual.steps).toEqual(initial.steps);
        actual.tcp.position.forEach((v,i) => expect(v).toBeCloseTo(initial.records[index].values[i], 2));
    };
    await move(12);
    expect(await page.evaluate(() => window.__curveTest.moveCheck)).toEqual(['MOVJ', 100, 100, true, true]);
    await move(13, 'ArrowDown');
    await move(12, 'ArrowUp');
    await page.locator('#curve-trajectory-panel').screenshot({ path: testInfo.outputPath('preview-move.png') });
    await page.click('#trajectory-apply');
    await expect(page.locator('#curve-trajectory-panel')).toBeHidden();
    const after = await page.evaluate(() => window.__curveTest.getPositionPointRecords());
    for (const expected of initial.records) {
        const saved = after.find(p => p.index === expected.index);
        expect(saved.values).toEqual(expected.values);
        expect(saved.armParameters).toEqual(expected.armParameters);
    }
});

test('위치 생성은 도달 범위 밖의 좌표도 저장하며 중복 번호를 덮어쓰지 않는다', async ({ page }) => {
    test.setTimeout(90000);
    const before = await setup(page);
    await clickFixtureCurve(page);
    await fillNumber(page, '#trajectory-first', '1');
    await page.locator('#trajectory-generate').click();
    await expect(page.locator('#trajectory-status')).toContainText('이미 사용 중인');
    await expect(page.locator('#trajectory-apply')).toBeDisabled();
    await fillNumber(page, '#trajectory-first', '9999');
    await page.locator('#trajectory-generate').click();
    await expect(page.locator('#trajectory-apply')).toBeDisabled();
    await fillNumber(page, '#trajectory-first', '100');
    await page.locator('#curve-trajectory-panel summary').click();
    await expect(page.locator('#curve-trajectory-panel details')).toHaveAttribute('open');
    await fillNumber(page, '#trajectory-x', '10000');
    await page.click('#trajectory-generate');
    await page.locator('#trajectory-values tr').first().click();
    await expect(page.locator('#trajectory-move-status')).toContainText('모션 경로 검증에 실패했습니다.');
    await expect(page.locator('#trajectory-values tr[aria-selected=true]')).toHaveCount(0);
    await page.click('#trajectory-apply');
    await expect(page.locator('#position-points-panel')).toBeVisible();
    const result = await page.evaluate(async () => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        return { records: a.getPositionPointRecords(), steps: a.ensureMotionProgram(robot).steps, angles: robot.userData.joints.map(j => j.angle) };
    });
    expect(result.records.find(record => record.index === 100).values[0]).toBeCloseTo(before.first[0] + 10000, 5);
    expect(result.steps.map(s => s.id)).toEqual([before.prior]);
    expect(result.angles).toEqual(before.initial);
});

test('CAD·스케치의 변환 좌표를 선택 Wobj 기준 위치값으로 변환한다', async ({ page }) => {
    test.setTimeout(90000);
    const before = await setup(page);
    const result = await page.evaluate(async () => {
        const a = window.__curveTest, robot = a.state.activeProgramRobot;
        const box = a.createPrimitiveShapeRoot('box', { x: 20, y: 30, z: 40 });
        box.position.set(1500, 800, 600); box.rotation.z = Math.PI / 2; box.scale.set(2, 1, 1);
        a.state.scene.add(box); a.state.models.push(box);
        const edges = a.collectCurveTrajectoryFeatures(box);
        const lengths = edges.map(c => new a.THREE.Vector3(...c.points[0]).distanceTo(new a.THREE.Vector3(...c.points.at(-1))));
        const sketch = a.state.models.find(m => m.userData.sketchProfiles);
        sketch.userData.sketchOriginOffset = [10, 20, 0]; sketch.rotation.z += Math.PI / 2;
        const expected = sketch.localToWorld(new a.THREE.Vector3(-10, -20, 0)).toArray();
        const actual = a.collectCurveTrajectoryFeatures(sketch)[0].points[0];
        const origin = a.getRobotControllerBaseFrame(robot).localToWorld(a.getCurrentTcpPoseBase(robot).position.clone());
        robot.userData.workObjects[1] = { ...robot.userData.workObjects[1], defined: true, position: [100,200,30], rotation: [0,0,45] };
        robot.userData.activeWorkObjectIndex = 1;
        const route = { robot, points: [origin.clone().add(new a.THREE.Vector3(-20, 20, 0)).toArray()], options: { rotation: [0,0,0], firstIndex: 100 } };
        const data = a.buildCurvePositionData(route);
        const restored = a.getRobotControllerBaseFrame(robot).localToWorld(a.motionStepTargetPose(data.positions[0], robot).position).toArray();
        return { lengths, expected, actual, restored, source: route.points[0], steps: a.ensureMotionProgram(robot).steps.map(s => s.id) };
    });
    expect(result.lengths).toHaveLength(12);
    expect(result.lengths.every(length => Math.abs(length - 40) < 1e-6 || Math.abs(length - 30) < 1e-6)).toBeTruthy();
    result.actual.forEach((value, i) => expect(value).toBeCloseTo(result.expected[i], 5));
    result.restored.forEach((value, index) => expect(value).toBeCloseTo(result.source[index], 5));
    expect(result.steps).toEqual([before.prior]);
});

test('P.pts에서 곡선 생성을 열고 OLP 위치 파일에 추가한 결과를 한 번에 되돌린다', async ({ page }) => {
    await setup(page);
    await page.evaluate(async () => {
        const a = window.__curveTest;
        a.curveTrajectoryApp.close();
        await a.handleOlpFolderImport([
            new File(['Start\nEnd'], 'main.pro'),
            new File(['P[7]=1,2,3,4,5,6;0,0,0,0;0,0,0,0,0,0;Name=Original;'], 'P.pts')
        ], { connectBus: false });
    });
    const original = await page.evaluate(() => window.__curveTest.getOlpProject().files.get('P.pts').text);
    await page.locator('[data-panel-toggle="position-points-panel"]').click();
    await expect(page.locator('[data-pts-trajectory]')).toHaveText('자동 궤적 생성');
    await page.locator('[data-pts-trajectory]').click();
    await expect(page.locator('#curve-trajectory-panel')).toBeVisible();
    await expect(page.locator('#position-points-panel')).toBeHidden();
    await expect(page.locator('#trajectory-first')).toHaveValue('8');
    await clickFixtureCurve(page);
    await page.locator('#trajectory-generate').click();
    await page.locator('#trajectory-values tr').last().click();
    await expect(page.locator('#trajectory-values tr').last()).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('#trajectory-apply')).toBeEnabled();
    expect(await page.evaluate(() => window.__curveTest.getOlpProject().files.get('P.pts').text)).toBe(original);
    await page.locator('#trajectory-apply').click();
    await expect(page.locator('[data-pts-row]')).toHaveCount(7);
    const saved = await page.evaluate(() => {
        const project = window.__curveTest.getOlpProject();
        return { positions: project.files.get('P.pts').text, program: project.files.get('main.pro').text };
    });
    expect(saved.positions).toContain(original.trim());
    expect(saved.positions).toContain('Curve_8');
    expect(saved.positions).toContain('P[13]');
    expect(saved.program.trim()).toBe('Start\nEnd');
    await page.evaluate(() => window.__curveTest.restorePositionPointHistory());
    expect(await page.evaluate(() => window.__curveTest.getOlpProject().files.get('P.pts').text)).toBe(original);
});
