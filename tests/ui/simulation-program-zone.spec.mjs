import { test, expect } from '@playwright/test';

test('Program rows select Z[0] or Z[CP], preserve the choice and validate speeds', async ({ page }, info) => {
    test.setTimeout(90000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text()
            + '\nwindow.__zone = {state,ensureMotionProgram,captureRobotMotionStep,renderMotionProgramPanel,'
            + 'serializeMotionProject,normalizeMotionProject,serializeMotionProgramFile,normalizeMotionProgramFile,'
            + 'restoreMotionProgramFileData,setJointAngle,createMotionSession,updateMotionSessions};' });
    });
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__zone?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-R35-185');
    await page.waitForFunction(() => window.__zone.state.activeProgramRobot?.userData.tcpFrame);
    await page.locator('[data-panel-toggle="program-panel"]').click();
    await page.evaluate(() => {
        const a = window.__zone, robot = a.state.activeProgramRobot;
        a.ensureMotionProgram(robot).steps = ['MOVJ','MOVJ','MOVL','DELAY'].map((motion,i) => {
            a.setJointAngle(robot.userData.joints[0], 10*(i+1), false);
            robot.updateMatrixWorld(true);
            return a.captureRobotMotionStep(robot, {motion, pointIndex:i});
        });
        a.renderMotionProgramPanel();
    });
    const zones = page.locator('[data-program-step-zone]');
    const speeds = page.locator('[data-program-step-speed]');
    await expect(zones).toHaveCount(3);
    await expect(zones.first().locator('option')).toHaveCount(2);
    await expect(zones.first()).toHaveValue('0');
    await zones.first().selectOption('CP');
    await zones.nth(2).selectOption('CP');
    await expect(zones.nth(1)).toHaveValue('0');
    await expect(zones.first()).toHaveAttribute('title', /Z\[0\].*Z\[CP\]/);
    await speeds.nth(1).fill('120');
    await speeds.nth(1).press('Tab');
    await expect(speeds.nth(1)).toHaveValue('100');
    await speeds.nth(2).fill('2300');
    await speeds.nth(2).press('Tab');
    await expect(speeds.nth(2)).toHaveValue('2000');
    await page.locator('#program-panel').screenshot({path:info.outputPath('zone.png')});
    const result = await page.evaluate(() => {
        const a = window.__zone, robot = a.state.activeProgramRobot;
        const file = a.serializeMotionProgramFile();
        const list = source => source.robots[0].steps.slice(0,3).map(step => step.zone);
        const saved = list(a.normalizeMotionProject(a.serializeMotionProject()));
        const legacy = structuredClone(file);
        legacy.robots[0].steps.forEach(step => delete step.zone);
        const original = list(a.normalizeMotionProgramFile(legacy));
        const invalid = [[0,'speed',0],[1,'speed',101],[2,'speed',2001],[0,'zone','1']].map(([i,k,value]) => {
            const bad = structuredClone(file);
            bad.robots[0].steps[i][k] = value;
            try { a.restoreMotionProgramFileData(bad); return false; } catch { return true; }
        });
        a.restoreMotionProgramFileData(file);
        const program = a.ensureMotionProgram(robot);
        function duration(zone, moves = program.steps.slice(0,2)) {
            a.setJointAngle(robot.userData.joints[0], 0, false);
            robot.updateMatrixWorld(true);
            const steps = [a.captureRobotMotionStep(robot,{motion:'TIME_START'}),
                {...moves[0],zone},moves[1],a.captureRobotMotionStep(robot,{motion:'TIME_OUT'})];
            const session = a.createMotionSession(robot, steps, 1000, {liveEdit:false});
            const id = robot.userData.motionInstanceId;
            program.status='running';
            program.lastCycleTimeSeconds=null;
            a.state.motionSessions.set(id, session);
            for(let t=1000;t<7000 && a.state.motionSessions.has(id); t+=19) a.updateMotionSessions(t);
            return program.lastCycleTimeSeconds;
        }
        const row = document.querySelector('[data-program-step-id]');
        const restored = list(a.serializeMotionProgramFile());
        const overflow = row.scrollWidth - row.clientWidth;
        const long = [80,160].map((angle,pointIndex) => {
            a.setJointAngle(robot.userData.joints[0],angle,false);
            robot.updateMatrixWorld(true);
            return a.captureRobotMotionStep(robot,{motion:'MOVJ',speed:25,pointIndex,zone:'0'});
        });
        return {saved, original, invalid, restored, overflow, stop:duration('0'), cp:duration('CP'),
            longStop:duration('0',long), longCp:duration('CP',long), end:robot.userData.joints[0].angle};
    });
    expect(result.restored).toEqual(['CP','0','CP']);
    expect(result.saved).toEqual(result.restored);
    expect(result.original).toEqual(['0','0','0']);
    expect(result.invalid).toEqual([true,true,true,true]);
    expect(result.overflow).toBeLessThanOrEqual(1);
    expect(result.cp).toBeGreaterThan(0);
    expect(result.cp).toBeLessThan(result.stop);
    // SPC25 JerkTimeMix gives 149.999996 ms, TransTimeCalc gives 1600 ms
    // with both profiles extended from 2321.428568 to 2760.714284 ms.
    expect(result.longStop).toBeCloseTo((2172 + 2324) / 1000, 6);
    expect(result.longCp).toBeCloseTo((1162 + 2764) / 1000, 6);
    expect(result.end).toBeCloseTo(160, 6);
    expect(errors).toEqual([]);
});
