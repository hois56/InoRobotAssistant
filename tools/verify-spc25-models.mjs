// Start tools/static-server.mjs, then run this script with optional catalog folders.
// Compare the program panel with OLP in an isolated headless browser. No VC is required.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RAPID_MODEL_CATALOG, RAPID_MODEL_VARIANTS } from '../2_3DSimulation/rapid-model-data.mjs';

const output = process.env.SPC25_RESULTS || 'tmp/test-results/spc25-models';
const base = process.env.SPC25_URL || 'http://127.0.0.1:4187';
const fixture = JSON.parse(fs.readFileSync(new URL('../tests/fixtures/simulation-r10-cycle.json', import.meta.url)));
const zone = process.env.SPC25_ZONE || '0';
const percent = Number(process.env.SPC25_SPEED ?? 100);
assert.ok(['0', 'CP'].includes(zone) && percent >= 1 && percent <= 100);
const selected = process.argv.slice(2);
const folders = selected.length ? selected : Object.keys(RAPID_MODEL_CATALOG);
fs.mkdirSync(output, {recursive: true});
const browser = await chromium.launch({channel: process.env.SPC25_CHANNEL || 'msedge'});
try {
    for (const folder of folders) {
        const catalog = RAPID_MODEL_CATALOG[folder];
        assert.ok(catalog, folder);
        const source = catalog.defaultVariantId ?? catalog.variantIds[0];
        const variant = RAPID_MODEL_VARIANTS[source];
        const page = await browser.newPage({viewport: {width: 1570, height: 940}});
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/2_3DSimulation/main.js*', async route => {
            const response = await route.fetch();
            const body = (await response.text()).replace('return profile ? { ...move, profile } : null;',
                'if (runtime) window.__probe.plans.push({id:model.modelName, kind:profile?.kind, mode:policy.joint}); $&');
            await route.fulfill({response, body: body + '\nwindow.__probe={state,buildOlpProjectFromFiles,activateOlpProject,startOlpSession,'
                + 'ensureMotionProgram,captureRobotMotionStep,createMotionSession,updateMotionSessions,'
                + 'setJointAngle,ensureRobotTcpProfiles,getCurrentTcpPoseBase,getTcpRotationDegrees,calculatePointArmParameters,plans:[]};'});
        });
        await page.goto(base + '/2_3DSimulation/index.html');
        await page.waitForFunction(() => window.__probe?.state.workspaceRecovery.ready);
        await page.locator('#model-select').selectOption('robot:' + folder);
        await page.waitForFunction(() => window.__probe.state.models.some(m => m.userData.tcpFrame));
        await page.locator('#program-work-origin-robot').click();
        await page.locator('#btn-register-work-origin').click();
        await page.locator('#program-work-origin-robot').click();
        const result = await page.evaluate(async ({source, files, zone, percent}) => {
            const a = window.__probe, robot = a.state.models.find(m => m.userData.tcpFrame);
            const joints = robot.userData.joints;
            const poses = joints.length === 4
                ? [[-40,85,-45,-45],[-36,85,-45,-49],[-22,73,-75,-51],[-41,89,-65,-48]]
                : [[1,0,0,0,-90,0],[4,0,0,0,-90,0],[14,3,-3,0,-90,0],[-4,-2,2,0,-90,0]];
            const set = values => {
                values.forEach((v,i) => a.setJointAngle(joints[i], v, false));
                robot.updateMatrixWorld(true);
            };
            // Compute reachable targets from each model's own forward kinematics.
            const points = poses.map((angles, i) => {
                set(angles);
                const pose = a.getCurrentTcpPoseBase(robot), rotation = a.getTcpRotationDegrees(robot, pose);
                const xyz = [...pose.position.toArray(), rotation.rz, rotation.ry, rotation.rx];
                const arm = a.calculatePointArmParameters(robot, angles);
                return 'P[' + i + '] = ' + xyz.map(n => n.toFixed(7)).join(', ') + '; ' + arm.join(', ') + ';0,0,0,0,0,0;';
            });
            const header = files['main.pro'].split('Start;')[0];
            const blocks = ['MovJ','MovL'].map((cmd, i) => ['    TimeStart(0);',
                ...poses.map((_, k) => '    ' + cmd + ' P[' + k + '],V[' + percent + '],Z[' + zone + '],Tool[1],Wobj[0];'),
                '    TimeOut(0,D[' + i + ']);'].join('\r\n'));
            files['main.pro'] = [header + 'Start;', ...blocks, 'End;', ''].join('\r\n');
            files['Data/P.pts'] = header + points.join('\r\n') + '\r\n';
            const project = await a.buildOlpProjectFromFiles(Object.entries(files).map(([p, text]) => ({
                name: p.split('/').at(-1), relativePath: 'Trial/' + p,
                text: async () => text.replaceAll('IR-R10-140S5-D1NH-INT_01741041', source)
            })));
            a.activateOlpProject(project, {robot, enabled: true, connectBus: false});
            a.ensureRobotTcpProfiles(robot)[1].load = {mass: 1, cog: [0,0,30], inertia: [.01,.01,.01]};
            set(poses.at(-1));
            const running = a.startOlpSession({robot});
            const id = robot.userData.motionInstanceId, runtime = a.state.olp.runtimes.get(id);
            await running;
            const log = a.state.olp.tactLogs.get(id), execution = a.state.olp.executions.get(id);
            // Feed the panel the same taught positions, TCP, load and absolute
            // line speed. Deliberately cross scan boundaries between frames.
            const end = joints.map(j => j.angle);
            const program = a.ensureMotionProgram(robot);
            const panel = ['MOVJ','MOVL'].map(motion => {
                const speed = motion === 'MOVJ' ? percent : robot.userData.manifest.cartesianMotion.maxSpeed * percent / 100;
                const steps = poses.map((pose, pointIndex) => {
                    set(pose);
                    return a.captureRobotMotionStep(robot, {motion, speed, pointIndex, zone});
                });
                program.steps = [a.captureRobotMotionStep(robot, {motion:'TIME_START'}), ...steps,
                    a.captureRobotMotionStep(robot, {motion:'TIME_OUT'})];
                const session = a.createMotionSession(robot, program.steps, 1000, {liveEdit:false});
                program.status = 'running';
                program.lastCycleTimeSeconds = null;
                a.state.motionSessions.set(id, session);
                for (let t = 1000; t < 61000 && a.state.motionSessions.has(id); t += 17) a.updateMotionSessions(t);
                return {motion, seconds:program.lastCycleTimeSeconds, status:program.status, end:joints.map(j => j.angle)};
            });
            return {panel, phase: execution?.phase, error: execution?.error, points, plans: a.plans,
                source: runtime?.adapter.motionSource, header:project.programs[0]?.text?.slice(0,180), folder:robot.userData.motionModelFolder, cycles: log?.cycles, moves: log?.moves,
                end, target: poses.at(-1), timers: [0,1].map(i => runtime?.readSymbol('D['+i+']'))};
        }, {source, files: fixture.files, zone, percent});
        fs.writeFileSync(path.join(output, folder + '.json'), JSON.stringify({folder,zone,percent,errors,...result}, null, 2));
        assert.deepEqual(errors, []);
        assert.equal(result.phase, 'completed', folder + ': ' + result.error);
        assert.equal(result.source, source);
        assert.equal(result.moves.length, 8);
        assert.equal(result.cycles.length, 2);
        const mode = variant.robotType === 'scara' ? 'native' : variant.optimizationConfigKeyRaw ? 'adaptive' : 'playback';
        assert.equal(result.plans.length, 8, folder + ' planned strokes');
        result.moves.forEach((move, i) => {
            assert.equal(move.motion, i < 4 ? 'MOVJ' : 'MOVL');
            assert.equal(move.target, 'P[' + (i % 4) + ']');
            assert.ok(!move.failed && !move.estimated && Number.isFinite(move.seconds) && move.seconds > 0);
            assert.deepEqual(result.plans[i], {id: source, kind: i < 4 ? 'joint' : 'linear', mode});
        });
        if (zone === 'CP') {
            for (const index of [0, 4]) {
                assert.ok(result.moves.slice(index, index+3).some(m => m.blended), 'No CP transition for ' + result.moves[index].motion);
                assert.equal(result.moves[index+3].blended, false);
            }
        }
        result.cycles.forEach((cycle,i) => {
            assert.ok(cycle.seconds > 0 && Math.abs(cycle.wallSeconds - result.timers[i]) < 1e-6);
            const panel = result.panel[i];
            assert.equal(panel.status, 'completed');
            panel.end.forEach((angle, k) => assert.ok(Math.abs(angle - result.target[k]) < .05));
            assert.ok(panel.seconds > 0 && Math.abs(panel.seconds - cycle.seconds) < 1e-6,
                folder + ' ' + panel.motion + ' panel ' + panel.seconds + ' vs OLP ' + cycle.seconds);
        });
        result.end.forEach((angle,i) => assert.ok(Math.abs(angle - result.target[i]) < .05, folder + ' axis ' + (i+1)));
        console.log('PASS', folder, mode, zone, percent, ...result.cycles.map(c => c.seconds.toFixed(4)));
        await page.close();
    }
} finally {
    await browser.close();
}

