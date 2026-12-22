import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

test.beforeEach(async ({ page }) => {
    await page.goto('/3_ToolSelector/?lang=ko', { waitUntil: 'domcontentloaded' });
});

async function calculate(page, fields) {
    for (const [name, value] of Object.entries(fields)) {
        await page.locator('#d_' + name).fill(String(value));
    }
    await page.locator('#main-calculate').click();
}

// Read the downloaded bytes, not the inputs to the generator. Use the embedded
// ToUnicode map so these tests also detect missing or scrambled glyphs in search.
async function exportText(page, subject) {
    const button = page.locator(subject.endsWith('_D') ? '#cad-report-pdf' : '#tool-report-pdf');
    await expect(button).toBeVisible();
    const pending = page.waitForEvent('download', { timeout: 5000 });
    await button.click();
    const download = await pending;
    expect(download.suggestedFilename()).toMatch(new RegExp('^InoRobot_Tool_' + subject + '_\\d{4}-\\d{2}-\\d{2}\\.pdf$'));
    const body = (await readFile(await download.path())).toString('latin1');
    expect(body.startsWith('%PDF-1.7')).toBe(true);
    expect(body.match(/\/Type \/Page\b/g)).toHaveLength(1);
    expect(body).toContain('/MediaBox [0 0 595.28 841.89]');
    expect(body).toContain('/FontFile2');
    const xref = body.match(/startxref\n(\d+)\n%%EOF/);
    expect(body.slice(Number(xref[1]), Number(xref[1]) + 4)).toBe('xref');
    const cmap = new Map([...body.matchAll(/<([a-f0-9]{4})> <([a-f0-9]{4})>/g)]
        .map(([, id, code]) => [id, String.fromCharCode(parseInt(code, 16))]));
    const lines = [...body.matchAll(/<([a-f0-9]+)> Tj/g)]
        .map(([, run]) => run.match(/.{4}/g).map(id => cmap.get(id) || '\ufffd').join(''));
    const text = lines.join('\n');
    expect(text).not.toMatch(/�|NaN|undefined|Infinity/);
    expect(text).toContain('kg·m²');
    return text;
}

test('직접 입력은 6개 언어로 현재 판정만 내보내고 수치 초과·SCARA 적용 축을 구분한다', async ({ page }) => {
    const button = page.locator('#tool-report-pdf');
    await expect(button).toBeHidden();
    await calculate(page, { m: '' });
    await expect(button).toBeHidden();
    await page.locator('#robot').selectOption({ label: 'R25' });
    await calculate(page, { m: 5, lx: 450, ly: 0, lz: 0, ixx: 0.01, iyy: 0.01, izz: 0.01 });
    await expect(page.locator('#overall')).toContainText('매뉴얼 적용 범위 확인 필요');
    for (const locale of ['ko', 'en', 'zh-CN', 'vi', 'tr', 'ru']) {
        await page.evaluate(code => window.InoRobotI18n.setLocale(code), locale);
        const text = await exportText(page, 'R25_A');
        expect(text).toContain(await page.locator('#overall').innerText());
        expect(text).toContain('450 mm');
        if (locale !== 'ko') expect(text).not.toMatch(/[가-힣]/);
    }
    await page.evaluate(() => window.InoRobotI18n.setLocale('ko'));
    await page.locator('#d_m').fill('25.0001');
    await expect(button).toBeHidden();
    await calculate(page, { lx: 0 });
    const over = await exportText(page, 'R25_A');
    expect(over).toContain('부적합');
    expect(over).toContain('25.0001 kg');
    expect(over).toContain('>100%');
    await page.locator('#robot').selectOption({ label: 'S7' });
    await expect(button).toBeHidden();
    await calculate(page, { m: 4, lx: 50, lz: 100, izz: 0.0012 });
    const scara = await exportText(page, 'S7_A');
    expect(scara).toContain('J4');
    expect(scara).toContain('0.0112 kg·m²');
    expect(scara).not.toMatch(/Ixx|Iyy|J5|J6|손목 부하 곡선/);
});

test('손목 곡선은 같은 계산의 기준 질량, 부하점과 원문 그림을 담고 적용 제외 상태를 구분한다', async ({ page }) => {
    const robot = page.locator('#robot');
    await robot.selectOption({ label: 'R10-140' });
    await calculate(page, { m: 8, lx: 120, ly: 0, lz: 160, ixx: 0.03, iyy: 0.02, izz: 0.01 });
    const selected = await exportText(page, 'R10-140_A');
    expect(selected).toContain('손목 부하 곡선');
    expect(selected).toContain('Fig. 1-7');
    expect(selected).toContain('5 kg');
    expect(selected).toContain('8 kg');
    expect(selected).toContain('10 kg');
    expect(selected).toContain('a 160 mm');
    expect(selected).toContain('b 120 mm');
    expect(selected).toContain('계산 영역');
    expect(selected).toContain(await page.locator('#overall').innerText());

    await calculate(page, { m: 10.0001 });
    const overload = await exportText(page, 'R10-140_A');
    expect(overload).toContain('손목 부하 곡선');
    expect(overload).toContain('허용 질량 초과');
    expect(overload).toContain('a 160 mm');
    expect(overload).not.toContain('계산 영역');

    await calculate(page, { m: 8, lz: -5 });
    const behind = await exportText(page, 'R10-140_A');
    expect(behind).toContain('플랜지 뒤쪽');
    expect(behind).toContain('a -5 mm');
    expect(behind).not.toContain('계산 영역');
});

test('음수 무게중심은 정적 부하와 그래프를 구분하고 두 축의 거리를 화면과 PDF에 표시한다', async ({ page }) => {
    await page.locator('#robot').selectOption({ label: 'R25' });
    await calculate(page, { m: 8.648, lx: -24.76941, ly: -32.00192, lz: -25.91263,
        ixx: 0.905075, iyy: 0.056632, izz: 0.915362 });
    const summary = page.locator('#summary');
    const chart = page.locator('#wrist-chart');
    await expect(page.locator('#overall')).toHaveText('정적 부하 기준 적합');
    await expect(chart.locator('.wrist-point, .wrist-current, .wrist-alert')).toHaveCount(0);
    await expect(chart.locator('.wrist-coordinates')).toContainText('a -25.9 mm');
    await expect(chart).toContainText('플랜지 뒤쪽');
    await expect(summary).toContainText('105.2 mm');
    await expect(summary).toContainText('40.5 mm');
    await expect(summary).toContainText('123 + Z');
    const pdf = await exportText(page, 'R25_A');
    for (const text of ['J5 축과 무게중심 간 최대 거리', 'J6 축과 무게중심 간 수직 거리', 'J6 회전 시', 'XY 평면']) {
        await expect(summary).toContainText(text);
        expect(pdf).toContain(text);
    }
    expect(pdf).toContain('정적 부하 기준 적합');
    expect(pdf).toContain('123 mm');
    expect(pdf).toContain('플랜지 장착면 중심');
    expect(pdf).toContain('플랜지 뒤쪽');
    expect(pdf).not.toMatch(/매뉴얼 적용 범위|계산 영역|곡선 안/);
    await calculate(page, { lz: -900 });
    await expect(page.locator('#overall')).toContainText('부적합');
    const over = await exportText(page, 'R25_A');
    expect(over).toContain('부적합');
    expect(over).not.toContain('곡선 안');
});

test('재질별 밀도와 블록 자체 관성 합계를 구분하고 다수 블록도 한 장으로 요약한다', async ({ page }) => {
    await page.locator('[data-mode="calc"]').click();
    for (const [index, values] of [[100, 50, 60], [30, 40, 44]].entries()) {
        if (index) {
            await page.locator('#mode-calc .btn.sec').click();
            await page.locator('#blocks select').last().selectOption('steel');
        }
        for (const [axis, value] of values.entries()) {
            await page.locator('[data-k="' + 'xyz'[axis] + '"]').last().fill(String(value));
        }
    }
    await page.locator('#main-calculate').click();
    const blocks = await exportText(page, 'R25_B');
    expect(blocks).toContain('2.7–7.87 g/cm³');
    expect(blocks).toContain('1.2255 kg');
    await page.locator('[data-mode="shape"]').click();
    await expect(page.locator('#tool-report-pdf')).toBeHidden();
    for (let i = 0; i < 6; i++) {
        if (i) await page.locator('#mode-shape .btn.sec').click();
        for (const [field, value] of Object.entries({ m: i + 1, x: 48 + i * 8, y: 60 + i * 2, z: 130 - i * 12 })) {
            await page.locator('[data-sk="' + field + '"]').last().fill(String(value));
        }
    }
    await page.locator('#main-calculate').click();
    const shape = await exportText(page, 'Inertia_C');
    expect(shape).toContain('21 kg');
    expect(shape).toContain('0.022528');
    expect(shape).toContain('로봇 적합성은 반영하지 않았습니다');
    expect(shape.match(/#\d+/g)).toEqual(['#6', '#5', '#4', '#3', '#2']);
    expect(shape).not.toMatch(/정적 부하 기준 적합|R25|손목 부하 곡선/);
});

test('CAD는 도면 이름을 제외하고 두 관성 기준을 보존하며 미완료 편집 중 내보내지 않는다', async ({ page }) => {
    const button = page.locator('#cad-report-pdf');
    await page.locator('[data-mode="cad"]').click();
    const fixture = fileURLToPath(new URL('../../0_Home/guide-assets/Single_VAC_Tool.step', import.meta.url));
    await page.locator('#cad-step-file').setInputFiles(fixture);
    await expect(button).toBeHidden();
    await page.locator('#cad-calculate').click({ timeout: 18000 });
    const cad = await exportText(page, 'R25_D');
    expect(cad).toContain('손목 부하 곡선');
    expect(cad).toContain('계산 곡선이 확대 범위 밖에 있습니다.');
    expect(cad).toContain('CAD 원점 기준');
    await expect(page.locator('#cad-robot-summary')).toContainText('CAD 원점 기준');
    expect(cad).toContain('부하중심 기준');
    expect(cad).toContain('툴 원점 기준');
    expect(cad).toContain('0.00017');
    expect(cad).toContain('0.000296');
    expect(cad).not.toContain('Single_VAC_Tool');
    await page.locator('#cad-j5off').fill('');
    await expect(button).toBeHidden();
    await page.locator('#cad-robot').selectOption({ label: 'S25' });
    expect(await exportText(page, 'S25_D')).not.toMatch(/J5|J6/);
    await page.locator('[data-vector="origin"][data-axis="x"]').fill('');
    await expect(button).toBeHidden();
    await page.locator('#cad-calculate').click();
    await expect(button).toBeHidden();
});

test('모바일에서 실패한 PDF 모듈을 다시 가져오고 재시도한다', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await calculate(page, { m: 3 });
    const button = page.locator('#tool-report-pdf');
    const bounds = await button.boundingBox();
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(360);
    await page.route('**/3_ToolSelector/tool-report.mjs*', route => route.abort(), { times: 1 });
    await button.click();
    await expect(page.locator('#result .report-error')).toBeVisible();
    expect(await exportText(page, 'R25_A')).toContain('3 kg');
    await expect(page.locator('#result .report-error')).toBeHidden();
});

test('PDF 글꼴 요청 중 입력을 바꾸면 지난 결과를 다운로드하지 않는다', async ({ page }) => {
    await calculate(page, { m: 3 });
    let downloads = 0;
    page.on('download', () => downloads++);
    await page.route('**/3_ToolSelector/report-fonts/kr.json*', async route => {
        await page.locator('#d_m').fill('4');
        await route.continue();
    }, { times: 1 });
    const font = page.waitForResponse('**/3_ToolSelector/report-fonts/kr.json*');
    await page.locator('#tool-report-pdf').click();
    await (await font).finished();
    await expect(page.locator('#tool-report-pdf')).toBeHidden();
    await page.locator('#main-calculate').click();
    expect(await exportText(page, 'R25_A')).toContain('4 kg');
    expect(downloads).toBe(1);
});
