import { expect, test } from '@playwright/test';

async function choose(page, button, input) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator(button).click()]);
    await picker.setFiles(input);
}

for (const sketch of [false, true]) {
    test('첫 DXF 요청을 놓치지 않는다 · ' + (sketch ? '스케치' : '도면'), async ({ page }) => {
        test.setTimeout(60000);
        await page.goto('/2_3DSimulation/');
        const worker = page.waitForEvent('worker', w => w.url().includes('dxf-import-worker'));
        if (sketch) await page.locator('#btn-sketch-mode').click();
        await choose(page, sketch ? '#sketch-workbench-import-cad' : '#btn-import-3d', 'test-fixtures/cad/ascii-basic.dxf');
        if (!sketch) await page.locator('#btn-confirm-import').click();
        await worker;
        if (sketch) await expect(page.locator('#sketch-workbench-element-count')).toHaveText('6');
        else await expect(page.locator('#model-tree')).toContainText('ascii-basic');
        await expect(page.locator('#loading-overlay')).toBeHidden();
    });
}

test('손상된 프로젝트를 거절한 뒤 같은 객체에 실행 취소와 다시 실행이 가능하다', async ({ page }) => {
    test.setTimeout(60000);
    await page.goto('/2_3DSimulation/');
    await page.locator('#btn-shape-panel').click();
    for (const type of ['box', 'sphere']) {
        await page.locator('#shape-type').selectOption(type);
        await page.locator('#shape-create').click();
    }
    const shapes = page.locator('#model-tree .model-tree-button');
    await expect(shapes).toHaveCount(2);
    await page.locator('#btn-undo').click();
    await expect(shapes).toHaveCount(1);
    const first = await shapes.first().innerText();
    page.on('dialog', dialog => dialog.accept());
    await choose(page, '#btn-workspace-load', {
        name: 'broken.inosim', mimeType: 'application/zip', buffer: Buffer.from('broken')
    });
    await expect(page.locator('#stat-status')).toContainText('지원하지 않는 시뮬레이션 프로젝트');
    await expect(page.locator('#btn-undo')).toBeEnabled();
    await expect(page.locator('#btn-redo')).toBeEnabled();
    expect(await shapes.first().innerText()).toBe(first);
    await page.keyboard.press('Control+y');
    await expect(shapes).toHaveCount(2);
    await page.keyboard.press('Control+z');
    await expect(shapes).toHaveCount(1);
});
