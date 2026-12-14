import { test, expect } from '@playwright/test';

test('실제 로봇 설치면 접촉은 허용하고 베이스 침범은 화면과 경로 검사에 반영한다', async ({ page }) => {
    test.setTimeout(60000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}
window.__mountContact = { THREE, state, getArticulatedRobots, checkSceneCollisions,
    markSceneCollisionDirty, ensureWorkspaceModelId, ensureModelTreeId, createAutoPathCollisionEvaluator };` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__mountContact);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__mountContact.getArticulatedRobots().length === 1);
    const result = await page.evaluate(() => {
        const a = window.__mountContact, T = a.THREE;
        const robot = a.getArticulatedRobots()[0];
        let base;
        robot.traverse(mesh => { if (mesh.userData.collisionRole === 'robot-mounted-base') base = mesh; });
        robot.updateMatrixWorld(true);
        const bounds = base.geometry.boundingBox;
        const size = bounds.getSize(new T.Vector3()), center = bounds.getCenter(new T.Vector3());
        const mount = base.userData.collisionMountPlane;
        const floor = new T.Group();
        floor.userData = { modelName: '장착면 검사 베이스', placement: 'scene', primitiveShape: true, collisionEnabled: true };
        base.matrixWorld.decompose(floor.position, floor.quaternion, floor.scale);
        const slab = new T.Mesh(new T.BoxGeometry(size.x + 20, size.y + 20, 10), new T.MeshStandardMaterial());
        slab.position.set(center.x, center.y, mount.z - mount.inwardSign * 5);
        floor.add(slab);
        a.ensureWorkspaceModelId(floor);
        a.ensureModelTreeId(floor);
        a.state.scene.add(floor);
        a.state.models.push(floor);
        a.state.collision.enabled = true;
        const angles = robot.userData.joints.map(joint => joint.angle);
        const scan = () => {
            a.markSceneCollisionDirty();
            const hits = a.checkSceneCollisions({ force: true });
            return { hits: hits.length, baseHits: hits.filter(hit => hit.meshA === base || hit.meshB === base).length,
                safe: a.createAutoPathCollisionEvaluator(robot, angles).isSafe(angles) };
        };
        const touching = scan();
        slab.position.z += mount.inwardSign;
        const fitted = scan();
        slab.position.z += mount.inwardSign * 2;
        const penetrating = scan();
        slab.position.z -= mount.inwardSign * 3;
        const restored = scan();
        return { baseEnabled: base.userData.collisionDisabled !== true, touching, fitted, penetrating, restored };
    });
    expect(result.baseEnabled).toBe(true);
    expect(result.touching).toEqual({ hits: 0, baseHits: 0, safe: true });
    expect(result.fitted).toEqual(result.touching);
    expect(result.penetrating.baseHits).toBeGreaterThan(0);
    expect(result.penetrating.safe).toBe(false);
    expect(result.restored).toEqual({ hits: 0, baseHits: 0, safe: true });
    expect(errors).toEqual([]);
});

async function loadRobot(page, model) {
    test.setTimeout(180000);
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: `${await response.text()}
window.__mount = { state, THREE, checkSceneCollisions, MeshCollisionSystem,
    applyPlanningJointAngles, createAutoPathCollisionEvaluator, markSceneCollisionDirty };` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.locator('#model-select').selectOption('robot:' + model);
    await page.waitForFunction(() => window.__mount.state.models.some(m => m.userData.tcpFrame));
}

test('다관절 툴의 작은 설치 오차만 허용하고 손목 관통을 감지한다', async ({ page }) => {
    await loadRobot(page, 'IR-R10H-120');
    await page.locator('#btn-test-model').click();
    await page.locator('[data-test-quantity="single-vac"]').fill('1');
    await page.locator('#btn-confirm-test-model').click();
    await expect(page.locator('#btn-test-model')).toBeEnabled({ timeout: 60000 });
    const result = await page.evaluate(() => {
        const { state, checkSceneCollisions } = window.__mount;
        const tool = state.models.find(m => m.userData.testModelAssetId === 'single-vac');
        state.collision.enabled = true;
        return [0, -1.5, -10, -1].map(z => {
            tool.position.z = z;
            return checkSceneCollisions({ force: true }).map(h => [h.meshA.name, h.meshB.name, h.kind]);
        });
    });
    expect(result[0]).toEqual([]);
    expect(result[1]).toEqual([]);
    expect(result[2].length).toBeGreaterThan(0);
    expect(result[3]).toEqual([]);
    await expect(page.locator('#collision-status')).toBeHidden();
});

test('S7-50의 J3 스크류와 하단 스토퍼는 장착부 접촉만 허용하고 관통은 감지한다', async ({ page }) => {
    await loadRobot(page, 'IR-S7-50Z20');
    await page.locator('#btn-test-model').click();
    await page.locator('[data-test-quantity="single-vac"]').fill('1');
    await page.locator('#btn-confirm-test-model').click();
    await expect(page.locator('#btn-test-model')).toBeEnabled({ timeout: 60000 });
    const result = await page.evaluate(() => {
        const { state, checkSceneCollisions, applyPlanningJointAngles,
            createAutoPathCollisionEvaluator, markSceneCollisionDirty } = window.__mount;
        const robot = state.models.find(m => m.userData.tcpFrame);
        const adapter = state.models.find(m => m.userData.testModelAssetId === 'scara-adapter');
        const poses = [[0, 0, 0, 0], [11, 35, -150, 73], [-35, 12, -200, -150], [10, -74, -45, 179]];
        state.collision.enabled = true;
        const scan = (z, angles) => {
            // The adapter's locating boss projects 11 mm above its origin.
            adapter.position.z = z - 11;
            applyPlanningJointAngles(robot, angles);
            const hits = checkSceneCollisions({ force: true });
            return {
                pairs: hits.map(h => [h.meshA.name, h.meshB.name, h.kind]),
                safe: createAutoPathCollisionEvaluator(robot, angles).isSafe(angles),
                highlighted: state.collision.highlightedMaterials.size
            };
        };
        const seated = poses.map((pose, index) => scan([28, 30, 31.5, 30][index], pose));
        const deep = scan(35, poses[1]);
        const restored = scan(30, poses[1]);
        // Exercise the incremental check used during motion, including the
        // full J3 stroke and a full turn about the screw in both directions.
        const intermittent = [];
        for (let step = 0; step <= 40; step++) {
            const t = step / 40;
            const angles = [18 * Math.sin(2 * Math.PI * t), -45 * Math.sin(Math.PI * t),
                -200 * Math.sin(Math.PI * t), 360 * Math.sin(2 * Math.PI * t)];
            applyPlanningJointAngles(robot, angles);
            markSceneCollisionDirty(robot);
            state.collision.lastCheckAt = 0;
            const hits = checkSceneCollisions();
            if (hits.length || state.collision.highlightedMaterials.size || state.collision.lastCheckSkipped) {
                intermittent.push({ step, angles, count: hits.length });
            }
        }
        return { seated, deep, restored, intermittent };
    });
    expect(result.intermittent).toEqual([]);
    for (const scan of [...result.seated, result.restored]) {
        expect(scan).toEqual({ pairs: [], safe: true, highlighted: 0 });
    }
    expect(result.deep.pairs.length).toBeGreaterThan(0);
    expect(result.deep.highlighted).toBeGreaterThan(0);
    expect(result.deep.safe).toBe(false);
    await expect(page.locator('#collision-status')).toBeHidden();
    await page.screenshot({ path: test.info().outputPath('s7-stopper.png') });
});

test('SCARA 어댑터 조립 후에도 같은 위치의 장애물은 축과 툴 모두에서 감지한다', async ({ page }) => {
    await loadRobot(page, 'IR-S7-70Z20');
    await page.locator('#btn-test-model').click();
    await page.locator('#btn-educational-test-model').click();
    await expect(page.locator('#btn-test-model')).toBeEnabled({ timeout: 150000 });
    const result = await page.evaluate(() => {
        const { state, THREE, checkSceneCollisions, MeshCollisionSystem } = window.__mount;
        const robot = state.models.find(m => m.userData.tcpFrame);
        const adapter = state.models.find(m => m.userData.testModelAssetId === 'scara-adapter');
        const vacuum = state.models.find(m => m.userData.testModelAssetId === 'single-vac');
        state.collision.enabled = true;
        const hits = checkSceneCollisions({ force: true });
        const frame = robot.userData.flangeFrame;
        const obstacle = new THREE.Group();
        obstacle.userData.placement = 'scene';
        obstacle.add(new THREE.Mesh(new THREE.BoxGeometry(100, 100, 6)));
        obstacle.position.copy(frame.localToWorld(new THREE.Vector3(0, 0, 6)));
        obstacle.quaternion.copy(frame.getWorldQuaternion(new THREE.Quaternion()));
        const system = new MeshCollisionSystem();
        return {
            hits: hits.map(h => [h.objectA.userData.modelName, h.objectB.userData.modelName, h.kind, h.meshA.name, h.meshB.name]),
            reversed: system.checkAll([vacuum, adapter, robot]).length,
            toolHit: system.checkAll([adapter, obstacle]).length,
            shaftHit: system.checkAll([obstacle, robot]).length
        };
    });
    expect(result.hits).toEqual([]);
    expect(result.reversed).toBe(0);
    expect(result.toolHit).toBeGreaterThan(0);
    expect(result.shaftHit).toBeGreaterThan(0);
    await expect(page.locator('#collision-status')).toBeHidden();
});
