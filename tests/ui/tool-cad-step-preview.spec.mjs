
import { expect, test } from '@playwright/test';

test('툴 선정 미리보기는 원본 분석과 분리되고, 실패·교체 시 잔여물을 정리한다', async ({ page }) => {
    test.setTimeout(60_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
        Object.defineProperty(navigator, 'deviceMemory', { configurable: true, value: 32 });
        Object.defineProperty(navigator, 'hardwareConcurrency', { value: 16 });
    });
    await page.route('**/3_ToolSelector/mode-d.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()).replace('size < 16 * 1024 * 1024',
            'size < 1') + '\nwindow.__stepPreviewTest = { state };' });
    });
    let previewRequests = 0;
    await page.route('**/3_ToolSelector/step-shell-preview-worker.mjs*', route => {
        previewRequests++;
        return route.fulfill({ contentType: 'text/javascript', body: '(' + (() => {
            self.onmessage = ({ data }) => {
                if (data.file.name.startsWith('정밀만')) self.postMessage({ type: 'unsupported' });
                else self.postMessage({ type: 'preview', positions: new Float32Array([0, 0, 0, 1000, 0, 0, 0, 800, 0]),
                    indices: new Uint32Array([0, 1, 2]), topology: { solids: 0, shells: 2, faces: 1 } });
            };
        }).toString() + ')();' });
    });
    await page.route('**/2_3DSimulation/step-import-worker.js*', route => route.fulfill({
        contentType: 'text/javascript', body: '(' + (() => {
            let active;
            self.onmessage = ({ data }) => {
                if (data.type === 'parse') {
                    active = data;
                    return;
                }
                if (data.type === 'fail') {
                    self.postMessage({ type: 'error', requestId: active.requestId, message: 'invalid solid' });
                    return;
                }
                if (data.type !== 'finish') return;
                const { requestId, fileName, fileBuffer } = active;
                if (!new TextDecoder().decode(fileBuffer).includes('OPEN_SHELL')) {
                    self.postMessage({ type: 'error', requestId, message: 'altered original' });
                    return;
                }
                self.postMessage({ type: 'mesh', requestId, mesh: {
                    positions: new Float32Array([5, 5, 5, 15, 5, 5, 5, 25, 5]),
                    indices: new Uint32Array([0, 1, 2]), partId: 'real', partName: fileName, chunkIndex: 0,
                    chunkCount: 1, stepMass: { source: 'occt-solid', solidCount: 1, volumeMm3: 1e6,
                        centroidMm: [10, 11, 12], inertiaCentroidMm5: [[1e6, 0, 0], [0, 2e6, 0], [0, 0, 3e6]] }
                } });
                self.postMessage({ type: 'done', requestId, meshCount: 1, partCount: 1 });
            };
        }).toString() + ')();'
    }));
    await page.goto('/3_ToolSelector/?lang=ko');
    await page.locator('[data-mode="cad"]').click();
    await page.waitForFunction(() => window.__stepPreviewTest?.state?.renderer);
    const upload = async name => {
        await page.locator('#cad-step-file').setInputFiles({ name, mimeType: 'application/octet-stream',
            buffer: Buffer.from('ISO-10303-21; DATA; #1=OPEN_SHELL(); ENDSEC; END-ISO-10303-21;') });
        await page.waitForFunction(() => window.__stepPreviewTest.state.largeStepImportWorkerSession?.pendingReject);
    };
    const signal = type => page.evaluate(type => {
        window.__stepPreviewTest.state.largeStepImportWorkerSession.worker.postMessage({ type });
    }, type);
    const status = page.locator('#cad-status'), calculate = page.locator('#cad-calculate'),
        exportStep = page.locator('#cad-export-step'), report = page.locator('#cad-report-pdf');
    const state = () => page.evaluate(() => {
        const { state } = window.__stepPreviewTest;
        return {
            group: state.stepQuickPreview?.group?.name || null, modelVisible: state.modelGroup.visible,
            parts: state.parts.map(part => part.name), mass: state.massProperties?.massKg ?? null,
            cache: state.pendingStepCache?.key || null
        };
    });
    await upload('첫 파일.STP');
    await expect(status).toHaveText('빠른 미리보기 · 원본 STEP 분석 중');
    await expect(calculate).toBeDisabled();
    await expect(exportStep).toBeDisabled();
    await expect(report).toBeDisabled();
    await page.evaluate(() => window.ToolModeD.calculate());
    expect(await state()).toEqual({
        group: 'STEP quick preview (display only)', modelVisible: false, parts: [], mass: null, cache: null
    });

    // The temporary viewer still responds to normal pan/orbit while idle
    // frames are paused so the precision worker can run without competition.
    const canvas = page.locator('#cad-viewport canvas');
    await canvas.scrollIntoViewIfNeeded();
    const rect = await canvas.boundingBox();
    expect(rect?.width).toBeGreaterThan(10);
    const before = await page.evaluate(() => window.__stepPreviewTest.state.camera.position.toArray());
    const x = rect.x + rect.width * 0.52, y = rect.y + rect.height * 0.48;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 50, y + 32, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.__stepPreviewTest.state.camera.position.toArray())).not.toEqual(before);
    await expect(calculate).toBeDisabled();

    // The first pending worker cannot leave its output behind when a new file is selected.
    await upload('정밀만 다음.STP');
    await signal('finish');
    await expect(calculate).toBeEnabled();
    await expect(exportStep).toBeEnabled();
    await expect(status).toHaveClass(/ok/);
    await calculate.click();
    expect(await state()).toMatchObject({ group: null, modelVisible: true, parts: ['정밀만 다음.STP'], mass: 2.7 });

    await upload('오류.STP');
    await expect(status).toHaveText('빠른 미리보기 · 원본 STEP 분석 중');
    await signal('fail');
    await expect(status).toHaveClass(/error/);
    await expect(report).toBeDisabled();
    await expect(calculate).toBeDisabled();
    await expect(exportStep).toBeDisabled();
    expect(await state()).toMatchObject({ group: null, modelVisible: true, parts: [], mass: null });

    const attempted = previewRequests;
    for (const [name, memory] of [['적은 메모리.STP', 8], ['메모리 미보고.STP', undefined]]) {
        await page.evaluate(memory => Object.defineProperty(navigator, 'deviceMemory', { value: memory }), memory);
        await upload(name);
        await signal('finish');
        await expect(calculate).toBeEnabled();
        expect(await state()).toMatchObject({ group: null, modelVisible: true, parts: [name] });
    }
    expect(previewRequests).toBe(attempted);
    expect(errors).toEqual([]);
});
