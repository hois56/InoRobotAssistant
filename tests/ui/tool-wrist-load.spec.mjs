import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';

async function loadSelector(page) {
    await page.addInitScript(() => localStorage.setItem('inorobot.locale', 'ko'));
    await page.goto('/3_ToolSelector/', { waitUntil: 'domcontentloaded' });
    await page.locator('#robot').selectOption({ label: 'R10-140' });
}

async function calculate(page, fields) {
    for (const [name, value] of Object.entries(fields)) {
        await page.locator('#d_' + name).fill(String(value));
    }
    await page.locator('#main-calculate').click();
}

test('계산 전에도 선택한 모델의 기준 곡선이 보이고 입력하면 질량과 무게중심이 바로 갱신된다', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('inorobot.locale', 'ko'));
    await page.goto('/3_ToolSelector/', { waitUntil: 'domcontentloaded' });
    const chart = page.locator('#wrist-chart');
    const result = page.locator('#result');
    await expect(chart.locator('.wrist-labels text')).toHaveText(['10 kg', '15 kg', '25 kg'], { timeout: 1600 });
    await expect(chart.locator('.wrist-flange')).toBeVisible();
    await expect(chart.locator('.wrist-alert, .wrist-point, .wrist-fill, .wrist-coordinates')).toHaveCount(0);
    await expect(result).toBeHidden();
    await page.locator('#d_m').fill('5');
    await page.locator('#d_lx').fill('50');
    await expect(chart.locator('.wrist-current-label')).toHaveText('5 kg');
    await expect(chart.locator('.wrist-coordinates')).toContainText('b 50.0 mm');
    await expect(result).toBeHidden();
    await page.locator('#main-calculate').click();
    await expect(result).toBeVisible();
    await page.locator('#d_m').fill('8');
    await expect(result).toBeHidden();
    await expect(chart.locator('.wrist-current-label')).toHaveText('8 kg');
    await page.locator('#robot').selectOption({ label: 'R10-140' });
    await expect(chart.locator('.wrist-header strong')).toContainText('R10-140');
    await expect(chart.locator('.wrist-reference [data-mass="8"]')).toHaveCount(1);
    await expect(chart.locator('.wrist-alert')).toHaveCount(0);
    await page.locator('#d_m').fill('');
    await expect(chart.locator('.wrist-labels text')).toHaveText(['5 kg', '8 kg', '10 kg']);
    await expect(chart.locator('.wrist-point, .wrist-fill, .wrist-solid')).toHaveCount(0);
    await page.locator('#robot').selectOption({ label: 'S4' });
    await expect(chart).toBeHidden();
    await page.locator('#robot').selectOption({ label: 'R4' });
    await expect(chart.locator('.wrist-flange')).toBeVisible();
    await page.locator('[data-mode="shape"]').click();
    await expect(chart).toBeHidden();
});

test('질량 입력 오류와 기준 곡선을 재계산 없이 6개 언어로 전환한다', async ({ page }) => {
    await loadSelector(page);
    await page.locator('#main-calculate').click();
    const errors = {
        ko: '부하 질량은 0보다 커야 합니다.',
        en: 'Load mass must be greater than 0.',
        'zh-CN': '负载质量必须大于 0。',
        vi: 'Khối lượng tải phải lớn hơn 0.',
        tr: 'Yük kütlesi 0’dan büyük olmalıdır.',
        ru: 'Масса нагрузки должна быть больше 0.'
    };
    for (const [locale, message] of Object.entries(errors)) {
        await page.evaluate(code => window.InoRobotI18n.setLocale(code), locale);
        await expect(page.locator('#overall')).toContainText(message, { timeout: 1300 });
        await expect(page.locator('#wrist-chart .wrist-reference path')).toHaveCount(3);
        await expect(page.locator('#wrist-chart .wrist-point, #wrist-chart .wrist-fill, #restable tr')).toHaveCount(0);
        if (locale !== 'ko') expect(await page.locator('#wrist-chart').innerText()).not.toMatch(/[가-힣]/);
    }
});

test('거리·관성·블록 입력 오류는 번역되며 잘못된 값으로 계산 영역을 그리지 않는다', async ({ page }) => {
    await loadSelector(page);
    const result = page.locator('#overall');
    await calculate(page, { m: 2, lx: '' });
    await expect(result).toContainText('무게중심 좌표에 숫자를 입력하세요.');
    await calculate(page, { lx: 10, ixx: -1 });
    await expect(result).toContainText('관성모멘트는 0 이상이어야 합니다.');
    await page.locator('[data-mode="calc"]').click();
    await expect(page.locator('#wrist-chart .wrist-flange')).toBeVisible();
    await page.locator('#main-calculate').click();
    await expect(result).toContainText('블록 치수는 0보다 커야 합니다.');
    await expect(page.locator('#wrist-chart .wrist-fill')).toHaveCount(0);
    await page.locator('[data-mode="shape"]').click();
    await page.locator('#main-calculate').click();
    await expect(result).toContainText('블록 질량은 0보다 커야 합니다.');
    await expect(page.locator('#wrist-chart')).toBeHidden();
});

test('R10-140 그림 1-7의 8 kg 곡선 밖에서 X·Y 편심 방향에 따라 적합 판정이 바뀌지 않는다', async ({ page }) => {
    await loadSelector(page);
    await calculate(page, { m: 8, lx: 120, ly: 0, lz: 160 });
    const x = await page.locator('#restable').innerText();
    await expect(page.locator('#overall')).toContainText('부적합');
    await calculate(page, { lx: 0, ly: 120 });
    expect(await page.locator('#restable').innerText()).toBe(x);
    await expect(page.locator('#overall')).toContainText('부적합');
    await expect(page.locator('#wrist-chart .wrist-alert')).toContainText('계산 곡선 초과');
    await expect(page.locator('#wrist-chart .wrist-point')).toBeVisible();
});

test('R25 5 kg 그래프의 플랜지 중심이 원점이고 오른쪽 표 없이 무게중심과 전체 곡선을 보여 준다', async ({ page }) => {
    await loadSelector(page);
    await page.locator('#robot').selectOption({ label: 'R25' });
    await calculate(page, { m: 5, lx: 50, ly: 0, lz: 0, ixx: 0.01, iyy: 0.01, izz: 0.01 });
    const chart = page.locator('#wrist-chart');
    await expect(chart.locator('.wrist-info, dl, .wrist-status, .wrist-alert')).toHaveCount(0, {timeout: 1200});
    await expect(chart.locator('.wrist-solid')).toHaveText('5 kg · 계산 영역');
    await expect(chart.locator('svg .wrist-current-label')).toHaveText('5 kg', { timeout: 1200 });
    expect(await chart.evaluate(el => {
        const label = el.querySelector('.wrist-current-label');
        const fill = el.querySelector('.wrist-fill');
        const box = label.getBBox();
        return getComputedStyle(label).fill === getComputedStyle(el.querySelector('.wrist-current')).stroke &&
            fill.isPointInFill(new DOMPoint(box.x + box.width, box.y));
    })).toBe(true);
    await expect(chart.locator('.wrist-coordinates')).toContainText('b 50.0 mm');
    await expect(chart.locator('.wrist-point')).toBeVisible();
    // The result scrolls into view smoothly. Measure all five boxes in one frame.
    const [wrist, origin, point, curve, plot] = await chart.evaluate(el =>
        ['.wrist-flange', '.wrist-origin', '.wrist-point', '.wrist-current', '.wrist-plot']
            .map(selector => el.querySelector(selector).getBoundingClientRect().toJSON()));
    expect(wrist.x + wrist.width).toBeCloseTo(origin.x + origin.width / 2, 0);
    expect(wrist.y + wrist.height / 2).toBeCloseTo(origin.y + origin.height / 2, 0);
    expect(point.x + point.width / 2).toBeCloseTo(origin.x + origin.width / 2, 0);
    expect(point.y).toBeLessThan(origin.y);
    expect(curve.y).toBeGreaterThan(plot.y);
    expect(curve.x + curve.width).toBeLessThan(plot.x + plot.width);
    await calculate(page, { lx: 450 });
    await expect(page.locator('#overall')).toHaveText('매뉴얼 적용 범위 확인 필요');
    await expect(chart.locator('.wrist-alert')).toHaveCount(1);
});

test('설정 질량이 기준 질량과 같거나 가까울 때 그래프의 숫자가 중복되거나 겹치지 않는다', async ({ page }) => {
    await loadSelector(page);
    await page.locator('#robot').selectOption({ label: 'R25' });
    const plot = page.locator('#wrist-chart svg');
    await calculate(page, { m: 10 });
    await expect(plot.locator('.wrist-current-label')).toHaveText('10 kg');
    await expect(plot.getByText('10 kg', { exact: true })).toHaveCount(1);
    await expect(plot.locator('.wrist-reference path')).toHaveCount(3);
    await calculate(page, { m: 9.7 });
    await expect(plot.locator('.wrist-current-label')).toHaveText('9.7 kg');
    await expect(plot.getByText('10 kg', { exact: true })).toBeVisible();
    expect(await plot.evaluate(svg => {
        const active = svg.querySelector('.wrist-current-label').getBBox();
        return [...svg.querySelectorAll('.wrist-labels text')].every(el => {
            const ref = el.getBBox();
            return ref.x + ref.width <= active.x || ref.y + ref.height <= active.y || active.y + active.height <= ref.y;
        });
    })).toBe(true);
    await calculate(page, { m: 26 });
    await expect(plot.locator('.wrist-fill, .wrist-current-label')).toHaveCount(0);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.locator('#robot').selectOption({ label: 'R16' });
    await calculate(page, { m: 16 });
    await expect(plot.locator('.wrist-current-label')).toHaveText('16 kg');
    expect(await plot.evaluate(svg => {
        const fill = svg.querySelector('.wrist-fill').getBBox();
        const label = svg.querySelector('.wrist-current-label').getBBox();
        return label.x > fill.x + fill.width && label.x + label.width < svg.viewBox.baseVal.width;
    })).toBe(true);
});

test('편심이 없어도 J6 회전 중 J5에 걸리는 Ixx를 검사한다', async ({ page }) => {
    await loadSelector(page);
    await calculate(page, { m: 8, lz: 150, ixx: 0.12, iyy: 0.04, izz: 0.1 });
    await expect(page.locator('#restable tr').nth(3).locator('td').last()).toHaveText('NG', { timeout: 1500 });
    await expect(page.locator('#wrist-chart .wrist-alert')).toContainText('툴 자체 관성');
    await expect(page.locator('#overall')).toContainText('부적합');
});

test('모델 변경이나 입력 오류 뒤에 다른 조건의 결과가 남지 않는다', async ({ page }) => {
    await loadSelector(page);
    await calculate(page, { m: 5, lz: 30 });
    await page.locator('#robot').selectOption({ label: 'S4' });
    await expect(page.locator('#result')).toBeHidden({ timeout: 1500 });
    await calculate(page, { m: 2 });
    await expect(page.locator('#restable tr')).toHaveCount(2);
    await expect(page.locator('#wrist-manual-button')).toBeHidden();
    await expect(page.locator('#wrist-chart')).toBeHidden();
    await calculate(page, { m: '' });
    await expect(page.locator('#restable tr')).toHaveCount(0);
});

test('R11은 표의 11.3 kg 한도와 그림 1-13의 11 kg 기준선을 구분한다', async ({ page }) => {
    await loadSelector(page);
    await page.locator('#robot').selectOption({ label: 'R11' });
    await calculate(page, { m: 11.2, lz: 10 });
    expect(await page.locator('#restable tr').first().locator('td').nth(2).innerText()).toBe('11.30 kg');
    await expect(page.locator('#wrist-chart [data-mass="11"]')).toHaveCount(1);
    await expect(page.locator('#overall')).toContainText('확인 필요');
    await calculate(page, { m: 11.31 });
    await expect(page.locator('#overall')).toContainText('부적합');
});

test('11개 모델은 계산 전에도 해당 매뉴얼의 그림과 원문 페이지를 연다', async ({ page }) => {
    await loadSelector(page);
    const figures = {
        R4: [27, '1-10'], R4H: [27, '1-11'], R7H: [31, '2-8'], 'R10-110': [31, '1-12'],
        'R10-140': [27, '1-7'], R10H: [32, '1-14'], R11: [32, '1-13'], R15H: [29, '2-8'],
        R16: [30, '2-9'], R20H: [30, '2-9'], R25: [30, '2-8']
    };
    for (const [label, [number, figure]] of Object.entries(figures)) {
        await page.locator('#robot').selectOption({ label });
        await page.locator('#wrist-manual-button').click();
        const dialog = page.getByRole('dialog');
        await expect(dialog).toHaveAccessibleName(label + ' · 손목 부하 곡선 · Fig. ' + figure);
        await expect(dialog.locator('img')).toHaveAttribute('src', './wrist-curves/' + label + '.png');
        await dialog.locator('img').evaluate(image => image.decode());
        expect((await dialog.locator('a').getAttribute('href')).endsWith('#page=' + number)).toBe(true);
        await page.keyboard.press('Escape');
    }
});

test('블록과 직접 입력에서 같은 툴은 같은 판정을 받고 모드 C에서는 곡선을 숨긴다', async ({ page }) => {
    await loadSelector(page);
    await page.locator('[data-mode="calc"]').click();
    for (const [key, value] of Object.entries({ x: 100, y: 100, z: 100, cx: -30, cy: 40, cz: 80 })) {
        await page.locator('input[data-k="' + key + '"]').fill(String(value));
    }
    await expect(page.locator('#wrist-chart .wrist-current-label')).toHaveText('2.7 kg');
    await expect(page.locator('#wrist-chart .wrist-coordinates')).toContainText('b 50.0 mm');
    await expect(page.locator('#result')).toBeHidden();
    await page.locator('#main-calculate').click();
    const rows = await page.locator('#restable').innerText();
    await expect(page.locator('#wrist-chart .wrist-coordinates')).toContainText('b 50.0 mm');
    await expect(page.locator('#wrist-chart .wrist-current-label')).toHaveText('2.7 kg');
    await page.locator('[data-mode="direct"]').click();
    await calculate(page, { m: 2.7, lx: -30, ly: 40, lz: 80, ixx: 0.0045, iyy: 0.0045, izz: 0.0045 });
    expect(await page.locator('#restable').innerText()).toEqual(rows);
    await expect(page.locator('#overall')).toHaveText('정적 부하 기준 적합');
    await page.locator('[data-mode="shape"]').click();
    await page.locator('#sblocks input').evaluateAll(inputs => inputs.forEach(i => i.value = '10'));
    await page.locator('#main-calculate').click();
    await expect(page.locator('#wrist-chart')).toBeHidden();
    await expect(page.locator('#restable tr')).toHaveCount(3);
});

test('CAD 계산은 모델 전환과 잘못된 J5 거리를 반영하며 SCARA에서 손목 곡선을 제외한다', async ({ page }) => {
    const step = fileURLToPath(new URL('../../0_Home/guide-assets/Single_VAC_Tool.step', import.meta.url));
    await loadSelector(page);
    await page.locator('[data-mode="cad"]').click();
    await expect(page.locator('#wrist-chart')).toBeHidden();
    await expect(page.locator('#cad-robot-result')).toBeHidden();
    await expect(page.locator('#cad-wrist-chart .wrist-flange')).toBeVisible();
    await expect(page.locator('#cad-wrist-chart .wrist-point, #cad-wrist-chart .wrist-fill')).toHaveCount(0);
    await page.locator('#cad-robot').selectOption({ label: 'R4' });
    await expect(page.locator('#cad-wrist-chart .wrist-header strong')).toContainText('R4');
    await page.locator('#cad-robot').selectOption({ label: 'R25' });
    await page.locator('#cad-step-file').setInputFiles(step);
    await expect(page.locator('#cad-calculate')).toBeEnabled({ timeout: 20000 });
    await page.locator('#cad-calculate').click();
    await expect(page.locator('#cad-wrist-chart .wrist-flange')).toBeVisible();
    await expect(page.locator('#cad-wrist-chart .wrist-labels text')).toHaveCount(3);
    await expect(page.locator('#cad-wrist-chart .wrist-info, #cad-wrist-chart dl')).toHaveCount(0);
    const area = page.locator('#cad-wrist-chart');
    const mass = (await area.locator('.wrist-solid').innerText()).split(' · ')[0];
    await expect(area.locator('.wrist-current-label')).toHaveText(mass);
    await area.getByRole('button', {name: '곡선 전체'}).click();
    await expect(area.locator('.wrist-current-label')).toHaveText(mass);
    await expect(area.locator('.wrist-sample')).toContainText('10 / 15 / 25 kg');
    const line = await area.locator('.wrist-current').boundingBox();
    const bounds = await area.locator('.wrist-plot').boundingBox();
    expect(line.x + line.width).toBeLessThan(bounds.x + bounds.width);
    await area.getByRole('button', {name: '손목 확대'}).click();
    await expect(area.locator('.wrist-labels text')).toHaveCount(3);
    await expect(area.locator('canvas, [data-view], [data-camera]')).toHaveCount(0);
    await page.locator('#cad-robot').selectOption({ label: 'R4' });
    await expect(page.locator('#cad-robot-table tr').last()).toContainText('0.067 kgm²');
    await page.locator('#cad-j5off').fill('-20');
    await page.locator('#cad-robot-calculate').click();
    await expect(page.locator('#cad-wrist-chart .wrist-flange')).toBeVisible();
    await expect(page.locator('#cad-wrist-chart .wrist-fill, #cad-wrist-chart .wrist-point')).toHaveCount(0);
    await expect(page.locator('#cad-robot-overall')).toHaveText('J5 거리는 0보다 커야 합니다.');
    await page.locator('#cad-robot').selectOption({ label: 'S4' });
    await expect(page.locator('#cad-robot-table tr')).toHaveCount(2);
    await expect(page.locator('#cad-wrist-chart')).toBeHidden();
    await expect(page.locator('#cad-wrist-manual-button')).toBeHidden();
});

test('휴대폰에서 언어를 바꿔도 입력점과 판정이 유지되고 그래프가 화면 너비에 맞는다', async ({ page }) => {
    await loadSelector(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await calculate(page, { m: 6.5, lx: 30, ly: -40, lz: 90 });
    const chart = page.locator('#wrist-chart');
    await expect(page.locator('#overall')).toHaveText('툴 자체 관성모멘트 확인 필요');
    for (const locale of ['en', 'ru', 'zh-CN', 'vi', 'tr', 'ko']) {
        await page.evaluate(code => window.InoRobotI18n.setLocale(code), locale);
        await expect(chart.locator('.wrist-coordinates')).toContainText('b 50.0 mm');
        await expect(chart.locator('.wrist-current-label')).toHaveText('6.5 kg');
        expect(await chart.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        if (locale !== 'ko') expect(await chart.innerText()).not.toMatch(/[가-힣]/);
    }
});

test('손목 차트는 11개 모델의 고품질 투영도만 불러오며 3D 전환 없이 무게중심을 표시한다', async ({ page }) => {
    const modelRequests = [];
    page.on('request', request => {
        const path = new URL(request.url()).pathname;
        if (/\/2_3DSimulation\/(models|studio-parts)\/|\/wrist-(model(-worker)?|view)\.mjs$/.test(path)) modelRequests.push(path);
    });
    await loadSelector(page);
    const chart = page.locator('#wrist-chart');
    const robots = ['R4', 'R4H', 'R7H', 'R10-110', 'R10-140', 'R10H', 'R11', 'R15H', 'R16', 'R20H', 'R25'];
    for (const label of robots) {
        await page.locator('#robot').selectOption({ label });
        await calculate(page, { m: 2, lx: -30, ly: 40, lz: 85 });
        await expect(chart.locator('.wrist-point')).toBeVisible();
        await expect(chart.locator('canvas, [data-view], [data-camera]')).toHaveCount(0);
        await expect(chart.locator('.wrist-coordinates')).toContainText('a 85.0 mm b 50.0 mm');
        const image = await chart.locator('.wrist-flange').evaluate(async node => {
            const img = new Image();
            img.src = node.href.baseVal;
            await img.decode();
            return [new URL(img.src).pathname.split('/').pop(), img.naturalWidth, img.naturalHeight];
        });
        expect(image).toEqual([label + '-flange.webp', 1280, 800]);
    }
    expect(modelRequests).toEqual([]);
});
