import { test, expect } from '@playwright/test';

test('SCARA program Jump edits, saves and plays a gate path to the taught point', async ({page}, info) => {
    test.setTimeout(90000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: await response.text()
            + '\nwindow.__jump = {state,ensureMotionProgram,captureRobotMotionStep,renderMotionProgramPanel,'
            + 'serializeMotionProject,normalizeMotionProject,serializeMotionProgramFile,restoreMotionProgramFileData,'
            + 'setJointAngle,preflightRobotMotion,createMotionSession,updateMotionSessions};' });
    });
    await page.setViewportSize({width:1500,height:950});
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__jump?.state.workspaceRecovery.ready);
    await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
    await page.waitForFunction(() => window.__jump.state.activeProgramRobot?.userData.tcpFrame);
    await page.locator('[data-panel-toggle="program-panel"]').click();
    await page.evaluate(() => {
        const a = window.__jump, robot = a.state.activeProgramRobot;
        a.pose = values => {
            values.forEach((v,i) => a.setJointAngle(robot.userData.joints[i],v,false));
            robot.updateMatrixWorld(true);
        };
        a.pose([50,20,-130,10]);
        a.ensureMotionProgram(robot).steps = [a.captureRobotMotionStep(robot,{motion:'MOVL',pointIndex:12})];
        a.pose([0,20,-100,0]);
        a.renderMotionProgramPanel();
    });
    const motion = page.locator('[data-program-step-motion]').first();
    await motion.selectOption('JUMP');
    const speed = page.locator('[data-program-step-speed]').first();
    await expect(speed).toHaveValue('100');
    await expect(speed).toHaveAttribute('max','100');
    await speed.click();
    await speed.press('Control+a');
    await speed.pressSequentially('35');
    await speed.press('Tab');
    const settings = {lh:15,mh:-30,rh:25};
    const fields = page.locator('[data-program-jump]');
    expect(await fields.evaluateAll(inputs => inputs.map(input => input.dataset.programJump)))
        .toEqual(Object.keys(settings));
    for (const [key,value] of Object.entries(settings)) {
        const input = page.locator('[data-program-jump="' + key + '"]');
        await input.click();
        await input.press('Control+a');
        await input.pressSequentially(String(value));
        await input.press('Tab');
        await expect(input).toHaveValue(String(value));
    }
    const row = page.locator('.program-step-row.jump');
    await expect(row).toBeInViewport({ratio:0.99});
    await expect(row.locator('[data-program-step-zone]')).toBeDisabled();
    await page.mouse.move(0,0);
    await page.locator('#program-panel').screenshot({path:info.outputPath('jump.png')});
    const result = await page.evaluate(() => {
        const a = window.__jump, r = a.state.activeProgramRobot;
        const file = a.serializeMotionProgramFile();
        const saved = a.normalizeMotionProject(a.serializeMotionProject()).robots[0].steps[0];
        // A previously saved program can still have a non-default peak position.
        file.robots[0].steps[0].jump.pl = 40;
        a.restoreMotionProgramFileData(file);
        const program = a.ensureMotionProgram(r), step = program.steps[0];
        a.preflightRobotMotion(r,[step]);
        const session = a.createMotionSession(r,[step],1000,{liveEdit:false});
        const id = r.userData.motionInstanceId;
        a.state.motionSessions.set(id,session);
        program.status = 'running';
        const samples = [];
        for(let t=1000;t<9000 && a.state.motionSessions.has(id);t+=3) {
            a.updateMotionSessions(t);
            samples.push(r.userData.joints.map(j => j.angle));
        }
        const row = document.querySelector('.program-step-row.jump');
        const top = samples.reduce((a,b) => a[2] > b[2] ? a : b);
        const restored = a.serializeMotionProgramFile().robots[0].steps[0];
        return {saved,restored,top,first:samples.find(p=>p[2]>-95),last:samples.findLast(p=>p[2]>-120),
            end:samples.at(-1),overflow:row.scrollWidth-row.clientWidth};
    });
    for (const step of [result.saved,result.restored]) {
        expect(step).toMatchObject({motion:'JUMP',pointIndex:12,speed:35,jump:settings});
    }
    expect(result.saved.jump.pl).toBe(50);
    expect(result.restored.jump.pl).toBe(40);
    await expect(page.locator('[data-program-jump="pl"]')).toHaveCount(0);
    expect(result.overflow).toBeLessThanOrEqual(1);
    expect(result.top[2]).toBeCloseTo(-30,0);
    expect(result.top[0]).toBeCloseTo(20,-1);
    expect(result.first[0]).toBeCloseTo(0,4);
    expect(result.last[0]).toBeCloseTo(50,4);
    expect(result.end).toEqual([50,20,-130,10]);
    await motion.selectOption('MOVJ');
    await expect(page.locator('[data-program-jump]')).toHaveCount(0);
    expect(errors).toEqual([]);
});
