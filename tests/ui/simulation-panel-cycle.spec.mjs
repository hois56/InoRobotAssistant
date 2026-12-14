import { test, expect } from '@playwright/test';

test('R35 panel preserves the OLP scan clock across frames, edits and stop boundaries', async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({response, body: await response.text()
            + '\nwindow.__panel = {state, ensureMotionProgram, captureRobotMotionStep, setJointAngle,'
            + 'createMotionSession, updateMotionSessions, setMotionSessionPaused, startRobotMotionPlans};'});
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__panel?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-R35-185');
    await page.waitForFunction(() => window.__panel.state.models.some(m => m.userData.tcpFrame));
    const result = await page.evaluate(() => {
        const a = window.__panel, robot = a.state.models.find(m => m.userData.tcpFrame);
        const program = a.ensureMotionProgram(robot), id = robot.userData.motionInstanceId;
        const set = angle => {
            robot.userData.joints.forEach((joint,i) => a.setJointAngle(joint, i === 0 ? angle : 0, false));
            robot.updateMatrixWorld(true);
        };
        const point = (angle, pointIndex) => {
            set(angle);
            return a.captureRobotMotionStep(robot, {motion:'MOVJ', speed:100, pointIndex});
        };
        const first = point(10, 0), second = point(20, 1);
        const start = a.captureRobotMotionStep(robot, {motion:'TIME_START'});
        const end = a.captureRobotMotionStep(robot, {motion:'TIME_OUT'});
        const delay = a.captureRobotMotionStep(robot, {motion:'DELAY', delaySeconds:.125});
        function run(steps, override, interval, edit = false, pause = false) {
            set(0);
            a.state.programSpeedOverride = override;
            program.steps = [start, ...steps, end];
            program.status = 'running';
            program.lastCycleTimeSeconds = null;
            const session = a.createMotionSession(robot, program.steps, 1000);
            a.state.motionSessions.set(id, session);
            a.updateMotionSessions(1000);
            const overlap = session.segment.overlap;
            if (edit) program.steps.splice(2, 1);
            if (pause) {
                a.updateMotionSessions(1100);
                a.setMotionSessionPaused(session, true, 1100);
                a.setMotionSessionPaused(session, false, 1600);
            }
            for (let t = pause ? 1600 : 1000; t < 6000 && a.state.motionSessions.has(id); t += interval) {
                a.updateMotionSessions(t);
            }
            return {overlap, time:program.lastCycleTimeSeconds, angle:robot.userData.joints[0].angle};
        }
        const single = run([first], 100, 17);
        const edited = run([first, second], 100, 33, true);
        const series = run([first, second], 100, 13);
        const slow = run([first, second], 50, 47, false, true);
        const stopped = run([first, delay, second], 100, 23);
        set(0);
        a.state.programSpeedOverride = 100;
        program.steps = [start, first, second, end];
        program.lastCycleTimeSeconds = null;
        a.startRobotMotionPlans([{robot, steps:program.steps}]);
        return {single, edited, series, slow, stopped};
    });
    expect(result.single.time).toBeCloseTo(.518, 8);
    expect(result.edited.overlap).toBeGreaterThan(0);
    expect(result.edited.angle).toBeCloseTo(10, 7);
    expect(result.edited.time).toBe(result.single.time);
    expect(result.series.angle).toBeCloseTo(20, 7);
    expect(result.series.time).toBeLessThan(2 * result.single.time);
    expect(result.slow.time).toBeCloseTo(2 * result.series.time, 8);
    expect(result.stopped.time).toBeCloseTo(2 * result.single.time + .125, 8);
    expect(result.stopped.overlap).toBe(0);
    await expect.poll(() => page.evaluate(() => {
        const a = window.__panel, robot = a.state.models.find(m => m.userData.tcpFrame);
        return a.ensureMotionProgram(robot).lastCycleTimeSeconds;
    }), {timeout:10000}).toBe(result.series.time);
    expect(errors).toEqual([]);
});
