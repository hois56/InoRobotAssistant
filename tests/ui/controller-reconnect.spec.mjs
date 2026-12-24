import { test, expect } from '@playwright/test';

async function setup(page, robotCount = 1) {
  const commands = [];
  const errors = [];
  const health = { count: 0 };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('http://127.0.0.1:5055/api/health', route => {
    health.count += 1;
    return route.fulfill({ json: { service: 'InoRobotVirtualControllerBridge', pairingToken: 'test-token' } });
  });
  await page.routeWebSocket(/ws:\/\/127\.0\.0\.1:(5000|5055)\/ws/, socket => {
    let stream;
    const stopStream = () => clearInterval(stream);
    socket.onClose(stopStream);
    socket.onMessage(raw => {
      const command = JSON.parse(raw);
      commands.push(command);
      if (command.type === 'connect') {
        stopStream();
        socket.send(JSON.stringify({ type: 'connectResult', success: true }));
        // Keep feedback flowing between repeated connect/disconnect operations.
        const sendState = () => socket.send(JSON.stringify({ type: 'robotState', data: { joints: [0, 0, 0, 0, 0, 0] } }));
        sendState();
        stream = setInterval(sendState, 500);
        stream.unref();
      } else if (command.type === 'disconnect') {
        stopStream();
      }
    });
  });
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${(await response.text()).replace('init();\n', 'window.__simulationReady = init();\n')}
window.__controllerReconnect = { state, getArticulatedRobots, togglePanelVisibility, isVirtualControllerActiveForRobot };` });
  });
  await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__controllerReconnect?.state.workspaceRecovery.ready);
  await page.evaluate(() => window.__simulationReady);
  for (let index = 0; index < robotCount; index++) {
    await page.locator('#model-select').selectOption('robot:IR-R7H-90');
    if (index) await page.locator('#btn-add-robot-model-choice').click();
    await page.waitForFunction(count => window.__controllerReconnect.getArticulatedRobots().length === count, index + 1);
  }
  await page.evaluate(() => {
    window.__controllerReconnect.state.virtualController.bridgeToken = 'test-token';
    window.__controllerReconnect.togglePanelVisibility('virtual-controller-panel');
  });
  return { commands, errors, health };
}

test('브리지 상태 확인이 반복돼도 연결 목록 버튼을 다시 만들지 않는다', async ({ page }) => {
  test.setTimeout(60000);
  const { errors, health } = await setup(page);
  await page.locator('#virtual-controller-connect').click();
  const toggle = page.locator('.virtual-controller-connection-row [data-virtual-controller-action="disconnect"]');
  await expect(toggle).toBeVisible();
  // A button replaced between pointer press and release swallows the click, which
  // made disconnect clicks miss on slow machines while health checks ran every second.
  const button = await toggle.elementHandle();
  const checked = health.count;
  await expect.poll(() => health.count, { timeout: 15000 }).toBeGreaterThan(checked + 1);
  expect(await button.evaluate(element => element.isConnected)).toBe(true);
  await toggle.click();
  await expect(page.locator('.virtual-controller-connection-row')).toHaveClass(/disconnected/);
  expect(errors).toEqual([]);
});

for (const [kind, ip] of [['real', '192.168.50.20'], ['virtual', '127.0.0.8']]) {
  test(`브리지 ${kind}: 연결 해제 후 목록·설정을 유지하고 같은 항목으로 다시 연결한다`, async ({ page }) => {
    test.setTimeout(60000);
    const { commands, errors } = await setup(page);
    await page.locator('#virtual-controller-kind').selectOption(kind);
    await page.locator('#virtual-controller-ip').fill(ip);
    await page.locator('#virtual-controller-connect').click();
    const row = page.locator('.virtual-controller-connection-row');
    await expect(row).toHaveClass(/\bconnected\b/);
    const sessionId = await row.getAttribute('data-virtual-controller-session');
    const targetRobotId = await page.locator('#virtual-controller-robot').inputValue();

    await page.locator('#virtual-controller-connect').click();
    await expect(row).toHaveCount(1);
    await expect(row).toHaveClass(/disconnected/);
    await expect(row).toContainText('연결 안 됨');
    await expect(page.locator('#virtual-controller-ip')).toHaveValue(ip);
    await expect(page.locator('#virtual-controller-kind')).toHaveValue(kind);
    await expect(page.locator('#virtual-controller-source')).toHaveCount(0);
    await expect(page.locator('#virtual-controller-robot')).toHaveValue(targetRobotId);
    await test.info().attach('disconnected-controller', {
      body: await page.locator('#virtual-controller-panel').screenshot(), contentType: 'image/png'
    });
    expect(await page.evaluate(() => {
      const a = window.__controllerReconnect, c = a.state.virtualController;
      return { wanted: c.wanted, socket: c.socket, reconnectTimer: c.reconnectTimer,
        watchdog: c.streamWatchdogTimer, robotLocked: a.isVirtualControllerActiveForRobot(a.getArticulatedRobots()[0]) };
    })).toEqual({ wanted: false, socket: null, reconnectTimer: null, watchdog: null, robotLocked: false });

    await row.getByRole('button', { name: '연결', exact: true }).click();
    await expect(row).toHaveClass(/\bconnected\b/);
    await expect(row).toHaveAttribute('data-virtual-controller-session', sessionId);
    await row.getByRole('button', { name: '연결 해제', exact: true }).click();
    await expect(row).toHaveClass(/disconnected/);
    await page.locator('#virtual-controller-connect').click();
    await expect(row).toHaveClass(/\bconnected\b/);
    await expect(row).toHaveCount(1);
    expect(commands.filter(c => c.type === 'connect').map(c => [c.ip, c.controllerKind, c.port]))
        .toEqual(Array(3).fill([ip, kind, 2222]));
    expect(commands.filter(c => c.type === 'hello')).toHaveLength(3);
    expect(commands.filter(c => c.type === 'disconnect')).toHaveLength(2);
    expect(errors).toEqual([]);
  });
}

test('다른 컨트롤러를 선택한 상태에서도 해제된 항목을 원래 IP·로봇으로 재연결한다', async ({ page }) => {
  test.setTimeout(90000);
  const { commands, errors } = await setup(page, 2);
  await page.locator('#virtual-controller-ip').fill('127.0.0.8');
  await page.locator('#virtual-controller-connect').click();
  const first = page.locator('.virtual-controller-connection-row').first();
  await expect(first).toHaveClass(/\bconnected\b/);
  const firstId = await first.getAttribute('data-virtual-controller-session');
  const firstRobotId = await page.locator('#virtual-controller-robot').inputValue();
  await first.getByRole('button', { name: '연결 해제', exact: true }).click();
  await expect(first).toHaveClass(/disconnected/);

  await page.locator('#virtual-controller-add').click();
  const otherRobot = await page.locator('#virtual-controller-robot option').evaluateAll((options, id) =>
    options.find(option => option.value && option.value !== id).value, firstRobotId);
  await page.locator('#virtual-controller-robot').selectOption(otherRobot);
  await page.locator('#virtual-controller-ip').fill('127.0.0.9');
  await page.locator('#virtual-controller-connect').click();
  await expect(page.locator('.virtual-controller-connection-row')).toHaveCount(2);
  const second = page.locator('.virtual-controller-connection-row').last();
  await expect(second).toHaveClass(/\bconnected\b/);

  await first.getByRole('button', { name: '연결', exact: true }).click();
  await expect(first).toHaveClass(/\bconnected\b/);
  await expect(first).toHaveAttribute('data-virtual-controller-session', firstId);
  await expect(page.locator('#virtual-controller-ip')).toHaveValue('127.0.0.8');
  await expect(page.locator('#virtual-controller-robot')).toHaveValue(firstRobotId);
  await expect(second).toHaveClass(/\bconnected\b/);
  await expect(page.locator('.virtual-controller-connection-row')).toHaveCount(2);
  expect(commands.filter(c => c.type === 'connect').map(c => c.ip)).toEqual(['127.0.0.8', '127.0.0.9', '127.0.0.8']);
  expect(errors).toEqual([]);
});
