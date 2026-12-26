import { test, expect } from '@playwright/test';

for (const payload of [130, 180]) {
  test(`PL${payload}: parallel links stay pinned and the flange stays vertical during jog`, async ({ page }) => {
    test.setTimeout(90000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() +
        '\nwindow.plTest = { THREE, state, getJogTargetRobot, getCurrentTcpPoseBase, setJointAngle, solveRobotIK, toggleRobotWorkspace, resetArticulatedJoints, validateMovjTarget, captureCurrentTcpTarget, jogTcpInBase };' });
    });
    await page.goto('/2_3DSimulation/');
    await page.locator('#btn-model-picker').click();
    await page.locator('#robot-picker-dialog input').fill(`IR-PL${payload}-320S-INT`);
    await page.locator('.robot-picker-card:visible').click();
    await page.waitForFunction(() => window.plTest.getJogTargetRobot()?.userData.tcpFrame);
    await page.locator('#btn-jog-joint-mode').click();
    const rows = page.locator('#jog-controls .jog-row');
    const j2 = rows.nth(1), j3 = rows.nth(2);
    const edit = async (row, value) => {
      const input = row.locator('input[type=number]');
      await input.evaluate((el, angle) => {
        el.focus();
        el.value = String(angle);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        el.blur();
      }, value);
    };
    const angles = () => page.evaluate(() => window.plTest.getJogTargetRobot().userData.joints
      .slice(1, 3).map(j => Number(j.angle.toFixed(3))));
    await edit(j2, 22.8);
    await edit(j3, -110);
    expect(await angles()).toEqual([22.8, -47.2]);
    await expect(j3.locator('input[type=range]')).toHaveAttribute('min', '-47.2');
    await expect(j3.locator('input[type=number]')).toHaveValue('-47.2');
    await expect(j3.locator('.jog-row-heading span')).toHaveText('-47.2° / 20°');
    await edit(j3, -28.877);
    await edit(j2, 45);
    expect(await angles()).toEqual([41.123, -28.877]);
    await expect(j2.locator('input[type=range]')).toHaveAttribute('max', '41.123');
    await expect(j2.locator('input[type=range]')).toHaveValue('41.123', { timeout: 1000 });
    await edit(j2, -70);
    await j3.locator('input[type=range]').press('End');
    expect(await angles()).toEqual([-70, 0]);
    await edit(j3, -110);
    expect(await angles()).toEqual([-70, -110]);
    await expect(j2.locator('input[type=number]')).toHaveAttribute('max', '-40');
    await page.evaluate(() => window.plTest.resetArticulatedJoints(window.plTest.getJogTargetRobot()));
    expect(await angles()).toEqual([0, 0]);
    await edit(j2, -30);
    await edit(j3, -100);
    expect(await angles()).toEqual([-30, -100]);
    await page.locator('#btn-jog-base-mode').click();
    const tcp = () => page.evaluate(() => {
      const a = window.plTest;
      return a.getCurrentTcpPoseBase(a.getJogTargetRobot()).position.toArray();
    });
    const start = await tcp();
    const moveStep = page.locator('#base-move-step');
    await moveStep.focus();
    await moveStep.fill('1');
    await expect(moveStep).toHaveValue('1');
    await page.locator('[data-base-jog="move"][data-axis="z"][data-direction="1"]').click();
    const raised = await tcp();
    expect(raised[0]).toBeCloseTo(start[0], 5);
    expect(raised[1]).toBeCloseTo(start[1], 5);
    expect(raised[2]).toBeCloseTo(start[2] + 1, 4);
    const sweep = await page.evaluate(() => {
      const a = window.plTest, robot = a.getJogTargetRobot();
      const step = document.querySelector('#base-move-step');
      const move = (mm, axis = 'z') => {
        step.value = String(Math.abs(mm));
        return a.jogTcpInBase(robot, 'move', axis, Math.sign(mm));
      };
      const pose = () => a.getCurrentTcpPoseBase(robot).position.toArray();
      if (!move(89) || !move(100)) throw Error('Vertical continuation stopped early');
      const top = pose();
      const folded = robot.userData.joints.map(j => j.angle);
      const inward = move(-10, 'x');
      const afterFailure = pose();
      if (!move(-100) || !move(-90)) throw Error('Vertical return blocked');
      const back = pose();
      const backAngles = robot.userData.joints.map(j => j.angle);
      const restore = () => {
        folded.forEach((angle, i) => a.setJointAngle(robot.userData.joints[i], angle, false));
        a.captureCurrentTcpTarget(robot);
      };
      const snapshot = ok => {
        const [j1, j2, j3, j4] = robot.userData.joints.map(j => j.angle);
        return { ok, xyz: pose(), fold: j2 - j3, yaw: j1 + j4 };
      };
      restore();
      document.querySelector('#base-rotate-step').value = '5';
      const turns = [1, -1].map(dir => snapshot(a.jogTcpInBase(robot, 'rotate', 'z', dir)));
      const sides = [1, -1].map(dir => {
        restore();
        return snapshot(move(dir, 'y'));
      });
      restore();
      const first = snapshot(move(1, 'x'));
      const reverse = snapshot(move(-1, 'x'));
      const last = snapshot(move(40, 'x'));
      return { top, folded, inward, afterFailure, back, backAngles, turns, sides, first, reverse, last };
    });
    expect(sweep.inward).toBe(false);
    const fold = sweep.folded[1] - sweep.folded[2];
    expect(fold).toBeCloseTo(71.52, 2);
    for (let axis = 0; axis < 3; axis++) {
      expect(sweep.top[axis]).toBeCloseTo(start[axis] + (axis === 2 ? 190 : 0), 5);
      expect(sweep.afterFailure[axis]).toBeCloseTo(sweep.top[axis], 5);
      expect(sweep.back[axis]).toBeCloseTo(start[axis], 5);
    }
    expect(sweep.backAngles[1]).toBeCloseTo(-30, 6);
    expect(sweep.backAngles[2]).toBeCloseTo(-100, 6);
    const checkJog = (pose, dx, dy, yaw) => {
      expect.soft(pose.ok, JSON.stringify({ dx, dy, yaw })).toBe(true);
      if (!pose.ok) return;
      expect(pose.xyz[0]).toBeCloseTo(sweep.top[0] + dx, 5);
      expect(pose.xyz[1]).toBeCloseTo(sweep.top[1] + dy, 5);
      expect(pose.xyz[2]).toBeCloseTo(sweep.top[2], 5);
      expect(pose.yaw).toBeCloseTo(yaw, 6);
    };
    checkJog(sweep.turns[0], 0, 0, 5);
    checkJog(sweep.turns[1], 0, 0, 0);
    checkJog(sweep.sides[0], 0, 1, 0);
    checkJog(sweep.sides[1], 0, -1, 0);
    checkJog(sweep.first, 1, 0, 0);
    checkJog(sweep.last, 41, 0, 0);
    expect(sweep.first.fold).toBeGreaterThan(70);
    expect(sweep.first.fold).toBeLessThan(fold);
    expect(sweep.reverse).toEqual({ ...sweep.first, ok: false });
    expect(sweep.last.fold).toBeLessThan(70);
    await page.evaluate(() => window.plTest.resetArticulatedJoints(window.plTest.getJogTargetRobot()));
    const result = await page.evaluate(async () => {
      const a = window.plTest, robot = a.getJogTargetRobot(), joints = robot.userData.joints;
      const world = (name, x, z) => robot.getObjectsByProperty('name', name).find(object => object.isMesh).localToWorld(new a.THREE.Vector3(x, 0, z));
      const gaps = [], errors = [];
      const set = pose => pose.forEach((angle, i) => a.setJointAngle(joints[i], angle, false));
      set([0, 0, 0, 0]);
      const home = a.getCurrentTcpPoseBase(robot).position.toArray();
      const dark = [];
      robot.traverse(mesh => {
        if (!mesh.isMesh) return;
        const colors = [].concat(mesh.material).map(material => material.color?.getHex());
        if (colors.includes(0x009cde)) throw Error('Unexpected wrist band');
        if (colors.includes(0x292c2f)) dark.push(mesh.name);
        if (mesh.name === 'J3' && !(mesh.userData.robotLogoProjection?.slope < 0)) throw Error('Missing inclined logo');
      });
      for (const pose of [[10,-45,-50,60], [-30,41.123,-28.877,-40], [60,-70,0,30], [0,-40,-110,0], [0,45,20,0]]) {
        set(pose);
        if (joints.some((j,i) => Math.abs(j.angle - pose[i]) > 1e-7)) throw Error('Valid PL pose was clipped');
        for (const [m, n, x, z] of [
          ['A1','A2',0.86,2133.5], ['A2','A3',662.25,2233.5], ['A3','P4',2012.25,2233.5],
          ['D1','D2',-150,653.5], ['D2','J3',-150,1983.5], ['P4','J3',1700,1983.5]
        ]) gaps.push(world(m,x,z).distanceTo(world(n,x,z)));
        const tcp = a.getCurrentTcpPoseBase(robot);
        errors.push(Math.hypot(tcp.quaternion.x, tcp.quaternion.y));
        set([0,0,0,0]);
        if (!a.solveRobotIK(robot, tcp).success) throw Error('PL inverse failed for ' + pose);
        errors.push(a.getCurrentTcpPoseBase(robot).position.distanceTo(tcp.position));
      }
      set([0,0,0,0]);
      const blocked = a.getCurrentTcpPoseBase(robot);
      const rad = a.THREE.MathUtils.degToRad(-80);
      blocked.position.set(612.5 + 1350 * Math.cos(rad), 0, 1750 + 1350 * Math.sin(rad));
      if (a.solveRobotIK(robot, blocked).success || joints.some(j => j.angle !== 0)) throw Error('Invalid PL inverse');
      let rejected = false;
      try { a.validateMovjTarget(robot, { name: 'PL', joints: [0,22.8,-110,0] }); }
      catch (error) { rejected = /J2.*J3/.test(error.message); }
      if (!rejected) throw Error('Invalid PL MOVJ');
      const target = a.getCurrentTcpPoseBase(robot);
      target.position.z -= 1;
      const jog = a.solveRobotIK(robot, target);
      await a.toggleRobotWorkspace(robot);
      return { home, dark, maxError: Math.max(...errors), maxGap: Math.max(...gaps), count: joints.length,
        jog: jog.success, z: a.getCurrentTcpPoseBase(robot).position.z,
        workspace: Boolean(a.state.robotWorkspaces.get(robot)?.shell) };
    });
    expect(result.home).toEqual([1962.5, 0, 1750]);
    expect(result.dark.sort()).toEqual(['A1', 'A3', 'J1', 'P4']);
    expect(result.count).toEqual(4);
    expect(result.maxGap).toBeLessThan(0.01);
    expect(result.maxError).toBeLessThan(0.01);
    expect(result.workspace && result.jog).toBe(true);
    expect(result.z).toBeCloseTo(1749, 4);
    expect(errors).toEqual([]);
  });
}
