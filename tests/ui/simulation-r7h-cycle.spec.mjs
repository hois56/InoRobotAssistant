import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const reference = JSON.parse(fs.readFileSync(new URL('../fixtures/simulation-r7h-cycle.json', import.meta.url), 'utf8'));

function projectFiles(path, motion) {
    const points = reference.pointHeader.replace('{time}', path.time)
        + path.poses.map((pose, i) => `P[${i}] = ${pose}${reference.pointSuffix}\r\n`).join('');
    const files = { ...reference.files, 'Data/P.pts': points };
    if (motion === 'MovL') files['main.pro'] = files['main.pro'].replaceAll('Movj ', 'Movl ');
    return files;
}

for (const motion of ['MovJ', 'MovL']) {
    test(`R7H-90 OLP repeats the measured SPC25 ${motion} cycle with each Tool 1 load`, async ({page}, testInfo) => {
        test.setTimeout(240_000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/2_3DSimulation/main.js*', async route => {
            const response = await route.fetch();
            await route.fulfill({response, body: await response.text()
                + '\nwindow.__r7 = {state, buildOlpProjectFromFiles, activateOlpProject, startOlpSession, ensureRobotTcpProfiles, setJointAngle, getRobotRapidMoveOptions};'});
        });
        await page.goto('/2_3DSimulation/index.html');
        await page.waitForFunction(() => window.__r7?.state.workspaceRecovery.ready);
        await page.locator('#model-select').selectOption('robot:IR-R7H-90');
        await page.waitForFunction(() => window.__r7.state.models.some(m => m.userData.tcpFrame));
        await page.locator('#program-work-origin-robot').click();
        await page.locator('#btn-register-work-origin').click();
        await page.locator('#program-work-origin-robot').click();

        const rows = [];
        for (const [name, path] of Object.entries(reference.paths)) {
            for (const [kg, vc] of Object.entries((motion === 'MovL' ? path.linearSeconds : path.seconds) ?? {})) {
                const load = reference.loads[kg];
                await test.step(`${name}, ${kg} kg`, async () => {
                    const result = await page.evaluate(async ({files, load}) => {
                        const a = window.__r7, robot = a.state.models.find(m => m.userData.tcpFrame);
                        const project = await a.buildOlpProjectFromFiles(Object.entries(files).map(([path, body]) => ({
                            name: path.split('/').at(-1), relativePath: 'R7H_90/' + path, text: async () => body
                        })));
                        a.activateOlpProject(project, {robot, enabled: true, connectBus: false});
                        a.ensureRobotTcpProfiles(robot)[1].load = load;
                        [0, .028, .057, 0, -90, 0].forEach((v, i) => a.setJointAngle(robot.userData.joints[i], v, false));
                        const playback = a.startOlpSession({robot});
                        const runtime = a.state.olp.runtimes.get(robot.userData.motionInstanceId);
                        await playback;
                        const id = robot.userData.motionInstanceId;
                        const log = a.state.olp.tactLogs.get(id);
                        return {timer: runtime.readSymbol('D[0]'), phase: a.state.olp.executions.get(id)?.phase, override: a.state.programSpeedOverride,
                            load: a.getRobotRapidMoveOptions(robot).toolLoad, cycles: log.cycles, moves: log.moves};
                    }, {files: projectFiles(path, motion), load});
                    expect(result.phase).toBe('completed');
                    expect(result.override).toBe(100);
                    expect(result.load).toMatchObject(load);
                    expect(result.cycles).toHaveLength(2);
                    // The first pass can start at any pose. The second is always P3 -> P0 -> P1 -> P2 -> P3.
                    const moves = result.moves.filter(move => move.cycle === 2);
                    expect(moves.map(move => move.target)).toEqual(['P[0]', 'P[1]', 'P[2]', 'P[3]']);
                    for (const move of moves) {
                        expect(move).toMatchObject({speed: 100, zone: '0', motion: motion.toUpperCase(), failed: false, estimated: false});
                        expect(move.seconds).toBeGreaterThan(0);
                        const ticks = move.seconds * 500;
                        expect(ticks).toBeCloseTo(Math.round(ticks), 8);
                    }
                    const {seconds, wallSeconds} = result.cycles[1];
                    expect(result.timer).toBeCloseTo(wallSeconds, 6);
                    const error = Math.abs(seconds / vc - 1);
                    rows.push({motion, name, kg, vc, seconds, wallSeconds, timer: result.timer, error, moves: moves.map(m => m.seconds)});
                    // Browser scheduling is diagnostic. The OLP cycle table is independent of rendering load.
                    expect(error, `${name} ${kg} kg: OLP ${seconds}s vs VC ${vc}s`).toBeLessThan(.05);
                });
            }
        }
        await testInfo.attach('R7H-90 ' + motion + ' cycles', {body: JSON.stringify(rows, null, 2), contentType: 'application/json'});
        expect(errors).toEqual([]);
    });
}
