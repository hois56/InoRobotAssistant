import { test, expect } from '@playwright/test';

const families = { ko: 'Noto Sans KR', 'zh-CN': 'Noto Sans SC', en: 'Noto Sans', vi: 'Noto Sans', tr: 'Noto Sans', ru: 'Noto Sans' };

async function checkFonts(page, selectors, locale) {
    const result = await page.evaluate(async ({ selectors, family }) => {
        await document.fonts.ready;
        const mismatches = [];
        for (const selector of selectors) {
            const elements = document.querySelectorAll(selector);
            if (!elements.length) mismatches.push(selector + ' missing');
            for (const element of elements) {
                const font = getComputedStyle(element).fontFamily.split(',')[0].replaceAll('"', '');
                if (font !== family) mismatches.push(selector + ' ' + font);
            }
        }
        return [...new Set(mismatches)];
    }, { selectors: ['body', ...selectors], family: families[locale] });
    expect.soft(result, page.url() + ' ' + locale).toEqual([]);
}

test('웹폰트는 외부 연결 없이 여섯 언어의 제목, 필터와 버튼에 적용된다', async ({ page }) => {
    await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
    await page.goto('/1_RobotModelSelect/');
    await expect(page.locator('.filter-option').first()).toBeVisible();
    for (const [locale, family] of Object.entries(families)) {
        await page.locator('#inorobot-language-select').selectOption(locale);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await checkFonts(page, ['header h1', '#reset-btn', '.filter-option', '.cart-toggle-label', '#cart-badge'], locale);
        const loaded = await page.evaluate(async family => {
            const text = document.querySelector('header h1').textContent + ' 123';
            return (await document.fonts.load('600 16px "' + family + '"', text)).length;
        }, family);
        expect.soft(loaded, locale).toBeGreaterThan(0);
    }
});

test('툴 선정 판정 결과와 CAD 점 찍기 버튼이 본문 글꼴을 따른다', async ({ page }) => {
    await page.goto('/3_ToolSelector/');
    await page.fill('#d_m', '1');
    await page.click('#main-calculate');
    await expect(page.locator('#summary b').first()).toBeVisible();
    await checkFonts(page, ['#summary b', '#overall', '.info-icon'], 'ko');
    await page.click('[data-mode="cad"]');
    await checkFonts(page, ['.cad-pick-button', '#cad-calculate'], 'ko');
});

test('시뮬레이션 패널과 조작 버튼은 언어를 바꾸면 같은 글꼴로 전환된다', async ({ page }) => {
    await page.goto('/2_3DSimulation/');
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await expect(page.locator('[data-panel-toggle="jog-panel"]')).toBeEnabled();
    for (const locale of ['ko', 'zh-CN', 'en']) {
        await page.evaluate(locale => window.InoRobotI18n.setLocale(locale, { persist: false }), locale);
        await checkFonts(page, ['#model-tree-count', '.jog-reset-btn', '.io-simulator-mapping-button',
            '.measurement-action-row button', '#shape-type', '.shape-primary-button', '.collaboration-field input',
            '.position-points-toolbar button', '#program-add-io-output', '.interference-zone-state',
            '#view-background-label', '#btn-reset-tcp-profile'], locale);
    }
});
