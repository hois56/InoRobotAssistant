import { expect, test } from '@playwright/test';

test('simulation setup panels follow the selected language and keep edited values', async ({ page }) => {
    test.setTimeout(120000);
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForSelector('#btn-conveyor-tracking', { state: 'attached' });
    const language = locale => page.evaluate(value => window.InoRobotI18n.setLocale(value), locale);
    await page.locator('.inorobot-language-select').selectOption('en');
    await expect(page.locator('[data-panel-toggle="workobject-panel"]')).toHaveAccessibleName(/Work object coordinate system/);
    await page.locator('#btn-test-model').click();
    const dialog = page.locator('#test-model-dialog');
    const quantity = dialog.locator('[data-test-quantity="conveyor"]');
    await quantity.fill('3');
    await expect(dialog).not.toContainText(/[가-힣]/);
    await expect(dialog.locator('#test-model-total')).toContainText('3');
    const englishLabel = await quantity.getAttribute('aria-label');
    await language('ru');
    await expect(quantity).toHaveValue('3');
    await expect(quantity).not.toHaveAttribute('aria-label', englishLabel);
    await expect(dialog.locator('#test-model-total')).toContainText(/[А-Яа-я]/);
    for (const locale of ['zh-CN', 'vi', 'tr', 'ko']) {
        await language(locale);
        const expected = await page.evaluate(() => ({
            label: window.InoRobotI18n.translate('가져올 수량'),
            total: window.InoRobotI18n.translate('선택 수량: {count}개').replace('{count}', '3')
        }));
        await expect(quantity).toHaveValue('3');
        await expect(quantity).toHaveAccessibleName(new RegExp(expected.label));
        await expect(dialog.locator('#test-model-total')).toHaveText(expected.total);
    }
    await page.keyboard.press('Escape');
    await language('en');
    await page.locator('#btn-conveyor-tracking').click();
    const belt = page.locator('#conveyor-tracking-dialog');
    await expect(belt.locator('#conveyor-tracking-title svg')).toBeVisible();
    await belt.locator('[data-action="run"]').click();
    await expect(belt.locator('[data-test-status]')).not.toContainText(/[가-힣]/);
    await expect(belt).not.toContainText(/[가-힣]/);
    await page.locator('#btn-io-simulator').click();
    await page.locator('#io-function-mapping-button').click();
    const mapping = page.locator('#io-function-mapping-dialog');
    await expect(mapping).not.toContainText(/[가-힣]/);
    await mapping.locator('#io-equipment-settings').click();
    const equipment = page.locator('#equipment-form');
    await equipment.locator('[name="type"]').selectOption('OBJECT');
    await equipment.locator('[name="name"]').fill('Fixture A');
    for (const locale of ['zh-CN', 'vi', 'tr', 'ru']) {
        await language(locale);
        await expect(equipment).not.toContainText(/[가-힣]/);
        await expect(equipment.locator('[name="type"]')).toHaveValue('OBJECT');
        await expect(equipment.locator('[name="name"]')).toHaveValue('Fixture A');
        const caption = await page.evaluate(() => window.InoRobotI18n.translate('모든 등록 오브젝트 원위치'));
        await expect(equipment.locator('[name="resetAll"] + span')).toHaveText(caption);
    }
    await equipment.locator('[name="type"]').selectOption('FILM_PEEL');
    await expect(equipment.locator('#equipment-advanced > summary')).toContainText('Опорная модель');
    await expect(equipment.locator('[name="filmGripSide"] option').first()).toHaveText('Начальный край X');
    await language('ko');
    await expect(equipment.locator('[name="filmGripSide"] option').first()).toHaveText('X 시작 변');
});

test('컨트롤러 패널에서 내장 Trace를 열어 기록한 뒤 작업원점 분리 창의 버튼을 누를 수 있다', async ({ page }) => {
    test.setTimeout(90000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/2_3DSimulation/');
    await page.locator('#model-select').selectOption('robot:IR-S4-40Z15');
    await page.locator('[data-panel-toggle="virtual-controller-panel"]').click();
    const [chart] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('#virtual-controller-panel [data-panel-toggle="trace-panel"]').click()
    ]);
    await expect(chart.locator('#trace-panel')).toBeVisible();
    await chart.locator('#trace-start').click();
    await expect(chart.locator('#trace-stop')).toBeEnabled();
    await chart.locator('#trace-stop').click();
    await chart.setViewportSize({ width: 320, height: 540 });
    const collapse = chart.locator('#trace-toggle-channels');
    await collapse.click();
    await expect(collapse).toHaveAttribute('aria-expanded', 'false');
    await collapse.click();
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    expect(await chart.locator('.trace-toolbar').evaluate(bar => {
        const bounds = bar.getBoundingClientRect();
        return [...bar.querySelectorAll('button,select')].filter(item => {
            const rect = item.getBoundingClientRect();
            return rect.width && (rect.left < bounds.left - 1 || rect.right > bounds.right + 1);
        }).map(item => item.id);
    })).toEqual([]);
    await expect.poll(() => chart.locator('#trace-canvas').evaluate(node => node.clientWidth)).toBeGreaterThan(240);
    await chart.close();
    await page.locator('.inorobot-language-select').selectOption('ru');
    await page.locator('#program-work-origin-robot').click();
    const [popup] = await Promise.all([
        page.waitForEvent('popup'),
        page.locator('#work-origin-dialog [data-panel-action="popout"]').click()
    ]);
    await expect(popup.locator('#work-origin-dialog')).toHaveCSS('transform', 'none');
    await expect(popup.locator('html')).toHaveAttribute('data-locale', 'ru');
    await page.locator('.inorobot-language-select').selectOption('tr');
    await expect(popup.locator('html')).toHaveAttribute('data-locale', 'tr');
    await popup.locator('#btn-register-work-origin').click();
    await expect(popup.locator('#btn-move-work-origin')).toBeEnabled();
    await popup.locator('#work-origin-dialog [data-panel-action="hide"]').click();
    expect(errors).toEqual([]);
});

test('작은 화면과 노트북에서 6개 언어의 패널 문구와 선택값이 잘리거나 겹치지 않는다', async ({ page }) => {
    test.setTimeout(150000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/2_3DSimulation/');
    await page.locator('#model-select').selectOption('robot:IR-S4-40Z15');
    await expect(page.locator('#program-work-origin-robot')).toBeVisible({ timeout: 25000 });
    await page.evaluate(() => {
        window.dockResizeWarnings = [];
        window.addEventListener('error', event => {
            if (event.message?.includes('ResizeObserver')) window.dockResizeWarnings.push(event.message);
        });
    });
    for (const width of [1366, 1181, 901, 769, 721, 320, 1920]) {
        await page.setViewportSize({ width, height: 768 });
        for (const locale of ['en', 'ru', 'tr', 'vi', 'zh-CN', 'ko']) {
            const bar = await page.evaluate(async language => {
                await window.InoRobotI18n.setLocale(language);
                await document.fonts.ready;
                await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                const dock = document.getElementById('panel-launcher');
                const buttons = [...dock.querySelectorAll('button')].filter(n => n.getClientRects().length);
                const top = document.getElementById('topbar');
                const actions = top.querySelector('.topbar-right');
                return {
                    scroll: dock.scrollWidth - dock.clientWidth,
                    header: Math.max(top.scrollWidth - top.clientWidth, actions.scrollWidth - actions.clientWidth),
                    title: top.querySelector('.app-title').checkVisibility({ checkVisibilityCSS: true }),
                    unlabeled: buttons.filter(n => !n.title && !n.getAttribute('aria-label') && getComputedStyle(n).fontSize === '0px').length,
                    icons: buttons.filter(n => n.textContent.trim() && getComputedStyle(n).fontSize === '0px').length,
                    dot: document.getElementById('status-dot').checkVisibility({ checkVisibilityCSS: true }),
                    status: document.getElementById('stat-status').checkVisibility({ checkVisibilityCSS: true })
                };
            }, locale);
            const context = locale + ' at ' + width;
            expect.soft(bar.unlabeled, context).toBe(0);
            expect.soft(bar.dot, context).toBe(true);
            if (width >= 768) expect.soft(bar.scroll, context).toBe(0);
            if (width > 720) {
                expect.soft(bar.header, context).toBe(0);
                expect.soft(bar.title, context).toBe(true);
            }
            if (width === 320) expect.soft(bar.status, context).toBe(false);
            if (width === 1920) expect.soft(bar.icons, context).toBe(0);
        }
    }
    expect(await page.evaluate(() => window.dockResizeWarnings)).toEqual([]);
    const panels = {
        'program-panel': '[data-panel-toggle="program-panel"]',
        'io-simulator-panel': '#btn-io-simulator',
        'interference-zone-panel': '[data-panel-toggle="interference-zone-panel"]',
        'virtual-controller-panel': '[data-panel-toggle="virtual-controller-panel"]',
        'workobject-panel': '[data-panel-toggle="workobject-panel"]',
        'tcp-profile-panel': '[data-panel-toggle="tcp-profile-panel"]',
        'collaboration-panel': '[data-panel-toggle="collaboration-panel"]',
        'conveyor-tracking-dialog': '#btn-conveyor-tracking'
    };
    for (const [width, height] of [[1024, 600], [320, 540]]) {
        await page.setViewportSize({ width, height });
        for (const locale of ['en', 'ru', 'tr', 'vi', 'zh-CN', 'ko']) {
            const problems = await page.evaluate(async ({ locale, panels }) => {
                await window.InoRobotI18n.setLocale(locale);
                await document.fonts.ready;
                const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
                const ctx = document.createElement('canvas').getContext('2d');
                const issues = [];
                for (const [id, opener] of Object.entries(panels)) {
                    const root = document.getElementById(id);
                    if (!root.getClientRects().length) document.querySelector(opener).click();
                    await frame();
                    if (!root.getClientRects().length) issues.push(id + ': closed');
                    const controls = root.querySelectorAll('button, h2, select, .program-point-section, .program-step-empty, .io-simulator-status');
                    for (const node of controls) {
                        if (!node.clientWidth || !node.clientHeight || !node.checkVisibility({ checkVisibilityCSS: true })) continue;
                        const style = getComputedStyle(node);
                        const text = node.selectedOptions?.[0]?.textContent ?? node.innerText;
                        const key = [id, node.id || node.className, text.slice(0, 65)].join(' ');
                        if (node.matches('select')) {
                            ctx.font = style.font;
                            const space = node.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
                                - (style.appearance === 'none' ? 0 : 17);
                            if (ctx.measureText(text).width > space + 2) issues.push(key);
                        } else if (node.scrollWidth > node.clientWidth + 3 || node.scrollHeight > node.clientHeight + 3) {
                            issues.push(key);
                        }
                    }
                    if (id === 'io-simulator-panel') {
                        const [first, second] = root.querySelectorAll('.io-simulator-status');
                        if (first.getBoundingClientRect().bottom > second.getBoundingClientRect().top + 1) issues.push('IO messages overlap');
                    }
                    if (id === 'virtual-controller-panel' && locale !== 'ko' && /[가-힣]/.test(root.innerText)) issues.push('untranslated controller');
                    (root.querySelector('[data-panel-action="hide"]') || document.querySelector(opener)).click();
                }
                return issues;
            }, { locale, panels });
            expect(problems, locale + ' at ' + width).toEqual([]);
        }
    }
    expect(errors).toEqual([]);
});

test('좁은 창에서 가져오기·모델 변경·곡선 궤적의 언어를 바꿔도 설정과 버튼을 유지한다', async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width: 320, height: 540 });
    await page.goto('/2_3DSimulation/');
    const language = locale => page.evaluate(value => window.InoRobotI18n.setLocale(value), locale);
    await page.locator('#model-select').selectOption('robot:IR-S4-40Z15');
    await page.locator('#model-tree .model-tree-button').first().waitFor({ state: 'attached' });
    await page.locator('#loading-overlay').waitFor({ state: 'hidden' });
    await language('tr');
    const filename = 'RobotFixture_Assembly_2026-11-16_Revision_3_Outdoor_Highpower_R10H.stl';
    await page.locator('#input-import-3d').setInputFiles([filename, 'Frame.stl'].map(name => ({
        name, mimeType: 'application/octet-stream', buffer: Buffer.from('geometry')
    })));
    const file = page.locator('#import-file-summary');
    await expect(file).toBeVisible();
    await page.locator('#import-placement').selectOption('tcp');
    await language('ru');
    await expect(page.locator('#import-quality-note')).toContainText(/[а-я]/i);
    await expect(page.locator('#import-placement')).toHaveValue('tcp');
    await expect(file).toContainText(filename);
    await expect(file).not.toContainText(/[가-힣]/);
    expect(await file.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
    await page.locator('#btn-close-import').click();

    await language('ko');
    await page.locator('#model-select').selectOption('robot:IR-R10H-120');
    const choice = page.locator('#robot-model-choice-dialog');
    await expect(choice).toBeVisible();
    await language('ru');
    await expect(choice.locator('#robot-model-choice-description')).toContainText(/[а-я]/i);
    await expect(choice).not.toContainText(/[가-힣]/);
    expect(await choice.locator('button').evaluateAll(nodes => nodes.filter(node =>
        node.scrollWidth > node.clientWidth + 2).map(node => node.id))).toEqual([]);
    await page.locator('#btn-cancel-robot-model-choice').click();

    await page.locator('[data-panel-toggle="program-panel"]').click();
    await page.locator('#program-curve-trajectory').click();
    const step = page.locator('#trajectory-step');
    await step.click();
    await step.press('Control+a');
    await page.keyboard.insertText('7');
    await step.blur();
    await expect(step).toHaveValue('7');
    await language('en');
    await expect(page.locator('#trajectory-step')).toHaveValue('7');
    await expect(page.locator('#curve-trajectory-panel')).not.toContainText(/[а-я가-힣]/i);
    expect(await page.locator('#trajectory-body').evaluate(body =>
        body.getBoundingClientRect().bottom <= body.nextElementSibling.getBoundingClientRect().top + 1)).toBe(true);
    await page.locator('#trajectory-close').click();
    await page.locator('#btn-sketch-mode').click();
    await expect(page.locator('#sketch-workbench')).toBeVisible();
    await language('ru');
    await expect(page.locator('#sketch-workbench-cancel')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#sketch-workbench-finish')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.sketch-workbench-header-tools').evaluate(el => el.clientWidth)).toBeGreaterThan(56);
});
