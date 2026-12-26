// Run with the project static server running, as for generate-test-model-previews.mjs.
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const models = new URL('../2_3DSimulation/models/', import.meta.url);
const catalog = JSON.parse(await readFile(new URL('models.json', models), 'utf8'));
const folders = process.argv.slice(2);
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text() +
            '\nwindow.preview = { THREE, loadArticulatedRobot, disposeObjectResources };' });
    });
    await page.goto(`http://127.0.0.1:${process.env.TEST_SERVER_PORT || 4173}/2_3DSimulation/`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.preview);
    await mkdir(new URL('previews/', models), { recursive: true });
    for (const model of catalog) {
        if (model.type !== 'articulated-stl' || (folders.length && !folders.includes(model.folder))) continue;
        const image = await page.evaluate(async model => {
            const { THREE, loadArticulatedRobot, disposeObjectResources } = window.preview;
            const robot = await loadArticulatedRobot(model);
            robot.userData.toolAxesAtTcp.visible = false;
            const scene = new THREE.Scene();
            scene.add(robot, new THREE.HemisphereLight(0xeaf3ff, 0x8994af, 1.45));
            const key = new THREE.DirectionalLight(0xfffdfa, 2.1);
            key.position.set(3, 4, 6);
            const rim = new THREE.DirectionalLight(0xd8eaff, 1.3);
            rim.position.set(-2, -3, 2);
            scene.add(key, rim);
            const camera = new THREE.OrthographicCamera(-1.35, 1.35, 1, -1, 1, 30000);
            camera.up.set(0, 0, 1);
            // Match the large six-axis cards. Only framing varies with model size.
            camera.position.set(-5400, 10000, 2700);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld();
            robot.updateMatrixWorld(true);
            const bounds = new THREE.Box3();
            robot.traverseVisible(mesh => {
                if (!mesh.isMesh) return;
                const matrix = new THREE.Matrix4().multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
                const position = mesh.geometry.getAttribute('position');
                const point = new THREE.Vector3();
                for (let i = 0; i < position.count; i++) {
                    bounds.expandByPoint(point.fromBufferAttribute(position, i).applyMatrix4(matrix));
                }
            });
            const center = bounds.getCenter(new THREE.Vector3());
            camera.translateX(center.x);
            camera.translateY(center.y);
            const size = bounds.getSize(new THREE.Vector3());
            camera.zoom = 0.96 * Math.min(2.7 / size.x, 2 / size.y);
            camera.updateProjectionMatrix();
            const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
            renderer.setSize(432, 320);
            renderer.render(scene, camera);
            const data = renderer.domElement.toDataURL('image/webp', 0.92);
            disposeObjectResources(robot);
            renderer.dispose();
            renderer.forceContextLoss();
            return data.split(',')[1];
        }, model);
        await writeFile(new URL(`previews/${model.folder}.webp`, models), Buffer.from(image, 'base64'));
        console.log(model.folder);
    }
} finally {
    await browser.close();
}
