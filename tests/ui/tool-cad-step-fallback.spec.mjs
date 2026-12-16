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
