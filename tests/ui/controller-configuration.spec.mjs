import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function setup(page) {
    const errors = [], commands = [], endpoints = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('http://127.0.0.1:5055/api/health', route => route.fulfill({ json: { service: 'InoRobotVirtualControllerBridge', pairingToken: 'config-test-token' } }));
    await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:(5000|5055)\/ws/, socket => {
        endpoints.push(socket.url());
        socket.onMessage(raw => {
            const command = JSON.parse(raw); commands.push(command);
            if (command.type === 'connect') socket.send(JSON.stringify({ type: 'connectResult', success: true }));
        });
    });
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('init();\n', 'window.__simulationReady = init();\n') + '\nwindow.__controllerConfig={state,togglePanelVisibility,refreshVirtualControllerUi,serializeWorkspaceSnapshot,restoreWorkspaceSnapshot,getArticulatedRobots,saveMotionProjectNow,connectVirtualController};' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__controllerConfig?.state.workspaceRecovery.ready);
    // Finish startup (including the first bridge health check) before tests replace its timers.
    await page.evaluate(() => window.__simulationReady);
    await page.evaluate(() => window.__controllerConfig.togglePanelVisibility('virtual-controller-panel'));
    return { errors, commands, endpoints };
}

test('컨트롤러 패널은 브리지만 제공하고 6개 언어로 다운로드 이름과 버전을 한 줄에 표시한다', async ({ page }) => {
    test.setTimeout(90000);
    const { errors } = await setup(page);
    const panel = page.locator('#virtual-controller-panel');
    await expect(panel).toBeVisible();
    await expect.soft(panel.locator('#virtual-controller-source, .virtual-controller-trace-download')).toHaveCount(0, { timeout: 500 });
    await expect.soft(panel).not.toContainText('연결 방식', { timeout: 500 });
    await expect(panel.locator('#virtual-controller-add')).toBeVisible();
    await expect(panel.locator('[data-panel-toggle="trace-panel"]')).toBeVisible();
    const locales = ['en', 'ru', 'vi', 'tr', 'zh-CN', 'ko'];
    for (const locale of locales) {
        const name = await page.evaluate(async value => {
            await window.InoRobotI18n.setLocale(value);
            await document.fonts.ready;
            return window.InoRobotI18n.translate('브리지 다운로드');
        }, locale);
        const download = panel.locator('.virtual-controller-bridge-download');
        await expect.soft(download).toHaveAccessibleName(name + ' V2.2', { timeout: 1000 });
        for (const width of [280, 250]) {
            const layout = await panel.evaluate((root, width) => {
                root.style.width = width + 'px';
                root.style.maxHeight = '380px';
                const actions = root.querySelector('.virtual-controller-bridge-actions');
                const link = actions.querySelector('a');
                const [icon, label, version] = [...link.children].map(el => el.getBoundingClientRect());
                const bounds = link.getBoundingClientRect();
                const range = document.createRange();
                range.selectNodeContents(link.querySelector('span'));
                return {
                    lines: range.getClientRects().length,
                    inside: icon.left > bounds.left && icon.right < label.left &&
                        label.right < version.left && version.right < bounds.right,
                    centered: Math.abs((icon.left + version.right) - (bounds.left + bounds.right)) <= 2,
                    fits: [root.querySelector('.virtual-controller-content'), actions, ...actions.children]
                        .every(node => node.scrollWidth <= node.clientWidth + 1) &&
                        [...actions.children].every(node => node.scrollHeight <= node.clientHeight + 1)
                };
            }, width);
            expect.soft(layout, locale + ' ' + width).toEqual({ lines: 1, inside: true, centered: true, fits: true });
            if (locale === 'en' && width === 280) {
                await expect.soft(panel.locator('.virtual-controller-header')).toHaveCSS('height', '40px');
            }
        }
    }
    expect(errors).toEqual([]);
});

test('이전 Trace 설정을 복원해도 명시적으로 연결할 때 인증된 브리지만 사용한다', async ({ page }) => {
    test.setTimeout(90000);
    const { errors, commands, endpoints } = await setup(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(() => window.__controllerConfig.getArticulatedRobots().length === 1);
    await page.locator('#virtual-controller-ip').fill('127.0.0.9');
    const result = await page.evaluate(async () => {
        const a = window.__controllerConfig;
        const snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        const saved = snapshot.controllerConnections.controllers[0];
        saved.source = 'trace';
        await a.restoreWorkspaceSnapshot(snapshot);
        return { saved, restored: a.serializeWorkspaceSnapshot().controllerConnections.controllers[0],
            source: a.state.virtualController.source, wanted: a.state.virtualController.wanted };
    });
    expect(result.restored).toEqual({ ...result.saved, source: 'bridge' });
    expect(result.source).toBe('bridge');
    expect(result.wanted).toBe(false);
    expect(endpoints).toEqual([]);
    await page.locator('#virtual-controller-connect').click();
    await expect.poll(() => commands.map(c => c.type)).toContain('startStream');
    expect(endpoints).toEqual(['ws://127.0.0.1:5055/ws']);
    expect(commands[0]).toEqual({ type: 'hello', token: 'config-test-token' });
    expect(commands[1]).toMatchObject({ type: 'connect', ip: '127.0.0.9', port: 2222 });
    await page.locator('#virtual-controller-connect').click();
    await expect.poll(() => commands.map(c => c.type)).toContain('stopStream');
    expect(commands.some(c => /trace/i.test(c.type))).toBe(false);
    expect(errors).toEqual([]);
});

test('전용 브리지는 기존 이름으로 다운로드된다', async ({ page }) => {
    await setup(page);
    const link = page.locator('.virtual-controller-bridge-download');
    await expect(link).toHaveAttribute('download', 'InoRobotVirtualControllerBridge.zip');
    const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
    expect(download.suggestedFilename()).toBe('InoRobotVirtualControllerBridge.zip');
    expect(await download.failure()).toBeNull();
    const archive = await readFile(new URL('../../2_3DSimulation/bridge/InoRobotVirtualControllerBridge.zip', import.meta.url));
    expect((await readFile(await download.path())).equals(archive)).toBe(true);
});

test('미연결 구성도 순서대로 가상 IP를 배정하고 종류별 주소를 유지한다', async ({ page }) => {
    const { errors } = await setup(page);
    const ip = page.locator('#virtual-controller-ip'), kind = page.locator('#virtual-controller-kind');
    await expect(ip).toHaveValue('127.0.0.1');
    await kind.selectOption('real'); await ip.fill('192.168.50.20');
    await page.locator('#virtual-controller-add').click(); await kind.selectOption('virtual');
    await expect(ip).toHaveValue('127.0.0.2');
    await kind.selectOption('real'); await expect(ip).toHaveValue('192.168.50.20');
    await kind.selectOption('virtual'); await expect(ip).toHaveValue('127.0.0.2');
    await page.locator('#virtual-controller-add').click(); await expect(ip).toHaveValue('127.0.0.3');
    await expect(page.locator('.virtual-controller-connection-row')).toHaveCount(3);
    expect(errors).toEqual([]);
});

test('두 연결의 프로젝트 설정을 복원하면 자동 연결 없이 목록·IP·대상 로봇이 남는다', async ({ page }) => {
    const { errors, commands } = await setup(page);
    for (let i = 0; i < 2; i++) {
        await page.locator('#model-select').selectOption('robot:IR-R7H-90');
        if (i) await page.locator('#btn-add-robot-model-choice').click();
        await page.waitForFunction(count => window.__controllerConfig.getArticulatedRobots().length === count, i + 1);
    }
    await page.locator('#virtual-controller-connect').click();
    await expect(page.locator('.virtual-controller-connection-row.connected')).toHaveCount(1);
    await page.locator('#virtual-controller-add').click();
    await page.locator('#virtual-controller-connect').click();
    await expect(page.locator('.virtual-controller-connection-row.connected')).toHaveCount(2);
    const beforeConnects = commands.filter(command => command.type === 'connect').length;
    const result = await page.evaluate(async () => {
        const a = window.__controllerConfig, snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        const before = snapshot.controllerConnections;
        await a.restoreWorkspaceSnapshot(snapshot);
        return { before, after: a.serializeWorkspaceSnapshot().controllerConnections,
            sessions: a.state.virtualControllers.map(c => ({ ip: c.ipAddress, wanted: c.wanted, status: c.status, token: c.bridgeToken, socket: c.socket })) };
    });
    expect(result.before.controllers).toHaveLength(2); expect(result.after).toEqual(result.before);
    expect(result.sessions).toEqual(['127.0.0.1', '127.0.0.2'].map(ip => ({ ip, wanted: false, status: 'disconnected', token: null, socket: null })));
    expect(JSON.stringify(result.before)).not.toContain('config-test-token');
    expect(commands.filter(command => command.type === 'connect')).toHaveLength(beforeConnects);
    await expect(page.locator('.virtual-controller-connection-row')).toHaveCount(2);
    await expect(page.locator('#virtual-controller-ip')).toHaveValue('127.0.0.2');
    expect(errors).toEqual([]);
});

test('로봇이 있는 작업에서 컨트롤러 구성만 수정해도 자동 저장되고 연결 없이 복원된다', async ({ page }) => {
    const { errors, commands } = await setup(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(() => window.__controllerConfig.getArticulatedRobots().length === 1);
    await page.locator('#virtual-controller-ip').fill('127.0.0.9');
    await page.locator('#virtual-controller-add').click();
    await page.locator('#virtual-controller-kind').selectOption('real');
    await expect.poll(() => page.evaluate(() => {
        const controllers = window.__controllerConfig.state.workspaceRecovery.workspace?.state.controllerConnections?.controllers;
        return controllers?.length === 2 && controllers[1].source === 'bridge' && controllers[1].controllerKind === 'real';
    })).toBe(true);
    const before = await page.evaluate(() => window.__controllerConfig.state.workspaceRecovery.workspace.state.controllerConnections);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#btn-workspace-restore').click();
    await page.waitForFunction(() => window.__controllerConfig?.state.workspaceRecovery.ready);
    const after = await page.evaluate(() => ({ config: window.__controllerConfig.serializeWorkspaceSnapshot().controllerConnections, active: window.__controllerConfig.state.virtualControllers.some(c => c.wanted) }));
    expect(after.config).toEqual(before); expect(after.active).toBe(false);
    expect(commands.filter(command => command.type === 'connect')).toHaveLength(0); expect(errors).toEqual([]);
});

test('긴 연결 해제·오류 문구는 좁은 컨트롤러 창에도 가로 스크롤을 만들지 않는다', async ({ page }) => {
    const { errors } = await setup(page);
    await page.locator('#virtual-controller-ip').fill('127.0.0.1');
    const widths = await page.evaluate(() => {
        const a = window.__controllerConfig, panel = document.querySelector('#virtual-controller-panel');
        panel.style.width = '260px'; panel.style.maxHeight = '380px';
        a.state.virtualController.status = 'error';
        a.state.virtualController.statusMessage = '연결이끊어져컨트롤러에다시연결하지못했습니다'.repeat(40);
        a.refreshVirtualControllerUi();
        return [panel, panel.querySelector('.virtual-controller-content'), panel.querySelector('.virtual-controller-connections')]
            .map(node => ({ client: node.clientWidth, scroll: node.scrollWidth }));
    });
    for (const width of widths) expect(width.scroll).toBeLessThanOrEqual(width.client + 1);
    expect(errors).toEqual([]);
});

test('연결 설정이 없는 예전 프로젝트에 다른 프로젝트의 구성을 섞지 않는다', async ({ page }) => {
    const { errors } = await setup(page);
    await page.locator('#virtual-controller-ip').fill('127.0.0.9');
    await page.locator('#virtual-controller-add').click();
    const result = await page.evaluate(async () => {
        const a = window.__controllerConfig, snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        delete snapshot.controllerConnections;
        await a.restoreWorkspaceSnapshot(snapshot);
        return { config: a.serializeWorkspaceSnapshot().controllerConnections, wanted: a.state.virtualController.wanted };
    });
    expect(result).toEqual({ config: { controllers: [], selectedIndex: -1 }, wanted: false });
    expect(errors).toEqual([]);
});

test('같은 IP의 저장된 구성 하나를 삭제하고 다시 열어도 남은 구성만 복원한다', async ({ page }) => {
    const { errors } = await setup(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(() => window.__controllerConfig.getArticulatedRobots().length === 1);
    await page.locator('#virtual-controller-ip').fill('127.0.0.9');
    await page.locator('#virtual-controller-add').click();
    await page.locator('#virtual-controller-ip').fill('127.0.0.9');
    const rows = page.locator('.virtual-controller-connection-row');
    await expect(rows).toHaveCount(2);
    const selectedId = await rows.last().getAttribute('data-virtual-controller-session');
    await rows.first().getByRole('button', { name: '삭제', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute('data-virtual-controller-session', selectedId);
    await expect(rows).toHaveClass(/selected/);
    await expect.poll(() => page.evaluate(() =>
        window.__controllerConfig.state.workspaceRecovery.workspace?.state.controllerConnections?.controllers.length
    )).toBe(1);
    const saved = await page.evaluate(() => window.__controllerConfig.serializeWorkspaceSnapshot().controllerConnections);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#btn-workspace-restore').click();
    await page.waitForFunction(() => window.__controllerConfig?.state.workspaceRecovery.ready);
    expect(await page.evaluate(() => window.__controllerConfig.serializeWorkspaceSnapshot().controllerConnections)).toEqual(saved);
    await expect(rows).toHaveCount(1);
    expect(errors).toEqual([]);
});

test('선택한 구성과 마지막 구성도 삭제하고 빈 목록에서 새 설정을 저장할 수 있다', async ({ page }) => {
    const { errors } = await setup(page);
    await page.locator('#virtual-controller-ip').fill('127.0.0.8');
    await page.locator('#virtual-controller-add').click();
    const rows = page.locator('.virtual-controller-connection-row');
    const firstId = await rows.first().getAttribute('data-virtual-controller-session');
    await rows.last().getByRole('button', { name: '삭제', exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute('data-virtual-controller-session', firstId);
    await expect(page.locator('#virtual-controller-ip')).toHaveValue('127.0.0.8');
    await rows.getByRole('button', { name: '삭제', exact: true }).click();
    await expect(rows).toHaveCount(0);
    await expect.poll(() => page.evaluate(() =>
        window.__controllerConfig.state.workspaceRecovery.workspace?.state.controllerConnections
    )).toEqual({ controllers: [], selectedIndex: -1 });
    const restored = await page.evaluate(async () => {
        const a = window.__controllerConfig, snapshot = JSON.parse(JSON.stringify(a.serializeWorkspaceSnapshot()));
        await a.restoreWorkspaceSnapshot(snapshot);
        return a.serializeWorkspaceSnapshot().controllerConnections;
    });
    expect(restored).toEqual({ controllers: [], selectedIndex: -1 });
    await page.locator('#virtual-controller-ip').fill('127.0.0.7');
    await expect(rows).toHaveCount(1);
    expect(await page.evaluate(() => window.__controllerConfig.serializeWorkspaceSnapshot().controllerConnections.controllers[0].ipAddress)).toBe('127.0.0.7');
    expect(errors).toEqual([]);
});

test('연결된 항목을 삭제하면 해당 소켓만 종료하고 다른 컨트롤러 연결을 유지한다', async ({ page }) => {
    test.setTimeout(60_000);
    const { errors, commands } = await setup(page);
    for (let index = 0; index < 2; index++) {
        await page.locator('#model-select').selectOption('robot:IR-R7H-90');
        if (index) await page.locator('#btn-add-robot-model-choice').click();
        await page.waitForFunction(count => window.__controllerConfig.getArticulatedRobots().length === count, index + 1);
    }
    await page.locator('#virtual-controller-connect').click();
    await expect(page.locator('.virtual-controller-connection-row.connected')).toHaveCount(1);
    await page.locator('#virtual-controller-add').click();
    await page.locator('#virtual-controller-connect').click();
    await expect(page.locator('.virtual-controller-connection-row.connected')).toHaveCount(2);
    await page.evaluate(() => {
        const sessions = window.__controllerConfig.state.virtualControllers;
        window.__deletedController = sessions[0];
        window.__remainingController = sessions[1];
        window.__remainingControllerSocket = sessions[1].socket;
    });
    await page.locator('.virtual-controller-connection-row').first().getByRole('button', { name: '삭제', exact: true }).click();
    await expect(page.locator('.virtual-controller-connection-row.connected')).toHaveCount(1);
    const result = await page.evaluate(() => {
        const a = window.__controllerConfig, removed = window.__deletedController;
        return { count: a.state.virtualControllers.length, selected: a.state.virtualController === window.__remainingController,
            remainingLive: window.__remainingController.wanted && window.__remainingController.socket === window.__remainingControllerSocket,
            removed: { wanted: removed.wanted, socket: removed.socket, reconnectTimer: removed.reconnectTimer,
                streamWatchdogTimer: removed.streamWatchdogTimer, bridgeHealthTimer: removed.bridgeHealthTimer } };
    });
    expect(result).toEqual({ count: 1, selected: true, remainingLive: true,
        removed: { wanted: false, socket: null, reconnectTimer: null, streamWatchdogTimer: null, bridgeHealthTimer: null } });
    await expect.poll(() => commands.filter(command => command.type === 'disconnect').length).toBe(1);
    expect(errors).toEqual([]);
});

test('연결 준비 중 삭제한 설정은 인증 응답이 늦게 도착해도 다시 등록하거나 연결하지 않는다', async ({ page }) => {
    const { errors, commands } = await setup(page);
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    await page.waitForFunction(() => window.__controllerConfig.getArticulatedRobots().length === 1);
    await page.evaluate(() => {
        const controller = window.__controllerConfig.state.virtualController;
        clearTimeout(controller.bridgeHealthTimer);
        controller.bridgeHealthTimer = null;
        controller.bridgeHealthMonitorGeneration += 1;
        // Discard a monitor health check still in flight; it would restore the token and skip the delayed request.
        controller.bridgeHealthCheckSequence += 1;
        controller.bridgeToken = null;
    });
    let releaseHealth;
    const pendingHealth = new Promise(resolve => { releaseHealth = resolve; });
    let requested = false;
    await page.route('http://127.0.0.1:5055/api/health', async route => {
        requested = true;
        await pendingHealth;
        await route.fulfill({ json: { service: 'InoRobotVirtualControllerBridge', pairingToken: 'delayed-test-token' } });
    });
    await page.evaluate(() => { window.__pendingControllerConnect = window.__controllerConfig.connectVirtualController(); });
    try {
        await expect.poll(() => requested).toBe(true);
        await page.locator('.virtual-controller-connection-row').getByRole('button', { name: '삭제', exact: true }).click();
    } finally {
        releaseHealth();
    }
    await page.evaluate(() => window.__pendingControllerConnect);
    await expect(page.locator('.virtual-controller-connection-row')).toHaveCount(0);
    expect(commands.filter(command => command.type === 'connect')).toHaveLength(0);
    expect(await page.evaluate(() => window.__controllerConfig.serializeWorkspaceSnapshot().controllerConnections))
        .toEqual({ controllers: [], selectedIndex: -1 });
    expect(errors).toEqual([]);
});
