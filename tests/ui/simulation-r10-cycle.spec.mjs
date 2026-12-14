import { test, expect } from '@playwright/test';
import fs from 'node:fs';

const r10 = JSON.parse(fs.readFileSync(new URL('../fixtures/simulation-r10-cycle.json', import.meta.url), 'utf8'));

// The R15H-145 VC used the identical eight files with the project filename
// and ProgramInfo.RobotName changed. D[0..7] were identical at 1 and 9 kg.
const r15 = {
    cog: r10.cog, inertia: r10.inertia, paths: r10.paths,
    loads: [1, 9], seconds: [.962, 1.894, 1.632, 1.340, 1.140, 2.454, 2.334, 1.892],
    files: Object.fromEntries(Object.entries(r10.files).map(([name, text]) => [
        name.replace('R10_140', 'R15H_145'),
        text.replaceAll('IR-R10-140S5-D1NH-INT_01741041', 'IR-R15H-145S5-C1NH-INT_01741446')
    ]))
};
for (const [folder, reference] of [['IR-R10-140', r10], ['IR-R15H-145', r15]]) {
    test(folder + ' OLP matches the SPC25 MovJ and MovL cycles at each measured Tool 1 load', async ({page}, testInfo) => {
        test.setTimeout(360_000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/2_3DSimulation/main.js*', async route => {
            const response = await route.fetch();
            await route.fulfill({response, body: await response.text()
                + '\nwindow.__cycle = {state, buildOlpProjectFromFiles, activateOlpProject, startOlpSession, ensureRobotTcpProfiles, setJointAngle, getRobotRapidMoveOptions};'});
        });
        await page.goto('/2_3DSimulation/index.html');
        await page.waitForFunction(() => window.__cycle?.state.workspaceRecovery.ready);
        await page.locator('#model-select').selectOption('robot:' + folder);
        await page.waitForFunction(() => window.__cycle.state.models.some(m => m.userData.tcpFrame));
        await page.locator('#program-work-origin-robot').click();
        await page.locator('#btn-register-work-origin').click();
        await page.locator('#program-work-origin-robot').click();

        const rows = [];
        for (const mass of reference.loads) {
            const load = {mass, cog: reference.cog, inertia: reference.inertia};
            const result = await page.evaluate(async ({files, load}) => {
                const a = window.__cycle, robot = a.state.models.find(m => m.userData.tcpFrame);
                const project = await a.buildOlpProjectFromFiles(Object.entries(files).map(([path, body]) => ({
                    name: path.split('/').at(-1), relativePath: 'Trial/' + path, text: async () => body
                })));
                a.activateOlpProject(project, {robot, enabled: true, connectBus: false});
                a.ensureRobotTcpProfiles(robot)[1].load = load;
                [0, .028, .057, 0, -90, 0].forEach((v, i) => a.setJointAngle(robot.userData.joints[i], v, false));
                const playback = a.startOlpSession({robot});
                const id = robot.userData.motionInstanceId;
                const runtime = a.state.olp.runtimes.get(id);
                await playback;
                const log = a.state.olp.tactLogs.get(id);
                return {timers: Array.from({length: 8}, (_, i) => runtime.readSymbol('D[' + i + ']')),
                    phase: a.state.olp.executions.get(id)?.phase, override: a.state.programSpeedOverride,
                    load: a.getRobotRapidMoveOptions(robot).toolLoad, cycles: log.cycles, moves: log.moves};
            }, {files: reference.files, load});
            expect(result.phase).toBe('completed');
            expect(result.override).toBe(100);
            expect(result.load).toMatchObject(load);
            expect(result.cycles).toHaveLength(16);
            expect(result.moves).toHaveLength(64);
            for (const [i, vc] of reference.seconds.entries()) {
                // Only pass two starts at the final point of the same four-point path.
                const cycle = result.cycles[2 * i + 1];
                const motion = i < 4 ? 'MOVJ' : 'MOVL';
                const name = reference.paths[i % 4];
                const moves = result.moves.filter(move => move.cycle === cycle.index);
                expect(moves.map(m => m.target)).toEqual([0,1,2,3].map(n => 'P[' + (4 * (i % 4) + n) + ']'));
                for (const move of moves) {
                    expect(move).toMatchObject({motion, speed: 100, zone: '0', failed: false, estimated: false});
                    expect(move.seconds).toBeGreaterThan(0);
                    const ticks = move.seconds * 500;
                    expect(ticks).toBeCloseTo(Math.round(ticks), 8);
                }
                expect(result.timers[i]).toBeCloseTo(cycle.wallSeconds, 6);
                const error = Math.abs(cycle.seconds / vc - 1);
                rows.push({mass, motion, name, vc, seconds: cycle.seconds, timer: result.timers[i], error,
                    moves: moves.map(move => move.seconds)});
                expect(Math.abs(cycle.seconds - vc)).toBeLessThanOrEqual(.002 + 1e-9);
                expect(error, motion + ' ' + name + ' ' + mass + ' kg').toBeLessThan(.05);
            }
        }
        await testInfo.attach(folder + ' cycles', {body: JSON.stringify(rows, null, 2), contentType: 'application/json'});
        expect(errors).toEqual([]);
    });
}
