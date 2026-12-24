import { expect, test } from '@playwright/test';

const englishSources = [
    '/8_VideoGuide/SCARA/EN/Scara%20Robot-Installation%20and%20wiring_V1.0.mp4',
    '/8_VideoGuide/SCARA/EN/Scara%20Robot-Maintenance%20of%20ball%20spline%20screw-EN_V1.0.mp4'
];
const koreanSources = [
    '/8_VideoGuide/SCARA/KR/scara-installation-ko-v1.1.mp4',
    '/8_VideoGuide/SCARA/KR/scara-ball-spline-ko-v1.1.mp4'
];

async function videoSources(page) {
    return page.locator('.guide-grid video').evaluateAll(videos => videos.map(video => video.getAttribute('src')));
}

test('베트남어 쿼리로 동영상 가이드에 직접 들어가면 영어 영상을 표시한다', async ({ page }) => {
    const mp4Requests = [];
    page.on('request', request => {
        if (/\.mp4(?:$|\?)/i.test(request.url())) mp4Requests.push(request.url());
    });
    await page.goto('/Edu_Vedio/?lang=vi', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('vi');
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeHidden();
    expect(await videoSources(page)).toEqual(englishSources);
    expect(mp4Requests).toEqual([]);
});

test('베트남어 홈 링크는 언어 쿼리를 유지해 동영상 가이드에서 영어 영상을 표시한다', async ({ page }) => {
    await page.addInitScript(() => {
        try { localStorage.setItem('inorobot.locale', 'ko'); } catch {}
    });
    await page.goto('/vn/?lang=vi', { waitUntil: 'domcontentloaded' });
    const link = page.locator('a[aria-labelledby="tool-videos"]');
    await expect(link).toHaveAttribute('href', '/Edu_Vedio/?lang=vi');

    await link.click();
    await page.waitForLoadState('domcontentloaded');
    await expect(page).toHaveURL(/\/Edu_Vedio\/\?lang=vi$/);
    await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('vi');
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeHidden();
    expect(await videoSources(page)).toEqual(englishSources);
});

test('번역 데이터 로딩이 지연돼도 베트남어 선택 상태에서는 처음부터 영어 영상 소스를 설정한다', async ({ page }) => {
    await page.addInitScript(() => {
        try { localStorage.setItem('inorobot.locale', 'vi'); } catch {}
    });
    let releaseBundle;
    const bundleHeld = new Promise(resolve => { releaseBundle = resolve; });
    await page.route('**/Language/runtime/locales-data.js*', async route => {
        await bundleHeld;
        await route.continue();
    });

    await page.goto('/Edu_Vedio/', { waitUntil: 'commit' });
    await expect(page.locator('.guide-grid video')).toHaveCount(2);
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeHidden();
    expect(await videoSources(page)).toEqual(englishSources);

    releaseBundle();
    await expect(page.getByRole('combobox', { name: 'Language', exact: true })).toHaveValue('vi');
    expect(await videoSources(page)).toEqual(englishSources);
});

test('동영상 가이드에서 언어를 베트남어와 한국어로 전환하면 영상 소스와 주소가 함께 바뀐다', async ({ page }) => {
    await page.goto('/Edu_Vedio/', { waitUntil: 'domcontentloaded' });
    const picker = page.getByRole('combobox', { name: 'Language', exact: true });
    await expect(picker).toHaveValue('ko');
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeVisible();
    expect(await videoSources(page)).toEqual(koreanSources);

    await picker.selectOption('vi');
    await expect(page).toHaveURL(/\/Edu_Vedio\/\?lang=vi$/);
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeHidden();
    expect(await videoSources(page)).toEqual(englishSources);

    await picker.selectOption('ko');
    await expect(page).toHaveURL(/\/Edu_Vedio\/\?lang=ko$/);
    await expect(page.locator('[data-i18n="pages.videoGuides.captions"]')).toBeVisible();
    expect(await videoSources(page)).toEqual(koreanSources);
});
