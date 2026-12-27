import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function openSimulator(page, exerciseAO = false) {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (/Shader Error|Could not render high quality|GL_INVALID/.test(message.text())) errors.push(message.text());
    });
    if (exerciseAO) {
        // Headless Chromium normally takes the software path. Exercise the full
        // shadow, contact AO and supersampling path as well.
        await page.route('**/software-renderer.mjs*', async route => {
            const response = await route.fetch();
            await route.fulfill({ response, body: (await response.text()).replace(
                'export function usesSoftwareRasterizer(renderer) {',
                'export function usesSoftwareRasterizer(renderer) { return false;') });
        });
    }
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() + `
            window.studioTest = { THREE, state, renderSimulationScene, renderStudio, renderStandard, setJointAngle, openViewWindow,
                selectSceneModel, setModelOutlineMode, applyModelColor, setCollisionMaterialHighlight, applyModelTransparencyVisual };` });
    });
    await page.goto('/2_3DSimulation/');
    await page.waitForFunction(() => window.studioTest?.state.renderer);
    return errors;
}

test('고품질은 처음 열 때 켜지고 껐다가 새로고침해도 다시 켜진다', async ({ page }) => {
    const errors = await openSimulator(page);
    const button = page.locator('#btn-high-quality');
    const checkMode = async enabled => {
        await expect(button).toHaveAttribute('aria-pressed', String(enabled));
        await expect.poll(() => page.evaluate(() => window.studioTest?.state.highQuality)).toBe(enabled);
        expect(await button.evaluate(b => b.classList.contains('active'))).toBe(enabled);
    };
    await checkMode(true);
    await button.click();
    await checkMode(false);
    await page.reload();
    await checkMode(true);
    expect(errors).toEqual([]);
});

test('일반 모드에서 GPU 자원을 정리한 뒤에도 변경되지 않은 로봇 곡면만 다시 쓴다', async ({ page }) => {
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.tcpFrame);
    await page.clock.install();
    const capture = () => page.evaluate(() => {
        const api = window.studioTest;
        const { renderer, camera, scene, models, activeArticulatedModel } = api.state;
        const housing = activeArticulatedModel.getObjectByName('P0');
        const render = renderer.render;
        let shape;
        renderer.render = function (world, view) {
            if (world === scene && view === camera && !scene.overrideMaterial) shape = housing.geometry;
            return render.apply(this, arguments);
        };
        try { api.renderStudio(renderer, scene, camera, models, true); }
        finally { renderer.render = render; }
        if (!api.initial) {
            api.initial = shape;
            api.disposals = 0;
            shape.addEventListener('dispose', () => api.disposals++);
        }
        return { refined: shape !== housing.geometry, same: shape === api.initial, disposed: api.disposals };
    });
    expect(await capture()).toEqual({ refined: true, same: true, disposed: 0 });
    const toggle = () => page.evaluate(() => document.querySelector('#btn-high-quality').click());
    await toggle();
    await page.clock.fastForward(11_000);
    expect(await page.evaluate(() => window.studioTest.disposals)).toBe(1);
    await toggle();
    expect(await capture()).toEqual({ refined: true, same: true, disposed: 1 });
    await toggle();
    await page.clock.fastForward(11_000);
    await page.evaluate(() => {
        const robot = window.studioTest.state.activeArticulatedModel;
        robot.getObjectByName('P0').geometry.attributes.position.needsUpdate = true;
    });
    await toggle();
    expect((await capture()).same).toBe(false);
    expect(errors).toEqual([]);
});

test('검은색 그라데이션 배경에서도 외곽선 버튼 상태대로 화면에 그린다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    await page.evaluate(() => window.studioTest.selectSceneModel(null));
    const outline = page.locator('#btn-toggle-outline');
    const quality = page.locator('#btn-high-quality');
    const readFrame = () => page.evaluate(() => {
        const { state, renderSimulationScene } = window.studioTest;
        const { renderer, scene, camera } = state;
        const render = renderer.render;
        let opacity;
        renderer.render = function (target, view) {
            if (target === scene && !scene.overrideMaterial) {
                opacity = 0;
                state.activeArticulatedModel.traverseVisible(object => {
                    if (object.userData.outlineSource) opacity = Math.max(opacity, object.material.opacity);
                });
            }
            return render.call(this, target, view);
        };
        try { renderSimulationScene(renderer, camera); }
        finally { renderer.render = render; }
        return opacity;
    });
    const checkToggle = async () => {
        await expect(outline).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(readFrame).toBeGreaterThan(0);
        await outline.click();
        await expect(outline).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(readFrame).toBe(0);
        await outline.click();
    };
    await page.locator('[data-panel-toggle="view-presets-panel"]').click();
    await page.locator('#view-presets-panel input[value="black"]').check();
    await expect(quality).toHaveAttribute('aria-pressed', 'true');
    await checkToggle();
    await quality.click();
    await expect(quality).toHaveAttribute('aria-pressed', 'false');
    await checkToggle();
    expect(errors).toEqual([]);
});

test('여백 줄이기는 보이는 모델을 잘라내지 않고 FHD와 4K의 긴 변에 맞춘다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page, true);
    await page.locator('#model-select').selectOption('robot:IR-S10-80Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    await page.locator('[data-panel-toggle="view-presets-panel"]').click();
    const menu = page.locator('#view-presets-panel');
    await expect(menu.locator('#capture-trim')).toBeChecked();
    const pose = () => page.evaluate(() => {
        const { renderer, camera, controls } = window.studioTest.state;
        return [...camera.position.toArray(), ...controls.target.toArray(), ...camera.projectionMatrix.toArray(),
            renderer.domElement.width, renderer.domElement.height, renderer.getPixelRatio()];
    });
    const before = await pose();
    let ratio;
    for (const [name, edge] of [['FHD', 1920], ['4K', 3840]]) {
        await menu.getByRole('radio', { name }).check();
        const pending = page.waitForEvent('download');
        await menu.locator('#btn-capture-png').click();
        const data = await readFile(await (await pending).path(), 'base64');
        const bounds = await page.evaluate(async data => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + data;
            await image.decode();
            const { width, height } = image;
            const ctx = new OffscreenCanvas(width, height).getContext('2d');
            ctx.drawImage(image, 0, 0);
            const pixels = ctx.getImageData(0, 0, width, height).data;
            let left = width, right = width, top = height, bottom = height;
            for (let i = 3; i < pixels.length; i += 4) {
                if (!pixels[i]) continue;
                const x = (i >> 2) % width, y = Math.floor((i >> 2) / width);
                left = Math.min(left, x);
                right = Math.min(right, width - 1 - x);
                top = Math.min(top, y);
                bottom = Math.min(bottom, height - 1 - y);
            }
            return { width, height, margins: [left, right, top, bottom] };
        }, data);
        expect(Math.max(bounds.width, bounds.height)).toBe(edge);
        for (const margin of bounds.margins) {
            expect(margin / edge).toBeGreaterThan(0.015);
            expect(margin / edge).toBeLessThan(0.035);
        }
        if (ratio) expect(bounds.width / bounds.height).toBeCloseTo(ratio, 2);
        ratio = bounds.width / bounds.height;
        // Allow floating-point roundoff from OrbitControls on a stationary frame.
        const after = await pose();
        before.forEach((value, i) => expect(after[i]).toBeCloseTo(value, 8));
    }
    expect(errors).toEqual([]);
});

test('뷰 패널에서 FHD와 4K 투명 PNG가 구도를 유지하고 기본 화면이 복원된다', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 900, height: 660 });
    const errors = await openSimulator(page, true);
    await expect(page.locator('#topbar #btn-capture, #capture-menu')).toHaveCount(0);
    await page.locator('[data-panel-toggle="view-presets-panel"]').click();
    const menu = page.locator('#view-presets-panel');
    const row = menu.locator('.view-record-actions button');
    await expect(row).toHaveCount(5);
    const positions = await row.evaluateAll(buttons => buttons.map(button => button.offsetTop));
    expect(new Set(positions).size).toBe(1);
    await expect(menu.locator('#btn-capture-png')).toBeDisabled();
    await expect(menu.locator('[name="capture-resolution"]')).toHaveCount(2);
    await expect(menu.getByRole('radio', { name: 'FHD' })).toBeChecked();
    const backgrounds = menu.locator('input[name="view-background"]');
    expect(await backgrounds.evaluateAll(inputs => inputs.map(input => input.value))).toEqual(['default', 'black', '#00ff00']);
    await expect(backgrounds.first()).toBeChecked();
    await expect(backgrounds.nth(1)).toHaveAccessibleName('검은색 그라데이션');
    await menu.locator('#capture-trim').uncheck();
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    const choose = value => menu.locator(`input[name="view-background"][value="${value}"]`).check();
    const frame = () => page.evaluate(() => {
        const { state, renderSimulationScene } = window.studioTest;
        renderSimulationScene(state.renderer, state.camera);
        return state.renderer.domElement.toDataURL();
    });
    const original = await frame();
    await choose('#00ff00');
    const green = await frame();
    await choose('black');
    const dark = await frame();
    const capture = async () => {
        const pending = page.waitForEvent('download');
        await menu.locator('#btn-capture-png').click();
        const download = await pending;
        expect(download.suggestedFilename()).toMatch(/\.png$/);
        return 'data:image/png;base64,' + await readFile(await download.path(), 'base64');
    };
    const fhd = await capture();
    await menu.getByRole('radio', { name: '4K' }).check();
    const uhd = await capture();
    const counts = await page.evaluate(async sources => {
        const { width, height } = window.studioTest.state.renderer.domElement;
        const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
        const sizes = [[1920, 1080], [3840, 2160], [width, height], [width, height]];
        const [alpha, uhd, green, dark] = await Promise.all(sources.map(async (src, index) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            if (image.width !== sizes[index][0] || image.height !== sizes[index][1]) {
                throw new Error(`Unexpected capture size ${image.width} × ${image.height}`);
            }
            ctx.clearRect(0, 0, width, height);
            ctx.imageSmoothingQuality = 'high';
            // Compare just the visible viewport, excluding the transparent margins.
            const scale = Math.min(image.width / width, image.height / height);
            const w = Math.round(width * scale), h = Math.round(height * scale);
            ctx.drawImage(image, Math.floor((image.width - w) / 2), Math.floor((image.height - h) / 2),
                w, h, 0, 0, width, height);
            return ctx.getImageData(0, 0, width, height).data;
        }));
        let empty = 0, solid = 0, wrong = 0, mismatched = 0;
        const shades = new Set();
        for (let i = 0; i < alpha.length; i += 4) {
            if (Math.abs(alpha[i + 3] - uhd[i + 3]) > 128) mismatched++;
            if (alpha[i + 3] === 0) {
                empty++;
                if (green[i] || green[i + 1] !== 255 || green[i + 2] || green[i + 3] !== 255
                    || dark[i] > 90 || dark[i + 1] > 90 || dark[i + 2] > 90 || dark[i + 3] !== 255) wrong++;
                shades.add(dark[i + 1]);
            } else if (alpha[i + 3] === 255) solid++;
        }
        const corner = dark[1], lowerCenter = dark[4 * (Math.floor(height * 0.9) * width + Math.floor(width / 2)) + 1];
        return { empty: empty / (width * height), solid, wrong, mismatched, shades: shades.size, corner, lowerCenter };
    }, [fhd, uhd, green, dark]);
    expect(counts.corner).toBeLessThan(20);
    expect(counts.lowerCenter).toBeGreaterThan(counts.corner + 25);
    expect(counts.shades).toBeGreaterThan(30);
    expect(counts.empty).toBeGreaterThan(0.85);
    expect(counts.solid).toBeGreaterThan(5000);
    // Antialiased edge coverage differs slightly at the two resolutions.
    expect(counts.wrong).toBeLessThan(100);
    expect(counts.mismatched).toBeLessThan(100);
    expect(await frame()).toBe(dark);
    await choose('default');
    expect(await frame()).toBe(original);
    expect(errors).toEqual([]);
});

test('분리한 뷰 창에서 세로 구도의 4K와 FHD PNG를 전환해 저장한다', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 720, height: 980 });
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    await page.locator('[data-panel-toggle="view-presets-panel"]').click();
    const opened = page.waitForEvent('popup');
    await page.locator('#view-presets-panel [data-panel-action="popout"]').click();
    const panel = await opened;
    await expect(panel.locator('.view-record-actions')).toHaveCSS('display', 'grid');
    await panel.locator('#capture-trim').uncheck();
    await panel.locator('input[name="view-background"][value="black"]').check();
    for (const [name, width, height] of [['4K', 2160, 3840], ['FHD', 1080, 1920]]) {
        await panel.getByRole('radio', { name }).check();
        const pending = page.waitForEvent('download');
        await panel.locator('#btn-capture-png').click();
        const bytes = await readFile(await (await pending).path());
        expect(bytes.readUInt32BE(16)).toBe(width);
        expect(bytes.readUInt32BE(20)).toBe(height);
    }
    await panel.close({ runBeforeUnload: true });
    await expect(page.locator('#capture-trim')).not.toBeChecked();
    await expect(page.locator('#view-presets-panel input[name="view-background"][value="black"]')).toBeChecked();
    expect(errors).toEqual([]);
});

test('일반 화질에서 PNG 생성이 실패해도 배경과 선택 강조, 사용자 표시 설정을 복원한다', async ({ page }) => {
    const errors = await openSimulator(page);
    await page.locator('#btn-high-quality').click();
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    const result = await page.evaluate(() => {
        const { state, setModelOutlineMode } = window.studioTest;
        const robot = state.activeArticulatedModel;
        setModelOutlineMode(false);
        state.grid.visible = false;
        const { scene, renderer, baseAxes } = state;
        const background = scene.background;
        const canvas = renderer.domElement;
        const size = [canvas.width, canvas.height, renderer.getPixelRatio()];
        const tcp = robot.userData.toolAxesAtTcp;
        let capture;
        const target = robot.getObjectByName('P0').userData.modelPartMaterials[0].material;
        const selected = target.emissive.getHex();
        const render = renderer.render.bind(renderer);
        renderer.render = (s, c) => {
            if (s === scene && !s.overrideMaterial && s.background === null) {
                capture = { axes: baseAxes.visible || tcp.visible, highlight: target.emissive.getHex() === selected };
            }
            return render(s, c);
        };
        const copy = CanvasRenderingContext2D.prototype.drawImage;
        CanvasRenderingContext2D.prototype.drawImage = () => { throw new Error('Frame copy failed'); };
        try { document.getElementById('btn-capture-png').click(); }
        finally { CanvasRenderingContext2D.prototype.drawImage = copy; }
        return { capture, restored: background === scene.background && !state.grid.visible
            && size[0] === canvas.width && size[1] === canvas.height && size[2] === renderer.getPixelRatio()
            && baseAxes.visible && tcp.visible && target.emissive.getHex() === selected && state.selectedModel === robot };
    });
    expect(result).toEqual({ capture: { axes: false, highlight: false }, restored: true });
    expect(errors).toEqual([]);
});

test('로봇 동작 중 CAD 설치판 위로 가상 바닥 그림자가 줄무늬로 겹치지 않는다', async ({ page }) => {
    const errors = await openSimulator(page);
    const samples = await page.evaluate(() => {
        const { THREE, state: { renderer }, renderStudio } = window.studioTest;
        renderer.setPixelRatio(1);
        renderer.setSize(480, 360);
        const gl = renderer.getContext();
        const scene = new THREE.Scene(), robot = new THREE.Group();
        robot.userData.manifest = { robotType: 'six-axis', workRadius: 900 };
        function box(w, d, h, x, y, z) {
            const part = new THREE.Mesh(new THREE.BoxGeometry(w, d, h),
                new THREE.MeshStandardMaterial({ color: 0xb0b0b0 }));
            part.position.set(x, y, z);
            return part;
        }
        // Test_Equipment_CAD has a 30 mm plate whose top is exactly at Z=0.
        const plate = box(1800, 1400, 30, 0, 0, -15);
        const obstacle = box(380, 300, 460, -600, 0, 230);
        const arm = box(180, 160, 180, 300, 0, 600);
        robot.add(arm);
        scene.add(plate, obstacle, robot);
        const camera = new THREE.PerspectiveCamera(45, 4 / 3, 0.1, 1e7);
        camera.position.set(420, -1550, 2640);
        camera.lookAt(0, 0, 0);
        const draw = renderer.render;
        let hideFloor = false;
        renderer.render = function (world, view) {
            let floor;
            if (world === scene && !world.overrideMaterial && hideFloor) {
                world.traverseVisible(o => { if (o.material?.isShadowMaterial) floor = o; });
                floor.visible = false;
            }
            try { return draw.apply(this, arguments); }
            finally { if (floor) floor.visible = true; }
        };
        function pixels(hide, software) {
            hideFloor = hide;
            renderStudio(renderer, scene, camera, [plate, obstacle, robot], software);
            // Sample only the opaque plate, including the obstacle's shadow.
            const data = new Uint8Array(120 * 96 * 4);
            gl.readPixels(140, 132, 120, 96, gl.RGBA, gl.UNSIGNED_BYTE, data);
            return data.filter((_, i) => i % 4 === 0);
        }
        try {
            return [630, 830, 540, 730].map((z, i) => {
                arm.position.z = z;
                const software = i < 2;
                const visible = pixels(false, software), reference = pixels(true, software);
                return {
                    shadowContrast: Math.max(...reference) - Math.min(...reference),
                    overdraw: visible.filter((v, i) => Math.abs(v - reference[i]) > 2).length
                };
            });
        } finally { renderer.render = draw; }
    });
    expect(errors).toEqual([]);
    expect(samples.map(s => s.overdraw)).toEqual([0, 0, 0, 0]);
    for (const sample of samples) expect(sample.shadowContrast).toBeGreaterThan(15);
});

test('고품질에서 TCP가 설치면 아래로 내려가도 베이스 그림자 높이는 유지된다', async ({ page }) => {
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-R10-140');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.tcpFrame);
    const samples = await page.evaluate(() => {
        const { THREE, state, renderStudio, setJointAngle } = window.studioTest;
        const { renderer, scene, camera, models, activeArticulatedModel: robot } = state;
        const { joints, tcpFrame } = robot.userData;
        const render = renderer.render;
        let floor;
        renderer.render = function (world, view) {
            if (world === scene && !world.overrideMaterial) {
                world.traverseVisible(node => {
                    if (node.material?.isShadowMaterial) floor = node.position.z;
                });
            }
            return render.apply(this, arguments);
        };
        try {
            return [[0, 0], [-90, 0], [-110, 0], [0, 0], [-90, -250]].map(([angle, baseZ]) => {
                robot.position.z = baseZ;
                setJointAngle(joints[1], angle, false);
                floor = undefined;
                renderStudio(renderer, scene, camera, models, true);
                return { tcp: tcpFrame.getWorldPosition(new THREE.Vector3()).z, floor };
            });
        } finally {
            renderer.render = render;
        }
    });
    expect(samples[0].tcp).toBeGreaterThan(0);
    expect(samples[1].tcp).toBeLessThan(0);
    expect(samples[2].tcp).toBeLessThan(samples[1].tcp);
    expect(samples[3].tcp).toBeCloseTo(samples[0].tcp);
    expect(samples[0].floor).toBeCloseTo(0, 0);
    expect(samples.slice(0, 4).map(sample => sample.floor)).toEqual(Array(4).fill(samples[0].floor));
    expect(samples[4].floor).toBeCloseTo(samples[0].floor - 250);
    expect(errors).toEqual([]);
});

test('TCP 하강 시 가상 바닥의 팔 그림자만 서서히 사라지고 접지·설비 그림자는 유지된다', async ({ page }) => {
    const errors = await openSimulator(page);
    const samples = await page.evaluate(async () => {
        const { THREE, state: { renderer }, renderStudio } = window.studioTest;
        const { SceneRecording } = await import('/2_3DSimulation/scene-recording.mjs');
        const scene = new THREE.Scene(), robot = new THREE.Group(), tcp = new THREE.Group();
        robot.userData.manifest = { robotType: 'six-axis', workRadius: 1000 };
        robot.userData.tcpFrame = tcp;
        robot.add(tcp);
        function box(x, z, width, height) {
            const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, width, height),
                new THREE.MeshStandardMaterial({ color: 0xb0b0b0 }));
            mesh.position.set(x, 0, z);
            return mesh;
        }
        const base = box(0, 65, 100, 130);
        base.name = 'P0';
        const arm = box(400, 130, 100, 20);
        robot.add(base, arm, box(800, 130, 100, 20));
        const table = box(840, 10, 260, 20);
        scene.add(robot, table);
        const camera = new THREE.OrthographicCamera(-150, 1050, 300, -300, 1, 2000);
        camera.position.z = 1500;
        const gl = renderer.getContext();
        const recording = new SceneRecording(() => null);
        // Move only the TCP. The same light map must give different floor opacity.
        function sample(world, models) {
            renderStudio(renderer, world, camera, models, false);
            function red(x, y) {
                const pixel = new Uint8Array(4);
                gl.readPixels((x + 150) / 1200 * gl.drawingBufferWidth, (y + 300) / 600 * gl.drawingBufferHeight,
                    1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
                return pixel[0];
            }
            return { base: red(40, 65), arm: red(450, 72), table: red(842, 62), lit: red(910, 62) };
        }
        const live = [50, -50, -300, 50].map((z, index) => {
            tcp.position.set(400, 0, z);
            recording.sample(scene, camera, index * 100, [robot, table]);
            return sample(scene, [robot, table]);
        });
        recording.finish();
        recording.play(200);
        const replay = sample(recording.scene, [...recording.modelRoots]);
        recording.dispose();
        // A second base inside the first robot's reach keeps its contact shadow.
        robot.remove(arm);
        const second = new THREE.Group(), otherTcp = new THREE.Group();
        second.userData.manifest = robot.userData.manifest;
        second.userData.tcpFrame = otherTcp;
        second.position.x = 400;
        second.add(otherTcp, box(0, 65, 100, 130));
        scene.add(second);
        const pair = [50, -300].map(z => {
            tcp.position.z = z;
            return sample(scene, [robot, second, table]);
        });
        return { live, replay, pair };
    });
    const [high, mid, low, restored] = samples.live;
    expect(mid.arm).toBeGreaterThan(high.arm + 2);
    expect(low.arm).toBeGreaterThan(mid.arm + 2);
    expect(low.table).toBeLessThan(low.lit - 5);
    expect(low.table).toBe(high.table);
    expect(low.base).toBe(high.base);
    expect(restored).toEqual(high);
    expect(samples.replay.arm).toBeCloseTo(low.arm, 0);
    expect(samples.pair[1].arm).toBe(samples.pair[0].arm);
    expect(errors).toEqual([]);
});

test('고품질 원거리 시점에서 로봇 그림자 밖의 가상 바닥은 배경과 일치한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page, true);
    await page.locator('#model-select').selectOption('robot:IR-R300-270');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.tcpFrame);
    const difference = await page.evaluate(() => {
        const { THREE, state: { renderer, activeArticulatedModel: robot }, renderStudio } = window.studioTest;
        const scene = new THREE.Scene();
        const parent = robot.parent;
        const camera = new THREE.PerspectiveCamera(45, 1.5, 0.1, 1e7);
        camera.up.set(0, 0, 1);
        camera.position.set(-9000, -15000, 10000);
        camera.lookAt(600, 0, 900);
        const gl = renderer.getContext();
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        function frame(models) {
            renderStudio(renderer, scene, camera, models, false);
            const pixels = new Uint8Array(w * h * 4);
            gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        }
        const blank = frame([]);
        scene.add(robot);
        try {
            const shaded = frame([robot]);
            // Compare both sides of the receiver, including its front and back halves.
            let maxDifference = 0;
            for (let y = Math.round(h * 0.25); y < h * 0.7; y += 3) {
                for (let x = Math.round(w * 0.28); x < w * 0.72; x += 3) {
                    if (Math.abs(x / w - 0.5) < 0.13) continue;
                    const i = (y * w + x) * 4;
                    maxDifference = Math.max(maxDifference, Math.abs(blank[i] - shaded[i]));
                }
            }
            return maxDifference;
        } finally {
            parent.add(robot);
        }
    });
    expect(difference).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]);
});

test('고품질 바닥에서 높이 띄운 팔의 그림자는 옅어지고 가장자리가 부드러워진다', async ({ page }) => {
    const errors = await openSimulator(page);
    const profiles = await page.evaluate(() => {
        const { THREE, state, renderStudio } = window.studioTest;
        const { renderer } = state;
        const scene = new THREE.Scene();
        const arm = new THREE.Mesh(new THREE.BoxGeometry(680, 80, 10), new THREE.MeshStandardMaterial());
        scene.add(arm);
        const camera = new THREE.OrthographicCamera(-160, 160, 160, -160, 1, 1200);
        camera.position.set(0, 160, 800);
        const gl = renderer.getContext();
        const h = gl.drawingBufferHeight;
        // Average a strip across the middle of the shadow. Subtract the same
        // backdrop with casting disabled so a gradient cannot pass the test.
        function strip(opacity) {
            arm.material.opacity = opacity;
            renderStudio(renderer, scene, camera, [arm], true);
            const pixels = new Uint8Array(64 * h * 4);
            gl.readPixels(Math.floor(gl.drawingBufferWidth / 2) - 32, 0, 64, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
        }
        const result = [120, 260].map(height => {
            arm.position.z = height + 5;
            const clear = strip(0.95), shaded = strip(1);
            function darkness(offset) {
                const row = Math.floor((height * 0.55 + offset) * h / 320);
                let total = 0;
                for (let i = row * 64; i < (row + 1) * 64; i++) total += clear[4 * i] - shaded[4 * i];
                return total / 64;
            }
            return { center: darkness(0), inside: darkness(35), outside: darkness(60) };
        });
        arm.geometry.dispose();
        arm.material.dispose();
        return result;
    });
    const [low, high] = profiles;
    expect(low.center).toBeGreaterThan(high.center);
    expect(high.center).toBeGreaterThan(5);
    // A sharp copy of the arm used to lose 70% of its contrast in this 25 mm strip.
    expect(low.inside - low.outside).toBeLessThan(low.center * 0.5);
    expect(high.outside / high.center).toBeGreaterThan(low.outside / low.center);
    expect(errors).toEqual([]);
});

async function sampleScaraCover(page) {
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    const result = await page.evaluate(() => {
        const { state, renderSimulationScene, setModelOutlineMode, THREE } = window.studioTest;
        const { scene, camera, renderer } = state;
        setModelOutlineMode(true);
        const arm = state.activeArticulatedModel.userData.joints[1].group.children.find(o => o.isMesh);
        const line = arm.userData.outlineLine;
        const [original, outline, draw] = [arm.geometry, line.geometry, renderer.render];
        let samples;
        renderer.render = function (target, view) {
            if (target === scene && !scene.overrideMaterial && scene.environment && !samples) {
                const mesh = new THREE.Mesh(arm.geometry, arm.material);
                const cover = [16, 18, 20, -16, -18, -20].map(y => {
                    const ray = new THREE.Raycaster(new THREE.Vector3(140, y, 127), new THREE.Vector3(1, 0, 0));
                    const [hit] = ray.intersectObject(mesh, false);
                    return arm.material[hit.face.materialIndex].color.getHexString();
                });
                const rim = new Set();
                const p = arm.geometry.attributes.position.array;
                for (let i = 0; i < p.length; i += 3) {
                    if (Math.abs(p[i + 2] - 41.5) < 0.002 && Math.abs(Math.hypot(p[i] - 500, p[i + 1]) - 23.29) < 0.05) {
                        rim.add(Math.atan2(p[i + 1], p[i] - 500).toFixed(4));
                    }
                }
                const screw = [0, 2.8].map(dx => {
                    const ray = new THREE.Raycaster(new THREE.Vector3(506.16 + dx, -34.96, 35), new THREE.Vector3(0, 0, 1));
                    const [hit] = ray.intersectObject(mesh, false);
                    return arm.material[hit.face.materialIndex].color.getHexString();
                });
                samples = { cover, screw, rim: rim.size, matched: line.geometry !== outline && line.geometry.attributes.position.count > 0 };
            }
            return draw.call(this, target, view);
        };
        try {
            renderSimulationScene(renderer, camera);
        } finally {
            renderer.render = draw;
        }
        return { ...samples, restored: arm.geometry === original && line.geometry === outline };
    });
    expect(result).toMatchObject({ cover: Array(6).fill('b6b6bb'), matched: true, restored: true });
    expect(result.screw).toEqual(['11141a', 'bac0c7']);
    expect(errors).toEqual([]);
    return result;
}

test('스카라 하부 덮개의 도장과 축 둘레를 고품질 형상에 맞춰 표시하고 원본을 복원한다', async ({ page }) => {
    const result = await sampleScaraCover(page);
    expect(result.rim).toBeGreaterThanOrEqual(80);
});

test('정밀 부품을 내려받지 못해도 스카라 덮개 도색과 나사 홈, 곡면과 선택선을 유지한다', async ({ page }) => {
    let misses = 0;
    await page.route('**/studio-parts/*.bin.gz*', route => {
        misses++;
        return route.fulfill({ status: 404, body: '' });
    });
    const result = await sampleScaraCover(page);
    expect(misses).toBeGreaterThan(0);
    expect(result.rim).toBeGreaterThan(14);
});

test('다관절 손목의 파란 띠와 흰색 외장은 고품질에서 같은 원형 경계를 공유한다', async ({ page }) => {
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-R10H-120');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    const stats = await page.evaluate(() => {
        const { state, renderSimulationScene } = window.studioTest;
        const { renderer, scene, camera } = state;
        const arm = state.activeArticulatedModel.userData.joints[3].group.children.find(o => o.isMesh);
        const source = arm.geometry;
        const render = renderer.render;
        let report;
        renderer.render = function (target, view) {
            if (target === scene && !scene.overrideMaterial && scene.environment && !report) {
                const g = arm.geometry, p = g.attributes.position.array, t = g.index.array;
                const seam = [new Set(), new Set()];
                let worst = 0;
                for (const { start, count, materialIndex } of g.groups) {
                    if (materialIndex !== 0 && materialIndex !== 2) continue;
                    for (let i = start; i < start + count; i++) {
                        const a = 3 * t[i], b = 3 * t[i % 3 === 2 ? i - 2 : i + 1];
                        if (Math.abs(p[a] - 125.5) > 0.001 || Math.abs(p[b] - 125.5) > 0.001) continue;
                        const y = (p[a + 1] + p[b + 1]) / 2, z = (p[a + 2] + p[b + 2]) / 2 - 1000;
                        if (materialIndex === 2) worst = Math.max(worst, Math.abs(Math.hypot(y, z) - 50));
                        seam[materialIndex / 2].add([y, z].join(','));
                    }
                }
                report = { worst, samples: seam[1].size, shared: [...seam[1]].every(k => seam[0].has(k)),
                    blue: arm.material[2].color.getHexString(), replaced: g !== source };
            }
            return render.call(this, target, view);
        };
        try {
            renderSimulationScene(renderer, camera);
        } finally {
            renderer.render = render;
        }
        return { ...report, restored: arm.geometry === source };
    });
    expect(stats).toMatchObject({ shared: true, blue: '009cde', replaced: true, restored: true });
    expect(stats.samples).toBeGreaterThan(120);
    expect(stats.worst).toBeLessThan(0.08);
    expect(errors).toEqual([]);
});

test('고품질 모드는 로봇에 표시용 재질을 적용하고 끄면 원래 화면과 장면을 복원한다', async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 880, height: 640 });
    const errors = await openSimulator(page, true);
    const button = page.getByRole('button', { name: '고품질 모드', exact: true });
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await page.evaluate(() => window.studioTest.state.renderer.getPixelRatio())).toBeGreaterThanOrEqual(1.5);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    await page.locator('#model-select').selectOption('robot:IR-S7-50Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    await page.evaluate(() => {
        const api = window.studioTest;
        api.selectSceneModel(null);
        const { renderer, scene, camera, activeArticulatedModel: robot } = api.state;
        const housing = robot.getObjectByName('P0');
        const cable = robot.userData.scaraTube, cableGeometry = cable.geometry;
        const spindle = robot.userData.joints[3].group.children.find(node => node.isMesh);
        const material = housing.material, geometry = housing.geometry, shaft = spindle.material;
        const lights = scene.children.filter(child => child.isLight);
        const background = scene.background;
        const ratio = renderer.getPixelRatio();
        const exposure = renderer.toneMappingExposure;
        const tone = renderer.toneMapping;
        const pose = camera.position.clone();
        api.restored = () => ({
            scene: scene.environment === null && scene.background === background,
            lights: lights.every(light => light.visible && light.parent === scene),
            renderer: renderer.toneMappingExposure === exposure && renderer.toneMapping === tone,
            model: housing.geometry === geometry && housing.material === material && spindle.material === shaft
                && cable.geometry === cableGeometry,
            camera: camera.position.distanceTo(pose) < 1e-8
        });
        api.capture = () => {
            api.renderSimulationScene(renderer, camera);
            return renderer.domElement.toDataURL();
        };
        api.before = api.capture();
        api.ratio = ratio;
        const render = renderer.render.bind(renderer);
        renderer.render = (target, view) => {
            if (target === scene && scene.environment && !scene.overrideMaterial) {
                const paint = housing.material[0];
                const shape = cable.geometry;
                // The whole S7-50 metal connector can move into a studio
                // finish. Check its original owner and the actual drawn metal.
                const finishes = housing.geometry.userData.panelFinishes;
                const groups = housing.geometry.groups.map(({ materialIndex: index }) => ({
                    owner: finishes[index - material.length]?.parent ?? index,
                    metal: housing.material[index].metalness
                }));
                api.finish = {
                    smoothBody: housing.geometry !== geometry && housing.geometry.index.count > geometry.index.count,
                    groups,
                    physical: paint.isMeshPhysicalMaterial, coat: paint.clearcoat, steel: spindle.material.metalness,
                    smoothCable: shape !== cableGeometry && shape.attributes.position.count > cableGeometry.attributes.position.count,
                    cableBounds: shape.boundingBox.max.toArray(),
                    roughness: spindle.material.roughness, ratio: renderer.getPixelRatio(), shadows: renderer.shadowMap.enabled
                };
            }
            return render(target, view);
        };
    });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    const result = await page.evaluate(() => {
        const api = window.studioTest;
        return { changed: api.capture() !== api.before, restored: api.restored(), ...api.finish };
    });
    const restored = { scene: true, lights: true, renderer: true, model: true, camera: true };
    expect(result).toMatchObject({ changed: true, restored, physical: true, shadows: true, smoothCable: true,
        smoothBody: true });
    expect([...new Set(result.groups.map(g => g.owner))]).toEqual([0, 1, 2]);
    expect(result.groups.find(g => g.owner === 2).metal).toBeGreaterThan(0.7);
    expect(result.groups.length).toBeGreaterThan(3);
    expect(result.coat).toBeGreaterThan(0);
    expect(result.steel).toBeGreaterThan(0.9);
    expect(result.roughness).toBeLessThan(0.3);
    expect(result.ratio).toBeGreaterThanOrEqual(1.5);
    const moved = await page.evaluate(() => {
        const api = window.studioTest;
        const joint = api.state.activeArticulatedModel.userData.joints[0];
        const initial = joint.angle;
        api.setJointAngle(joint, 80, false);
        api.capture();
        const bounds = api.finish.cableBounds;
        api.setJointAngle(joint, initial, false);
        return bounds;
    });
    expect(moved.every(Number.isFinite)).toBe(true);
    expect(moved).not.toEqual(result.cableBounds);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => {
        const api = window.studioTest;
        return { pixels: api.capture() === api.before, restored: api.restored(),
            ratio: api.ratio === api.state.renderer.getPixelRatio() };
    })).toEqual({ pixels: true, restored, ratio: true });
    expect(errors).toEqual([]);
});

test('스카라 상판과 후면의 램프·공압·통신 포트·볼트에 고품질 재질을 적용하고 본래 색을 복원한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.joints.length);
    const result = await page.evaluate(() => {
        const { state, selectSceneModel, renderStudio, setCollisionMaterialHighlight,
            applyModelTransparencyVisual, THREE } = window.studioTest;
        const { scene, camera, renderer, models, activeArticulatedModel: robot } = state;
        selectSceneModel(null);
        const arm = robot.userData.joints[1].group.children.find(child => child.userData.robotJointIndex === 1);
        const base = robot.getObjectByName('P0');
        const original = [arm.geometry, arm.material, base.geometry, base.material];
        const draw = renderer.render;
        const frames = [];
        // Probe the actual surfaces in the authored STL frame, independent of joint pose.
        renderer.render = function (target, view) {
            if (target === scene && scene.environment && !scene.overrideMaterial) {
                const sample = (part, xyz, dir = [0, 0, -1]) => {
                    const ray = new THREE.Raycaster(new THREE.Vector3(...xyz), new THREE.Vector3(...dir));
                    const [hit] = ray.intersectObject(new THREE.Mesh(part.geometry, part.material), false);
                    if (!hit) return null;
                    const m = [].concat(part.material)[hit.face.materialIndex];
                    return { color: m.color.getHexString(), metal: m.metalness, coat: m.clearcoat, opacity: m.opacity };
                };
                frames.push({
                    lamp: sample(arm, [374.5, 0, 355]),
                    air: sample(arm, [441.6, 20, 355]),
                    gray: sample(arm, [441.6, -20, 355]),
                    barrel: sample(arm, [443.6, 20, 355]),
                    bolt: sample(arm, [455.9, 0, 355]),
                    jack: sample(arm, [406, -14, 355]),
                    shield: sample(arm, [415, -14, 355]),
                    pin: sample(arm, [392.45, 24, 355]),
                    plate: sample(arm, [390, -18, 355]),
                    rear: sample(base, [-198, 42.6, -60.75], [1, 0, 0]),
                    rearGray: sample(base, [-198, 13.6, -60.75], [1, 0, 0])
                });
            }
            return draw.call(this, target, view);
        };
        const capture = () => renderStudio(renderer, scene, camera, models, true);
        try {
            capture();
            for (const material of arm.material) setCollisionMaterialHighlight(material, true);
            capture();
            for (const material of arm.material) setCollisionMaterialHighlight(material, false);
            capture();
            const intact = original.every((item, i) => item === [arm.geometry, arm.material, base.geometry, base.material][i]);
            applyModelTransparencyVisual(robot, null, 40);
            capture();
            return { frames, intact };
        } finally {
            renderer.render = draw;
        }
    });
    const [normal, warning, restored, faded] = result.frames;
    expect(result.intact).toBe(true);
    expect(normal.plate.color).toBe('d8d7df');
    expect(normal.lamp.color).toBe('ff8200');
    expect(normal.lamp.coat).toBeGreaterThan(0.5);
    for (const part of [normal.barrel, normal.bolt, normal.shield]) expect(part.metal).toBeGreaterThan(0.65);
    for (const part of [normal.air, normal.rear]) expect(part.color).toBe('006ecc');
    for (const part of [normal.gray, normal.rearGray]) expect(part.color).toBe('62666a');
    expect(normal.jack.color).toBe('212325');
    expect(normal.pin.color).toBe('11141a');
    for (const part of ['lamp', 'air', 'gray', 'barrel', 'bolt', 'jack', 'shield', 'pin', 'plate']) {
        expect(warning[part].color).toBe('ef4444');
    }
    expect(restored).toEqual(normal);
    for (const part of Object.values(faded)) expect(part.opacity).toBeCloseTo(0.6);
    expect(errors).toEqual([]);
});

test('스카라 볼 스플라인의 나선 홈은 J3 이동과 J4 회전을 따라가며 원본 축을 보존한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    for (const [index, folder] of ['IR-S7-60Z20', 'IR-S35-80Z42', 'IR-S60-120Z40'].entries()) {
        await page.locator('#model-select').selectOption('robot:' + folder);
        if (index) await page.locator('#btn-replace-robot-model-choice').click();
        await page.waitForFunction(id => window.studioTest.state.activeArticulatedModel
            ?.getObjectByName('P0')?.userData.robotAssetFolder === id, folder);
        const result = await page.evaluate(() => {
            const { THREE, state, renderStudio, setJointAngle, selectSceneModel } = window.studioTest;
            const { scene, camera, renderer, models, activeArticulatedModel: robot } = state;
            selectSceneModel(null);
            const { joints, manifest } = robot.userData;
            const link = i => joints[i].group.children.find(child => child.userData.robotJointIndex === i);
            const shaft = link(3);
            const parts = [link(2), shaft].filter(Boolean);
            const original = parts.map(part => part.geometry);
            const lead = manifest.j3ScrewLeadMmPerRev;
            const render = renderer.render, depths = [];
            renderer.render = function (world, view) {
                if (world === scene && !world.overrideMaterial && world.environment) {
                    // Include the carriage, which can conceal the entire rotating screw.
                    const radius = (turns, dz) => {
                        const a = turns * Math.PI * 2 + 0.003;
                        const axis = new THREE.Vector3(Math.cos(a), Math.sin(a), 0);
                        const center = new THREE.Vector3(-shaft.position.x, 0, 300 + turns * lead + dz);
                        const ray = new THREE.Raycaster(shaft.localToWorld(center.addScaledVector(axis, 17)),
                            axis.negate().transformDirection(shaft.matrixWorld));
                        const [hit] = ray.intersectObjects(parts, false);
                        return hit ? 17 - hit.distance : NaN;
                    };
                    for (const turns of [0, 0.25, 0.5, 0.75, 1]) {
                        depths.push(radius(turns, lead / 5) - radius(turns, 0));
                    }
                }
                return render.call(this, world, view);
            };
            try {
                renderStudio(renderer, scene, camera, models, true);
                setJointAngle(joints[2], -110, false);
                setJointAngle(joints[3], 77, false);
                renderStudio(renderer, scene, camera, models, true);
                return { depths, restored: parts.every((part, i) => part.geometry === original[i]) };
            } finally {
                renderer.render = render;
            }
        });
        expect(result.restored).toBe(true);
        expect(result.depths).toHaveLength(10);
        expect(Math.min(...result.depths), folder).toBeGreaterThan(0.5);
    }
    expect(errors).toEqual([]);
});

test('고품질 녹화 재생과 되감기에서도 베이스와 관절의 세부 재질을 유지한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    const cases = [
        ['IR-S7-60Z20', ['P0:contact', 'P0:airGray', 'P0:airBlue', 'P0:jackLining',
            'J2:lens', 'J2:contact', 'J2:airGray', 'J2:airBlue', 'J2:jackLining']],
        ['IR-R10-140', ['J1:socket', 'J1:nickel', 'J1:black', 'J3:black', 'J3:socket', 'J5:fastener']],
        ['IR-R25-178', ['J1:black', 'J3:black', 'J3:oxide', 'J6:oxide']],
        ['IR-R16-210', ['J1 motor:black', 'J2 motor:black', 'J3:black']]
    ];
    for (const [index, [folder, expected]] of cases.entries()) {
        await page.locator('#model-select').selectOption('robot:' + folder);
        if (index) await page.locator('#btn-replace-robot-model-choice').click();
        await page.waitForFunction(id => window.studioTest.state.activeArticulatedModel
            ?.getObjectByName('P0')?.userData.robotAssetFolder === id, folder);
        const frames = await page.evaluate(async () => {
            const { state, renderStudio } = window.studioTest;
            const { scene, camera, renderer, models } = state;
            window.studioTest.setModelOutlineMode(true);
            const { SceneRecording } = await import('/2_3DSimulation/scene-recording.mjs');
            const take = new SceneRecording(() => null);
            const render = renderer.render;
            const capture = (target, view, roots) => {
                const finishes = new Set();
                renderer.render = function (world, camera) {
                    if (world === target && !world.overrideMaterial) {
                        for (const model of roots) model.traverse(node => {
                            if (node.userData.outlineSource && node.parent.userData.robotAssetFolder) {
                                finishes.add(node.parent.name + ':outline:' + node.geometry.attributes.position.count);
                            }
                            if (node.isMesh && node.userData.robotAssetFolder) {
                                finishes.add(node.name + ':geometry:' + (node.geometry.index?.count ?? node.geometry.attributes.position.count));
                            }
                            if (!node.isMesh) return;
                            if (!Array.isArray(node.material)) {
                                if (node.material.color?.getHex() === 0x292c2f) finishes.add(node.name + ':black');
                                return;
                            }
                            for (const group of node.geometry.groups) {
                                const { name, color } = node.material[group.materialIndex];
                                if (color.getHex() === 0x292c2f) finishes.add(node.name + ':black');
                                if (name.startsWith('studio-')) finishes.add(node.name + ':' + name.slice(7));
                            }
                        });
                    }
                    return render.call(this, world, camera);
                };
                renderStudio(renderer, target, view, roots, true);
                return [...finishes].sort();
            };
            try {
                take.sample(scene, camera, 0, models, false, true);
                take.sample(scene, camera, 100, models, false, false);
                take.sample(scene, camera, 200, models, false, true);
                const live = capture(scene, camera, models);
                const replay = [200, 100, 0].map(time => {
                    take.play(time);
                    return take.highQuality ? capture(take.scene, take.camera, [...take.modelRoots]) : [];
                });
                return { live, replay };
            } finally {
                renderer.render = render;
                take.dispose();
            }
        });
        expect(frames.live).toEqual(expect.arrayContaining(expected));
        expect(frames.live.some(s => s.startsWith('J2:outline:'))).toBe(true);
        expect(frames.replay).toEqual([frames.live, [], frames.live]);
    }
    expect(errors).toEqual([]);
});

test('기본 고품질 모드에서 가져온 STEP 부품의 원색과 사용자 색상·충돌·투명도, 녹화 구간을 보존한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    await expect(page.locator('#btn-high-quality')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#btn-test-model').click();
    await page.locator('[data-test-quantity="square-tray"]').fill('1');
    await page.locator('#btn-confirm-test-model').click();
    await page.waitForFunction(() => window.studioTest.state.models.some(m => m.userData.testModelAssetId === 'square-tray'));
    const result = await page.evaluate(async () => {
        const { state, renderStudio, setCollisionMaterialHighlight, applyModelColor,
            applyModelTransparencyVisual } = window.studioTest;
        const { scene, camera, renderer, models } = state;
        const model = models.find(m => m.userData.testModelAssetId === 'square-tray');
        const meshes = [];
        model.traverse(node => { if (node.isMesh && node.material?.userData?.catalogFinish) meshes.push(node); });
        const source = meshes[0].material;
        const palette = new Set(meshes.map(mesh => mesh.material.color.getHex()));
        const snapshots = [];
        const draw = () => {
            const render = renderer.render;
            try {
                renderer.render = function (target, view) {
                    if (target === scene && !scene.overrideMaterial) {
                        const colors = new Set(meshes.map(mesh => mesh.material.color.getHexString()));
                        snapshots.push([colors.size, meshes[0].material.color.getHexString(),
                            meshes[0].material.opacity, meshes[0].castShadow]);
                    }
                    return render.call(this, target, view);
                };
                renderStudio(renderer, scene, camera, models, true);
            } finally { renderer.render = render; }
        };
        draw();
        applyModelColor(model, null, '#1567ba');
        draw();
        setCollisionMaterialHighlight(source, true);
        draw();
        setCollisionMaterialHighlight(source, false);
        applyModelTransparencyVisual(model, null, 40);
        draw();
        const { SceneRecording } = await import('/2_3DSimulation/scene-recording.mjs');
        const take = new SceneRecording(() => null);
        for (const t of [0, 100, 200]) take.sample(scene, camera, t, models, false, t === 100);
        const modes = [200, 100, 0, 100].map(t => { take.play(t); return take.highQuality; });
        take.dispose();
        return { palette: palette.size, snapshots, modes,
            restored: meshes[0].material === source && source.color.getHexString() === '1567ba' };
    });
    expect(result.palette).toBe(1);
    expect(result.snapshots[0][0]).toBeGreaterThan(1);
    expect(result.snapshots.slice(1)).toEqual([[1, '1567ba', 1, true], [2, 'ef4444', 1, true], [1, '1567ba', 0.6, false]]);
    expect(result.modes).toEqual([false, true, false, true]);
    expect(result.restored).toBe(true);
    expect(errors).toEqual([]);
});

test('고정 뷰는 glTF 재질을 유지하고 STL에만 새 재질을 적용하며 그리기 실패 시에도 장면을 복원한다', async ({ page }) => {
    test.setTimeout(90_000);
    const errors = await openSimulator(page);
    await page.locator('#btn-high-quality').click();
    await expect(page.locator('#btn-high-quality')).toHaveAttribute('aria-pressed', 'false');
    const data = Buffer.from(new Float32Array([0, 0, 0, 55, 0, 0, 0, 45, 15]).buffer);
    const gltf = {
        asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
        buffers: [{ byteLength: data.length, uri: 'data:application/octet-stream;base64,' + data.toString('base64') }],
        bufferViews: [{ buffer: 0, byteLength: data.length }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [55, 45, 15] }],
        materials: [{ pbrMetallicRoughness: { metallicFactor: 0.27, roughnessFactor: 0.71 } }],
        meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }]
    };
    const files = [{ name: 'paint.gltf', mimeType: 'model/gltf+json', buffer: Buffer.from(JSON.stringify(gltf)) },
        '2_3DSimulation/test-assets/Vacuum_Tool_X200mm.stl'];
    for (const [i, file] of files.entries()) {
        await page.locator('#input-import-3d').setInputFiles(file);
        await page.locator('#import-placement').selectOption('scene');
        await page.locator('#btn-confirm-import').click();
        await page.waitForFunction(n => window.studioTest.state.models.length === n
            && !window.studioTest.state.fileImportLoads.size, i + 1);
    }
    await page.evaluate(() => {
        const api = window.studioTest;
        api.openViewWindow(0);
        const { renderer } = api.state.viewWindow.cells.get(0);
        const { models, scene } = api.state;
        const [paint, tool] = models.map(root => root.getObjectByProperty('isMesh', true));
        const original = paint.material, metal = tool.material;
        const paintGeometry = paint.geometry, toolGeometry = tool.geometry;
        api.intact = () => paint.material === original && tool.material === metal && !scene.environment
            && paint.geometry === paintGeometry && tool.geometry === toolGeometry;
        const render = renderer.render.bind(renderer);
        renderer.render = (target, camera) => {
            if (target === scene && scene.environment && !scene.overrideMaterial) {
                api.fixed = [paint.material === original, paint.material.metalness,
                    paint.material.roughness, tool.material.isMeshPhysicalMaterial, tool.material !== metal,
                    paint.geometry === paintGeometry, tool.geometry !== toolGeometry];
                if (api.interrupt) throw new Error('test-interrupt');
            }
            return render(target, camera);
        };
    });
    await page.locator('#btn-high-quality').click();
    await page.waitForFunction(() => window.studioTest.fixed);
    expect(await page.evaluate(() => window.studioTest.fixed)).toEqual([true, 0.27, 0.71, true, true, true, true]);
    const restored = await page.evaluate(() => {
        const api = window.studioTest;
        const { scene, models, viewWindow } = api.state;
        const { renderer, camera } = viewWindow.cells.get(0);
        const background = scene.background, mapping = renderer.toneMapping;
        api.interrupt = true;
        try { api.renderStudio(renderer, scene, camera, models, true); }
        catch (error) {
            return error.message === 'test-interrupt' && api.intact() && scene.background === background
                && renderer.toneMapping === mapping && scene.children.filter(o => o.isLight).every(o => o.visible);
        } finally { api.interrupt = false; }
        return false;
    });
    expect(restored).toBe(true);
    await page.locator('#btn-high-quality').click();
    expect(await page.evaluate(() => window.studioTest.intact())).toBe(true);
    expect(errors).toEqual([]);
});

for (const folder of ['IR-S7-50Z20', 'IR-R10H-120']) {
    test('panel parity across quality modes ' + folder, async ({ page }) => {
        const errors = await openSimulator(page);
        await page.locator('#model-select').selectOption('robot:' + folder);
        await page.waitForFunction(() => window.studioTest.state.activeArticulatedModel?.userData.tcpFrame);
        const result = await page.evaluate(() => {
            const { state, renderStudio, renderStandard } = window.studioTest;
            const { renderer, scene, camera, models, activeArticulatedModel } = state;
            const base = activeArticulatedModel.getObjectByName('P0');
            const { geometry, material } = base;
            const render = renderer.render;
            let roles;
            renderer.render = function (world, view) {
                if (world === scene && view === camera && !scene.overrideMaterial) {
                    roles = base.geometry.userData.panelFinishes?.map(f => f.kind).sort();
                }
                return render.apply(this, arguments);
            };
            try {
                renderStudio(renderer, scene, camera, models, true);
                const high = roles;
                roles = null;
                renderStandard(renderer, scene, camera, models, true);
                return { high, low: roles, restored: geometry === base.geometry && material === base.material };
            } finally {
                renderer.render = render;
            }
        });
        expect(result.high).toContain('contact');
        expect(result.low).toEqual(result.high);
        expect(result.restored).toBe(true);
        expect(errors).toEqual([]);
    });
}
