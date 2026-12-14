import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

import { ROBOT_JOINT_ACCENTS } from '../../2_3DSimulation/robot-joint-accent-faces.mjs';
import { ROBOT_LOGO_FACES } from '../../2_3DSimulation/robot-logo-material-core.mjs';

// Width of the black band on P5, excluding the separate rotating P6.
const wristBandWidths = { 'IR-R4-56': 22, 'IR-R4H-54': 15.5, 'IR-R7H-70': 22, 'IR-R7H-90': 22, 'IR-R10H-120': 14 };

// Connected shells above the motor seats. R16 has an empty lower cradle.
const motorFaces = {
    'IR-R10-140': { J1: 20833 + 20913, J3: 6500 },
    'IR-R16-210': { J3: 41038 - 14 }, // The inlet pass drops 14 zero-area facets at (146, 187, 1283.67).
    'IR-R25-178': { J1: 8976 + 8976, J3: 8362 },
    'IR-R35-185': { J1: 4577 + 4447, J3: 4084 }
};

for (const [folder, mask] of Object.entries(ROBOT_JOINT_ACCENTS)) {
const stl = readFileSync(new URL(`../../2_3DSimulation/models/${folder}/${mask.mesh || 'P4.stl'}`, import.meta.url));
let originalArea = 0;
for (let i = 0; i < stl.readUInt32LE(80); i++) {
    const p = [0, 1, 2].map(j => [0, 1, 2].map(k => stl.readFloatLE(96 + i * 50 + j * 12 + k * 4)));
    const u = p[1].map((v, k) => v - p[0][k]), v = p[2].map((v, k) => v - p[0][k]);
    originalArea += Math.hypot(u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]) / 2;
}

test(`${folder} 몸체·연결부 색상과 로고가 선택·충돌 후에도 유지된다`, async ({ page }) => {
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}\nwindow.__accentTest = { state, THREE, selectSceneModel, getCollisionMaterials, setCollisionMaterialHighlight };` });
    });
    await page.goto('/2_3DSimulation/index.html', { waitUntil: 'domcontentloaded' });
    await page.locator('#model-select').selectOption(`robot:${folder}`);
    await page.waitForFunction(() => window.__accentTest?.state.models.some(model => model.userData.tcpFrame));
    const result = await page.evaluate(({ endX, wristBandWidth }) => {
        const api = window.__accentTest;
        const { state, THREE } = api;
        const robot = state.models.find(model => model.userData.tcpFrame);
        let joint;
        const accented = [];
        const bodyColors = {};
        const motors = {};
        let wristRingColors;
        robot.traverse(mesh => {
            if (mesh.isMesh && /^(P0|J[1-6])$/.test(mesh.name)) {
                bodyColors[mesh.name] = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material).color.getHex();
                if (mesh.name === 'J1' || mesh.name === 'J3') {
                    for (const group of mesh.geometry.groups) {
                        const material = [].concat(mesh.material)[group.materialIndex];
                        if (material?.color.getHex() === 0x292c2f) {
                            motors[mesh.name] = (motors[mesh.name] || 0) + group.count / 3;
                        }
                    }
                }
            }
            if (mesh.isMesh && mesh.name === 'J5' && wristBandWidth) {
                const wrist = new THREE.Mesh(mesh.geometry, mesh.material);
                mesh.geometry.computeBoundingBox();
                const { max: tip } = mesh.geometry.boundingBox;
                const z = robot.userData.manifest.tcp[2];
                wristRingColors = [wristBandWidth - 2, wristBandWidth + 2].map(depth => {
                    const ray = new THREE.Raycaster(new THREE.Vector3(tip.x - depth, tip.y + 10, z), new THREE.Vector3(0, -1, 0));
                    const [hit] = ray.intersectObject(wrist, false);
                    return [].concat(mesh.material)[hit.face.materialIndex].color.getHex();
                });
            }
            if (mesh.isMesh && Array.isArray(mesh.material) && mesh.material[2]) { accented.push(mesh.name); joint = mesh; }
        });
        if (!joint) return { accented };
        const geometry = joint.geometry;
        const p = geometry.attributes.position;
        let area = 0;
        for (let i = 0; i < p.count; i += 3) {
            const a = new THREE.Vector3().fromBufferAttribute(p, i);
            const b = new THREE.Vector3().fromBufferAttribute(p, i + 1).sub(a);
            const c = new THREE.Vector3().fromBufferAttribute(p, i + 2).sub(a);
            area += b.cross(c).length() / 2;
        }
        const accentGroup = geometry.groups.find(group => group.materialIndex === 2);
        let maxX = -Infinity, boundaryVertices = 0;
        const accentBounds = new THREE.Box3();
        for (let i = accentGroup.start; i < accentGroup.start + accentGroup.count; i++) {
            const vertex = geometry.index.getX(i);
            maxX = Math.max(maxX, p.getX(vertex));
            accentBounds.expandByPoint(new THREE.Vector3().fromBufferAttribute(p, vertex));
            if (p.getX(vertex) === endX) boundaryVertices++;
        }
        const materials = api.getCollisionMaterials(joint);
        const before = materials.map(material => material.color.getHex());
        api.selectSceneModel(robot);
        const selected = materials.map(material => material.color.getHex());
        materials.forEach(material => api.setCollisionMaterialHighlight(material, true));
        const collision = materials.map(material => material.color.getHex());
        materials.forEach(material => api.setCollisionMaterialHighlight(material, false));
        const restored = materials.map(material => material.color.getHex());
        api.selectSceneModel(null);
        const target = joint.localToWorld(accentBounds.getCenter(new THREE.Vector3()));
        const distance = Math.max(220, Math.max(...accentBounds.getSize(new THREE.Vector3()).toArray()) * 2.4);
        state.camera.position.copy(target).add(new THREE.Vector3(-30, -distance, 35));
        state.controls.target.copy(target);
        state.controls.update();
        state.renderer.render(state.scene, state.camera);
        return { accented, bodyColors, motors, wristRingColors, before, selected, collision, restored, area, maxX, boundaryVertices,
            accentCount: accentGroup.count };
    }, { ...mask, wristBandWidth: wristBandWidths[folder] });
    expect(result.accented).toEqual([mask.mesh === 'P3.stl' ? 'J3' : 'J4']);
    expect(result.motors).toEqual(motorFaces[folder] || {});
    expect(result.bodyColors).toEqual({
        P0: 0xd8d7df, J1: 0xd8d7df, J2: 0xd8d7df, J3: 0xd8d7df,
        J4: 0xd8d7df, J5: 0xd8d7df, J6: 0x303030
    });
    if (wristBandWidths[folder]) expect(result.wristRingColors).toEqual([0x303030, 0xd8d7df]);
    // R4H uses a projected logo; its unused material slot keeps the body color.
    const logo = ROBOT_LOGO_FACES[`${folder}/${mask.mesh || 'P4.stl'}`] ? 0x108ccf : 0xd8d7df;
    expect(result.before).toEqual([0xd8d7df, logo, 0x009cde, ...(motorFaces[folder] ? [0x292c2f] : [])]);
    expect(result.selected).toEqual(result.before);
    expect(result.collision).toEqual(result.before.map(() => 0xef4444));
    expect(result.restored).toEqual(result.before);
    expect(Math.abs(result.area - originalArea) / originalArea).toBeLessThan(1e-6);
    expect(result.maxX).toBe(mask.endX);
    expect(result.boundaryVertices).toBeGreaterThan(2);
    expect(result.accentCount).toBeGreaterThan(0);
    await page.screenshot({ path: test.info().outputPath('r4-joint-accent.png'), clip: { x: 430, y: 230, width: 600, height: 560 } });
    await page.evaluate(() => {
        const { state } = window.__accentTest;
        state.camera.position.y = state.controls.target.y * 2 - state.camera.position.y;
        state.controls.update();
        state.renderer.render(state.scene, state.camera);
    });
    await page.screenshot({ path: test.info().outputPath('r4-joint-accent-opposite.png'), clip: { x: 430, y: 230, width: 600, height: 560 } });
    await page.evaluate(() => {
        const { state, THREE } = window.__accentTest;
        const robot = state.models.find(model => model.userData.tcpFrame);
        const bounds = new THREE.Box3();
        robot.traverse(mesh => { if (mesh.isMesh) bounds.expandByObject(mesh); });
        const target = bounds.getCenter(new THREE.Vector3());
        const size = Math.max(...bounds.getSize(new THREE.Vector3()).toArray());
        state.camera.position.copy(target).add(new THREE.Vector3(size * 0.6, -size * 1.8, size * 0.5));
        state.controls.target.copy(target);
        state.controls.update();
        state.renderer.render(state.scene, state.camera);
    });
    await page.screenshot({ path: test.info().outputPath('r4-body-color.png') });
});
}
