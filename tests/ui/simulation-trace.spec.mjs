import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { parseTraceCsv } from '../../2_3DSimulation/trace-core.mjs';

async function openTrace(page, { onBridge } = {}) {
    test.setTimeout(90000);
    const errors = [], sockets = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http://127.0.0.1:5055/api/health', route => route.fulfill({ json: onBridge
        ? { service: 'InoRobotVirtualControllerBridge', pairingToken: 'trace-spec-pairing' } : {} }));
    await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:(5000|5055)\/ws/, socket => {
        sockets.push(socket.url());
        onBridge?.(socket);
    });
    await page.goto('/2_3DSimulation/');
    await page.locator('#model-select').selectOption('robot:IR-S4-40Z15');
    await expect(page.locator('#program-work-origin-robot')).toBeVisible({ timeout: 25000 });
    await page.locator('[data-panel-toggle="virtual-controller-panel"]').click();
    await expect(page.locator('#virtual-controller-source')).toHaveCount(0);
    const [chart] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('#virtual-controller-panel [data-panel-toggle="trace-panel"]').click()
    ]);
    chart.on('pageerror', e => errors.push(e.message));
    await chart.setViewportSize({ width: 1180, height: 760 });
    await expect(chart.locator('#trace-panel')).toBeVisible();
    return { chart, errors, sockets };
}

async function saveTrace(chart) {
    const [download] = await Promise.all([chart.waitForEvent('download', { timeout: 10000 }), chart.locator('#trace-save').click()]);
    return parseTraceCsv(await readFile(await download.path(), 'utf8'));
}

test('시뮬레이션 Trace에서 수집 재개 시 앞 기록과 선택 구간이 남고 통신 연결은 만들지 않는다', async ({ page }) => {
    const { chart, errors, sockets } = await openTrace(page);
    await expect(chart.locator('#trace-follow')).toHaveAttribute('aria-pressed', 'true', { timeout: 3000 });
    await chart.locator('#trace-start').click();
    await expect.poll(() => chart.locator('#trace-point-count').evaluate(el => parseInt(el.dataset.count))).toBeGreaterThan(10);
    await chart.locator('#trace-mode-measure').click();
    await expect(chart.locator('#trace-measure-panel')).toBeVisible();
    await chart.locator('#trace-stop').click();
    const before = await saveTrace(chart);
    const delta = await chart.locator('#trace-delta-time').innerText();
    await chart.locator('#trace-start').click();
    await expect.poll(() => chart.locator('#trace-point-count').evaluate(el => parseInt(el.dataset.count))).toBeGreaterThan(before.points.length + 5);
    await chart.locator('#trace-stop').click();
    const after = await saveTrace(chart);
    expect(after.points.slice(0, before.points.length)).toEqual(before.points);
    const resumed = after.points[before.points.length];
    expect(resumed.break_before).toBe(1);
    expect(resumed.time - before.points.at(-1).time).toBeCloseTo(.004, 5);
    await expect(chart.locator('#trace-delta-time')).toHaveText(delta);
    await chart.locator('#trace-reset').click();
    await expect(chart.locator('#trace-save')).toBeDisabled();
    await expect(chart.locator('#trace-follow')).toHaveAttribute('aria-pressed', 'true');
    expect(sockets).toEqual([]);
    expect(errors).toEqual([]);
});

async function openCsv(page, chart, csv, name = 'InoTrace.csv') {
    const [viewer] = await Promise.all([
        page.context().waitForEvent('page'),
        chart.locator('#trace-file-input').setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(csv) })
    ]);
    await expect(viewer.locator('#trace-file-name')).toHaveText(name);
    await viewer.setViewportSize({ width: 1180, height: 760 });
    return viewer;
}

test('InoTrace CSV의 구간 측정·범례·개별 축척·내보내기는 원본과 실시간 수집을 보존한다', async ({ page }) => {
    const { chart, errors, sockets } = await openTrace(page);
    await chart.locator('#trace-start').click();
    const csv = ['time,tcp_speed,pos_x,di_0,external_pos_e1 [mm],break_before',
        ...Array.from({ length: 121 }, (_, i) =>
            [i / 10, i === 65 ? 120 : 10, i === 75 ? '' : i, i % 34 < 17 ? 1 : 0, i / 5, i === 30 ? 1 : ''].join(','))
    ].join('\n');
    const viewer = await openCsv(page, chart, csv);
    viewer.on('pageerror', e => errors.push(e.message));
    await expect(viewer.locator('#trace-follow')).toBeHidden();
    await expect(viewer.locator('#trace-fit')).toHaveAttribute('aria-pressed', 'true');
    await expect(viewer.locator('.trace-footer')).toBeInViewport({ ratio: .99 });
    await expect(viewer.locator('#trace-legend button')).toHaveCount(4);
    await expect(viewer.locator('#trace-start')).toBeHidden();
    await expect(viewer.locator('#trace-channel-list [data-channel="external_pos_e1"]')).toContainText('mm');
    const canvas = viewer.locator('#trace-canvas');
    const box = await canvas.boundingBox();
    const timeX = seconds => box.x + 64 + (box.width - 82) * seconds / 12;
    await viewer.mouse.move(timeX(2.7), box.y + 100);
    await expect(viewer.locator('#trace-cursor-readout')).toContainText('2.700 s');
    await viewer.mouse.move(timeX(2.95), box.y + 100);
    await expect(viewer.locator('#trace-cursor-readout')).toBeHidden();
    await viewer.locator('#trace-mode-scale').click();
    await viewer.locator('#trace-mode-measure').click();
    await expect(viewer.locator('#trace-delta-time')).toHaveText('4.000 s');
    const speed = viewer.locator('.trace-measure-channel').first();
    await expect(speed.locator('b')).toHaveText(['10.00 mm/s', '10.00 mm/s', '10.00 mm/s', '120.00 mm/s']);
    await expect(viewer.locator('.trace-measure-channel').nth(2)).toContainText('OFF');
    await viewer.locator('#trace-legend button').nth(1).click();
    await expect(viewer.locator('[data-channel="pos_x"]')).toHaveClass(/focused/);
    await viewer.locator('#trace-mode-move').click();
    await viewer.mouse.move(box.x + box.width * .25, box.y + box.height * .33);
    await viewer.mouse.down();
    await viewer.mouse.move(box.x + box.width * .25, box.y + box.height * .36, { steps: 3 });
    await viewer.mouse.up();
    await viewer.locator('#trace-mode-pan').click();
    await viewer.mouse.move(timeX(4), box.y + 12);
    await viewer.mouse.down();
    await viewer.mouse.move(timeX(2), box.y + 12, { steps: 4 });
    await viewer.mouse.up();
    await expect(viewer.locator('#trace-delta-time')).toHaveText('6.000 s');
    await viewer.locator('#trace-toggle-dots').click();
    await expect(viewer.locator('#trace-toggle-dots')).toHaveAttribute('aria-pressed', 'true');
    const exported = await saveTrace(viewer);
    expect(exported).toEqual(parseTraceCsv(csv));
    await viewer.locator('#trace-close-measure').click();
    await viewer.locator('#trace-mode-zoom').click();
    await viewer.mouse.move(box.x + 90, box.y + 85);
    await viewer.mouse.down();
    await viewer.mouse.move(box.x + box.width / 2, box.y + 85, { steps: 4 });
    await viewer.mouse.up();
    await expect(viewer.locator('#trace-fit')).toHaveAttribute('aria-pressed', 'false');
    await viewer.locator('#trace-mode-measure').click();
    await expect.poll(() => viewer.locator('#trace-delta-time').evaluate(el => parseFloat(el.textContent))).toBeLessThan(3);
    await viewer.locator('#trace-close-measure').click();
    await canvas.click({ button: 'right' });
    await expect(viewer.locator('#trace-fit')).toHaveAttribute('aria-pressed', 'true');
    await expect(chart.locator('#trace-stop')).toBeEnabled();
    await viewer.setViewportSize({ width: 320, height: 540 });
    await viewer.locator('#trace-mode-measure').click();
    const measure = viewer.locator('#trace-measure-panel');
    await expect(measure).toBeInViewport({ ratio: .99 });
    expect((await measure.boundingBox()).y).toBeGreaterThanOrEqual((await canvas.boundingBox()).y + (await canvas.boundingBox()).height - 1);
    await viewer.setViewportSize({ width: 1180, height: 760 });
    await expect(canvas.locator('..').locator('#trace-measure-panel')).toBeVisible();
    await viewer.keyboard.press('Escape');
    await expect(measure).toBeHidden();
    await viewer.close();
    await chart.locator('#trace-stop').click();
    await expect(chart.locator('#trace-save')).toBeEnabled();
    const invalid = { name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('bad,columns\n1,2') };
    await chart.locator('#trace-file-input').setInputFiles(invalid);
    await expect(chart.locator('#trace-footer-source')).toHaveClass(/error/);
    await expect(chart.locator('#trace-save')).toBeEnabled();
    expect(errors).toEqual([]);
    expect(sockets).toEqual([]);
});

test('Trace의 그룹·채널·단위·구분선과 다국어 도구는 창 크기가 변해도 동작한다', async ({ page }) => {
    const { chart, errors } = await openTrace(page);
    const list = chart.locator('#trace-channel-list');
    await chart.locator('#trace-reset-channels').click();
    await expect(chart.locator('#trace-legend button')).toHaveCount(0);
    const firstGroup = list.locator('.trace-group-row').first();
    await firstGroup.locator('button').click();
    await expect(list.locator('[data-channel="tcp_speed"]')).toHaveCount(0);
    await firstGroup.locator('button').click();
    await firstGroup.locator('input').check();
    await expect(chart.locator('#trace-legend button')).toHaveCount(1);
    const e1 = list.locator('[data-channel="external_speed_e1"]');
    await expect(e1).toContainText('deg/s');
    await e1.locator('.trace-unit-switch').click();
    await expect(e1).toContainText('mm/s');
    await expect(list.locator('[data-channel="external_pos_e1"]')).toContainText('deg');
    await e1.locator('input').check();
    const splitter = chart.locator('#trace-splitter');
    const width = await chart.locator('#trace-channels').evaluate(el => el.offsetWidth);
    await splitter.press('ArrowRight');
    await expect.poll(() => chart.locator('#trace-channels').evaluate(el => el.offsetWidth)).toBeGreaterThan(width);
    const languages = { en: 'Last 5 s', 'zh-CN': '最近 5 秒', vi: '5 giây gần nhất', tr: 'Son 5 sn', ru: 'Последние 5 с', ko: '최근 5초' };
    for (const [locale, label] of Object.entries(languages)) {
        await chart.locator('#trace-language').selectOption(locale);
        await expect(chart.locator('#trace-follow')).toHaveText(label);
        await expect(chart.locator('#trace-legend button')).toHaveCount(2);
        if (locale !== 'ko') await expect(chart.locator('.trace-panel-content')).not.toContainText(/[가-힣]/);
        for (const [width, height] of [[1180, 760], [800, 480], [320, 540]]) {
            await chart.setViewportSize({ width, height });
            if (width > 320) await expect.soft(chart.locator('.trace-footer')).toBeInViewport({ ratio: .99, timeout: 400 });
            const issues = await chart.evaluate(async () => {
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                return [...document.querySelectorAll('.trace-panel-content, .trace-toolbar, .trace-chart-header, #trace-channel-list, #trace-legend, button, select')]
                    .filter(node => node.getClientRects().length && node.scrollWidth > node.clientWidth + 1)
                    .map(node => [node.id || node.className, node.clientWidth, node.scrollWidth]);
            });
            expect.soft(issues, locale + ' ' + width).toEqual([]);
        }
    }
    await chart.locator('#trace-toggle-channels').click();
    await expect(list).toBeHidden();
    await chart.locator('#trace-toggle-log').click();
    await expect(chart.locator('#trace-log-panel')).toBeVisible();
    await chart.locator('#trace-clear-log').click();
    await expect(chart.locator('#trace-log-body')).toBeEmpty();
    expect(errors).toEqual([]);
});

for (const kind of ['virtual', 'real']) {
    test('Trace가 ' + kind + ' 브리지의 시간과 입출력을 읽고 연결을 공유한다', async ({ page }) => {
        const commands = [];
        const { chart, errors, sockets } = await openTrace(page, {
            onBridge(socket) {
                const reply = message => socket.send(JSON.stringify(message));
                let timer;
                const clear = () => clearInterval(timer);
                socket.onClose(clear);
                socket.onMessage(raw => {
                    const command = JSON.parse(raw);
                    commands.push(command.type);
                    if (command.type === 'connect') reply({ type: 'connectResult', success: true });
                    if (command.type === 'stopStream') clear();
                    if (command.type === 'startStream') {
                        const emit = () => reply({ type: 'robotState', data: {
                            sequence: 7, timestamp: 123456, joints: [0, 0, 0, 0, 0, 0], tcp: [355.4, 97.8, -22.2, 12, -3, 40],
                            outputs: { 0: 0 }, inputs: kind === 'real' ? { 0: 1 } : {}
                        } });
                        clear();
                        emit();
                        timer = setInterval(emit, 100);
                        timer.unref();
                    }
                    if (command.type === 'readStandardInputs') reply({ type: 'standardInputResult', success: true,
                        requestId: command.requestId, address: command.address, inputs: Array(65).fill(1) });
                });
            }
        });
        await page.locator('#virtual-controller-kind').selectOption(kind);
        if (kind === 'real') await page.locator('#virtual-controller-ip').fill('192.0.2.1');
        await page.locator('#virtual-controller-connect').click();
        await expect.poll(() => commands).toContain('startStream');
        if (kind === 'virtual') await expect.poll(() => commands).toContain('readStandardInputs');
        await expect(chart.locator('#trace-source')).toContainText('Bridge');
        const channel = id => chart.locator('#trace-channel-list [data-channel="' + id + '"] input');
        await expect(channel('err_status')).toHaveCount(0);
        await expect(channel('controller_time')).toBeAttached();
        await channel('controller_time').check();
        await channel('sequence').check();
        await channel('pos_a').check();
        await chart.locator('#trace-start').click();
        await expect.poll(() => chart.locator('#trace-point-count').evaluate(el => +el.dataset.count)).toBeGreaterThan(5);
        await chart.locator('#trace-stop').click();
        const { points } = await saveTrace(chart);
        expect(points.some(p => p.values.di_0 === 1)).toBe(true);
        // Controller and simulator may use different Tool/Wobj offsets.
        expect(points[0].values).toMatchObject({
            do_0: 0, controller_time: 123.456, sequence: 7,
            pos_x: 355.4, pos_y: 97.8, pos_z: -22.2, pos_a: 12
        });
        await chart.locator('#trace-toggle-log').click();
        await expect(chart.locator('#trace-log-body')).toContainText('Bridge · ' + (kind === 'real' ? '192.0.2.1' : '127.0.0.1'));
        await expect(chart.locator('#trace-log-body')).not.toContainText('trace-spec-pairing');
        if (kind === 'virtual') await chart.close();
        else await chart.locator('#trace-start').click();
        expect(sockets).toEqual(['ws://127.0.0.1:5055/ws']);
        expect(commands).not.toContain('stopStream');
        expect(commands.some(type => /trace/i.test(type))).toBe(false);
        await page.locator('#virtual-controller-connect').click();
        await expect.poll(() => commands).toContain('stopStream');
        if (kind === 'real') {
            await expect(chart.locator('#trace-stop')).toBeDisabled();
            await expect(chart.locator('#trace-source')).not.toContainText('Bridge');
            const saved = await saveTrace(chart);
            expect(saved.points.slice(0, points.length)).toEqual(points);
            expect(saved.points.at(-1).values).toMatchObject({ controller_time: 123.456, sequence: 7 });
        }
        expect(errors).toEqual([]);
    });
}

test('Trace에서 로봇 추가·선택과 분리 창 다시 열기는 기존 기록을 유지한다', async ({ page }) => {
    const { chart, sockets, errors } = await openTrace(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.locator('#btn-add-robot-model-choice').click();
    const robots = chart.locator('#trace-robot-list input');
    await expect(robots).toHaveCount(2, { timeout: 25000 });
    await chart.locator('#trace-start').click();
    await expect.poll(() => chart.locator('#trace-point-count').evaluate(el => +el.dataset.count)).toBeGreaterThan(5);
    await chart.locator('#trace-stop').click();
    const trace = await saveTrace(chart);
    const tcp = trace.headers.filter(key => key.endsWith('::pos_x'));
    expect(tcp).toHaveLength(2);
    expect(trace.points[0].values[tcp[0]]).not.toEqual(trace.points[0].values[tcp[1]]);
    await chart.locator('#trace-source').click();
    await robots.last().uncheck();
    await expect(chart.locator('#trace-channel-list [data-channel="pos_x"]')).toHaveCount(1);
    await chart.keyboard.press('Escape');
    await expect(chart.locator('#trace-robot-list')).toBeHidden();
    await chart.close();
    const [reopened] = await Promise.all([page.waitForEvent('popup'),
        page.locator('#virtual-controller-panel [data-panel-toggle="trace-panel"]').click()]);
    await expect(reopened.locator('#trace-save')).toBeEnabled();
    await expect.poll(() => reopened.locator('#trace-canvas').evaluate(canvas => {
        const ctx = canvas.getContext('2d');
        return !ctx.isContextLost() && ctx.getImageData(2, 2, 1, 1).data[3] === 255;
    })).toBe(true);
    const single = await saveTrace(reopened);
    expect(single.points.map(p => p.values.pos_x)).toEqual(trace.points.map(p => p.values[tcp[0]]));
    await reopened.locator('#trace-start').click();
    await expect.poll(() => reopened.locator('#trace-point-count').evaluate(el => +el.dataset.count)).toBeGreaterThan(trace.points.length + 5);
    await reopened.close({ runBeforeUnload: true });
    await page.waitForFunction(() => document.getElementById('trace-panel')?.classList.contains('panel-user-hidden'));
    const [restored] = await Promise.all([page.waitForEvent('popup'),
        page.locator('#virtual-controller-panel [data-panel-toggle="trace-panel"]').click()]);
    await expect(restored.locator('#trace-stop')).toBeDisabled();
    expect((await saveTrace(restored)).points.length).toBeGreaterThan(trace.points.length + 5);
    expect(errors).toEqual([]);
    expect(sockets).toEqual([]);
});

test('Trace 수집 중 정지 장면은 다시 그리지 않고 화면 변경 시에만 렌더링한다', async ({ page }, testInfo) => {
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()) + '\nwindow.__traceRender = { state, requestRender };' });
    });
    const { chart, errors } = await openTrace(page);
    await chart.locator('#trace-start').click();
    const stats = await page.evaluate(async () => {
        const { state, requestRender } = window.__traceRender;
        const points = state.panelWindows.get('trace-panel').panel.querySelector('#trace-point-count');
        const wait = async n => { for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame); };
        await wait(6);
        const before = state.renderer.info.render.frame;
        const start = performance.now();
        const count = Number(points.dataset.count);
        await wait(12);
        const elapsed = performance.now() - start;
        const repeated = state.renderer.info.render.frame - before;
        const recorded = Number(points.dataset.count) - count;
        requestRender();
        await wait(3);
        return { repeated, recorded, elapsed, onRequest: state.renderer.info.render.frame - before - repeated };
    });
    await testInfo.attach('trace-render.json', { body: JSON.stringify(stats), contentType: 'application/json' });
    await chart.locator('#trace-stop').click();
    expect(stats.recorded, JSON.stringify(stats)).toBeGreaterThan(0);
    expect(stats.repeated, JSON.stringify(stats)).toBeLessThan(3);
    expect(stats.onRequest).toBeGreaterThan(0);
    expect(errors).toEqual([]);
});

test('메인 탭의 프레임이 멈춰도 열린 Trace에서 수집과 A/B 측정을 계속한다', async ({ page }) => {
    const { chart, errors } = await openTrace(page);
    const count = () => chart.locator('#trace-point-count').evaluate(el => Number(el.dataset.count));
    await chart.locator('#trace-start').click();
    await expect.poll(count).toBeGreaterThan(8);
    await page.evaluate(() => {
        window.__mainFrame = window.requestAnimationFrame;
        window.requestAnimationFrame = () => 200_000;
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    // Wait until the last previously requested main-tab callback has fired.
    await chart.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const before = await count();
    await expect.poll(count).toBeGreaterThan(before + 30);
    await chart.locator('#trace-mode-measure').click();
    await expect.poll(() => chart.locator('#trace-delta-time').evaluate(el => parseFloat(el.textContent))).toBeGreaterThan(0);
    await chart.close({ runBeforeUnload: true });
    await page.evaluate(() => {
        window.requestAnimationFrame = window.__mainFrame;
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForFunction(() => document.getElementById('trace-panel')?.classList.contains('panel-user-hidden'));
    const [reopened] = await Promise.all([page.waitForEvent('popup'),
        page.locator('#virtual-controller-panel [data-panel-toggle="trace-panel"]').click()]);
    await expect(reopened.locator('#trace-stop')).toBeDisabled();
    expect((await saveTrace(reopened)).points.length).toBeGreaterThan(before + 30);
    expect(errors).toEqual([]);
});

test('Trace CSV의 로봇 식별자를 보존하고 전체 해제 후 실제 값이 있는 채널만 내보낸다', async ({ page }) => {
    const { chart, errors } = await openTrace(page);
    const csv = 'time,arm1::pos_x,arm1::sequence,arm1::di_1\n0,5,,0\n0.004,6,,1';
    const viewer = await openCsv(page, chart, csv);
    expect(await saveTrace(viewer)).toEqual(parseTraceCsv(csv));
    await viewer.locator('#trace-reset-channels').click();
    expect(await saveTrace(viewer)).toEqual(parseTraceCsv('time,arm1::pos_x,arm1::di_1\n0,5,0\n0.004,6,1'));
    expect(errors).toEqual([]);
});

test('Trace 수집 주기를 바꾼 뒤 SCARA 직교 JOG의 실제 기준 위치를 CSV에 기록한다', async ({ page }) => {
    const { chart, sockets, errors } = await openTrace(page);
    await page.locator('#virtual-controller-panel [data-panel-action="hide"]').click();
    await page.locator('#btn-jog-base-mode').click();
    const z = page.locator('#tcp-z');
    const count = () => chart.locator('#trace-point-count').evaluate(el => Number(el.dataset.count));
    await chart.locator('#trace-interval').selectOption('100');
    await chart.locator('#trace-start').click();
    await expect.poll(count).toBeGreaterThan(1);
    await chart.locator('#trace-interval').selectOption('4');
    await z.click();
    await z.press('Control+a');
    await page.keyboard.insertText('-100');
    await z.press('Tab');
    await expect.poll(() => z.evaluate(el => Number(el.value))).toBeCloseTo(-100, 2);
    const movedAt = await count();
    await expect.poll(count).toBeGreaterThan(movedAt + 10);
    await chart.locator('#trace-stop').click();
    const { points } = await saveTrace(chart);
    expect(points[0].values.pos_z).toBeCloseTo(0, 2);
    const last = points.at(-1).values;
    expect(last.pos_x).toBeCloseTo(400, 2);
    expect(last.pos_y).toBeCloseTo(0, 2);
    expect(last.pos_z).toBeCloseTo(-100, 2);
    expect(points.every((p, i) => (!i || p.time > points[i - 1].time) && p.values.pos_z <= .01 && p.values.pos_z >= -100.01)).toBe(true);
    expect(sockets).toEqual([]);
    expect(errors).toEqual([]);
});
