import { expect, test } from '@playwright/test';

test('사양 검색은 분류 범위나 숫자 뒷자리가 아닌 실제 하중과 거리로 필터링한다', async ({ page }) => {
    await page.goto('/2_3DSimulation/');
    await page.locator('#btn-model-picker').click();
    const dialog = page.locator('#robot-picker-dialog');
    const search = dialog.getByRole('searchbox');
    const names = dialog.locator('.robot-picker-name');
    await search.fill('10 kg');
    expect.soft(await names.allTextContents()).toEqual([
        'IR-S10-60Z20S-INT', 'IR-S10-70Z20S-INT', 'IR-S10-80Z20S-INT', 'IR-R10-110S-INT',
        'IR-R10H-120S-INT', 'IR-R10-140S-INT',
    ]);
    await search.fill('700mm');
    expect.soft(await names.allTextContents()).toEqual(['IR-S7-70Z20S-INT', 'IR-S10-70Z20S-INT', 'IR-R7H-70S-INT']);
    await search.fill('  700 mm   10KG  ');
    expect.soft(await names.allTextContents()).toEqual(['IR-S10-70Z20S-INT']);
    await search.fill('SCARA  Z 200  7 kg');
    expect.soft(await names.count()).toBe(3);
    await search.fill('ir r10h 120s int');
    expect.soft(await names.allTextContents()).toEqual(['IR-R10H-120S-INT']);
    await search.fill('IRR10H120SINT １０㎏ 1200mm');
    expect.soft(await names.allTextContents()).toEqual(['IR-R10H-120S-INT']);
    await search.fill('1200mm 10kg Z200mm');
    expect.soft(await names.count()).toBe(0);
});

test('검색 결과 수와 분류가 일치하고 빈 결과에서 검색 조건을 한 번에 초기화한다', async ({ page }) => {
    await page.goto('/2_3DSimulation/');
    await page.locator('#btn-model-picker').click();
    const dialog = page.locator('#robot-picker-dialog');
    const search = dialog.getByRole('searchbox');
    const groups = dialog.locator('.robot-picker-filters');
    const categories = dialog.locator('.robot-picker-category-filters');
    await groups.getByRole('button', { name: /SCARA/ }).click();
    await search.fill('R10H');
    expect.soft(await groups.locator('span').allTextContents()).toEqual(['1', '0', '1', '0']);
    expect.soft(await categories.locator('button:visible span').allTextContents()).toEqual(['0', '0', '0', '0', '0']);
    await expect(dialog.getByText('검색 결과가 없습니다.')).toBeVisible();
    await dialog.getByRole('button', { name: '초기화', exact: true }).click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(dialog.locator('.robot-picker-card')).toHaveCount(42);
    await expect(groups.locator('[aria-pressed=true]')).toHaveAttribute('data-group', '');
    await categories.getByRole('button', { name: /천장형/ }).click();
    await search.fill('10kg');
    await expect(categories.locator('[aria-pressed=true]')).toHaveAttribute('data-category', 'ceiling');
    await expect(groups.locator('span')).toHaveText(['0', '0', '3', '0']);
    await groups.getByRole('button', { name: /6-Axis/ }).click();
    await expect(dialog.locator('.robot-picker-card')).toHaveCount(3);
    await expect(categories.locator('[aria-pressed=true]')).toHaveAttribute('data-category', '');
});

test('모델 선택 창에서 시리즈별 줄바꿈, 소형·중형·대형·천장형 분류와 검색어를 조합한다', async ({ page }) => {
    await page.goto('/2_3DSimulation/', { waitUntil: 'domcontentloaded' });
    const open = page.getByRole('button', { name: '모델 선택', exact: true });
    await expect(open).toBeEnabled();
    await expect(page.locator('#topbar').getByRole('combobox')).toHaveCount(1); // 언어 선택
    await open.click();
    const dialog = page.getByRole('dialog', { name: '로봇 모델 선택' });
    const cards = dialog.locator('[data-robot-key]:visible');
    const sections = dialog.locator('.robot-picker-section');

    await expect(cards).toHaveCount(42);
    await expect(sections.locator('h3')).toHaveText([
        'SCARA · 소형 (4~10 kg)',
        'SCARA · 중형 (25~35 kg)',
        'SCARA · 대형 (60 kg)',
        '6-Axis · 소형 (4~11 kg)',
        '6-Axis · 중형 (15~80 kg)',
        '6-Axis · 대형 (130~300 kg)',
        '4축 팔레타이징 로봇 · 대형 (130~180)',
    ]);
    await expect.poll(() => cards.locator('img').evaluateAll(images =>
        images.filter(image => image.complete && image.naturalWidth > 0).length)).toBe(42);

    // SCARA, six-axis and palletizer rows.
    const rowModels = await dialog.locator('.robot-picker-section-grid').evaluateAll(rows =>
        rows.map(row => [...row.querySelectorAll('.robot-picker-name')].map(el => el.textContent)));
    expect(rowModels).toEqual([
        ['IR-S4-40Z15S-INT', 'IR-TS4-35Z15S-INT', 'IR-TS5-55Z15S-INT'],
        ['IR-S7-50Z20S-INT', 'IR-S7-60Z20S-INT', 'IR-S7-70Z20S-INT'],
        ['IR-S10-60Z20S-INT', 'IR-S10-70Z20S-INT', 'IR-S10-80Z20S-INT'],
        ['IR-S25-80Z42S', 'IR-S25-100Z42S', 'IR-S25-120Z42S-INT'],
        ['IR-S35-80Z42S-INT', 'IR-S35-100Z42S-INT', 'IR-S35-120Z42S-INT'],
        ['IR-S60-120Z40S-INT', 'IR-GS60-120Z40S-INT'],
        ['IR-R4-56S-INT', 'IR-R4H-54S-INT'],
        ['IR-R7H-70S-INT', 'IR-R7H-90S-INT'],
        ['IR-R11-90S-INT', 'IR-R10-110S-INT', 'IR-R10H-120S-INT', 'IR-R10-140S-INT'],
        ['IR-R15H-145S-K-INT', 'IR-R20H-120S-K-INT'],
        ['IR-R16-210S-INT', 'IR-R25-178S-INT'],
        ['IR-R30-185S-INT (임시)', 'IR-R35-185S-INT (임시)'],
        ['IR-R35-320S-INT (임시)', 'IR-R50-250S-INT (임시)', 'IR-R60-210S7 (임시)', 'IR-R80-210S7 (임시)'],
        ['IR-R130-310S7 (임시)', 'IR-R170-270S7 (임시)', 'IR-R220-270S7 (임시)'],
        ['IR-R245-310S7-INT (임시)', 'IR-R300-270S7-INT (임시)'],
        ['IR-PL130-320S-INT (임시)', 'IR-PL180-320S-INT (임시)'],
    ]);

    await dialog.getByRole('searchbox').fill('팔레타이징');
    await expect(cards.locator('.robot-picker-name')).toHaveText(rowModels.at(-1));
    await dialog.getByRole('searchbox').clear();
    await dialog.getByRole('button', { name: /4축 팔레타이징 로봇/ }).click();
    await expect(cards.locator('.robot-picker-payload')).toHaveText(['130 kg', '180 kg']);
    await expect(dialog.locator('.robot-picker-category-filters [data-category="large"]')).toContainText('대형 (130~180)');

    // SCARA 선택 시 소형(S4+TS+S7+S10)/중형/대형/천장형 분류 필터 확인
    await dialog.locator('.robot-picker-filters').getByRole('button', { name: /SCARA/ }).click();
    await expect(cards).toHaveCount(17);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /소형/ }).click();
    await expect(cards).toHaveCount(9);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /중형/ }).click();
    await expect(cards).toHaveCount(6);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /대형/ }).click();
    await expect(cards).toHaveCount(2);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /천장형/ }).click();
    await expect(cards).toHaveCount(2);

    // 전체 분류로 복귀 후 검색어 + 6-Axis 전환 조합
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /전체/ }).click();
    const search = dialog.getByRole('searchbox');
    await search.fill('r10h');
    await expect(cards).toHaveCount(0);
    await expect(dialog.getByText('검색 결과가 없습니다.')).toBeVisible();

    await dialog.locator('.robot-picker-filters').getByRole('button', { name: /6-Axis/ }).click();
    await expect(cards.locator('.robot-picker-name')).toHaveText(['IR-R10H-120S-INT']);
    await expect(cards.locator('.robot-picker-specs .robot-picker-payload')).toHaveText(['10 kg']);
    await expect(cards.locator('.robot-picker-specs .robot-picker-reach')).toHaveText(['1200 mm · 중공형']);

    await search.clear();
    await expect(cards).toHaveCount(23);
    await expect(sections.locator('h3')).toHaveText([
        '6-Axis · 소형 (4~11 kg)',
        '6-Axis · 중형 (15~80 kg)',
        '6-Axis · 대형 (130~300 kg)',
    ]);
    await expect(dialog.locator('.robot-picker-category-filters button:visible')).toHaveCount(4);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /소형/ }).click();
    await expect(cards).toHaveCount(8);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /중형/ }).click();
    await expect(cards).toHaveCount(10);
    const mediumRows = await cards.evaluateAll(items => items.slice(-6).map(item => ({
        key: item.dataset.robotKey, top: item.getBoundingClientRect().top
    })));
    expect(mediumRows.map(item => item.key)).toEqual([
        'robot:IR-R30-185', 'robot:IR-R35-185',
        'robot:IR-R35-320', 'robot:IR-R50-250', 'robot:IR-R60-210', 'robot:IR-R80-210'
    ]);
    expect(mediumRows[0].top).toBe(mediumRows[1].top);
    expect(mediumRows[2].top).toBeGreaterThan(mediumRows[1].top);
    expect(new Set(mediumRows.slice(2).map(item => item.top)).size).toBe(1);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /대형/ }).click();
    await expect(cards).toHaveCount(5);
    await dialog.locator('.robot-picker-category-filters').getByRole('button', { name: /전체/ }).click();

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

test('INT 형번 검색은 기존 S7 표기와 PL 모델을 각각 한 번만 찾는다', async ({ page }) => {
    await page.goto('/2_3DSimulation/');
    await page.locator('#btn-model-picker').click();
    const dialog = page.locator('#robot-picker-dialog');
    const search = dialog.getByRole('searchbox');
    const cards = dialog.locator('[data-robot-key]:visible');
    for (const code of ['R30-185S', 'R35-185S', 'R35-320S', 'R50-250S7', 'R60-210S7',
        'R80-210S7', 'R130-310S7', 'R170-270S7', 'R220-270S7', 'R245-310S7',
        'R300-270S7', 'PL130-320S', 'PL180-320S']) {
        await search.fill('IR-' + code + '-INT');
        await expect(cards).toHaveCount(1);
        const folder = code.startsWith('PL') ? code + '7' : code.replace(/S7?$/, '');
        await expect(cards).toHaveAttribute('data-robot-key', 'robot:IR-' + folder);
    }
    await search.fill('IR-R130-210S7-INT');
    await expect(cards).toHaveCount(0);
    await search.clear();
    await page.evaluate(() => window.InoRobotI18n.setLocale('en'));
    await dialog.getByRole('button', { name: /4-Axis Palletizing Robot/ }).click();
    await expect(dialog.locator('h3')).toHaveText('4-Axis Palletizing Robot · Large (130~180)');
    await page.evaluate(() => window.InoRobotI18n.setLocale('ko'));
    await expect(dialog.locator('h3')).toHaveText('4축 팔레타이징 로봇 · 대형 (130~180)');
});

test('임시 모델 13종의 형번을 유지하고 언어별로 표시와 검색을 갱신한다', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/2_3DSimulation/');
    const open = page.locator('#btn-model-picker');
    await open.click();
    const dialog = page.locator('#robot-picker-dialog');
    const cards = dialog.locator('.robot-picker-card');
    const search = dialog.getByRole('searchbox');
    const original = await cards.locator('.robot-picker-name').allTextContents();
    expect(original.filter(name => name.endsWith(' (임시)'))).toHaveLength(13);
    const setLanguage = locale => page.evaluate(value => window.InoRobotI18n.setLocale(value), locale);
    for (const [locale, label] of Object.entries({
        en: 'Temporary', 'zh-CN': '临时', vi: 'Tạm thời', tr: 'Geçici', ru: 'Временно', ko: '임시',
    })) {
        await setLanguage(locale);
        const names = original.map(name => name.replace('(임시)', '(' + label + ')'));
        await expect(cards.locator('.robot-picker-name')).toHaveText(names);
        expect(await cards.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))).toEqual(names);
        await search.fill('(' + label + ')');
        await expect(cards).toHaveCount(13);
        await search.clear();
    }
    await setLanguage('en');
    await dialog.getByRole('button', { name: 'IR-PL130-320S-INT (Temporary)', exact: true }).click();
    const tree = page.locator('#model-tree');
    await expect(tree).toContainText('IR-PL130-320S-INT (Temporary)', { timeout: 20000 });
    await open.click();
    await dialog.getByRole('button', { name: 'IR-R60-210S7 (Temporary)', exact: true }).click();
    await expect(page.locator('#robot-model-choice-name')).toHaveText('IR-R60-210S7 (Temporary)');
    await expect(page.locator('#robot-model-choice-description')).toContainText('IR-R60-210S7 (Temporary)');
    await setLanguage('ko');
    await expect(page.locator('#robot-model-choice-name')).toHaveText('IR-R60-210S7 (임시)');
    await expect(tree).toContainText('IR-PL130-320S-INT (임시)');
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
