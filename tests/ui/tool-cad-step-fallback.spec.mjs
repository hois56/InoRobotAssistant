import { expect, test } from '@playwright/test';

test('CAD 모드는 기본 STEP 파서가 빈 메시만 반환하면 대용량 엔진으로 폴백하고 분할 청크를 단일 솔리드로 병합한다', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    // Standard worker returns success=true with an empty mesh (reproducing occt-import-js failure on complex BREP_WITH_VOIDS).
    await page.route('**/3_ToolSelector/step-import-worker.js*', async route => {
        await route.fulfill({
            contentType: 'application/javascript',
            body: `
self.addEventListener('message', () => {
    self.postMessage({
        type: 'complete',
        result: {
            success: true,
            rootName: 'EmptyStandard',
            meshes: [{
                name: 'broken-solid',
                partId: 'cad-mesh-0',
                partName: 'broken-solid',
                color: null,
                brep_faces: [],
                attributes: { position: { array: new Float32Array(0) } },
                index: { array: new Uint32Array(0) }
            }]
        }
    });
});`
        });
    });

    // Large worker returns a 10x20x30 box translated to [100..110, 200..220, 300..330]
    // split into 2 open chunks whose individual signed volumes have opposite signs.
    await page.route('**/2_3DSimulation/step-import-worker.js*', async route => {
        await route.fulfill({
            contentType: 'application/javascript',
            body: `
self.addEventListener('message', (event) => {
    const { requestId } = event.data || {};
    const v = [
        100, 200, 300,  110, 200, 300,  110, 220, 300,  100, 220, 300,
        100, 200, 330,  110, 200, 330,  110, 220, 330,  100, 220, 330
    ];
    // 12 triangles of the closed box (outward CCW), split 6 + 6 into two chunks.
    const tris1 = [0, 2, 1,  0, 3, 2,  0, 1, 5,  0, 5, 4,  0, 4, 7,  0, 7, 3];
    const tris2 = [4, 5, 6,  4, 6, 7,  3, 7, 6,  3, 6, 2,  1, 2, 6,  1, 6, 5];
    const postChunk = (indices, chunkIndex) => {
        const positions = new Float32Array(v);
        const indexArray = new Uint32Array(indices);
        self.postMessage({
            type: 'mesh',
            requestId,
            mesh: {
                partId: 'cad-xcaf-0-0',
                partName: 'ChunkedSolid',
                positions,
                indices: indexArray,
                brepFaces: [{ first: 0, last: 5 }],
                largeModelChunk: true,
                chunkIndex,
                chunkCount: 2
            }
        }, [positions.buffer, indexArray.buffer]);
    };
    postChunk(tris1, 0);
    postChunk(tris2, 1);
    self.postMessage({ type: 'done', requestId, meshCount: 2 });
});`
        });
    });

    await page.route('**/3_ToolSelector/mode-d.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({
            response,
            body: `${await response.text()}\nwindow.__stepFallback = { state };`
        });
    });

    await page.goto('/3_ToolSelector/');
    await page.locator('[data-mode="cad"]').click();
    await page.locator('#cad-step-file').setInputFiles({
        name: 'complex-brep.stp',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\nENDSEC;\nEND-ISO-10303-21;\n')
    });

    await page.waitForFunction(() => window.__stepFallback?.state.parts.length > 0, null, { timeout: 15000 });
    await expect(page.locator('#cad-status')).toHaveClass(/ok/);

    const summary = await page.evaluate(() => {
        const { state } = window.__stepFallback;
        return {
            partCount: state.parts.length,
            part: state.parts[0] && {
                name: state.parts[0].name,
                volumeMm3: state.parts[0].geometry.volumeMm3,
                centroidMm: state.parts[0].geometry.centroidMm,
                brepFaces: state.parts[0].brepFaces
            }
        };
    });

    expect(summary.partCount).toBe(1);
    expect(summary.part.name).toBe('ChunkedSolid');
    expect(summary.part.volumeMm3).toBeCloseTo(6000, 3);
    expect(summary.part.centroidMm[0]).toBeCloseTo(105, 3);
    expect(summary.part.centroidMm[1]).toBeCloseTo(210, 3);
    expect(summary.part.centroidMm[2]).toBeCloseTo(315, 3);
    expect(summary.part.brepFaces).toEqual([
        { first: 0, last: 5 },
        { first: 6, last: 11 }
    ]);
    expect(errors).toEqual([]);
});

test('old Tool Selector tabs cannot block repeated cache misses during an IndexedDB upgrade', async ({page}) => {
    await page.route('**/3_ToolSelector/mode-d.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + '\nwindow.readCache = readModeDStepCache;' });
    });
    await page.goto('/3_ToolSelector/');
    const misses = await page.evaluate(async () => {
        const old = await new Promise((resolve, reject) => {
            const request = indexedDB.open('inorobot-tool-mode-d-step-cache', 1);
            request.onupgradeneeded = () => request.result.createObjectStore('imports', {keyPath:'key'});
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
        const read = () => Promise.race([
            window.readCache('missing'),
            new Promise(resolve => setTimeout(() => resolve('blocked'), 2000))
        ]);
        try { return [await read(), await read()]; } finally { old.close(); }
    });
    expect(misses).toEqual([null, null]);
});

test('CAD mode caches only complete native STEP assemblies at the selected precision', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/step-import-worker.js*', route => route.fulfill({
        contentType: 'application/javascript',
        body: `
self.onmessage = ({data: {requestId, engine, parameters, fileBuffer}}) => {
    const id = new Uint8Array(fileBuffer)[0];
    const surface = {source: 'surface', solidCount: 0};
    const solid = {source: 'occt-solid', solidCount: 1, volumeMm3: id * 1000,
        centroidMm: [1, 2, 3], inertiaCentroidMm5: [[3,0,0],[0,4,0],[0,0,5]]};
    const send = (partId, stepMass, chunkIndex, chunkCount) => self.postMessage({
        type: 'mesh', requestId, mesh: {
            partId, partName: partId, stepMass, chunkIndex, chunkCount,
            positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
            indices: new Uint32Array([0,1,2]), color: [0.2,0.4,0.6],
            brepFaces: [{ first: 0, last: 0 }]
        }
    });
    send('sheet', surface, 0, 1);
    send('part', id === 4 ? {source:'invalid'} : solid, 0, 2);
    if (id !== 3) send('part', undefined, 1, 2);
    self.postMessage({type: 'done', requestId, meshCount: 3, partCount: 2});
};`
    }));
    await page.addInitScript(() => {
        window.stepRuns = [];
        const post = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (msg, ...rest) {
            if (msg.type === 'parse') window.stepRuns.push([msg.engine, msg.parameters]);
            return post.call(this, msg, ...rest);
        };
    });
    await page.goto('/3_ToolSelector/');
    await page.locator('[data-mode="cad"]').click();
    const load = (id = 1, large = false) => page.evaluate(async ({ id, large }) => {
        const content = [new Uint8Array([id]), '#8=OPEN_SHELL();'];
        if (large) content.push(new Uint8Array(32 * 1024 * 1024));
        await window.ToolModeD.loadFile(new File(content, 'same.stp', { lastModified: 123 }));
        return {
            runs: window.stepRuns,
            parts: document.querySelectorAll('.cad-part-row').length,
            ok: document.querySelector('#cad-status').classList.contains('ok'),
            volume: document.querySelector('.cad-part-row:last-child small')?.textContent
        };
    }, { id, large });

    expect(await load()).toMatchObject({ parts: 2, ok: true, volume: '1000.0 mm³' });
    const repeat = await load();
    expect(repeat.runs).toHaveLength(1);
    expect(repeat.runs[0][0]).toBe('xcaf');
    expect(repeat).toMatchObject({ parts: 2, ok: true, volume: '1000.0 mm³' });
    // Tamper with a finite *positive* mass (would still pass a structural check).
    // The fingerprint must reject the whole assembly and re-run the native reader.
    await page.evaluate(() => new Promise((resolve, reject) => {
        const request = indexedDB.open('inorobot-tool-mode-d-step-cache');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
            const db = request.result;
            const tx = db.transaction('imports', 'readwrite');
            const entries = tx.objectStore('imports').getAll();
            entries.onsuccess = () => {
                const entry = entries.result[0];
                entry.result.meshes[1].stepMass.volumeMm3 = 9999;
                tx.objectStore('imports').put(entry);
            };
            tx.oncomplete = () => { db.close(); resolve(); };
            tx.onabort = () => reject(tx.error);
        };
    }));
    const recovered = await load();
    expect(recovered.runs).toHaveLength(2);
    expect(recovered).toMatchObject({ parts: 2, ok: true, volume: '1000.0 mm³' });
    // Identical name, size and timestamp; a different digest must not reuse the previous volume.
    expect(await load(2)).toMatchObject({ parts: 2, ok: true, volume: '2000.0 mm³' });
    await page.locator('#cad-import-quality').selectOption('ultra-light');
    expect((await load(2)).runs).toHaveLength(4);
    expect((await load(2, true)).runs[4]).toEqual(['large', {linearDeflectionAbsolute: 6, angularDeflection: 1.25}]);
    expect((await load(2, true)).runs).toHaveLength(5);
    expect(errors).toEqual([]);
    for (const id of [3, 4]) {
        const failed = await load(id);
        expect(failed.ok).toBe(false);
        if (id === 3) expect(failed.parts).toBe(0);
        expect((await load(id)).runs).toHaveLength(failed.runs.length + 1);
    }
});

test('CAD preview keeps mass and export locked until every native result is verified', async ({page}) => {
    await page.route('**/3_ToolSelector/mode-d.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + '\nwindow.preview = state;' });
    });
    await page.route('**/2_3DSimulation/step-import-worker.js*', route => route.fulfill({
        contentType: 'application/javascript',
        body: `
let requestId;
self.onmessage = ({data}) => {
    if (data.type === 'finish') {
        self.postMessage({type: 'done', requestId, partCount: 2, meshCount: 2, measurements: data.measurements});
        return;
    }
    requestId = data.requestId;
    if (!data.previewBeforeMass) {
        self.postMessage({type:'error', requestId, message:'preview not requested'});
        return;
    }
    for (const partId of ['base', 'top']) self.postMessage({type:'mesh', requestId, mesh: {
        partId, positions: new Float32Array([0,0,0, 1,0,0, 0,1,0]),
        indices: new Uint32Array([0,1,2]), stepMass:{source:'pending'}
    }});
    self.postMessage({type:'progress', requestId, phase:'mass'});
};`
    }));
    await page.goto('/3_ToolSelector/');
    await page.locator('[data-mode="cad"]').click();
    const start = async () => {
        await page.evaluate(() => {
            const file = new File(['#1=OPEN_SHELL();'], 'deferred.stp', {lastModified:42});
            window.finished = window.ToolModeD.loadFile(file);
        });
        await page.waitForFunction(() => window.preview.parts.length === 2 || window.preview.statusKind === 'error');
        expect(await page.evaluate(() => window.preview.parts.length)).toBe(2);
        await expect(page.locator('#cad-calculate')).toBeDisabled();
        await expect(page.locator('#cad-export-step')).toBeDisabled();
        await page.evaluate(() => document.dispatchEvent(new Event('inorobot:languagechange')));
        await expect(page.locator('.cad-part-row')).toHaveCount(0);
        await page.evaluate(() => window.ToolModeD.calculate());
        expect(await page.evaluate(() => window.preview.massProperties)).toBeNull();
    };
    const finish = measurements => page.evaluate(async measurements => {
        window.preview.largeStepImportWorkerSession.worker.postMessage({type:'finish', measurements});
        await window.finished;
        return window.preview.parts.length;
    }, measurements);
    const sheet = { source: 'surface', solidCount: 0 };
    const solid = { source: 'occt-solid', solidCount: 1, volumeMm3: 6000,
        centroidMm: [2,3,4], inertiaCentroidMm5: [[3,0,0],[0,4,0],[0,0,5]] };
    await start();
    await page.evaluate(() => { window.ToolModeD.reset(); return window.finished; });
    expect(await page.evaluate(() => window.preview.parts.length)).toBe(0);
    for (const invalid of [[['base', solid]], [['base', solid], ['base', solid]],
        [['base', solid], ['top', null]], [['base', solid], ['top', {source:'pending'}]]]) {
        await start();
        expect(await finish(invalid)).toBe(0);
        await expect(page.locator('#cad-calculate')).toBeDisabled();
        await expect(page.locator('#cad-export-step')).toBeDisabled();
    }
    await start();
    expect(await finish([['top', solid], ['base', sheet]])).toBe(2);
    await expect(page.locator('#cad-export-step')).toBeEnabled();
    await page.locator('#cad-calculate').click();
    expect(await page.evaluate(() => window.preview.massProperties.massKg)).toBeCloseTo(0.0162, 8);
});
