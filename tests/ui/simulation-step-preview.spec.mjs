import { test, expect } from '@playwright/test';

test('STEP 미리보기는 물성 마무리 전 저장되지 않고, 두 번째 가져오기와 실패 정리를 분리한다', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace(/^init\(\);/m, 'window.__ready = init();')
            + '\nwindow.__previewTest = {state, getRobotToolMountFrame};' });
    });
    await page.route('**/2_3DSimulation/step-import-worker.js*', route => route.fulfill({
        contentType: 'text/javascript', body: '(' + (() => {
            let held;
            self.onmessage = ({ data }) => {
                if (data.type === 'release') {
                    // Missing measurement must discard this preview and fail closed.
                    self.postMessage({ type: 'done', requestId: held, engine: 'xcaf', meshCount: 1 });
                    return;
                }
                if (data.type !== 'parse') return;
                const { requestId, fileName } = data;
                if (!data.previewBeforeMass || data.engine !== 'xcaf') throw new Error('Missing preview flag');
                self.postMessage({ type: 'mesh', requestId, mesh: {
                    positions: new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0]), indices: new Uint16Array([0, 1, 2]),
                    partId: 'part', chunkIndex: 0, chunkCount: 1, largeModelChunk: true, stepMass: { source: 'pending' }
                } });
                self.postMessage({ type: 'progress', requestId, phase: 'mass' });
                if (fileName === '후속.STP') {
                    self.postMessage({ type: 'done', requestId, engine: 'xcaf', meshCount: 1,
                        measurements: [['part', { source: 'surface', solidCount: 0 }]] });
                } else held = requestId;
            };
        }).toString() + ')();'
    }));
    await page.goto('/2_3DSimulation/index.html?lang=ko');
    await page.waitForFunction(() => window.__ready);
    await page.evaluate(() => window.__ready);
    await page.locator('#model-select').selectOption('robot:IR-R10-140');
    await page.waitForFunction(() => window.__previewTest.state.models.some(m => m.userData.motionModelFolder === 'IR-R10-140'));
    const upload = async (name, placement) => {
        await page.locator('#input-import-3d').setInputFiles({
            name, mimeType: 'application/octet-stream', buffer: Buffer.from('ISO-10303-21; OPEN_SHELL();')
        });
        await page.locator('#import-placement').selectOption(placement);
        await page.locator('#btn-confirm-import').click();
    };
    await upload('가져오기 시험.STP', 'tcp');
    await expect(page.locator('#loading-progress-text')).toHaveText(/물성 계산 · 0:0[1-9]/);
    expect(await page.evaluate(() => {
        const { state, getRobotToolMountFrame } = window.__previewTest;
        const flange = getRobotToolMountFrame(state.models.find(m => m.userData.tcpFrame));
        const preview = state.scene.getObjectByName('STEP Assembly');
        return {
            ready: state.models.some(m => m.userData.uploaded),
            phase: preview?.children[0]?.userData.stepMass?.source,
            mounted: preview?.parent?.matrix.equals(flange.matrixWorld),
            attached: preview?.parent === flange
        };
    })).toEqual({ ready: false, phase: 'pending', mounted: true, attached: false });
    await upload('후속.STP', 'scene');
    await page.waitForFunction(() => window.__previewTest.state.models.some(m => m.userData.uploaded));
    await expect(page.locator('#loading-overlay')).toBeVisible();
    await page.evaluate(() => window.__previewTest.state.stepImportWorkerSession.worker.postMessage({ type: 'release' }));
    await page.waitForFunction(() => !window.__previewTest.state.fileImportLoads.size);
    await expect(page.locator('#loading-overlay')).toBeHidden();
    expect(await page.evaluate(() => {
        const { state } = window.__previewTest;
        const pending = [];
        state.scene.traverse(m => { if (m.userData.stepMass?.source === 'pending') pending.push(m.name); });
        return { uploaded: state.models.filter(m => m.userData.uploaded).map(m => m.userData.modelName), pending };
    })).toEqual({ uploaded: ['후속.STP'], pending: [] });
    expect(errors).toEqual([]);
});
