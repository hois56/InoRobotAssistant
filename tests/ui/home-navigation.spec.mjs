import { test, expect } from '@playwright/test';

const allTools = ['tool-model', 'tool-simulation', 'tool-tool', 'tool-project', 'tool-software', 'tool-document', 'tool-debuggingTool', 'tool-videos'];
const categoryTools = [
    ['tool-model', 'tool-tool', 'tool-document'],
    ['tool-simulation', 'tool-tool', 'tool-document'],
    ['tool-simulation', 'tool-project', 'tool-software', 'tool-document', 'tool-debuggingTool'],
    ['tool-model', 'tool-software', 'tool-document', 'tool-videos']
];

for (const [locale, labels] of Object.entries({
    ko: ['전체', '선정', '설계', '제어', '자료'],
    en: ['All', 'Selection', 'Design', 'Control', 'Resources'],
    'zh-CN': ['全部', '选型', '设计', '控制', '资料'],
    vi: ['Tất cả', 'Lựa chọn', 'Thiết kế', 'Điều khiển', 'Tài liệu'],
    tr: ['Tümü', 'Seçim', 'Tasarım', 'Kontrol', 'Kaynaklar'],
    ru: ['Все', 'Подбор', 'Проектирование', 'Управление', 'Материалы']
})) {
    test(`홈 업무 필터는 언어별로 정해진 도구만 순서대로 표시한다 (${locale})`, async ({ page }) => {
        await page.addInitScript(code => localStorage.setItem('inorobot.locale', code), locale);
        await page.setViewportSize({ width: locale === 'ko' ? 1440 : 360, height: 900 });
        await page.goto(`/0_Home/${locale}/`);
        const filters = page.locator('.tool-filters');
        const visibleTools = () => page.locator('.tool-card:visible h2').evaluateAll(titles => titles.map(title => title.id));
        const [all, ...categories] = labels;
        const allLabel = `${all} ${allTools.length}`;
        await expect(filters.getByRole('button')).toHaveText([allLabel, ...categories]);
        expect(await visibleTools()).toEqual(allTools);
        const expectedTools = [...categoryTools, allTools];
        for (const [index, label] of [...categories, allLabel].entries()) {
            const button = filters.getByRole('button', { name: label, exact: true });
            await button.focus();
            await button.press('Enter');
            await expect(button).toHaveAttribute('aria-pressed', 'true');
            await expect(filters.getByRole('button', { pressed: true })).toHaveCount(1);
            await expect(button).toBeFocused();
            expect(await visibleTools()).toEqual(expectedTools[index]);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}

test('홈의 각 도구는 카드 한 곳에서 열고 헤더에는 원본 로고를 표시한다', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/0_Home/ko/');

    const cards = page.locator('.tool-grid a.tool-link');
    await expect(cards).toHaveCount(allTools.length);
    const toolPaths = await cards.evaluateAll(links => links.map(link => link.pathname));
    const visiblePaths = await page.locator('a:visible').evaluateAll(links => links.map(link => link.pathname));
    for (const path of toolPaths) {
        expect.soft(visiblePaths.filter(candidate => candidate === path), path).toHaveLength(1);
    }

    const logo = page.getByRole('img', { name: 'INOVANCE', exact: true });
    await expect(logo).toHaveAttribute('src', '/1_RobotModelSelect/INOVANCE_Logo.png');
    expect(await logo.evaluate(image => getComputedStyle(image).filter)).toBe('none');
});

test('디버깅 툴 오른쪽의 동영상 가이드에서 스카라 영상 두 편을 연다', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/0_Home/ko/');
    const debugging = await page.locator('#tool-debuggingTool').boundingBox();
    const link = page.getByRole('link', { name: '동영상 가이드', exact: true });
    const guide = await page.locator('#tool-videos').boundingBox();
    expect(guide.y).toBeCloseTo(debugging.y, 0);
    expect(guide.x).toBeGreaterThan(debugging.x + debugging.width);
    const card = page.locator('.tool-card').filter({ has: link });
    await expect(card.locator('[data-site-card-version]')).toHaveText(/Ver \d{2}\.\d{2}\.\d{2}/);
    const history = card.getByRole('button', { name: '동영상 가이드 버전 기록' });
    await history.click();
    const dialog = page.getByRole('dialog', { name: '동영상 가이드' });
    await expect(dialog.getByText(/볼 스플라인 스크류 유지보수 영상 2편/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(history).toBeFocused();
    await link.click();
    await expect(page).toHaveURL(/\/Edu_Vedio\/$/);
    await expect(page.getByRole('heading', { level: 3 })).toHaveText(['설치 및 배선', '볼 스플라인 스크류 유지보수']);
    const videos = page.locator('video[controls][playsinline]');
    await expect(videos).toHaveCount(2);
    await page.setViewportSize({ width: 360, height: 780 });
    const first = await videos.nth(0).boundingBox();
    const second = await videos.nth(1).boundingBox();
    expect(second.y).toBeGreaterThan(first.y + first.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('동영상 가이드는 한국어에서만 한국어 자막본을 재생한다', async ({ page }) => {
    await page.goto('/Edu_Vedio/');
    const language = page.getByRole('combobox', { name: 'Language' });
    const videos = page.locator('.guide-grid video');
    const koreanCaptions = page.locator('[data-i18n="pages.videoGuides.captions"]');
    const sourcePaths = () => videos.evaluateAll(items => items.map(video => decodeURI(new URL(video.src).pathname)));
    const englishSources = [
        '/8_VideoGuide/SCARA/EN/Scara Robot-Installation and wiring_V1.0.mp4',
        '/8_VideoGuide/SCARA/EN/Scara Robot-Maintenance of ball spline screw-EN_V1.0.mp4'
    ];
    const koreanSources = [
        '/8_VideoGuide/SCARA/KR/scara-installation-ko-v1.1.mp4',
        '/8_VideoGuide/SCARA/KR/scara-ball-spline-ko-v1.1.mp4'
    ];

    for (const locale of ['en', 'zh-CN', 'vi', 'tr', 'ru']) {
        await language.selectOption(locale);
        expect(await sourcePaths()).toEqual(englishSources);
        await expect(koreanCaptions).toBeHidden();
    }
    await page.reload();
    await expect(language).toHaveValue('ru');
    expect(await sourcePaths()).toEqual(englishSources);

    await language.selectOption('ko');
    expect(await sourcePaths()).toEqual(koreanSources);
    await expect(koreanCaptions).toBeVisible();
});
