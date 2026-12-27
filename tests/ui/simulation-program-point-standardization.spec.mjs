import { test, expect } from '@playwright/test';

async function setup(page) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace(/^init\(\);$/m, 'window.__programPointsReady = init();');
        await route.fulfill({ response, body: source + '\nwindow.__programPoints = { state, ensureMotionProgram, captureRobotMotionStep, renderMotionProgramPanel, setJointAngle, getPositionPointRecords, serializeMotionProgramFile, restoreMotionProgramFileData, serializeWorkspaceSnapshot, restoreWorkspaceSnapshot };' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__programPointsReady && window.__programPoints);
    await page.evaluate(() => window.__programPointsReady);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__programPoints.state.activeProgramRobot);
    await page.locator('[data-panel-toggle="program-panel"]').click();
    return errors;
}

const metadata = page => page.evaluate(() => {
    const a = window.__programPoints;
    return a.ensureMotionProgram(a.state.activeProgramRobot).steps.map(step => ({ index: step.pointIndex, label: step.label }));
});

test('프로그램 행의 빈 곳과 행 번호를 끌어 순서를 바꾸고 입력칸에서는 값만 편집한다', async ({ page }, info) => {
    test.setTimeout(60000);
    const errors = await setup(page);
    const rows = page.locator('#program-step-list [data-program-step-id]');
    for (let i = 0; i < 2; i++) {
        await page.locator('#program-add-step').click();
        await rows.nth(i).locator('[data-program-step-motion]').selectOption('JUMP');
    }
    const original = await metadata(page);
    const reversed = [...original].reverse();
    const first = rows.first(), last = rows.last();
    const end = await last.boundingBox();
    const below = { x: 12, y: end.height - 4 };
    await first.dragTo(last, {sourcePosition:{x:45,y:3}, targetPosition:below});
    expect(await metadata(page)).toEqual(reversed);
    await expect(rows.locator('.program-step-drag-handle')).toHaveCount(0);
    const number = first.locator('.program-step-line-number');
    expect((await number.boundingBox()).width).toBeLessThan(12);
    await number.dragTo(last, {targetPosition:below});
    expect(await metadata(page)).toEqual(original);
    await first.locator('[data-program-jump="mh"]').dragTo(last, {targetPosition:below});
    expect(await metadata(page)).toEqual(original);
    await first.locator('.program-jump-fields').dragTo(last, {sourcePosition:{x:1,y:5}, targetPosition:below});
    expect(await metadata(page)).toEqual(reversed);
    await page.locator('#btn-undo').click();
    expect(await metadata(page)).toEqual(original);
    await expect(rows.locator('.program-step-line-number')).toHaveText(['1','2']);
    await page.mouse.move(0, 0);
    await page.locator('#program-step-list').screenshot({path:info.outputPath('program-rows.png')});
    expect(errors).toEqual([]);
});

test('프로그램의 P 오른쪽에 고정 너비의 번호 입력칸을 표시하고 P를 눌러도 편집할 수 있다', async ({ page }, info) => {
    const errors = await setup(page);
    await page.locator('#program-add-step').click();
    const field = page.locator('.program-point-index').first();
    const input = field.locator('input');
    await expect(field).toHaveText('P');
    await expect(field).toHaveCSS('border-top-width', '0px');
    await expect(input).toHaveCSS('border-top-width', '1px');
    await expect(input).toHaveCSS('padding-left', '0px');
    await field.locator('span').first().click();
    await expect(input).toBeFocused();
    await input.fill('7');
    await input.press('Tab');
    await expect(input).toHaveValue('7');
    const width = await input.evaluate(el => el.offsetWidth);
    await input.click();
    await input.fill('9999');
    await input.press('Tab');
    await expect(input).toHaveValue('9999');
    expect(await input.evaluate(el => el.offsetWidth)).toBe(width);
    expect(await input.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect((await metadata(page))[0].index).toBe(9999);
    await page.mouse.move(0, 0);
    await page.locator('#program-panel').screenshot({path:info.outputPath('point-number.png')});
    expect(errors).toEqual([]);
});

test('속도 단위 다음에 전환 방식을 붙이고 패널 양쪽을 줄이면 라벨이 먼저 줄어든다', async ({ page }, info) => {
    test.setTimeout(60000);
    const errors = await setup(page);
    const panel = page.locator('#program-panel');
    const rows = panel.locator('.program-step-row');
    for (const motion of ['MOVJ', 'JUMP', 'MOVL']) {
        await panel.locator('#program-add-step').click();
        await rows.last().locator('[data-program-step-motion]').selectOption(motion);
    }
    const measure = () => rows.evaluateAll(items => items.map(row => {
        const rect = selector => row.querySelector(selector).getBoundingClientRect();
        const unit = document.createRange();
        unit.selectNodeContents(row.querySelector('.program-step-unit'));
        const zone = rect('.program-step-zone'), label = rect('.program-step-label');
        return {
            gap: zone.left - unit.getBoundingClientRect().right,
            controls: {
                point: rect('.program-point-index input').width,
                motion: rect('[data-program-step-motion]').width,
                speed: rect('.program-step-speed').width,
                zone: zone.width
            },
            row: row.clientWidth, label: label.width, offset: label.top - zone.top,
            overflow: row.parentElement.scrollWidth - row.parentElement.clientWidth
        };
    }));
    await page.mouse.move(0, 0);
    await panel.locator('#program-step-list').screenshot({ path: info.outputPath('program-labels.png') });
    const initial = await measure();
    const resize = async (side, amount) => {
        const box = await panel.boundingBox();
        const x = box.x + (side === 'right' ? box.width - 2 : 2), y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (side === 'right' ? -amount : amount), y, { steps: 4 });
        await page.mouse.up();
    };
    for (const side of ['right', 'left']) {
        await resize(side, 50);
        const current = await measure();
        for (const [i, item] of current.entries()) {
            expect(item.row).toBeLessThan(initial[i].row - (side === 'right' ? 20 : 55));
            expect(item.controls).toEqual(initial[i].controls);
            expect(item.overflow).toBeLessThanOrEqual(1);
            expect(Math.abs(item.offset)).toBeLessThan(1);
            expect(Math.abs((initial[i].label - item.label) - (initial[i].row - item.row))).toBeLessThanOrEqual(1);
        }
    }
    for (const item of initial) {
        expect(item.controls.zone).toBeLessThanOrEqual(56);
        expect(item.gap).toBeGreaterThan(0);
        expect(item.gap).toBeLessThanOrEqual(5);
    }
    await resize('right', 80);
    await page.mouse.move(0, 0);
    await panel.screenshot({ path: info.outputPath('program-labels-narrow.png') });
    for (const item of await measure()) {
        expect(item.overflow).toBeLessThanOrEqual(1);
        expect(Math.abs(item.offset)).toBeLessThan(1);
        expect(item.label).toBeGreaterThanOrEqual(32);
    }
    const label = rows.first().locator('.program-step-label');
    await label.fill('Work_Start_Position');
    await label.press('Tab');
    await resize('right', -150);
    await expect(label).toHaveValue('Work_Start_Position');
    expect((await measure())[0].label).toBeCloseTo(initial[0].label, 0);
    expect(errors).toEqual([]);
});

test('표준화 모드에서 추가한 프로그램 명령은 번호와 라벨을 자동 생성하고 저장·복원한다', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = await setup(page);
    const expected = [
        { index: 111, label: 'P1_Work' }, { index: 110, label: 'P1_Pre_work' },
        { index: 101, label: 'P1_Wait' }, { index: 100, label: 'P1_Safe' }, { index: 211, label: 'P2_Work' }
    ];
    for (let i = 0; i < expected.length; i++) {
        await page.evaluate(index => {
            const a = window.__programPoints, robot = a.state.activeProgramRobot;
            a.setJointAngle(robot.userData.joints[2], -40 - index, false);
            robot.updateMatrixWorld(true);
        }, i);
        await page.locator('#program-add-step').click();
        expect(await metadata(page)).toEqual(expected.slice(0, i + 1));
        await expect(page.locator('[data-program-step-label]').last()).toHaveValue(expected[i].label);
    }
    await expect(page.locator('#program-point-standardized')).toBeChecked();
    expect(await page.evaluate(() => {
        const a = window.__programPoints;
        return a.ensureMotionProgram(a.state.activeProgramRobot).steps.map(step => step.joints[2]);
    })).toEqual([-40, -41, -42, -43, -44]);
    await page.locator('#btn-undo').click();
    expect(await metadata(page)).toEqual(expected.slice(0, -1));
    await page.locator('#btn-redo').click();
    expect(await metadata(page)).toEqual(expected);
    await page.evaluate(async () => {
        const a = window.__programPoints;
        a.restoreMotionProgramFileData(JSON.parse(JSON.stringify(a.serializeMotionProgramFile())));
        await a.restoreWorkspaceSnapshot(JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot())));
    });
    expect(await metadata(page)).toEqual(expected);
    const points = await page.evaluate(() => window.__programPoints.getPositionPointRecords().map(point => ({ index: point.index, label: point.label })));
    expect(points).toEqual([...expected].sort((left, right) => left.index - right.index));
    await page.screenshot({ path: test.info().outputPath('program-standardized-labels.png') });
    expect(errors).toEqual([]);
});

test('P 번호 변경은 프로그램의 표준 라벨만 새 공정과 역할에 맞춘다', async ({ page }) => {
    test.setTimeout(60000);
    const errors = await setup(page);
    for (let i = 0; i < 4; i++) await page.locator('#program-add-step').click();
    const input = page.locator('[data-program-step-point-index]').last();
    const label = page.locator('[data-program-step-label]').last();
    const change = async index => {
        await input.click();
        await input.fill(String(index));
        await input.press('Tab');
        await expect(input).toHaveValue(String(index));
    };
    await expect(label).toHaveValue('P1_Safe');
    await change(500);
    await expect(label).toHaveValue('P5_Safe');
    await page.locator('#btn-undo').click();
    await expect(input).toHaveValue('100');
    await expect(label).toHaveValue('P1_Safe');
    await page.locator('#btn-redo').click();
    await expect(label).toHaveValue('P5_Safe');
    for (const [id, name] of [[501,'P5_Wait'],[510,'P5_Pre_work'],[9911,'P99_Work']]) {
        await change(id);
        await expect(label).toHaveValue(name);
    }
    await label.click();
    await label.fill('Custom_Pick');
    await label.press('Tab');
    await change(600);
    await expect(label).toHaveValue('Custom_Pick');
    await change(111);
    await expect(label).toHaveValue('P1_Work');
    expect(errors).toEqual([]);
});

test('P 번호 변경은 P.pts와 같은 위치를 쓰는 모든 프로그램 행의 표준 라벨을 갱신한다', async ({ page }) => {
    test.setTimeout(60000);
    const errors = await setup(page);
    await page.evaluate(() => {
        const a = window.__programPoints, robot = a.state.activeProgramRobot;
        const program = a.ensureMotionProgram(robot);
        const safe = () => a.captureRobotMotionStep(robot, {pointIndex:100, label:'P1_Safe'});
        program.positions.push(safe());
        program.steps.push(safe(),safe());
        a.renderMotionProgramPanel();
    });
    await page.locator('[data-panel-toggle="position-points-panel"]').click();
    await page.locator('[data-pts-edit-field="index"]').dblclick();
    const editor = page.locator('[data-pts-cell-editor]');
    await editor.fill('500');
    await editor.press('Enter');
    await expect(page.locator('[data-pts-edit-field="label"]')).toHaveText('P5_Safe');
    expect(await metadata(page)).toEqual(Array(2).fill({index:500,label:'P5_Safe'}));
    await page.locator('#btn-undo').click();
    expect(await metadata(page)).toEqual(Array(2).fill({index:100,label:'P1_Safe'}));
    expect(errors).toEqual([]);
});

test('프로그램 표준화는 P.pts 등록 번호를 건너뛰고 로봇마다 독립적으로 생성한다', async ({ page }) => {
    const errors = await setup(page);
    await page.locator('[data-panel-toggle="position-points-panel"]').click();
    await page.locator('[data-pts-new]').click();
    await page.locator('[data-panel-toggle="position-points-panel"]').click();
    await page.locator('#program-add-step').click();
    expect(await metadata(page)).toEqual([{ index: 110, label: 'P1_Pre_work' }]);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.locator('#btn-add-robot-model-choice').click();
    await page.waitForFunction(() => window.__programPoints.state.models.filter(model => model.userData.tcpFrame).length === 2);
    await page.locator('#program-add-step').click();
    expect(await metadata(page)).toEqual([{ index: 111, label: 'P1_Work' }]);
    expect(errors).toEqual([]);
});

test('일반 명령을 이동 명령으로 바꾸면 표준 라벨을 생성하고 기존 라벨은 보존한다', async ({ page }) => {
    const errors = await setup(page);
    await page.locator('#program-add-io-output').click();
    await page.locator('#program-add-delay').click();
    expect(await metadata(page)).toEqual([{}, {}]);
    await page.locator('[data-program-step-motion]').first().selectOption('MOVL');
    await page.locator('[data-program-step-motion]').nth(1).selectOption('MOVJ');
    expect(await metadata(page)).toEqual([{ index: 111, label: 'P1_Work' }, { index: 110, label: 'P1_Pre_work' }]);
    await page.locator('[data-program-step-label]').first().fill('Custom_Pick');
    await page.locator('[data-program-step-label]').first().press('Tab');
    await page.locator('[data-program-step-motion]').first().selectOption('MOVJ');
    await page.locator('#program-point-standardized').uncheck();
    await page.locator('#program-add-step').click();
    expect(await metadata(page)).toEqual([{ index: 111, label: 'Custom_Pick' }, { index: 110, label: 'P1_Pre_work' }, { index: 0, label: '' }]);
    await page.locator('#program-point-standardized').check();
    await page.locator('#program-add-step').click();
    expect((await metadata(page)).at(-1)).toEqual({ index: 101, label: 'P1_Wait' });
    expect(errors).toEqual([]);
});

test('프로그램 표준화 해제는 기존 번호 규칙을 유지하고 새로 열어도 설정을 기억한다', async ({ page }) => {
    const errors = await setup(page);
    await page.locator('#program-point-standardized').uncheck();
    await page.locator('#program-add-step').click();
    await page.evaluate(() => {
        const a = window.__programPoints, robot = a.state.activeProgramRobot;
        a.ensureMotionProgram(robot).positions.push(a.captureRobotMotionStep(robot, { pointIndex: 2, label: 'Reserved' }));
        a.renderMotionProgramPanel();
    });
    await page.locator('#program-add-step').click();
    expect(await metadata(page)).toEqual([{ index: 0, label: '' }, { index: 1, label: '' }]);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__programPointsReady && window.__programPoints);
    await page.waitForFunction(() => window.__programPoints.state.workspaceRecovery.ready
        || document.querySelector('#workspace-recovery-dialog')?.open);
    if (await page.locator('#workspace-recovery-dialog').isVisible()) {
        await page.getByRole('button', { name: '새 작업 시작', exact: true }).click();
    }
    await page.evaluate(() => window.__programPointsReady);
    await expect(page.locator('#program-point-standardized')).not.toBeChecked();
    await expect(page.locator('[data-pts-standardized]')).toBeChecked();
    expect(errors).toEqual([]);
});

test('프로그램 패널을 별도 창으로 열어도 표준화 모드와 자동 라벨이 동작한다', async ({ page }) => {
    const errors = await setup(page);
    const popupPromise = page.waitForEvent('popup');
    await page.locator('[data-panel-action="popout"][data-panel-id="program-panel"]').click();
    const popup = await popupPromise;
    await expect(popup.locator('#program-point-standardized')).toBeChecked();
    await popup.locator('#program-add-step').click();
    await expect(popup.locator('[data-program-step-label]')).toHaveValue('P1_Work');
    await popup.locator('#program-point-standardized').uncheck();
    await popup.locator('#program-add-step').click();
    expect(await metadata(page)).toEqual([{ index: 111, label: 'P1_Work' }, { index: 0, label: '' }]);
    const rows = popup.locator('#program-step-list [data-program-step-id]');
    await expect(rows.last()).toHaveCSS('cursor', 'grab');
    await rows.last().dragTo(rows.first(), { sourcePosition: {x:40,y:3}, targetPosition: {x:40,y:10} });
    expect(await metadata(page)).toEqual([{ index: 0, label: '' }, { index: 111, label: 'P1_Work' }]);
    await popup.close();
    expect(errors).toEqual([]);
});
