import { expect, test } from '@playwright/test';

const widths = [1920, 1440, 1366, 1351, 1350, 1280, 1152, 1024, 800, 768, 390, 320];

test('하단 상태와 도구 모음은 한 줄을 유지하고 도구를 스크롤해도 상태가 움직이지 않는다', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const status = page.locator('.stat-status-block .stat-item');
    const dock = page.locator('#panel-launcher');
    await expect(page.locator('#stat-status')).toBeVisible();
    await expect(page.locator('#stat-fps')).toHaveCount(0);
    await expect(dock.locator('[data-panel-toggle="workobject-panel"]')).toBeAttached();
    for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        const [row, toolbar] = await Promise.all([status.boundingBox(), dock.boundingBox()]);
        expect(row.x).toBeGreaterThanOrEqual(0);
        expect(row.x).toBeLessThanOrEqual(20);
        expect(800 - row.y - row.height).toBeGreaterThanOrEqual(0);
        expect(800 - row.y - row.height).toBeLessThanOrEqual(20);
        expect(row.x + row.width).toBeLessThanOrEqual(toolbar.x);
        expect(row.y + row.height / 2).toBeCloseTo(toolbar.y + toolbar.height / 2, 0);
        await expect(status.locator('#status-dot')).toBeVisible();
        await expect(status.locator('#stat-status')).toBeVisible({ visible: width > 1350 });
        await dock.evaluate(node => { node.scrollLeft = node.scrollWidth; });
        expect((await status.boundingBox()).x).toBeCloseTo(row.x, 0);
    }
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.locator('#inorobot-language-select').selectOption('vi');
    const message = status.locator('#stat-status');
    await expect(message).toHaveText('Sẵn sàng');
    await expect(message).toBeHidden();
    await expect(status).toHaveAttribute('title', 'Sẵn sàng');
    await page.setViewportSize({ width: 1920, height: 800 });
    await expect(message).toBeVisible();
});

test('긴 상태 메시지는 도구 모음에 스크롤이 생기기 전에 점으로 접히고 공간이 생기면 돌아온다', async ({ page }) => {
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + '\nwindow.setViewerStatus = setStatus;' });
    });
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const item = page.locator('.stat-status-block .stat-item');
    const message = item.locator('#stat-status');
    const dot = item.locator('#status-dot');
    const dock = page.locator('#panel-launcher');
    const detail = 'IR-R10H-120S-INT · 작업 공간을 저장했습니다. 변경된 로봇과 모델의 위치를 함께 저장했습니다.';
    await expect(message).toHaveText('준비됨');
    await page.evaluate(text => window.setViewerStatus(text, '#22c55e'), detail);
    for (const width of [1280, 1440, 1920, 1366, 768, 390]) {
        await page.setViewportSize({ width, height: 800 });
        if (width >= 768) {
            expect(await dock.evaluate(node => node.scrollWidth - node.clientWidth), String(width)).toBe(0);
        }
        await expect(dot).toBeVisible();
        await expect(dot).toHaveCSS('color', 'rgb(34, 197, 94)');
        await expect(item).toHaveAttribute('title', detail);
        await expect(message).toBeVisible({ visible: width === 1920 });
        await expect(item.locator('label')).toBeVisible({ visible: width === 1920 });
    }
    await page.setViewportSize({ width: 1440, height: 800 });
    await page.evaluate(() => window.setViewerStatus('Ready', '#22c55e'));
    await expect(message).toBeVisible();
    await page.evaluate(text => window.setViewerStatus(text, '#ef4444'), detail);
    await expect(message).toBeHidden();
    await expect(dot).toHaveCSS('color', 'rgb(239, 68, 68)');
});

test('로봇 추가 후 작업원점 버튼이 나타나도 하단 도구가 화면에 들어온다', async ({ page }) => {
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    await page.locator('#btn-model-picker').click();
    await page.locator('[data-robot-key="robot:IR-R10H-120"]').click();
    await expect(page.locator('#stat-status')).toContainText('추가 완료', { timeout: 15000 });
    await expect(page.locator('#program-work-origin-robot')).toBeVisible();
    const dock = page.locator('#panel-launcher');
    for (const width of [1280, 1181, 768]) {
        await page.setViewportSize({ width, height: 720 });
        await expect(page.locator('#stat-status')).toBeHidden();
        await expect(page.locator('#status-dot')).toHaveCSS('color', 'rgb(34, 197, 94)');
        expect(await dock.evaluate(node => node.scrollWidth - node.clientWidth), String(width)).toBe(0);
    }
});

test('좁은 창에서도 상단을 한 줄로 유지하고 모델 선택 버튼이 늘어나지 않는다', async ({ page }) => {
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const picker = page.getByRole('button', { name: '모델 선택', exact: true });
    await expect(picker).toBeEnabled();
    for (const width of [...widths, 1440]) {
        await page.setViewportSize({ width, height: 720 });
        const centers = await page.locator('#topbar .logo, #topbar button, #inorobot-language-select')
            .evaluateAll(nodes => nodes.map(node => {
                const box = node.getBoundingClientRect();
                return box.y + box.height / 2;
            }));
        expect(Math.max(...centers) - Math.min(...centers), String(width)).toBeLessThan(2);
        await expect(picker).toBeInViewport({ ratio: 1 });
        expect((await picker.boundingBox()).width).toBeLessThan(120);
        await page.locator('#inorobot-language-select').scrollIntoViewIfNeeded();
        await expect(page.locator('#inorobot-language-select')).toBeInViewport({ ratio: 1 });
        await picker.scrollIntoViewIfNeeded();
    }
});

test('하단 버튼이 한 줄에 배치되고 컨베이어 오른쪽 버튼은 안쪽 여백이 더 작다', async ({ page }) => {
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const dock = page.locator('#panel-launcher');
    await expect(dock.locator('#btn-conveyor-tracking ~ #btn-undo')).toBeAttached();
    const conveyorIcon = dock.locator('#btn-conveyor-tracking svg');
    const workObject = dock.locator('[data-panel-toggle="workobject-panel"]');
    await expect(conveyorIcon.locator('path')).toHaveCount(1);
    await expect(workObject.locator('svg')).toBeVisible();
    await expect(workObject).toHaveAccessibleName(/작업물 좌표계/);
    for (const width of widths) {
        await page.setViewportSize({ width, height: 800 });
        await expect(conveyorIcon).toBeVisible();
        const iconWidth = (await conveyorIcon.boundingBox()).width;
        expect(iconWidth).toBeGreaterThanOrEqual(11);
        expect(iconWidth).toBeLessThanOrEqual(15);
        const buttons = dock.locator('button:visible');
        const layout = await buttons.evaluateAll((nodes, wide) => {
            const boxes = nodes.map(node => node.getBoundingClientRect());
            return {
                padded: nodes.every((node, index) => {
                    const style = getComputedStyle(node);
                    const compact = node.matches('#btn-conveyor-tracking ~ button');
                    const expected = compact ? (wide ? '2px' : '4px') : (wide ? '5.12px' : '7px');
                    return style.paddingInlineStart === expected && style.paddingInlineEnd === expected
                        && (!compact || boxes[index].width < 30);
                }),
                minimumGap: Math.min(...boxes.slice(1).map((box, i) => box.left - boxes[i].right)),
                singleRow: boxes.every(box => Math.abs(box.top + box.height / 2 - boxes[0].top - boxes[0].height / 2) < 1)
            };
        }, width > 1180);
        expect(layout.padded, `버튼 좌우 패딩이 ${width}px 화면에서 적용된다`).toBe(true);
        expect(layout.minimumGap).toBeCloseTo(width > 1180 ? 3 : 2, 1);
        expect(layout.singleRow).toBe(true);
        await dock.evaluate(node => { node.scrollLeft = node.scrollWidth; });
        await expect(buttons.last(), `마지막 버튼이 ${width}px 화면의 도구 모음 안에 들어온다`).toBeInViewport({ ratio: 1 });
    }
    const view = dock.locator('[data-panel-toggle="view-presets-panel"]');
    for (const width of [1440, 320]) {
        await page.setViewportSize({ width, height: 800 });
        await page.mouse.move(10, 10);
        await expect(view).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        const originalWidth = (await view.boundingBox()).width;
        await view.click();
        await expect(page.locator('#view-presets-panel')).toBeVisible();
        await expect(view).toHaveClass(/active/);
        await expect(view).toHaveCSS('background-color', 'rgb(220, 239, 252)');
        expect((await view.boundingBox()).width).toBe(originalWidth);
        await view.click();
        await expect(page.locator('#view-presets-panel')).toBeHidden();
    }
});
