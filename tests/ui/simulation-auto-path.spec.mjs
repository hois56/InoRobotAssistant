import { test, expect } from '@playwright/test';

for (const model of ['IR-S7-60Z20', 'IR-R10H-120']) {
  test(`${model} 자동 경로를 자세 유지 MOVL로 생성하고 선택한 두 포인트에 적용한다`, async ({ page }) => {
    test.setTimeout(90000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/2_3DSimulation/main.js*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `${await response.text()}
window.__autoPathTest = { THREE, state, setJointAngle, captureRobotMotionStep, ensureMotionProgram,
    getCurrentTcpPoseBase, solveRobotIK, openAutoPathPanel, generateAutoPath, applyAutoPath,
    createAutoPathCollisionEvaluator, createAutoPathCartesianEdgeChecker, solveAutoPathLinear };` });
    });
    await page.goto('/2_3DSimulation/index.html');
    await page.waitForFunction(() => window.__autoPathTest);
    await page.locator('#model-select').selectOption(`robot:${model}`);
    await page.waitForFunction(() => window.__autoPathTest.state.models.some(m => m.userData.tcpFrame));
    const result = await page.evaluate(async () => {
      const a = window.__autoPathTest;
      const robot = a.state.models.find(m => m.userData.tcpFrame);
      const initial = robot.userData.joints.length === 4 ? [-30, 70, -50, -40] : [20, -35, 60, 15, 35, 20];
      initial.forEach((angle, i) => a.setJointAngle(robot.userData.joints[i], angle, false));
      const start = a.captureRobotMotionStep(robot, { motion: 'MOVJ', pointIndex: 1 });
      const from = a.getCurrentTcpPoseBase(robot), near = a.getCurrentTcpPoseBase(robot);
      near.position.x -= 8;
      let interiorChecks = 0;
      const shortRoute = await a.solveAutoPathLinear(robot, initial, from, near, {
        isSafe: () => { ++interiorChecks; return false; }
      }, () => false, null, { allowUnsafeTarget:true });
      if (shortRoute || !interiorChecks) throw Error('Short move skipped its interior collision check');
      const longer = a.getCurrentTcpPoseBase(robot);
      longer.position.x -= 30;
      const midpointRoute = await a.solveAutoPathLinear(robot, initial, from, longer, {
        isSafe: () => Math.abs(a.getCurrentTcpPoseBase(robot).position.x - (from.position.x - 15)) > 1
      }, () => false, null, { allowUnsafeTarget:true });
      if (midpointRoute) throw Error('30 mm move skipped a blocked midpoint');
      let probes = 0;
      try {
        await a.solveAutoPathLinear(robot, initial, from, near, { isSafe: () => true }, () => ++probes > 1);
        throw Error('Expected planning to be cancelled');
      } catch (error) {
        if (!error.message.includes('취소')) throw error;
      }
      if (robot.userData.joints.some((j,i) => Math.abs(j.angle-initial[i]) > 1e-6)) throw Error('Cancellation left the robot at a probe');
      const targetPose = a.getCurrentTcpPoseBase(robot);
      targetPose.position.add(new a.THREE.Vector3(-30, 40, 20));
      const ik = a.solveRobotIK(robot, targetPose);
      if (!ik.success) throw new Error('test target is unreachable');
      const target = a.captureRobotMotionStep(robot, { motion: 'MOVJ', pointIndex: 2 });
      const targetAngles = target.joints.slice();
      const program = a.ensureMotionProgram(robot);
      program.steps = [start, target];
      a.state.activeProgramRobot = robot;
      initial.forEach((angle, i) => a.setJointAngle(robot.userData.joints[i], angle, false));
      a.openAutoPathPanel();
      await a.generateAutoPath();
      const planned = { path: a.state.autoPath.path?.map(q => q.slice()), motion: a.state.autoPath.motion,
        status: document.querySelector('#auto-path-status').textContent };
      if (!planned.path) return { planned };
      const evaluator = a.createAutoPathCollisionEvaluator(robot, initial);
      const safeEdge = a.createAutoPathCartesianEdgeChecker(robot, evaluator, evaluator.isSafe, () => false, performance.now() + 5000);
      const safe = await safeEdge(planned.path[0], planned.path.at(-1));
      const preview = a.state.autoPath.previewGroup.children[0].geometry.attributes.position.count;
      a.applyAutoPath();
      return { planned, safe, preview, targetAngles, initial, steps: program.steps.map(s => ({ id: s.id, motion: s.motion, joints: s.joints })),
        startId: start.id, targetId: target.id };
    });
    expect(result.planned.path, result.planned.status).toBeTruthy();
    expect(result.planned.motion).toBe('MOVL');
    expect(result.planned.path[0]).toEqual(result.initial);
    expect(result.planned.path.at(-1)).toEqual(result.targetAngles);
    expect(result.safe).toBe(true);
    expect(result.preview).toBeGreaterThanOrEqual(2);
    expect(result.steps.map(s => s.id)).toEqual([result.startId, result.targetId]);
    expect(result.steps.at(-1).motion).toBe('MOVL');
    expect(errors).toEqual([]);
  });
}

test('R7H 긴 흡착 툴은 두 프레임에서 옆으로 빠져나와 자세를 유지하고 반대쪽 원통에 진입한다', async ({page}, info) => {
  test.setTimeout(90000);
  await page.setViewportSize({width:2050,height:1000});
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({response,body:`${await response.text()}
window.__framePath = {THREE,state,applyPlanningJointAngles,ensureMotionProgram,captureRobotMotionStep,
    loadTestModelAssetFile,importTestModelFile,TEST_MODEL_ASSET_PATHS,applyTestTcpProfile,
    openAutoPathPanel,applyAutoPath,getCurrentTcpPoseBase,showMotionProgramPanel,
    runActiveRobotProgram,getMotionSession,updateMotionSessions,preflightRobotMotion,
    fitCamera};`});
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(()=>window.__framePath?.state.workspaceRecovery.ready);
  await page.selectOption('#model-select','robot:IR-R7H-90');
  await page.waitForFunction(()=>window.__framePath.state.models.some(m=>m.userData.tcpFrame));
  const original = await page.evaluate(async () => {
    const a=window.__framePath, robot=a.state.models.find(m=>m.userData.tcpFrame);
    for(const placement of ['scene','tcp']){
      const file=await a.loadTestModelAssetFile(a.TEST_MODEL_ASSET_PATHS[placement]);
      await a.importTestModelFile(file,placement,{file,placement,attachmentRobot:robot,testModel:true,
        transform:placement==='scene'?{position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1]}:undefined,throwOnError:true});
    }
    a.applyTestTcpProfile(robot,[200,0,10]);
    // P0 and P1 were taught independently, with opposite wrist configurations.
    const program=a.ensureMotionProgram(robot);
    program.steps=[
      [-55.98063295643131,-39.25330881659833,-34.75123990885539,-0.00003487391492740244,-15.99544555513498,-55.98059700357004],
      [55.9806270203492,-39.253296943424985,-34.751249089717945,180.00003283529765,15.995462626105097,-124.01940380630317]
    ].map((angles,pointIndex)=>{
      a.applyPlanningJointAngles(robot,angles);
      return a.captureRobotMotionStep(robot,{motion:'MOVJ',pointIndex});
    });
    a.state.activeProgramRobot=robot;
    a.applyPlanningJointAngles(robot,[0,0,0,0,0,0]);
    a.showMotionProgramPanel();
    a.fitCamera();
    a.openAutoPathPanel();
    document.querySelector('#auto-path-hold-orientation').checked=true;
    document.querySelector('#auto-path-max-time').value='7';
    document.querySelector('#auto-path-speed').value='20';
    return JSON.stringify(program.steps);
  });
  await page.locator('#auto-path-generate').click();
  const retry = page.locator('#auto-path-status button');
  await expect(retry).toBeVisible();
  await expect(page.locator('#auto-path-status')).toContainText('23 mm');
  expect(await page.evaluate(()=>window.__framePath.state.activeProgramRobot.userData.tcpFrame.position.z)).toBe(10);
  await page.screenshot({path: info.outputPath('tool-offset.png')});
  const begin=Date.now();
  await retry.click();
  await page.waitForFunction(()=>!window.__framePath.state.autoPath.planning);
  const elapsed=Date.now()-begin;
  await page.screenshot({path: info.outputPath('frame-preview.png')});
  const result = await page.evaluate(original => {
    const a=window.__framePath, robot=a.state.activeProgramRobot;
    const program=a.ensureMotionProgram(robot);
    const [start,end]=program.steps;
    const {path,motion,settings}=a.state.autoPath;
    const report={settings,motion,status:document.querySelector('#auto-path-status').textContent,
      tcp:robot.userData.tcpFrame.position.toArray(),unchanged:JSON.stringify(program.steps)===original, count:path?.length};
    if(!path)return report;
    report.points=path.map(q=>{
      a.applyPlanningJointAngles(robot,q);
      const pose=a.getCurrentTcpPoseBase(robot);
      return [...pose.position.toArray(),pose.quaternion.angleTo(new a.THREE.Quaternion(1,0,0,0))];
    });
    a.applyAutoPath();
    report.start=program.steps[0].tcp.position.map(Math.round);
    a.applyPlanningJointAngles(robot,program.steps[0].joints);
    report.ids=program.steps[0].id===start.id && program.steps.at(-1).id===end.id;
    report.linear=program.steps.slice(1).every(s=>s.motion==='MOVL');
    a.preflightRobotMotion(robot,program.steps);
    a.runActiveRobotProgram();
    const session=a.getMotionSession(robot);
    if(!session)throw Error('Motion did not start');
    for(let ms=0;ms<=180000&&a.getMotionSession(robot);ms+=40)a.updateMotionSessions(session.startAt+ms);
    report.playback=program.status;
    report.final=a.getCurrentTcpPoseBase(robot).position.toArray().map(Math.round);
    return report;
  },original);
  result.elapsed=elapsed;
  await info.attach('frame-route',{body:JSON.stringify(result,null,2),contentType:'application/json'});
  expect(result.start, result.status).toEqual([470,-400,210]);
  expect(result.points,result.status).toBeTruthy();
  expect(result.unchanged && result.ids && result.linear).toBe(true);
  expect(result.points[0].slice(0,3).map(Math.round)).toEqual([470,-400,210]);
  expect(result.points.every(p=>p[3]<0.001)).toBe(true);
  expect(result.tcp).toEqual([200,0,33]);
  expect(result.count).toBe(8);
  expect(result.points.slice(1,-1).map(p=>p.slice(0,3).map(Math.round))).toEqual([
    [470,-400,240],[310,-400,270],[310,-400,440],[310,400,440],[310,400,270],[470,400,240]
  ]);
  expect(result.playback).toBe('completed');
  expect(result.final).toEqual([470,400,210]);
});

test('SCARA Tool의 직선 이동이 넓은 장애물에 막히면 안전한 우회 궤적을 적용한다', async ({ page }) => {
  test.setTimeout(90000);
  await page.route('**/2_3DSimulation/main.js*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: `${await response.text()}
window.__autoPathObstacle = { THREE, state, setJointAngle, captureRobotMotionStep, ensureMotionProgram,
    getCurrentTcpPoseBase, getRobotControllerBaseFrame, solveRobotIK, openAutoPathPanel, generateAutoPath,
    applyAutoPath, createPrimitiveShapeRoot, getRobotToolMountFrame, createAutoPathCollisionEvaluator,
    createAutoPathCartesianEdgeChecker };` });
  });
  await page.goto('/2_3DSimulation/index.html');
  await page.waitForFunction(() => window.__autoPathObstacle);
  await page.locator('#model-select').selectOption('robot:IR-S7-60Z20');
  await page.waitForFunction(() => window.__autoPathObstacle.state.models.some(m => m.userData.tcpFrame));
  const result = await page.evaluate(async () => {
    const a = window.__autoPathObstacle, robot = a.state.models.find(m => m.userData.tcpFrame);
    [-30, 70, -150, -40].forEach((v, i) => a.setJointAngle(robot.userData.joints[i], v, false));
    const orientation = a.getCurrentTcpPoseBase(robot).quaternion;
    const move = y => {
      const target = { position: new a.THREE.Vector3(420, y, 0), quaternion: orientation.clone() };
      // Preserve the model's current vertical reference while moving in XY.
      target.position.z = a.getCurrentTcpPoseBase(robot).position.z;
      if (!a.solveRobotIK(robot, target).success) throw new Error('unreachable obstacle fixture endpoint');
      return a.captureRobotMotionStep(robot, { motion: 'MOVJ', pointIndex: y < 0 ? 1 : 2 });
    };
    const start = move(-130), target = move(130);
    const base = a.getRobotControllerBaseFrame(robot);
    const tool = a.createPrimitiveShapeRoot('box', { x: 12, y: 12, z: 12 }, { name: '경로 검사 Tool' });
    // Model the working tip below the J4 shaft. A cube centred on the
    // flange already intersects the shaft at both ends of the planned move.
    a.getRobotToolMountFrame(robot).add(tool);
    tool.position.set(0, 0, -20);
    tool.updateMatrixWorld(true);
    tool.userData.attachmentHost = robot;
    tool.userData.placement = 'tcp';
    a.state.models.push(tool);
    const obstacle = a.createPrimitiveShapeRoot('box', { x: 100, y: 100, z: 60 }, { name: '우회 검사 장애물' });
    obstacle.position.set(420, 0, a.getCurrentTcpPoseBase(robot).position.z).applyMatrix4(base.matrixWorld);
    a.state.scene.add(obstacle);
    a.state.models.push(obstacle);
    const program = a.ensureMotionProgram(robot);
    program.steps = [start, target];
    a.state.activeProgramRobot = robot;
    start.joints.forEach((v, i) => a.setJointAngle(robot.userData.joints[i], v, false));
    const evaluator = a.createAutoPathCollisionEvaluator(robot, start.joints);
    const check = a.createAutoPathCartesianEdgeChecker(robot, evaluator, evaluator.isSafe, () => false, Infinity);
    const direct = await check(start.joints, target.joints);
    const endpointSafety = [evaluator.isSafe(start.joints), evaluator.isSafe(target.joints)];
    a.openAutoPathPanel();
    const startedAt = performance.now();
    await a.generateAutoPath();
    const path = a.state.autoPath.path?.map(q => q.slice());
    const report = { direct, endpointSafety, path, motion: a.state.autoPath.motion,
      elapsed: performance.now() - startedAt, status: document.querySelector('#auto-path-status').textContent };
    if (path) {
      report.safe = true;
      for (let i = 1; i < path.length; i++) report.safe &&= await check(path[i - 1], path[i]);
      a.applyAutoPath();
      report.count = program.steps.length;
      report.ids = [program.steps[0].id, program.steps.at(-1).id];
      report.expectedIds = [start.id, target.id];
    }
    return report;
  });
  expect(result.endpointSafety).toEqual([true, true]);
  expect(result.direct).toBe(false);
  expect(result.path, result.status).toBeTruthy();
  expect(result.path.length).toBeGreaterThan(2);
  expect(result.path.length).toBeLessThanOrEqual(42);
  expect(result.motion).toBe('MOVL');
  expect(result.safe).toBe(true);
  expect(result.count).toBe(result.path.length);
  expect(result.ids).toEqual(result.expectedIds);
  expect(result.elapsed).toBeLessThan(10000);
});
