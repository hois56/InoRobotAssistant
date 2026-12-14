import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const fixture = readFileSync(new URL('../../2_3DSimulation/test-assets/Tool/Scara_adapter.step', import.meta.url));
const authoredColors = ['1f262e', 'bac2cc'];

test('STEP Tool의 원본 부품 색상은 직접·테스트 모델 불러오기 및 품질 모드에 관계없이 유지된다', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()) + '\nwindow.__toolColors = { state, drawSimulationFrame, applyImportedModelColor, getImportedModelParts, serializeWorkspaceSnapshot, restoreWorkspaceSnapshot };' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__toolColors?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__toolColors.state.models.some(model => model.userData.tcpFrame));

    await page.locator('#input-import-3d').setInputFiles({ name: 'Scara_adapter.step', mimeType: 'application/octet-stream', buffer: fixture });
    await page.locator('#import-placement').selectOption('tcp');
    await page.locator('#btn-confirm-import').click();
    await page.waitForFunction(() => window.__toolColors.state.models.some(model => model.userData.uploaded && !model.userData.testModel));

    await page.locator('#btn-test-model').click();
    await page.locator('[data-test-quantity="scara-adapter"]').fill('1');
    await page.locator('#btn-confirm-test-model').click();
    await page.waitForFunction(() => window.__toolColors.state.models.some(model => model.userData.testModel) && !window.__toolColors.state.fileImportLoads.size);

    const colorsAtRender = () => page.evaluate(() => {
        const { state, drawSimulationFrame } = window.__toolColors, { renderer, scene, camera } = state;
        const tools = state.models.filter(model => model.userData.placement === 'tcp');
        const materialColors = model => {
            const colors = new Set();
            model.traverseVisible(object => {
                if (!object.isMesh || object.userData.collisionDebugMesh) return;
                for (const material of [object.material].flat()) if (material.color) colors.add(material.color.getHexString());
            });
            return [...colors].sort();
        };
        const rendered = [];
        const draw = renderer.render;
        renderer.render = function(world, view) {
            if (world === scene && view === camera && !world.overrideMaterial) {
                rendered.push(tools.map(model => ({
                    catalog: !!model.userData.testModel, colors: materialColors(model)
                })));
            }
            return draw.apply(this, arguments);
        };
        try { drawSimulationFrame(renderer, camera, true, undefined); }
        finally { renderer.render = draw; }
        return rendered.at(-1);
    });
    const expected = [{ catalog: false, colors: authoredColors }, { catalog: true, colors: authoredColors }];
    await expect(page.locator('#btn-high-quality')).toHaveAttribute('aria-pressed', 'true');
    expect(await colorsAtRender()).toEqual(expected);
    await page.locator('#btn-high-quality').click();
    expect(await colorsAtRender()).toEqual(expected);

    await page.evaluate(async () => {
        const api = window.__toolColors, model = api.state.models.find(model => model.userData.testModel);
        api.applyImportedModelColor(model, api.getImportedModelParts(model).at(-1), '#b12f8c');
        await api.restoreWorkspaceSnapshot(JSON.parse(JSON.stringify(api.serializeWorkspaceSnapshot())));
    });
    const restored = await colorsAtRender();
    expect(restored.find(model => !model.catalog).colors).toEqual(authoredColors);
    expect(restored.find(model => model.catalog).colors).toContain('b12f8c');
    expect(restored.find(model => model.catalog).colors).toContain('bac2cc');

    // The snapshot cannot distinguish the former automatic palette from an intentional tint.
    // Preserve a saved legacy color rather than silently recoloring an existing project.
    await page.evaluate(async () => {
        const api = window.__toolColors, snapshot = api.serializeWorkspaceSnapshot();
        const saved = snapshot.importedModels.find(model => model.testModel);
        saved.materialColors.forEach(entry => { entry.colors = entry.colors.map(() => '22d3ee'); });
        await api.restoreWorkspaceSnapshot(JSON.parse(JSON.stringify(snapshot)));
    });
    const legacy = await colorsAtRender();
    expect(legacy.find(model => model.catalog).colors).toEqual(['22d3ee']);
    expect(errors).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath('tool-color-restore.png') });
});

function glbFixture() {
    const bin = Buffer.alloc(36);
    [0, 0, 0, 30, 0, 0, 0, 20, 12].forEach((value, i) => bin.writeFloatLE(value, i * 4));
    const raw = Buffer.from(JSON.stringify({
        asset: { version: '2.0' }, extensionsUsed: ['KHR_materials_unlit'],
        scene: 0, scenes: [{ nodes: [0, 1] }],
        nodes: [{ mesh: 0 }, { mesh: 1, translation: [40, 0, 0] }],
        meshes: [0, 1].map(material => ({ primitives: [{ attributes: { POSITION: 0 }, material }] })),
        materials: [
            { pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
            { pbrMetallicRoughness: { baseColorFactor: [0, 0, 1, 1] }, extensions: { KHR_materials_unlit: {} } }
        ],
        buffers: [{ byteLength: bin.length }], bufferViews: [{ buffer: 0, byteLength: bin.length }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [30, 20, 12] }]
    }));
    const json = Buffer.concat([raw, Buffer.alloc((4 - raw.length % 4) % 4, 0x20)]);
    const header = Buffer.alloc(12);
    header.write('glTF'); header.writeUInt32LE(2, 4);
    header.writeUInt32LE(12 + 8 + json.length + 8 + bin.length, 8);
    const chunk = (type, payload) => {
        const label = Buffer.alloc(8);
        label.writeUInt32LE(payload.length);
        label.write(type, 4);
        return [label, payload];
    };
    return Buffer.concat([header, ...chunk('JSON', json), ...chunk('BIN\0', bin)]);
}

test('GLB·SolidWorks Tool의 원본 색상과 색상 없는 테스트 Tool의 기본 표시를 유지한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()) + '\nwindow.__toolColors = { state, drawSimulationFrame };' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__toolColors?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__toolColors.state.models.some(model => model.userData.tcpFrame));

    for (const [name, buffer] of [['Color.glb', glbFixture()], ['Color.SLDPRT',
        readFileSync(new URL('../../test-fixtures/cad/solidworks/C00_cube_10mm.SLDPRT', import.meta.url))]]) {
        await page.locator('#input-import-3d').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
        await page.locator('#import-placement').selectOption('tcp');
        await page.locator('#btn-confirm-import').click();
        await page.waitForFunction(fileName => window.__toolColors.state.models.some(model =>
            model.userData.placement === 'tcp' && model.userData.modelName === fileName), name);
    }
    const materials = async () => page.evaluate(() => {
        const { state, drawSimulationFrame } = window.__toolColors, { renderer, scene, camera } = state;
        const original = renderer.render;
        let data;
        renderer.render = function(world, view) {
            if (world === scene && view === camera && !world.overrideMaterial) {
                data = Object.fromEntries(state.models.filter(model => model.userData.placement === 'tcp').map(model => {
                    const colors = new Set();
                    model.traverseVisible(object => {
                        if (object.isMesh && !object.userData.collisionDebugMesh) for (const material of [object.material].flat()) {
                            colors.add(material.color.getHexString());
                        }
                    });
                    return [model.userData.modelName, [...colors].sort()];
                }));
            }
            return original.apply(this, arguments);
        };
        try { drawSimulationFrame(renderer, camera, true, undefined); }
        finally { renderer.render = original; }
        return data;
    });
    const expected = { 'Color.glb': ['0000ff', 'ff0000'], 'Color.SLDPRT': ['cad1ee'] };
    expect(await materials()).toEqual(expected);
    await page.locator('#btn-high-quality').click();
    expect(await materials()).toEqual(expected);

    await page.locator('#btn-test-model').click();
    await page.locator('[data-test-quantity="single-vac"]').fill('1');
    await page.locator('#btn-confirm-test-model').click();
    await page.waitForFunction(() => window.__toolColors.state.models.some(model => model.userData.testModelAssetId === 'single-vac')
        && !window.__toolColors.state.fileImportLoads.size);
    const fallback = await materials();
    expect(fallback['Single_VAC_Tool.step']).toEqual(['e879f9']);
    expect(fallback['Scara_adapter.step']).toEqual(authoredColors);
    expect(errors).toEqual([]);
});



test('CAD Lightweight의 병합 STEP 면 색상은 작은 Tool과 이전 작업공간에서도 유지된다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: (await response.text()) + '\nwindow.__mergedColors = { state, serializeWorkspaceSnapshot, restoreWorkspaceSnapshot, readStepImportCache, getStepImportCacheKey, getStepTessellationParameters };' });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__mergedColors?.state.workspaceRecovery.ready);
    const source = await page.evaluate(async () => {
        const url = 'https://cdn.jsdelivr.net/npm/occt-wasm@5.15.0/dist/';
        const { OcctKernel } = await import(url + 'index.js');
        const kernel = await OcctKernel.init({ wasm: url + 'occt-wasm.wasm' });
        const doc = kernel.createXCAFDocument();
        try {
            const box = kernel.makeBox(10, 20, 30);
            const label = doc.addShape(box, { name: 'Color sample', color: [1, 0, 0] });
            doc.addSubShape(label, kernel.getSubShapes(box, 'face')[1], { color: [0, 0, 1] });
            return doc.exportSTEP().replace(/(PRODUCT\('[^']*','[^']*',)''/, "$1'CAD_Lightweight merged part v2'");
        } finally { doc.close(); kernel[Symbol.dispose](); }
    });
    expect(source).toContain('CAD_Lightweight merged part v2');
    expect(source).toMatch(/#\d+\s*=\s*OVER_RIDING_STYLED_ITEM\s*\(/);

    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__mergedColors.state.models.some(model => model.userData.tcpFrame));
    const input = page.locator('#input-import-3d');
    await input.setInputFiles({ name: 'Synthetic merged Tool.step', mimeType: 'application/octet-stream', buffer: Buffer.from(source) });
    await page.evaluate(() => { window.__mergedColorFile = window.__mergedColors.state.pendingImportFile; });
    await page.locator('#import-placement').selectOption('tcp');
    await page.locator('#btn-confirm-import').click();
    await page.waitForFunction(() => window.__mergedColors.state.models.some(model => model.userData.placement === 'tcp')
        && !window.__mergedColors.state.fileImportLoads.size);

    const result = () => page.evaluate(() => {
        const api = window.__mergedColors;
        const tool = api.state.models.find(model => model.userData.placement === 'tcp');
        const vertices = { red: 0, blue: 0 }, renderMeshes = [];
        tool.traverse(mesh => {
            if (!mesh.isMesh || mesh.userData.collisionDebugMesh) return;
            renderMeshes.push(mesh);
            const attr = mesh.geometry.getAttribute('color');
            for (let i = 0; i < attr.count; i++) {
                if (attr.getX(i) === 1 && attr.getY(i) === 0 && attr.getZ(i) === 0) vertices.red++;
                if (attr.getX(i) === 0 && attr.getY(i) === 0 && attr.getZ(i) === 1) vertices.blue++;
            }
        });
        return { vertices, meshes: renderMeshes.length, parts: tool.userData.importedParts.length,
            vertexCount: renderMeshes[0].geometry.attributes.color.count,
            vertexMaterial: renderMeshes[0].material.vertexColors, engine: tool.userData.stepImportEngine,
            cacheHit: tool.children[0].userData.importTimings.cacheHit };
    });
    const first = await result();
    expect(first).toMatchObject({ meshes: 1, parts: 1, vertexMaterial: true, engine: 'xcaf', cacheHit: false });
    expect(first.vertices.blue).toBeGreaterThanOrEqual(4);
    expect(first.vertices.red).toBeGreaterThan(first.vertices.blue);
    expect(first.vertices.red + first.vertices.blue).toBe(first.vertexCount);
    await expect.poll(() => page.evaluate(async () => {
        const api = window.__mergedColors, file = window.__mergedColorFile;
        const key = api.getStepImportCacheKey(file, api.getStepTessellationParameters(file.size, 'auto'), 'auto');
        return (await api.readStepImportCache(key))?.engine;
    })).toBe('xcaf');

    // Old workspaces don't carry the kernel tag; new ones must still reopen from their promoted cache.
    for (const legacy of [true, false]) {
        await page.evaluate(async legacy => {
            const api = window.__mergedColors;
            const snapshot = JSON.parse(JSON.stringify(api.serializeWorkspaceSnapshot()));
            const entry = snapshot.importedModels.find(model => model.placement === 'tcp');
            if (legacy) delete entry.stepImportEngine;
            else if (entry.stepImportEngine !== 'xcaf') throw new Error('Missing promoted STEP engine in the snapshot');
            await api.restoreWorkspaceSnapshot(snapshot);
        }, legacy);
        expect(await result()).toEqual({ ...first, cacheHit: true });
    }
    expect(errors).toEqual([]);
});


