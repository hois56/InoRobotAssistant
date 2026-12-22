import { expect, test } from '@playwright/test';

test('모델 선택 창에서 로봇 사진과 형번을 확인하고 종류와 검색어를 조합한다', async ({ page }) => {
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const open = page.getByRole('button', { name: '모델 선택', exact: true });
    await expect(open).toBeEnabled();
    await expect(page.locator('#topbar').getByRole('combobox')).toHaveCount(1); // 언어 선택
    await open.click();
    const dialog = page.getByRole('dialog', { name: '로봇 모델 선택' });
    const cards = dialog.locator('[data-robot-key]:visible');
    await expect(cards).toHaveCount(31);
    await expect.poll(() => cards.locator('img').evaluateAll(images =>
        images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(31);
    await dialog.getByRole('button', { name: /SCARA/ }).click();
    await expect(cards).toHaveCount(17);
    const search = dialog.getByRole('searchbox');
    await search.fill('r10h');
    await expect(cards).toHaveCount(0);
    await expect(dialog.getByText('검색 결과가 없습니다.')).toBeVisible();
    await dialog.getByRole('button', { name: /6-Axis/ }).click();
    await expect(cards).toHaveText(['IR-R10H-120S-INT']);
    await search.clear();
    await expect(cards).toHaveCount(14);
    for (const width of [1280, 768, 390, 320]) {
        await page.setViewportSize({ width, height: 540 });
        await expect(dialog).toBeInViewport({ ratio: 1 });
        expect(await dialog.evaluate(el => [el, ...el.querySelectorAll('button, .robot-picker-grid')]
            .every(node => node.scrollWidth <= node.clientWidth + 1
                && (!node.matches('button') || node.scrollHeight <= node.clientHeight + 1)))).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
});

test('카드에서 첫 로봇을 불러오고 같은 모델 추가와 선택 로봇 변경을 지원한다', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const pick = async name => {
        await page.locator('#btn-model-picker').click();
        await page.locator('#robot-picker-dialog').getByRole('button', { name, exact: true }).click();
        await expect(page.locator('#robot-picker-dialog')).toBeHidden();
    };
    const robots = name => page.locator('#model-tree .model-tree-button').filter({ hasText: name });
    await pick('IR-S4-40Z15S-INT');
    await expect(robots('IR-S4-40')).toHaveCount(1, { timeout: 15000 });
    await pick('IR-S4-40Z15S-INT');
    await page.locator('#btn-add-robot-model-choice').click();
    await expect(robots('IR-S4-40')).toHaveCount(2, { timeout: 15000 });
    await robots('IR-S4-40').last().click();
    await pick('IR-R10H-120S-INT');
    await page.locator('#btn-replace-robot-model-choice').click();
    await expect(robots('IR-R10H-120')).toHaveCount(1, { timeout: 15000 });
    await expect(robots('IR-S4-40')).toHaveCount(1);
});
