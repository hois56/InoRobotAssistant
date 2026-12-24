import { test, expect } from '@playwright/test';

async function openAssembly(page) {
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        const source = (await response.text()).replace('init();\n', 'window.assemblyReady = init();\n');
        await route.fulfill({ response, body: source + `
            import { renderWithContactAO } from './contact-ambient-occlusion.mjs?v=20261216-quality-1';
            window.assembly = { state, THREE, el, selectSceneModel, selectSceneModelPart, selectSceneEntries,
                handle3DImport, registerImportedModelParts, renderModelTree, captureSceneSnapshot, recordHistory,
                cloneClipboardObjectTemplate,
                undoLastAction, redoLastAction, deleteSelectedModel, getSceneModelAtPointer, setCollisionMode,
                checkSceneCollisions, getSimulationSnapWorldIndex, setModelOutlineMode, parseStepBufferInWorker,
                fitCamera, renderWithContactAO, renderStudio, disposeStudio, disposeContactAO, applyModelTransparencyVisual,
                draw: () => drawSimulationFrame(state.renderer, state.camera, usesSoftwareRasterizer(state.renderer)) };
        ` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.assemblyReady);
    await page.evaluate(() => window.assemblyReady);
}

async function addKits(page, count) {
    await page.evaluate(async count => {
        const a = window.assembly;
        const file = new File([await (await fetch('./test-assets/3D_model/Teaching_kit.step')).blob()],
            'Teaching_kit.step', { lastModified: 12345 });
        a.kits = [];
        for (let i = 0; i < count; i++) {
            const kit = await a.handle3DImport({ file, placement: 'scene', skipAssetPersistence: true,
                suppressHistory: true, throwOnError: true, suppressErrorAlert: true });
            kit.position.x = i * 1200;
            a.kits.push(kit);
        }
        a.state.scene.updateMatrixWorld(true);
    }, count);
}

test('부품 선택은 목록과 폴더를 유지하며 다중 선택과 전체 재구성의 표시가 같다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 2);
    const result = await page.evaluate(() => {
        const a = window.assembly, tree = a.el.modelTree;
        const [left, right] = a.kits;
        const parts = left.userData.importedParts.filter(part => !part.userData.modelPartAggregate);
        left.userData.modelPartGroups = [{ name: 'A', parts: parts.slice(0, 3).map(p => left.userData.importedParts.indexOf(p)), collapsed: true }];
        a.renderModelTree();
        const original = [...tree.querySelectorAll('.model-tree-part-row')];
        const selection = () => [...tree.querySelectorAll('.active, .contains-selection, [aria-selected="true"], [aria-pressed="true"]')]
            .map(item => [[...item.classList].sort(), item.title, item.textContent, item.ariaSelected, item.ariaPressed]);
        a.selectSceneModelPart(left, parts[0]);
        const first = selection();
        a.selectSceneEntries({ ctrlKey: true }, [[parts[1], left], [parts[2], left]]);
        const group = tree.querySelector('.model-tree-group-name');
        const flags = [group.classList.contains('active'), group.classList.contains('contains-selection')];
        const another = right.userData.importedParts.find(part => !part.userData.modelPartAggregate);
        a.selectSceneEntries({ ctrlKey: true }, [[another, right]]);
        const retained = original.every(node => node.isConnected);
        const updated = selection();
        a.renderModelTree();
        return { retained, first: first.length, flags, count: a.state.modelSelection.size,
            updated, rebuilt: selection(), active: a.state.selectedModelPart === another };
    });
    expect(result.updated).toEqual(result.rebuilt);
    expect(result.first).toBeGreaterThan(0);
    expect(result.flags).toEqual([true, true]);
    expect(result.count).toBe(4);
    expect(result.active).toBe(true);
    expect(result.retained).toBe(true);
});

test('회전된 조립품의 피벗을 만들 때 전체 트리를 부품마다 순회하지 않는다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(() => {
        const { THREE: T, registerImportedModelParts } = window.assembly;
        const model = new T.Group(), assembly = new T.Group();
        model.add(assembly);
        model.position.set(40, -50, 21); assembly.rotation.set(.3, .4, .5);
        const geometry = new T.BoxGeometry(9, 5, 8).translate(3, 1, 0), material = new T.MeshBasicMaterial();
        const meshes = Array.from({ length: 200 }, (_, index) => {
            const mesh = new T.Mesh(geometry, material);
            if (index % 2) mesh.position.set(index, 5, -30);
            mesh.userData.cadPartKey = 'mesh-' + index;
            assembly.add(mesh);
            return mesh;
        });
        model.updateMatrixWorld(true);
        const before = meshes.map(mesh => mesh.matrixWorld.clone());
        let fullUpdates = 0;
        const update = assembly.updateMatrixWorld;
        assembly.updateMatrixWorld = function (...args) { fullUpdates++; return update.apply(this, args); };
        const parts = registerImportedModelParts(model, assembly, true);
        model.updateMatrixWorld(true);
        const error = Math.max(...meshes.flatMap((mesh, i) =>
            mesh.matrixWorld.elements.map((value, j) => Math.abs(value - before[i].elements[j]))));
        return { fullUpdates, error, center: parts[0].position.toArray(), origin: parts[1].position.toArray() };
    });
    expect(result.error).toBeLessThan(1e-9);
    result.center.forEach((v, i) => expect(v).toBeCloseTo([3, 1, 0][i], 8));
    result.origin.forEach((v, i) => expect(v).toBeCloseTo([1, 5, -30][i], 8));
    expect(result.fullUpdates).toBeLessThanOrEqual(3);
});

test('반복 STEP 형상과 외곽선은 공유하되 편집·삭제·복구는 개별 모델에만 적용한다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 2);
    const result = await page.evaluate(() => {
        const a = window.assembly, [first, second] = a.kits;
        const meshes = model => { const list = []; model.traverse(m => { if (m.isMesh) list.push(m); }); return list; };
        const left = meshes(first), right = meshes(second);
        const shared = left.every((mesh, i) => mesh.geometry === right[i].geometry);
        const edges = left.every((mesh, i) => mesh.userData.outlineLine.geometry === right[i].userData.outlineLine.geometry);
        const separate = left.every((mesh, i) => mesh.material !== right[i].material);
        let released = 0;
        left[0].geometry.addEventListener('dispose', () => { released++; });
        a.selectSceneModel(first); a.deleteSelectedModel();
        a.draw();
        const stillLive = released === 0 && right[0].geometry.attributes.position.count > 0;
        a.undoLastAction(); a.draw();
        const restored = a.state.models.includes(first) && left[0].userData.outlineLine?.visible;
        a.redoLastAction();
        a.selectSceneModel(second); a.deleteSelectedModel();
        const lastReleased = released;
        a.undoLastAction(); a.draw();
        return { shared, edges, separate, stillLive, restored, lastReleased,
            count: a.state.models.length, visible: right[0].userData.outlineLine?.visible, high: a.state.highQuality };
    });
    expect(result).toEqual({ shared: true, edges: true, separate: true, stillLive: true, restored: true,
        lastReleased: 1, count: 1, visible: true, high: true });
});

test('STEP 외곽선은 카메라를 움직여도 선과 선택 표시를 유지하면서 그리기 횟수를 줄인다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 2);
    const results = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera, models, controls } = a.state;
        const [left, right] = a.kits;
        a.selectSceneModel(null);
        a.fitCamera();
        renderer.setSize(720, 450, false);
        const lines = [];
        scene.traverse(o => { if (o.userData.outlineSource) lines.push(o); });
        const original = lines.map(o => o.geometry);
        const restored = () => lines.every((o, i) => o.visible && o.geometry === original[i] && o.renderOrder === 30);
        const render = () => a.renderWithContactAO(renderer, scene, camera, models);
        const direct = renderer.renderBufferDirect;
        let calls, vertices, releases = 0;
        const batches = new Set();
        renderer.renderBufferDirect = function (view, world, geometry, material, object, ...args) {
            if (view === camera && object.userData.outlineSource) {
                calls++;
                vertices += geometry.attributes.position.count;
                if (!original.includes(geometry) && !batches.has(geometry)) {
                    batches.add(geometry);
                    geometry.addEventListener('dispose', () => { releases++; });
                }
            }
            return direct.call(this, view, world, geometry, material, object, ...args);
        };
        const pairs = [];
        const compare = () => {
            // This scene has no helpers between orders 30 and 31. Preserve the
            // relative transparent sort while forcing individual line draws.
            for (const line of lines) line.renderOrder = 30.5;
            calls = vertices = 0;
            render();
            const reference = renderer.domElement.toDataURL(), count = calls, points = vertices;
            for (const line of lines) line.renderOrder = 30;
            calls = vertices = 0;
            render();
            pairs.push({ count, calls, points, vertices, restored: restored(),
                equal: reference === renderer.domElement.toDataURL() });
        };
        compare();
        const firstBatches = batches.size;
        camera.position.x -= 550;
        camera.lookAt(controls.target);
        controls.update();
        render();
        const reused = batches.size === firstBatches && releases === 0;
        right.position.copy(left.position);
        right.position.x += 4;
        a.selectSceneModel(right);
        compare();
        const part = left.userData.importedParts.find(p => !p.userData.modelPartAggregate);
        a.selectSceneModelPart(left, part);
        part.position.z += 110;
        right.rotation.z = 0.25;
        compare();
        a.applyModelTransparencyVisual(right, null, 42);
        part.visible = false;
        camera.zoom = 2;
        camera.updateProjectionMatrix();
        compare();
        renderer.renderBufferDirect = direct;
        a.setModelOutlineMode(false);
        render();
        return { pairs, reused, firstBatches, released: releases === batches.size };
    });
    for (const row of results.pairs) {
        expect(row.vertices).toBe(row.points);
        expect(row.equal).toBe(true);
        expect(row.restored).toBe(true);
    }
    const initial = results.pairs[0];
    expect(initial.count).toBeGreaterThan(50);
    expect(initial.calls).toBeLessThan(initial.count / 4);
    expect(results.firstBatches).toBeGreaterThan(0);
    expect(results.reused).toBe(true);
    expect(results.released).toBe(true);
});

test('STEP 외곽선의 원본과 표시 상태는 다른 보조선과 렌더링 오류가 있어도 유지된다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 1);
    const result = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera, models } = a.state, T = a.THREE;
        a.selectSceneModel(null);
        a.fitCamera();
        const lines = [];
        scene.traverse(o => { if (o.userData.outlineSource) lines.push(o); });
        const sources = lines.map(o => o.geometry);
        const draw = () => a.renderWithContactAO(renderer, scene, camera, models);
        const same = () => lines.every((o, i) => o.geometry === sources[i] && o.visible);
        const render = renderer.render;
        let blocked, combined, caught = false;
        const helper = new T.LineSegments(new T.BufferGeometry(), new T.LineBasicMaterial({ transparent: true }));
        helper.renderOrder = 30;
        helper.geometry.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 1, 1], 3));
        scene.add(helper);
        renderer.render = function (world, view) {
            if (view === camera && world === scene) {
                if (helper.parent) blocked = same();
                else {
                    combined = !same();
                    throw new Error('stop at colour pass');
                }
            }
            return render.call(this, world, view);
        };
        try {
            draw();
            helper.removeFromParent();
            draw();
        } catch (e) {
            if (e.message !== 'stop at colour pass') throw e;
            caught = true;
        } finally {
            renderer.render = render;
            helper.removeFromParent();
            helper.geometry.dispose();
            helper.material.dispose();
        }
        const restored = same();
        draw();
        return { blocked, combined, caught, restored, next: same() };
    });
    expect(result).toEqual({ blocked: true, combined: true, caught: true, restored: true, next: true });
});

test('스튜디오의 작은 STEP 부품은 그림자·개별 편집·카메라 경계를 보존하며 함께 그려진다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, T = a.THREE, { renderer, scene, camera, models, controls } = a.state;
        const root = new T.Group(), meshes = [];
        root.userData.uploaded = true;
        root.userData.sourceExtension = 'step';
        for (let i = 0; i < 96; i++) {
            const g = new T.BoxGeometry(30, 30, 34).translate((i % 12) * 39, Math.floor(i / 12) * 42, 18);
            g.clearGroups();
            g.deleteAttribute('uv');
            const mesh = new T.Mesh(g, new T.MeshLambertMaterial({ color: 0x8b9199 }));
            mesh.userData.stepShapeId = g.id + 1;
            root.add(mesh);
            meshes.push(mesh);
        }
        scene.add(root);
        models.push(root);
        a.fitCamera();
        renderer.setSize(640, 380, false);
        const render = () => a.renderStudio(renderer, scene, camera, models, false);
        const direct = renderer.renderBufferDirect;
        const rows = [];
        let calls, normals, faces;
        renderer.renderBufferDirect = function (view, world, g, m, object, ...args) {
            if (object.isMesh && object.userData.stepShapeId) {
                if (view === camera) { calls++; faces += g.index.count / 3; }
                else if (m.isMeshNormalMaterial) normals++;
            }
            return direct.call(this, view, world, g, m, object, ...args);
        };
        function compare() {
            const refs = meshes.map(o => [o.geometry, o.material, o.layers.mask, o.visible]);
            for (const mesh of meshes) mesh.onBeforeRender = () => {};
            render();
            calls = normals = faces = 0;
            render();
            const image = renderer.domElement.toDataURL(), count = calls, oldFaces = faces;
            for (const mesh of meshes) delete mesh.onBeforeRender;
            calls = normals = faces = 0;
            render();
            rows.push({ count, calls, normals, oldFaces, faces, equal: image === renderer.domElement.toDataURL(),
                restored: meshes.every((o, i) => o.geometry === refs[i][0] && o.material === refs[i][1]
                    && o.layers.mask === refs[i][2] && o.visible === refs[i][3]) });
        }
        try {
            compare();
            meshes[4].position.z += 60;
            meshes[35].visible = false;
            meshes[37].material.color.setHex(0xff6600);
            meshes[47].material.emissive.setHex(0x004477);
            meshes[49].material = meshes[50].material;
            meshes[53].layers.set(2);
            meshes[68].material.opacity = 0.55;
            meshes[68].material.transparent = true;
            compare();
            camera.zoom = 2.7;
            camera.updateProjectionMatrix();
            camera.position.x += 180;
            camera.lookAt(controls.target);
            controls.update();
            compare();
        } finally { renderer.renderBufferDirect = direct; }
        return rows;
    });
    for (const row of result) {
        expect(row.equal).toBe(true);
        expect(row.restored).toBe(true);
        expect(row.faces).toBe(row.oldFaces);
    }
    expect(result[0].count).toBe(96);
    expect(result[0].calls).toBeLessThan(12);
    expect(result[0].normals).toBeGreaterThan(0);
    expect(result[0].normals).toBeLessThan(12);
});

async function prepareStepScene(page) {
    await openAssembly(page);
    await page.evaluate(() => {
        const a = window.assembly, T = a.THREE, { renderer, scene, models } = a.state;
        const root = new T.Group(), content = new T.Group(), meshes = [];
        root.userData.uploaded = true;
        root.userData.sourceExtension = 'step';
        root.add(content);
        const finish = color => new T.MeshLambertMaterial({ color });
        for (let i = 0; i < 160; ++i) {
            const g = new T.BoxGeometry(28, 28, 37).translate((i % 16) * 37, Math.floor(i / 16) * 37, 21);
            g.deleteAttribute('uv');
            g.clearGroups();
            const color = [0xb2a393, 0x623128, 0xffffff, 0x144256][(i >> 2) % 4];
            const multi = i === 159;
            const mesh = new T.Mesh(g, multi ? [finish(0xff2233), finish(0x4455ff)] : finish(color));
            if (multi) for (let j = 0; j < 6; j++) g.addGroup(j * 6, 6, j % 2);
            mesh.userData.stepShapeId = g.id + 1;
            mesh.userData.cadPartKey = 'part-' + i;
            mesh.userData.importColorRole = 'scene';
            g.computeBoundingBox();
            g.computeBoundingSphere();
            content.add(mesh);
            meshes.push(mesh);
        }
        scene.add(root);
        models.push(root);
        a.registerImportedModelParts(root, content, true);
        a.selectSceneModel(null);
        a.fitCamera();
        renderer.setPixelRatio(1);
        renderer.setSize(520, 336, false);
        a.setModelOutlineMode(true);
        const children = root.children, refs = meshes.map(o => [o.material, o.geometry, o.children, o.parent]);
        const intact = () => root.children === children && meshes.every((o, i) => {
            const [material, geometry, list, parent] = refs[i];
            return o.material === material && o.geometry === geometry && o.children === list && o.parent === parent
                && o.layers.mask === 1 && !o.castShadow && !o.receiveShadow;
        });
        Object.assign(a, { root, content, meshes, intact });
    });
}

test('대형 STEP은 일반·고품질 모드의 그리기와 행렬 계산을 줄이고 모든 면과 색을 유지한다', async ({ page }) => {
    await prepareStepScene(page);
    const samples = await page.evaluate(() => {
        const a = window.assembly, { meshes, root } = a;
        const { renderer, scene, camera, models } = a.state;
        const original = renderer.renderBufferDirect;
        const rows = [];
        let calls, faces, lines, segments, updates, colors;
        for (const mesh of meshes) {
            const update = mesh.updateMatrix;
            mesh.updateMatrix = function () { updates++; return update.call(this); };
        }
        renderer.renderBufferDirect = function (view, world, g, m, o, group) {
            if (view === camera && o.userData.stepShapeId) {
                calls++;
                if (o === meshes.at(-1)) colors++;
                faces += (group?.count ?? g.index.count) / 3;
            }
            if (view === camera && o.userData.outlineSource) {
                lines++;
                segments += g.attributes.position.count / 2;
            }
            return original.apply(this, arguments);
        };
        try {
            for (const high of [false, true]) {
                const draw = () => high ? a.renderStudio(renderer, scene, camera, models, false)
                    : a.renderWithContactAO(renderer, scene, camera, models);
                for (const edge of [true, false]) {
                    a.setModelOutlineMode(edge);
                    const edges = meshes.map(m => m.userData.outlineLine).filter(Boolean);
                    function measure(grouped) {
                        for (const mesh of meshes) {
                            if (grouped) delete mesh.onBeforeRender;
                            else mesh.onBeforeRender = () => {};
                        }
                        for (const line of edges) line.renderOrder = grouped ? 30 : 30.5;
                        for (let f = 0; f < 4; f++) draw();
                        calls = faces = lines = segments = updates = colors = 0;
                        draw();
                        return { calls, faces, lines, segments, updates, colors, image: renderer.domElement.toDataURL() };
                    }
                    const ref = measure(false), actual = measure(true);
                    rows.push({ high, edge, equal: ref.image === actual.image,
                        geometry: ref.faces === actual.faces && ref.segments === actual.segments,
                        calls: actual.calls, colors: actual.colors, updates: actual.updates,
                        lines: actual.lines, raw: ref.calls, intact: a.intact() && root.children.length === 1 });
                }
            }
        } finally { renderer.renderBufferDirect = original; }
        return rows;
    });
    for (const sample of samples) {
        expect(sample.equal).toBe(true);
        expect(sample.geometry && sample.intact).toBe(true);
        expect(sample.raw).toBe(165);
        expect(sample.calls).toBeLessThan(60);
        expect(sample.colors).toBeLessThanOrEqual(2);
        expect(sample.updates).toBe(0);
        expect(sample.lines).toBeLessThan(16);
        if (sample.edge) expect(sample.lines).toBeGreaterThan(0);
        else expect(sample.lines).toBe(0);
    }
});

test('화질을 연속 전환하면 두 모드의 STEP 버퍼를 재사용하고 편집과 삭제를 즉시 반영한다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, { renderer, camera } = a.state;
        const original = renderer.renderBufferDirect;
        let first;
        renderer.renderBufferDirect = function (view, world, geometry, material, mesh, group) {
            if (view === camera && mesh === a.meshes[0]) first = geometry;
            return original.apply(this, arguments);
        };
        const show = (high, frames = 1) => {
            if (a.state.highQuality !== high) a.el.btnHighQuality.click();
            first = null;
            for (let i = 0; i < frames; ++i) a.draw();
            return { geometry: first, image: renderer.domElement.toDataURL() };
        };
        try {
            // The first standard pass installs the AO hook on the original materials.
            show(false, 4);
            const high = show(true, 4), low = show(false, 4);
            const again = show(true), back = show(false);
            const packed = [high, low].every(frame => frame.geometry && frame.geometry !== a.meshes[0].geometry);
            const reused = [high.geometry === again.geometry, low.geometry === back.geometry];
            const same = high.image === again.image && low.image === back.image;
            const mesh = a.meshes[7];
            mesh.parent.position.z += 85;
            mesh.material.color.setHex(0x20e35a);
            mesh.material.needsUpdate = true;
            const edited = show(true);
            a.disposeStudio(renderer);
            const fresh = show(true, 4);
            let released = false;
            fresh.geometry.addEventListener('dispose', () => { released = true; });
            show(false);
            const intact = a.intact();
            const held = !released;
            a.selectSceneModel(a.root);
            a.deleteSelectedModel();
            return { packed, reused, same, intact, held, released,
                edited: edited.image !== high.image && edited.image === fresh.image };
        } finally { renderer.renderBufferDirect = original; }
    });
    expect(result).toEqual({ packed: true, reused: [true, true], same: true, intact: true,
        held: true, released: true, edited: true });
});

test('대형 STEP은 첫 편집 프레임부터 원래 화면과 일치하며 오류 뒤에도 트리를 복구한다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, T = a.THREE, { meshes, content } = a;
        const { renderer, scene, camera, models } = a.state;
        const mesh = meshes[7], pivot = mesh.parent;
        const extra = new T.Mesh(new T.BoxGeometry(110, 76, 40), new T.MeshLambertMaterial({ color: 0x5367aa }));
        extra.position.set(50, 180, 180);
        const cases = [], errors = [];
        for (const high of [true, false]) {
            const draw = () => high ? a.renderStudio(renderer, scene, camera, models, false)
                : a.renderWithContactAO(renderer, scene, camera, models);
            const check = (name, change) => {
                for (let i = 0; i < 4; ++i) draw();
                change();
                draw();
                const first = renderer.domElement.toDataURL();
                for (let i = 0; i < 4; ++i) draw();
                const next = renderer.domElement.toDataURL();
                for (const m of meshes) m.onBeforeRender = () => {};
                draw();
                const ref = renderer.domElement.toDataURL();
                for (const m of meshes) delete m.onBeforeRender;
                cases.push({ name, high, first: first === ref, next: next === ref, intact: a.intact() });
            };
            check('camera', () => { camera.zoom = 2.4; camera.updateProjectionMatrix(); });
            check('fit', () => { camera.zoom = 1; camera.updateProjectionMatrix(); });
            check('edit', () => { pivot.position.z += 75; mesh.material.color.setHex(high ? 0x3466ee : 0xcc3355); });
            check('hide', () => { pivot.visible = false; });
            check('reveal', () => { pivot.visible = true; });
            check('face', () => { meshes.at(-1).geometry.groups[0].materialIndex ^= 1; });
            check('add', () => { content.add(extra); });
            check('remove', () => { extra.removeFromParent(); });
            check('pose', () => {
                pivot.position.x += 80;
                pivot.updateMatrixWorld(true);
                pivot.position.x -= 80;
            });
            check('fade', () => { mesh.material.transparent = true; mesh.material.opacity = 0.5; mesh.material.needsUpdate = true; });
            check('solid', () => { mesh.material.transparent = false; mesh.material.opacity = 1; mesh.material.needsUpdate = true; });
            for (const depth of [true, false]) {
                for (let i = 0; i < 5; ++i) draw();
                const render = renderer.render;
                let caught = false;
                renderer.render = function (world, view) {
                    if (world === scene && (view !== camera) === depth) throw new Error('interrupted');
                    return render.apply(this, arguments);
                };
                try { draw(); } catch (e) { if (e.message !== 'interrupted') throw e; caught = true; }
                finally { renderer.render = render; }
                const restored = a.intact() && scene.matrixWorldAutoUpdate && !scene.overrideMaterial;
                draw();
                errors.push(caught && restored && a.intact());
            }
        }
        return { cases, errors };
    });
    expect(result.cases.filter(r => !r.first || !r.next || !r.intact)).toEqual([]);
    expect(result.errors).toEqual([true, true, true, true]);
});

test('대용량 STEP은 열린 원본과 내용·품질이 같을 때만 변환을 재사용한다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(async () => {
        const a = window.assembly, post = Worker.prototype.postMessage;
        const requests = [];
        let fullReads = 0;
        Worker.prototype.postMessage = function (msg, ...args) {
            if (msg.type !== 'parse' || msg.fileName !== 'fixture-large.step') return post.call(this, msg, ...args);
            const id = msg.requestId, size = new Uint8Array(msg.fileBuffer).at(-2) + 10;
            requests.push(size);
            const send = data => this.dispatchEvent(new MessageEvent('message', { data: { requestId: id, ...data } }));
            queueMicrotask(() => {
                send({ type: 'mesh', mesh: {
                    positions: new Float32Array([0, 0, 0, size, 0, 0, 0, 10, 0, size, 10, 0]),
                    indices: new Uint16Array([0, 1, 2, 1, 3, 2]), color: [0.3, 0.6, 0.7],
                    materialGroups: [{ start: 0, count: 3, color: [0.3, 0.6, 0.7] }, { start: 3, count: 3, color: [0, 1, 0] }],
                    brepFaces: [{ first: 0, last: 0 }, { first: 1, last: 1 }], partId: 'p',
                    partName: 'fixture', assemblyPath: [{ name: 'assembly', id: 'a' }]
                } });
                send({ type: 'done', engine: msg.engine, rootName: 'original' });
            });
        };
        const load = async (byte = 1, importQuality = 'auto', time = 44, savedStepEngine = null) => {
            // Exercise multiple hash blocks without allocating 100 MB in every UI test.
            const data = new Uint8Array(8 * 1024 * 1024 + 9);
            data[data.length - 2] = byte;
            const file = new File([data], 'fixture-large.step', { lastModified: time });
            Object.defineProperty(file, 'size', { value: 105 * 1024 * 1024 });
            file.arrayBuffer = () => { fullReads++; return Blob.prototype.arrayBuffer.call(file); };
            const root = await a.handle3DImport({ file, placement: 'scene', skipAssetPersistence: true,
                suppressHistory: true, importQuality, savedStepEngine });
            let mesh;
            root.traverse(o => { if (o.userData.stepShapeId) mesh = o; });
            return { root, mesh, cached: root.children[0].userData.importTimings.cacheHit };
        };
        const remove = ({ root }) => { a.selectSceneModel(root); a.deleteSelectedModel(); };
        try {
            const first = await load(), m = first.mesh;
            m.material[1].color.setHex(0x123456);
            m.parent.position.z += 100;
            m.userData.cadAssemblyPath[0].name = 'changed';
            m.parent.visible = false;
            const second = await load(), n = second.mesh;
            const independent = n.geometry === m.geometry && n.userData.stepShapeId !== m.userData.stepShapeId
                && n.material[1] !== m.material[1] && n.material[1].color.getHex() === 0x00ff00 && n.parent.visible
                && n.parent.position.z !== m.parent.position.z && n.userData.cadAssemblyPath[0].name === 'assembly'
                && n.userData.stepBrepFaces[1].first === 1;
            remove(first);
            const third = await load(1, 'auto', 45);
            const changed = await load(3);
            const high = await load(1, 'high');
            n.geometry.attributes.position.setX(1, 15);
            n.geometry.attributes.position.needsUpdate = true;
            const fresh = await load();
            const restored = fresh.mesh.geometry.attributes.position.getX(1) === 11;
            for (const item of [second, third, changed, high, fresh]) remove(item);
            const afterDelete = await load();
            remove(afterDelete);
            // Non-XCAF workspace entries use the saved engine name "legacy".
            const original = await load(1, 'auto', 44, 'legacy');
            const copy = await load(1, 'auto', 45, 'legacy');
            const manual = await load();
            const xcaf = await load(1, 'auto', 44, 'xcaf');
            return { requests, fullReads, independent, restored,
                hits: [first, second, third, changed, high, fresh, afterDelete].map(x => x.cached),
                reopened: [original, copy, manual, xcaf].map(x => x.cached),
                changed: changed.mesh.geometry.attributes.position.getX(1) };
        } finally { Worker.prototype.postMessage = post; }
    });
    expect(result).toEqual({ requests: [11, 13, 11, 11, 11, 11, 11], fullReads: 7, independent: true, restored: true,
        reopened: [false, true, true, false],
        hits: [false, true, true, false, false, false, false], changed: 13 });
});

test('대형 STEP의 표시 버퍼는 전송 후 복사본을 해제하고 그래픽 장치 복구 후 다시 만들어진다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(async () => {
        const a = window.assembly, T = a.THREE, { scene, camera, models } = a.state;
        const rows = [];
        const sources = new Set(a.meshes.map(o => o.geometry));
        for (const software of [false, true]) {
            const renderer = new T.WebGLRenderer({ antialias: true });
            renderer.setSize(520, 336, false);
            const gl = renderer.getContext(), ext = gl.getExtension('WEBGL_lose_context');
            let calls, bytes, triangles;
            const native = renderer.renderBufferDirect;
            renderer.renderBufferDirect = function (view, world, g, m, o, group) {
                if (view === camera && o.userData.stepShapeId) {
                    ++calls;
                    triangles += (group?.count ?? g.index.count) / 3;
                    if (!sources.has(g)) {
                        bytes += g.index.array?.byteLength || 0;
                        if (g.attributes.stepSlot) {
                            for (const attr of Object.values(g.attributes)) bytes += attr.array?.byteLength || 0;
                        }
                    }
                }
                return native.apply(this, arguments);
            };
            const frame = high => {
                for (let i = 0; i < 6; i++) {
                    calls = bytes = triangles = 0;
                    if (high) a.renderStudio(renderer, scene, camera, models, software);
                    else a.renderWithContactAO(renderer, scene, camera, models, { software });
                }
                const original = a.meshes.every(o => o.geometry.attributes.position.array && o.geometry.index.array);
                rows.push({ software, calls, triangles, bytes, valid: gl.getError() === gl.NO_ERROR && original && a.intact() });
                return renderer.domElement.toDataURL();
            };
            try {
                const high = frame(true), raw = frame(false);
                if (high !== frame(true)) throw new Error('품질 전환 후 표시가 바뀌었습니다.');
                if (ext) {
                    const event = name => new Promise(resolve =>
                        renderer.domElement.addEventListener(name, resolve, { once: true }));
                    const lost = event('webglcontextlost');
                    ext.loseContext();
                    await lost;
                    await new Promise(resolve => setTimeout(resolve, 120));
                    const restored = event('webglcontextrestored');
                    ext.restoreContext();
                    await restored;
                    if (high !== frame(true) || raw !== frame(false)) throw new Error('복구 후 표시가 바뀌었습니다.');
                }
            } finally {
                a.disposeStudio(renderer);
                a.disposeContactAO(renderer);
                renderer.dispose();
            }
        }
        return rows;
    });
    for (const row of result) {
        expect(row.valid).toBe(true);
        expect(row.triangles).toBe(1920);
        expect(row.bytes).toBe(0);
        expect(row.calls).toBeLessThan(row.software ? 60 : 16);
    }
});

test('STEP 외곽선을 다시 켤 때 원래 선 순서를 재사용하고 편집한 형상만 다시 계산한다', async ({ page }) => {
    await page.route('**/2_3DSimulation/outline-geometry-core.mjs*', async route => {
        const response = await route.fetch();
        const marker = 'export function buildCleanOutlinePositions(positions, indices = null, options = {}) {';
        const body = (await response.text()).replace(marker, marker + `
            globalThis.stepEdgeBuilds = (globalThis.stepEdgeBuilds || 0) + 1;
        `);
        await route.fulfill({ response, body });
    });
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly;
        const edges = o => o.userData.outlineLine.geometry.attributes.position.array;
        const original = a.meshes.map(o => edges(o).slice());
        const same = (o, i) => edges(o).length === original[i].length
            && edges(o).every((v, j) => Object.is(v, original[i][j]));
        const builds = window.stepEdgeBuilds;
        let released = 0;
        for (const o of a.meshes) o.userData.outlineLine.geometry.addEventListener('dispose', () => { released++; });
        a.setModelOutlineMode(false);
        const off = a.meshes.every(o => !o.userData.outlineLine);
        a.setModelOutlineMode(true);
        const sameEdges = a.meshes.every(same);
        const rebuilt = window.stepEdgeBuilds - builds;
        a.setModelOutlineMode(false);
        a.meshes[4].geometry.translate(0, 0, 39);
        a.meshes[5].geometry.index.needsUpdate = true;
        a.setModelOutlineMode(true);
        return { off, released, rebuilt, sameEdges, edited: !same(a.meshes[4], 4), untouched: same(a.meshes[3], 3),
            changed: window.stepEdgeBuilds - builds - rebuilt };
    });
    expect(result).toEqual({ off: true, released: 160, rebuilt: 0, sameEdges: true, edited: true, untouched: true, changed: 2 });
});

test('대형 STEP 조립품과 개별 부품을 움직일 때 매 단계의 위치와 그림자를 유지한다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera, models } = a.state;
        let updates = 0;
        for (const mesh of a.meshes) {
            const original = mesh.updateMatrix;
            mesh.updateMatrix = function () { updates++; return original.call(this); };
        }
        const rows = [];
        const pivot = a.meshes[8].parent, initial = pivot.position.clone();
        for (const high of [false, true]) {
            const draw = () => high ? a.renderStudio(renderer, scene, camera, models, false)
                : a.renderWithContactAO(renderer, scene, camera, models);
            const setPose = i => {
                a.root.position.set(12 + i * 3, -24 + i, 7 - i);
                a.root.rotation.z = i * 0.027;
                pivot.position.copy(initial);
                if (i === 2 || i === 3) pivot.position.z += 30 * i;
            };
            const series = grouped => {
                for (const m of a.meshes) {
                    if (!grouped) m.onBeforeRender = () => {};
                    else delete m.onBeforeRender;
                }
                setPose(0);
                for (let k = 0; k < 6; ++k) draw();
                const frames = [];
                for (const i of [1, 2, 3, 4, 0]) {
                    updates = 0;
                    setPose(i);
                    draw();
                    frames.push({ image: renderer.domElement.toDataURL(), updates, intact: a.intact() });
                }
                return frames;
            };
            const reference = series(false), actual = series(true);
            rows.push({ equal: actual.every((f, i) => f.image === reference[i].image),
                valid: actual.every(f => f.intact), work: Math.max(...actual.map(f => f.updates)) });
        }
        return rows;
    });
    for (const row of result) {
        expect(row.equal && row.valid).toBe(true);
        expect(row.work).toBeLessThanOrEqual(160);
    }
});

test('붙여 넣은 대형 STEP도 형상을 공유하며 원본을 숨기거나 지워도 표시 계획을 유지한다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera, models } = a.state;
        const copy = a.cloneClipboardObjectTemplate(a.root);
        copy.position.y = 510;
        scene.add(copy);
        models.push(copy);
        a.fitCamera();
        a.setModelOutlineMode(false);
        a.setModelOutlineMode(true);
        const meshes = [];
        copy.traverse(o => { if (o.isMesh) meshes.push(o); });
        let updates = 0;
        const shared = meshes.every((o, i) => o.geometry === a.meshes[i].geometry
            && o.userData.stepShapeId === a.meshes[i].userData.stepShapeId && o.material !== a.meshes[i].material);
        for (const mesh of meshes) {
            const original = mesh.updateMatrix;
            mesh.updateMatrix = function () { ++updates; return original.call(this); };
        }
        const draw = () => a.renderStudio(renderer, scene, camera, models, false);
        const rows = [];
        const check = () => {
            draw();
            const first = renderer.domElement.toDataURL();
            for (let i = 0; i < 5; i++) draw();
            updates = 0;
            draw();
            const work = updates, stable = renderer.domElement.toDataURL();
            for (const mesh of meshes) mesh.onBeforeRender = () => {};
            draw();
            const ref = renderer.domElement.toDataURL();
            for (const mesh of meshes) delete mesh.onBeforeRender;
            rows.push({ work, equal: first === ref && stable === ref, ok: a.intact() });
            for (let i = 0; i < 4; i++) draw();
        };
        check();
        a.meshes[12].parent.visible = false;
        meshes[98].material.color.setHex(0x246810);
        check();
        a.meshes[12].parent.visible = true;
        check();
        a.root.removeFromParent();
        models.splice(models.indexOf(a.root), 1);
        check();
        return { rows, shared };
    });
    expect(result.shared).toBe(true);
    expect(result.rows.filter(row => !row.ok || !row.equal)).toEqual([]);
    expect(result.rows.map(row => row.work)).toEqual([0, 0, 0, 0]);
});

test('확대한 채 연 조립품도 전체 보기로 돌아오면 보이지 않던 부품까지 묶어 그린다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera, models } = a.state;
        camera.position.set(190, -570, 610);
        camera.lookAt(270, 170, 22);
        const rows = [], original = renderer.renderBufferDirect;
        let calls, faces;
        renderer.renderBufferDirect = function (view, world, g, m, o, group) {
            if (view === camera && o.userData.stepShapeId) {
                calls++;
                faces += (group?.count ?? g.index.count) / 3;
            }
            return original.apply(this, arguments);
        };
        try {
            for (const high of [true, false]) {
                const draw = () => high ? a.renderStudio(renderer, scene, camera, models, false)
                    : a.renderWithContactAO(renderer, scene, camera, models);
                const reset = () => { a.disposeStudio(renderer); a.disposeContactAO(renderer); };
                const frame = zoom => {
                    camera.zoom = zoom;
                    camera.updateProjectionMatrix();
                    for (let i = 0; i < 6; i++) draw();
                    calls = faces = 0;
                    draw();
                    return { calls, faces, image: renderer.domElement.toDataURL() };
                };
                reset();
                const close = frame(4);
                const full = frame(1);
                reset();
                const initial = frame(1);
                const again = frame(4);
                rows.push({ high, intact: a.intact(), visible: close.faces, faces: full.faces,
                    close: close.image === again.image, full: full.image === initial.image,
                    fitted: full.calls, initial: initial.calls });
                camera.zoom = 1;
                camera.updateProjectionMatrix();
            }
        } finally { renderer.renderBufferDirect = original; }
        return rows;
    });
    for (const row of result) {
        expect(row).toMatchObject({ intact: true, faces: 1920, close: true, full: true });
        expect(row.visible).toBeLessThan(row.faces);
        expect(row.fitted).toBe(row.initial);
        expect(row.initial).toBeLessThan(16);
    }
});

test('처음 표시하는 중간 크기 조립품도 전체 보기에서 작은 면과 선을 개별 전송하지 않는다', async ({ page }) => {
    await prepareStepScene(page);
    const result = await page.evaluate(() => {
        const a = window.assembly, T = a.THREE;
        const { renderer, scene, camera, models } = a.state;
        const raw = renderer.renderBufferDirect;
        let faces, segments, solids, lines;
        a.disposeStudio(renderer);
        a.disposeContactAO(renderer);
        for (const [i, m] of a.meshes.entries()) {
            const g = new T.BoxGeometry(28, 28, 37, 12, 12, 12)
                .translate(i % 16 * 37, Math.floor(i / 16) * 37, 21);
            g.deleteAttribute('uv');
            g.clearGroups();
            g.computeBoundingBox();
            g.computeBoundingSphere();
            m.geometry = g;
            if (Array.isArray(m.material)) m.material = m.material[0];
            const line = m.userData.outlineLine;
            const source = line.geometry.attributes.position.array;
            const positions = new Float32Array(source.length * 64);
            for (let k = 0; k < 64; ++k) positions.set(source, k * source.length);
            line.geometry = new T.BufferGeometry();
            line.geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
        }
        renderer.renderBufferDirect = function (view, world, g, m, o, group) {
            if (view === camera && o.userData.stepShapeId) {
                solids++;
                faces += (group?.count ?? g.index.count) / 3;
            } else if (view === camera && o.userData.outlineSource) {
                lines++;
                segments += g.attributes.position.count / 2;
            }
            return raw.apply(this, arguments);
        };
        const frame = () => {
            faces = segments = solids = lines = 0;
            a.renderWithContactAO(renderer, scene, camera, models);
            return { faces, segments, solids, lines, image: renderer.domElement.toDataURL() };
        };
        try {
            const first = frame();
            for (let i = 0; i < 4; ++i) frame();
            const stable = frame();
            const measures = ({ image, ...counts }) => counts;
            return { first: measures(first), stable: measures(stable), equal: first.image === stable.image };
        } finally {
            renderer.renderBufferDirect = raw;
        }
    });
    expect(result.equal).toBe(true);
    expect(result.first.faces).toBe(276480);
    expect(result.stable.solids).toBeLessThan(16);
    expect(result.stable.lines).toBeLessThan(16);
    expect(result.first).toEqual(result.stable);
});

test('실행 취소는 바뀌지 않은 부품 기록을 재사용하고 중간 상태를 복원한다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 1);
    const result = await page.evaluate(() => {
        const a = window.assembly, kit = a.kits[0], part = kit.userData.importedParts[0];
        const x = part.position.x, entries = [];
        for (let i = 1; i <= 5; ++i) {
            const before = a.captureSceneSnapshot();
            part.position.x = x + i;
            part.visible = i !== 2;
            part.userData.modelTreeName = 'part ' + i;
            a.recordHistory('edit', before, a.captureSceneSnapshot());
            entries.push(a.state.undoStack.at(-1));
        }
        const snapshots = entries.flatMap(e => [e.before.models[0], e.after.models[0]]);
        const distinct = key => new Set(snapshots.flatMap(s => s[key])).size;
        for (let i = 0; i < 3; ++i) a.undoLastAction();
        const undo = [part.position.x - x, part.visible, part.userData.modelTreeName];
        a.redoLastAction();
        return { undo, redo: [part.position.x - x, part.visible, part.userData.modelTreeName],
            n: kit.userData.importedParts.length, transforms: distinct('partTransforms'),
            visibility: distinct('partVisibility'), colors: distinct('materialColors') };
    });
    expect(result.undo).toEqual([2, false, 'part 2']);
    expect(result.redo).toEqual([3, true, 'part 3']);
    expect(result.transforms).toBeLessThanOrEqual(result.n + 5);
    expect(result.visibility).toBeLessThanOrEqual(result.n + 2);
    expect(result.colors).toBeLessThanOrEqual(result.n);
});

test('충돌 감지를 해제하면 검색 구조를 반환하고 다시 켜면 정확히 검사한다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 2);
    const result = await page.evaluate(() => {
        const a = window.assembly, system = a.state.collision.system;
        a.setCollisionMode('display');
        const distant = system.geometryCache.size;
        system.prepare(a.kits);
        const prepared = system.geometryCache.size;
        a.setCollisionMode('off');
        const off = [system.meshCache, system.geometryCache, system.geometryBoundsCache,
            system.rootPairHitCache, system.hitMeshPairCache].map(cache => cache.size);
        a.setCollisionMode('display');
        return { prepared, off, distant, active: a.state.collision.enabled, count: a.checkSceneCollisions({ force: true }).length };
    });
    expect(result.prepared).toBeGreaterThan(0);
    expect(result.off).toEqual([0, 0, 0, 0, 0]);
    expect(result.distant).toBe(0);
    expect(result.active).toBe(true);
    expect(result.count).toBe(0);
});

test('고품질 그림자는 카메라 이동 때 유지되고 부품 이동·숨김·복원 때 다시 그려진다', async ({ page }) => {
    await openAssembly(page);
    await addKits(page, 1);
    const checks = await page.evaluate(() => {
        const a = window.assembly, { renderer, scene, camera } = a.state;
        const part = a.kits[0].userData.importedParts.find(p => !p.userData.modelPartAggregate);
        let shadow, passes = 0;
        const draw = renderer.render, target = renderer.setRenderTarget;
        renderer.render = function (world, view) {
            if (world === scene) scene.traverseVisible(node => {
                if (node.isDirectionalLight && node.castShadow) shadow = node.shadow;
            });
            return draw.call(this, world, view);
        };
        renderer.setRenderTarget = function (buffer, ...args) {
            if (buffer && shadow && buffer === shadow.map) passes++;
            return target.call(this, buffer, ...args);
        };
        const frame = () => { passes = 0; a.draw(); return passes; };
        try {
            frame(); frame();
            camera.position.x += 100;
            const cameraOnly = frame();
            part.position.z += 20;
            const moved = frame();
            part.visible = false;
            const hidden = frame();
            part.visible = true;
            const restored = frame();
            return { cameraOnly, moved, hidden, restored, stable: frame(), high: a.state.highQuality };
        } finally {
            renderer.render = draw;
            renderer.setRenderTarget = target;
        }
    });
    expect(checks).toMatchObject({ cameraOnly: 0, stable: 0, high: true });
    for (const key of ['moved', 'hidden', 'restored']) expect(checks[key]).toBeGreaterThan(0);
});

test('STEP 변환기는 연속 요청이 끝난 뒤에만 해제되고 통신 오류 뒤 재시작한다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(async () => {
        const a = window.assembly, Worker = window.Worker, schedule = window.setTimeout;
        const idle = [], workers = [];
        class ImportWorker extends EventTarget {
            requests = [];
            constructor() { super(); workers.push(this); }
            postMessage(message) { this.requests.push(message.requestId); }
            finish(index) {
                this.dispatchEvent(new MessageEvent('message', {
                    data: { type: 'done', requestId: this.requests[index] }
                }));
            }
            terminate() { this.stopped = true; }
        }
        const parse = () => a.parseStepBufferInWorker(new ArrayBuffer(1), {}, 'large', 'example.step', () => {});
        try {
            const cold = a.state.stepImportWorkerSession === null;
            window.Worker = ImportWorker;
            window.setTimeout = (fn, delay, ...args) => {
                if (delay !== 5000) return schedule(fn, delay, ...args);
                idle.push(fn);
                return 0;
            };
            const first = parse(), second = parse(), worker = workers[0];
            worker.finish(0); await first;
            const pending = a.state.stepImportWorkerSession.pending;
            const scheduled = idle.length;
            worker.finish(1); await second;
            const third = parse();
            idle[0](); // A delayed idle callback must not terminate a new conversion.
            const reused = !worker.stopped && worker.requests.length === 3;
            worker.finish(2); await third;
            idle.at(-1)();
            const released = worker.stopped && !a.state.stepImportWorkerSession;
            const failed = parse().then(() => false, () => true);
            workers[1].dispatchEvent(new MessageEvent('messageerror'));
            const rejected = await Promise.race([failed, new Promise(resolve => schedule(resolve, 50, false))]);
            const retry = parse();
            workers.at(-1).finish(workers.at(-1).requests.length - 1);
            await retry;
            return { cold, pending, scheduled, reused, released, rejected, sessions: workers.length };
        } finally {
            window.Worker = Worker;
            window.setTimeout = schedule;
        }
    });
    expect(result).toEqual({ cold: true, pending: 1, scheduled: 0, reused: true, released: true,
        rejected: true, sessions: 3 });
});

test('저장 작업은 쓰기 완료를 기다리고 ZIP 내용과 CRC를 유지하며 부분 실패를 재시도하지 않는다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(async () => {
        const { writeWorkspaceArchive, writeWorkspaceArchiveStream } = await import('./workspace-archive.mjs');
        const bytes = new Uint8Array(780000);
        let seed = 7531;
        for (let i = 0; i < bytes.length; i++) {
            seed = Math.imul(seed, 1664525) + 1013904223;
            bytes[i] = seed >>> 24;
        }
        const name = '설비/고정구.step';
        const entries = [{ name: 'workspace.json', blob: new Blob(['{}']) },
            { name, blob: new Blob([bytes]) }, { name: 'empty', blob: new Blob([]) }];
        const collect = async save => {
            let busy = false;
            const chunks = [];
            await save(entries, { async write(chunk) {
                if (busy) throw new Error('overlapping writes');
                busy = true;
                await new Promise(resolve => setTimeout(resolve, 1));
                chunks.push(chunk);
                busy = false;
            } });
            return { file: new Blob(chunks), sizes: chunks.map(chunk => chunk.byteLength) };
        };
        const direct = await collect(writeWorkspaceArchiveStream);
        const worker = await collect(writeWorkspaceArchive);
        const digest = async file => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()))).join('.');
        const zip = await window.JSZip.loadAsync(worker.file, { checkCRC32: true });
        const contents = await zip.file(name).async('uint8array');
        let writes = 0, error;
        try {
            await writeWorkspaceArchive(entries, { write() {
                if (++writes === 2) throw new Error('disk full');
            } });
        } catch (e) { error = e.message; }
        const Worker = window.Worker;
        try {
            window.Worker = class { constructor() { throw new Error('disabled'); } };
            const fallback = await collect(writeWorkspaceArchive);
            return { same: await digest(worker.file) === await digest(direct.file),
                fallback: await digest(worker.file) === await digest(fallback.file),
                contents: contents.length === bytes.length && bytes.every((v, i) => contents[i] === v),
                empty: await zip.file('empty').async('string'), first: worker.sizes[0], writes, error };
        } finally { window.Worker = Worker; }
    });
    expect(result).toEqual({ same: true, fallback: true, contents: true, empty: '', first: 262144,
        writes: 2, error: 'disk full' });
});

test('STEP 선택은 회전·반전·재질 경계에서도 원래 면, 교점, 법선과 일치하고 스냅 좌표를 갱신한다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(async () => {
        const { THREE: T, state, getSimulationSnapWorldIndex: index } = window.assembly;
        const { raycastStepMesh } = await import('./step-picking.mjs?v=1');
        const geometry = new T.PlaneGeometry(40, 40, 40, 40);
        geometry.addGroup(0, 3 * 1571, 0);
        geometry.addGroup(3 * 1571, geometry.index.count - 3 * 1571, 1);
        const mesh = new T.Mesh(geometry, [new T.MeshBasicMaterial({ side: T.DoubleSide }), new T.MeshBasicMaterial()]);
        const root = new T.Group(); root.add(mesh);
        mesh.scale.set(-1, 2, .8); root.rotation.set(.1, .3, -.4);
        root.position.set(730, -42, 155); root.updateMatrixWorld(true);
        const ray = new T.Raycaster(), mismatches = [];
        let count = 0;
        function hit(raycast) {
            const hits = [];
            raycast.call(mesh, ray, hits);
            return hits.map(h => [h.object === mesh, h.faceIndex, h.face.materialIndex, h.distance,
                h.point.toArray(), h.normal.toArray(), h.uv.toArray()]);
        }
        function check(x, y, z) {
            const target = mesh.localToWorld(new T.Vector3(x, y, 0));
            const origin = mesh.localToWorld(new T.Vector3(x, y, z));
            ray.set(origin, target.sub(origin).normalize());
            const expected = hit(T.Mesh.prototype.raycast);
            count += expected.length;
            if (JSON.stringify(expected) !== JSON.stringify(hit(raycastStepMesh))) mismatches.push([x, y, z]);
        }
        for (let i = -20; i <= 20; i++) {
            check(i, -i, 100);
            check(i, 7.25, -100);
            check(i + .42, i - .65, 100);
        }
        geometry.setDrawRange(3, 6); check(.25, .25, 20); geometry.setDrawRange(0, Infinity);
        geometry.translate(50, 30, 0);
        check(55, 32, 30);
        const candidate = { mesh, localPoint: new T.Vector3(1, 2, 0) };
        state.snapCandidates = [candidate];
        const a = index([mesh]), unchanged = a === index([mesh]), x = candidate.snapWorldPoint.x;
        root.position.x += 777;
        const b = index([mesh]), moved = candidate.snapWorldPoint.x - x;
        mesh.visible = false;
        return { count, mismatches, unchanged, refreshed: a !== b, moved, hidden: index([mesh]).root === null };
    });
    expect(result.count).toBeGreaterThan(70);
    expect(result.mismatches).toEqual([]);
    expect(result).toMatchObject({ unchanged: true, refreshed: true, hidden: true });
    expect(result.moved).toBeCloseTo(777, 9);
});

test('STEP 공유는 완전히 같은 형상에만 적용하고 표시 작업자 실패 시 원래 연산으로 복구한다', async ({ page }) => {
    await openAssembly(page);
    const result = await page.evaluate(async () => {
        const { THREE: T } = window.assembly;
        const { shareStepGeometry, prepareStepDisplay, buildStepDisplay, takeStepSurface } = await import('./step-geometry.mjs?v=1');
        const root = new T.Group();
        const source = new T.PlaneGeometry(30, 30, 100, 100);
        source.deleteAttribute('uv');
        source.setAttribute('color', new T.BufferAttribute(new Float32Array(source.attributes.position.array.length), 3));
        source.addGroup(0, source.index.count, 0);
        const meshes = Array.from({ length: 6 }, () => new T.Mesh(source.clone(), new T.MeshBasicMaterial()));
        meshes[2].geometry.attributes.color.setX(11, .5);
        meshes[3].geometry.attributes.normal.setZ(22, 0);
        meshes[4].geometry.groups[0].materialIndex = 1;
        meshes[5].geometry.attributes.position.setX(7, 0);
        root.add(...meshes);
        const unique = await shareStepGeometry(root, []);
        const Worker = window.Worker;
        let stopped = false, edges;
        try {
            window.Worker = class {
                postMessage() { this.onmessage({ data: { error: 'interrupted' } }); }
                terminate() { stopped = true; }
            };
            await prepareStepDisplay(new Set([source]), 600000, true, (_, data) => { edges = data; });
        } finally { window.Worker = Worker; }
        const expected = buildStepDisplay({ positions: source.attributes.position.array, indices: source.index.array,
            normals: source.attributes.normal.array, colors: source.attributes.color.array, outline: true, surface: true });
        const surface = takeStepSurface(source);
        const same = (a, b) => a === b || (a.length === b.length && a.every((v, i) => v === b[i]));
        return { shared: meshes[0].geometry === meshes[1].geometry, count: unique.size, stopped,
            edges: same(edges, expected.edges), surface: surface === expected.refined
                || Object.keys(expected.refined).every(k => same(surface[k], expected.refined[k])),
            consumed: takeStepSurface(source) === undefined };
    });
    expect(result).toEqual({ shared: true, count: 5, stopped: true, edges: true, surface: true, consumed: true });
});

test('긴 부품 목록도 멀리 떨어진 행을 바로 선택하고 원래 부품 번호를 유지한다', async ({ page }) => {
    await openAssembly(page);
    await page.evaluate(() => {
        const a = window.assembly, T = a.THREE, model = new T.Group(), content = new T.Group();
        const box = new T.BoxGeometry(2, 3, 4), material = new T.MeshStandardMaterial();
        model.add(content); model.userData.uploaded = true;
        for (let i = 0; i < 600; ++i) {
            const mesh = new T.Mesh(box, material);
            mesh.name = '부품 ' + i;
            mesh.userData.cadPartKey = 'part-' + i;
            mesh.position.x = i * 4;
            content.add(mesh);
        }
        a.parts = a.registerImportedModelParts(model, content, true);
        a.state.scene.add(model);
        a.state.models.push(model);
        a.renderModelTree();
    });
    const tree = page.locator('#model-tree');
    await expect(tree.locator('.model-tree-part-button')).toHaveCount(600);
    const heights = new Set();
    for (const index of [0, 599, 215, 1]) {
        const id = await page.evaluate(index => {
            const a = window.assembly;
            a.selectSceneModelPart(a.state.models[0], a.parts[index]);
            return a.parts[index].userData.modelPartId;
        }, index);
        const selected = tree.locator('.model-tree-part-button.active');
        await expect(selected).toHaveAttribute('data-model-part-id', id);
        await expect(selected).toBeInViewport({ ratio: .95 });
        const key = await selected.evaluate(node => node.closest('li').dataset.treeOrderKey);
        expect(key.split(':').at(-1)).toBe(String(index));
        heights.add(await tree.evaluate(node => node.scrollHeight));
    }
    expect(heights.size).toBe(1);
});
