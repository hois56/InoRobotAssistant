import { test, expect } from '@playwright/test';

const S7_MODELS = [
  ['IR-R30-185', [1134.5, 0, 1480], 'IR-R30-185S7-D1NH_01741003', false],
  ['IR-R35-320', [2064, 0, 2035], 'IR-R35-320S7-H1NH_01741404', false],
  ['IR-R50-250', [1400, 0, 2035], 'IR-R50-250S7-H1N-TP-INT_01741577', false],
  ['IR-R245-310', [2240, 0, 2070.5], 'IR-R245-310S7-H1N-TP-INT_01741583', true],
  ['IR-R300-270', [1840, 0, 2070.5], 'IR-R300-270S7-H1N-TP-INT_01741584', true],
  ['IR-R60-210', [1400, 0, 1635], 'IR-R60-210S7-H1N-TP-INT_01741578', false],
  ['IR-R80-210', [1400, 0, 1635], 'IR-R80-210S7-H1N-TP-INT_01741579', false],
  ['IR-R130-310', [2232, 0, 1980], 'IR-R130-310S7-H1N-TP-INT_01741580', true],
  ['IR-R170-270', [1832, 0, 1980], 'IR-R170-270S7-H1N-TP-INT_01741581', true],
  ['IR-R220-270', [1832, 0, 1980], 'IR-R220-270S7-H1N-INT_01741582', true],
];

for (const [folder, zero, expectedSource, hasBalance] of S7_MODELS) {
  test(`${folder}: load, kinematics, balance cylinder and Cartesian jog`, async ({ page }) => {
    test.setTimeout(120000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('response', r => {
      if (r.status() >= 400 && r.url().includes(`/models/${folder}/`)) errors.push(`${r.status()} ${r.url()}`);
    });
    await page.setViewportSize({ width: 1500, height: 950 });
    await page.route('**/2_3DSimulation/main.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({
        response,
        body: `${await response.text()}\nwindow.__s7Heavy = { state, THREE, getRobotRapidMoveOptions, createRapidMoveState, getJogTargetRobot, getCurrentTcpPoseBase, setJointAngle, captureCurrentTcpTarget, requestRender, toggleRobotWorkspace };`
      });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.locator('#model-select').selectOption(`robot:${folder}`);
    await page.waitForFunction(() => window.__s7Heavy?.getJogTargetRobot()?.userData.tcpFrame, null, { timeout: 60000 });

    const result = await page.evaluate(() => {
      const a = window.__s7Heavy;
      const r = a.getJogTargetRobot();
      r.userData.joints.forEach(j => a.setJointAngle(j, 0, false));
      const home = a.getCurrentTcpPoseBase(r).position.toArray();
      a.setJointAngle(r.userData.joints[0], 30, false);
      const rotated = a.getCurrentTcpPoseBase(r).position.toArray();
      const links = [];
      r.traverse(m => { if (m.isMesh && /^(P0|J[1-6])$/.test(m.name)) links.push(m.name); });
      const finishes = { blue: [], motors: [], logo: [] };
      r.traverse(m => {
        if (!m.isMesh) return;
        const colors = [].concat(m.material).map(material => material.color?.getHex());
        if (colors.includes(0x009cde)) finishes.blue.push(m.name);
        // Probe between and across the bolt heads, looking back from the wrist.
        // The casting behind the open ring must not count as a hit.
        if (m.name === 'J3' && /^IR-R(245|300)-/.test(r.userData.motionModelFolder)) {
          const [x, z] = r.userData.motionModelFolder === 'IR-R300-270' ? [1275.88, 2069.155] : [1674, 2070.5];
          m.updateWorldMatrix(true, false);
          const ray = new a.THREE.Raycaster();
          ray.ray.direction.set(-1, 0, 0).transformDirection(m.matrixWorld);
          ray.far = 15;
          let misses = 0;
          for (let i = 0; i < 360; i++) {
            const angle = (i + 0.5) * Math.PI / 180;
            ray.ray.origin.set(x + 14, 110 * Math.cos(angle), z + 110 * Math.sin(angle)).applyMatrix4(m.matrixWorld);
            const hit = ray.intersectObject(m, false)[0];
            if (!hit || colors[hit.face.materialIndex] !== 0x009cde) misses++;
          }
          if (misses) throw Error(`Open or unpainted collar at ${misses}/360 angles`);
        }
        if (m.userData.robotLogoProjection || colors.includes(0x108ccf)) finishes.logo.push(m.name);
        if (!colors.includes(0x292c2f)) return;
        const servo = m.name.endsWith(' servo');
        if (servo && !m.userData.collisionDisabled) throw Error('Display servo in collision model');
        const link = servo ? m.parent.name : m.name;
        if (link === 'J1' || link === 'J3') finishes.motors.push(servo ? link + ' servo' : link);
      });

      let balanceCheck = null;
      if (r.userData.balanceCylinder) {
        const b = r.userData.balanceCylinder;
        a.setJointAngle(r.userData.joints[0], 0, false);
        a.setJointAngle(r.userData.joints[1], -40, false);
        const negC1 = b.c1Group.rotation.y;
        const negC2World = b.c2Group.rotation.y + a.THREE.MathUtils.degToRad(r.userData.joints[1].angle * r.userData.joints[1].axis.y);
        a.setJointAngle(r.userData.joints[1], 40, false);
        const posC1 = b.c1Group.rotation.y;
        const posC2World = b.c2Group.rotation.y + a.THREE.MathUtils.degToRad(r.userData.joints[1].angle * r.userData.joints[1].axis.y);
        // Independently measured bore centres in the original P1/C1, P2 and C2 STLs (mm).
        const pins = {
          'IR-R245-310': [78.52, -197.5, 698.90], 'IR-R300-270': [78.47, -197.5, 699.22]
        }[r.userData.motionModelFolder];
        const fixed = pins ? new a.THREE.Vector3(-328, -197.5, 720.5) : new a.THREE.Vector3(-306.708, -187, 556.99);
        const lug = new a.THREE.Vector3(...(pins || [97.723, -187, 607.383]));
        const eye = lug.clone();
        eye.z -= pins ? 5 : 28;
        const [j1, j2] = r.userData.joints;
        const link = joint => joint.group.children.find(m => m.isMesh && m.name === joint.definition.name);
        const barrel = b.c1Group.children.find(m => m.isMesh);
        const rod = b.c2Group.children.find(m => m.isMesh);
        const world = (mesh, point) => mesh.localToWorld(point.clone());
        const gaps = [];
        a.setJointAngle(j1, 30, false);
        for (const angle of [j2.definition.min, -40, 0, 40, j2.definition.max]) {
          a.setJointAngle(j2, angle, false);
          const anchor = world(link(j1), fixed);
          const pin = world(link(j2), lug);
          // A retracted rod can extend behind the barrel pivot. Measure the infinite axis.
          const direction = pin.clone().sub(anchor).normalize();
          const offAxis = point => point.sub(anchor).cross(direction).length();
          gaps.push(anchor.distanceTo(world(barrel, fixed)), pin.distanceTo(world(rod, eye)),
            offAxis(world(barrel, eye)), offAxis(world(rod, fixed)));
        }
        balanceCheck = { negC1, negC2World, posC1, posC2World, maxGap: Math.max(...gaps) };
      }

      r.userData.joints.forEach(j => a.setJointAngle(j, 0, false));
      a.captureCurrentTcpTarget(r);
      const options = a.getRobotRapidMoveOptions(r, { rapidMove: { ptp: true } });
      const move = a.createRapidMoveState([0, 0, 0, 0, 0, 0], [10, 0, 0, 0, 0, 0], r.userData.joints, 100, options);
      return { home, rotated, links, finishes, balanceCheck, source: move.dynamics?.sourceModel };
    });

    expect(result.source).toBe(expectedSource);
    const sharedServos = /^IR-R(50|60|80)-/.test(folder);
    expect(result.finishes.blue).toEqual([sharedServos ? 'J4' : 'J3']);
    expect(result.finishes.logo).toEqual([hasBalance ? 'J3' : 'J4']);
    // R300 has both rear drives in P3 and a separate display-only elbow.
    const motors = sharedServos ? ['J1 servo', 'J3 servo']
      : folder === 'IR-R300-270' ? ['J1', 'J3', 'J3 servo'] : ['J1', 'J3'];
    expect(result.finishes.motors.sort()).toEqual(motors);
    expect(result.links.sort()).toEqual(['J1', 'J2', 'J3', 'J4', 'J5', 'J6', 'P0']);
    result.home.forEach((v, i) => expect(v).toBeCloseTo(zero[i], 4));
    result.rotated.forEach((v, i) => expect(v).toBeCloseTo(
      [zero[0] * Math.cos(Math.PI / 6), zero[0] * Math.sin(Math.PI / 6), zero[2]][i], 4
    ));
    if (hasBalance) {
      expect(result.balanceCheck).not.toBeNull();
      expect(result.balanceCheck.maxGap).toBeLessThan(0.05);
      expect(Math.abs(result.balanceCheck.negC1)).toBeGreaterThan(0.05);
      expect(result.balanceCheck.negC1).toBeCloseTo(result.balanceCheck.negC2World, 6);
      expect(result.balanceCheck.posC1).toBeCloseTo(result.balanceCheck.posC2World, 6);
    }

    expect(await page.evaluate(async () => {
      const a = window.__s7Heavy, robot = a.getJogTargetRobot();
      await a.toggleRobotWorkspace(robot);
      const visible = Boolean(a.state.robotWorkspaces.get(robot)?.shell);
      if (visible) await a.toggleRobotWorkspace(robot);
      return visible;
    })).toBe(true);
    await page.locator('#base-move-step').focus();
    await page.locator('#base-move-step').fill('1');
    await page.locator('[data-base-jog="move"][data-axis="z"][data-direction="-1"]').click();
    await expect.poll(async () => page.evaluate(() =>
      window.__s7Heavy.getCurrentTcpPoseBase(window.__s7Heavy.getJogTargetRobot()).position.z
    )).toBeCloseTo(zero[2] - 1, 1);
    expect(errors).toEqual([]);
  });
}
