import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const releaseUrl = 'https://github.com/hois56/InoRobotAssistant/releases/download/downloads-2026-10-30/';
const apiSdks = [
    ['C#', 'CSharp', '6c9ed48d40fc7dfc1e8a18dab6b8ba730083ec77c4cf7313302f6e31966c8670'],
    ['C/C++', 'Cpp', 'a8e6a5c89735a8625cc97e18bbf1119a420b06dd844a242ce7ebfed8a2cb73d2']
];

test('R24C4 SDKs are download-only under Communication Profile and are split by development language', async ({ page }) => {
    await page.goto('/6_Document/');
    await page.locator('#filterToggleProfile').click();
    await page.locator('#profileFilters [data-cat="profile-api-sdk"]').click();
    const rows = page.locator('#manualList .manual-item');
    await expect(rows).toHaveCount(apiSdks.length);

    for (const [language, suffix, expectedSha256] of apiSdks) {
        const fileName = 'IMC100_API_SDK_R24C4_' + suffix + '.zip';
        let stagedBytes = null;
        try {
            stagedBytes = await readFile(new URL('../../6_Document/assets/api/R24C4/' + fileName, import.meta.url));
        } catch (error) {
            if (error.code !== 'ENOENT') throw error;
            test.info().annotations.push({ type: 'note', description: 'Untracked release ZIP unavailable: verified URL and download behavior with fixture.' });
        }
        if (stagedBytes) expect(createHash('sha256').update(stagedBytes).digest('hex')).toBe(expectedSha256);
        const servedBytes = stagedBytes || Buffer.from('IMC100 API SDK test fixture only');
        const url = releaseUrl + fileName;
        await page.route(url, route => route.fulfill({
            body: servedBytes,
            contentType: 'application/zip',
            headers: { 'content-disposition': 'attachment; filename="' + fileName + '"' }
        }));

        const row = rows.filter({ hasText: 'IMC100 API SDK (' + language + ')' });
        await expect(row.locator('[data-slot="code"]')).toHaveText('R24C4');
        await expect(row.locator('.manual-extra')).toHaveText('Windows x86 / x64');
        await expect(row.locator('[data-action="view"]')).toHaveCount(0);
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            row.locator('[data-action="download"]').click()
        ]);
        expect(download.url()).toBe(url);
        expect(download.suggestedFilename()).toBe(fileName);
        expect(await readFile(await download.path())).toEqual(servedBytes);
    }

    await page.locator('#profileFilters [data-cat="profile-ethercat"]').click();
    await expect(rows).not.toHaveCount(0);
    await expect(rows.filter({ hasText: 'IMC100 API SDK' })).toHaveCount(0);

    await page.locator('#filterToggleSoftware').click();
    await page.locator('#catFilters [data-cat="comm"]').click();
    await expect(rows).not.toHaveCount(0);
    await expect(rows.filter({ hasText: 'IMC100 API SDK' })).toHaveCount(0);
});
