import { readSimulationMarkup } from './read-simulation-markup.cjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadCollisionSystem } from '../tests/support/load-collision-system.mjs';

const collisionModuleUrl = new URL('../2_3DSimulation/collision-system.mjs', import.meta.url);
const viewerModuleUrl = new URL('../2_3DSimulation/main.js', import.meta.url);
const threeModuleUrl = new URL('../3_ToolSelector/vendor/three/three.module.js', import.meta.url);
const threeModuleSpecifier = threeModuleUrl.href;
const collisionSource = await readFile(collisionModuleUrl, 'utf8');

assert.match(collisionSource, /from 'three';/, 'Collision module must retain its browser Three.js import.');

// The shared loader also anchors the module's relative imports (such as its WASM engine).
const { MeshCollisionSystem } = await loadCollisionSystem(threeModuleSpecifier, collisionModuleUrl);
const THREE = await import(threeModuleSpecifier);

function createBoxRoot(x) {
    const root = new THREE.Group();
    root.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
    root.position.x = x;
    root.updateMatrixWorld(true);
    return root;
}

const left = createBoxRoot(0);
const right = createBoxRoot(0.5);
const collisionSystem = new MeshCollisionSystem();

assert.ok(collisionSystem.check([left, right]), 'Initial overlap must be detected.');

right.position.x = 3;
right.updateMatrixWorld(true);
assert.equal(collisionSystem.check([left, right]), null, 'Separating meshes must clear the collision.');

right.position.x = 0.5;
right.updateMatrixWorld(true);
assert.ok(
    collisionSystem.check([left, right]),
    'Re-entering an overlap after a transform-cache refresh must be detected.'
);
const robot = new THREE.Group();
const robotLinks = [];
[-3, 0, 3].forEach((x, index) => {
    const link = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    link.name = `J${index + 4}`;
    link.userData.collisionIgnoreAttachedToolContact = index === 2;
    link.position.x = x;
    robot.add(link);
    robotLinks.push(link);
});
const tool = new THREE.Group();
tool.userData.attachmentHost = robot;
const toolMountMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
tool.add(toolMountMesh);
const toolBodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
toolBodyMesh.position.x = -3.25;
tool.add(toolBodyMesh);
tool.position.x = 3.25;
robot.add(tool);

const obstacle = new THREE.Group();
obstacle.add(new THREE.Mesh(new THREE.BoxGeometry(10, 3, 3), new THREE.MeshBasicMaterial()));
[robot, obstacle].forEach((root) => root.updateMatrixWorld(true));

const allHits = new MeshCollisionSystem().checkAll([robot, tool, obstacle]);
assert.equal(
    allHits.filter((hit) => hit.objectA === robot && hit.objectB === obstacle).length,
    3,
    'Every simultaneously colliding robot link must be reported.'
);
assert.ok(
    allHits.some((hit) => hit.objectA === tool && hit.objectB === obstacle),
    'A flange-mounted Tool must be reported when it collides with an obstacle.'
);
assert.ok(
    allHits.some((hit) => hit.objectA === robot && hit.objectB === tool
        && hit.meshA === robotLinks[1] && hit.meshB === toolBodyMesh),
    'A flange-mounted Tool must still be checked against another robot-body link.'
);
// Flange and base mounting contact allows a small installation tolerance
// (no blanket Tool/J6, wrist-collar or SCARA J3 exemptions); that policy is covered
// by tests/fast/simulation-mount-contact.test.mjs.

const wristRobot = new THREE.Group();
wristRobot.userData.joints = Array.from({ length: 4 }, () => ({}));
for (let index = 0; index < 4; index += 1) {
    const link = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    link.userData.robotJointIndex = index;
    link.position.x = index * 3;
    wristRobot.add(link);
}
const collarTool = new THREE.Group();
collarTool.userData.attachmentHost = wristRobot;
collarTool.userData.collisionIgnoreHostWristJointCount = 2;
collarTool.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial()));
wristRobot.add(collarTool);
collarTool.position.x = 7.5;
collarTool.position.x = 3;
[wristRobot, collarTool].forEach((root) => root.updateMatrixWorld(true));
assert.ok(
    new MeshCollisionSystem().check([wristRobot, collarTool]),
    'A Tool must still report contact with an earlier arm link.'
);

const repeatedCad = new THREE.Group();
for (let index = 0; index < 24; index += 1) {
    repeatedCad.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
}
const singleLink = createBoxRoot(0);
[singleLink, repeatedCad].forEach((root) => root.updateMatrixWorld(true));
const repeatedCadHits = new MeshCollisionSystem().checkAll([singleLink, repeatedCad]);
assert.equal(
    repeatedCadHits.length,
    1,
    'One link touching many CAD sub-meshes must produce one representative hit.'
);
assert.equal(
    repeatedCadHits[0].stats.meshPairs,
    1,
    'The representative hit must avoid redundant precise checks against the remaining CAD sub-meshes.'
);

const proxyVisual = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.1, 0.1),
    new THREE.MeshBasicMaterial()
);
proxyVisual.userData.collisionGeometry = new THREE.BoxGeometry(2, 2, 2);
const proxyObstacle = createBoxRoot(0.75);
[proxyVisual, proxyObstacle].forEach((root) => root.updateMatrixWorld(true));
const proxyHit = new MeshCollisionSystem().check([proxyVisual, proxyObstacle]);
assert.ok(proxyHit, 'A separate collision proxy must participate in collision checks.');
assert.equal(
    proxyHit.meshA === proxyVisual || proxyHit.meshB === proxyVisual,
    true,
    'Collision results must retain the render mesh for highlighting when a proxy is used.'
);

// Distant imports need no search tree. Visibility, pose changes and a cold
// restart must still produce every hit on the first intersecting frame.
const lazyLeft = createBoxRoot(0), lazyRight = createBoxRoot(3);
const lazySystem = new MeshCollisionSystem();
const lazyScan = () => lazySystem.checkAll([lazyLeft, lazyRight], { allowWarmHitReuse: false });
assert.equal(lazyScan().length, 0);
assert.equal(lazySystem.geometryCache.size, 0);
lazyRight.position.x = 0.5;
lazyRight.updateMatrixWorld(true);
assert.equal(lazyScan().length, 1);
assert.equal(lazySystem.geometryCache.size, 2);
lazyRight.children[0].visible = false;
assert.equal(lazyScan().length, 0);
lazyRight.children[0].visible = true;
assert.equal(lazyScan().length, 1);
lazySystem.clear();
assert.equal(lazySystem.geometryCache.size, 0);
assert.equal(lazyScan().length, 1);

const prewarmLeft = createBoxRoot(0);
const prewarmRight = createBoxRoot(3);
const prewarmSystem = new MeshCollisionSystem();
const prewarmStats = prewarmSystem.prepare([prewarmLeft, prewarmRight]);
assert.equal(prewarmStats.geometryCount, 2, 'Prewarming must discover every active collision geometry.');
assert.equal(prewarmStats.builtGeometryCount, 2, 'Prewarming must build each uncached BVH before motion starts.');
const prewarmedBvhs = new Map(prewarmSystem.geometryCache);
prewarmRight.position.x = 0.5;
prewarmRight.updateMatrixWorld(true);
assert.ok(prewarmSystem.check([prewarmLeft, prewarmRight]), 'A prewarmed collision must still be detected.');
assert.deepEqual(
    new Map(prewarmSystem.geometryCache),
    prewarmedBvhs,
    'The first contact after prewarming must reuse the prepared BVHs.'
);
assert.equal(
    prewarmSystem.prepare([prewarmLeft, prewarmRight]).builtGeometryCount,
    0,
    'Repeated prewarming must not rebuild cached BVHs.'
);

const disabledPrewarmRoot = new THREE.Group();
const disabledPrewarmMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
disabledPrewarmMesh.userData.collisionDisabled = true;
disabledPrewarmRoot.add(disabledPrewarmMesh);
assert.equal(
    new MeshCollisionSystem().prepare([disabledPrewarmRoot]).geometryCount,
    0,
    'Prewarming must retain the normal collision-disabled filtering rules.'
);

const visibilityPrewarmSystem = new MeshCollisionSystem();
const visibilityPrewarmRoot = createBoxRoot(0);
const visibilityPrewarmMesh = visibilityPrewarmRoot.children[0];
visibilityPrewarmMesh.visible = false;
assert.equal(
    visibilityPrewarmSystem.prepare([visibilityPrewarmRoot]).geometryCount,
    0,
    'A hidden mesh must not be prepared while it is inactive.'
);
visibilityPrewarmMesh.visible = true;
assert.equal(
    visibilityPrewarmSystem.prepare([visibilityPrewarmRoot]).builtGeometryCount,
    1,
    'A mesh made visible after the initial cache pass must still be discovered and prepared.'
);
const visibilityPrewarmObstacle = createBoxRoot(0.25);
assert.ok(
    visibilityPrewarmSystem.check([visibilityPrewarmRoot, visibilityPrewarmObstacle]),
    'A mesh made visible after the initial cache pass must participate in collision checks.'
);
visibilityPrewarmMesh.visible = false;
assert.equal(
    visibilityPrewarmSystem.check([visibilityPrewarmRoot, visibilityPrewarmObstacle]),
    null,
    'A cached mesh made hidden again must stop participating in collision checks.'
);

const proxyPrewarmSystem = new MeshCollisionSystem();
const proxyPrewarmStats = proxyPrewarmSystem.prepare([proxyVisual]);
assert.equal(proxyPrewarmStats.geometryCount, 1, 'A collision proxy must be prewarmed as one geometry.');
assert.equal(
    [...proxyPrewarmSystem.geometryCache.values()][0]?.geometry,
    proxyVisual.userData.collisionGeometry,
    'Prewarming must build the collision proxy instead of the high-detail render geometry.'
);

const openShell = new THREE.Group();
const openShellGeometry = new THREE.BufferGeometry();
openShellGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, 0.1, 0, 0, 0, 0.1, 0,
    4, 0, 0, 4.1, 0, 0, 4, 0.1, 0
], 3));
openShell.add(new THREE.Mesh(openShellGeometry, new THREE.MeshBasicMaterial()));
const enclosingBody = createBoxRoot(0);
[openShell, enclosingBody].forEach((root) => root.updateMatrixWorld(true));
assert.equal(
    new MeshCollisionSystem().check([openShell, enclosingBody]),
    null,
    'An open Tool shell with one vertex inside a body must not be treated as a solid containment collision.'
);

const hollowFrame = new THREE.Group();
[
    [-2, 0, 1, 6, 1],
    [2, 0, 1, 6, 1],
    [0, -2, 6, 1, 1],
    [0, 2, 6, 1, 1]
].forEach(([x, y, width, height, depth]) => {
    const bar = new THREE.Mesh(
        new THREE.BoxGeometry(width, height, depth),
        new THREE.MeshBasicMaterial()
    );
    bar.position.set(x, y, 0);
    hollowFrame.add(bar);
});
hollowFrame.updateMatrixWorld(true);
const pointInsideSystem = new MeshCollisionSystem();
assert.equal(
    pointInsideSystem.isPointInside([hollowFrame], new THREE.Vector3(0, 0, 0)),
    false,
    'A point in a hollow frame must not be classified as inside the frame root AABB.'
);
assert.equal(
    pointInsideSystem.isPointInside([enclosingBody], new THREE.Vector3(0, 0, 0)),
    true,
    'A point inside a closed solid mesh must be classified as inside.'
);
assert.equal(
    pointInsideSystem.isPointInside([enclosingBody], new THREE.Vector3(0, 0, 0.5)),
    false,
    'A point on a solid CAD face must remain a valid target contact point.'
);
assert.equal(
    pointInsideSystem.isPointInside([enclosingBody], new THREE.Vector3(0, 0, 0.2)),
    true,
    'A point meaningfully below a solid CAD face must still be classified as inside.'
);

const cachedCollisionSystem = new MeshCollisionSystem();
assert.ok(cachedCollisionSystem.check([left, right]), 'The cached collision setup must begin overlapped.');
assert.equal(cachedCollisionSystem.hitMeshPairCache.size, 1, 'A confirmed collision pair must be retained for continuous JOG checks.');
assert.ok(cachedCollisionSystem.check([left, right]), 'The cached collision pair must remain detectable on the next frame.');

const cachedFalsePositivePlane = new THREE.BufferGeometry();
cachedFalsePositivePlane.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0,
    2, 0, 0,
    0, 2, 0
], 3));
const cachedFalsePositiveProbe = new THREE.BufferGeometry();
cachedFalsePositiveProbe.setAttribute('position', new THREE.Float32BufferAttribute([
    0.5, 0.5, -1,
    0.5, 0.5, 1,
    1.5, 0.5, 0
], 3));
const cachedFalsePositiveLeft = new THREE.Group();
cachedFalsePositiveLeft.add(new THREE.Mesh(cachedFalsePositivePlane, new THREE.MeshBasicMaterial()));
const cachedFalsePositiveRight = new THREE.Group();
cachedFalsePositiveRight.add(new THREE.Mesh(cachedFalsePositiveProbe, new THREE.MeshBasicMaterial()));
[cachedFalsePositiveLeft, cachedFalsePositiveRight].forEach((root) => root.updateMatrixWorld(true));
const cachedFalsePositiveSystem = new MeshCollisionSystem();
assert.ok(
    cachedFalsePositiveSystem.check([cachedFalsePositiveLeft, cachedFalsePositiveRight]),
    'The cached false-positive setup must begin with an actual triangle contact.'
);
cachedFalsePositiveRight.position.set(1, 1, 0);
cachedFalsePositiveRight.updateMatrixWorld(true);
const cachedFalsePositiveResult = cachedFalsePositiveSystem.checkAll(
    [cachedFalsePositiveLeft, cachedFalsePositiveRight],
    { changedRoots: new Set([cachedFalsePositiveRight]), now: 16 }
);
assert.equal(
    cachedFalsePositiveResult.length,
    0,
    'A cached contact must clear when only the broad-phase bounds still overlap.'
);
assert.equal(
    cachedFalsePositiveSystem.lastStats.cachedTriangleRechecks,
    1,
    'A cached contact must be verified by its exact triangles before reuse.'
);

const broadPhaseOnlyTriangle = () => {
    const geometry = new THREE.BufferGeometry();
    // Its AABB overlaps the unit box at one corner, but the entire triangle
    // lies outside the box (x + y + z is always greater than 1.5).
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
        0.4, 0.6, 0.6,
        0.6, 0.4, 0.6,
        0.6, 0.6, 0.4
    ], 3));
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
};
const cacheObstacle = new THREE.Group();
for (let index = 0; index < 23; index += 1) cacheObstacle.add(broadPhaseOnlyTriangle());
const lastActualContact = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
cacheObstacle.add(lastActualContact);
const cacheProbe = createBoxRoot(0);
[cacheProbe, cacheObstacle].forEach((root) => root.updateMatrixWorld(true));
const continuousJogSystem = new MeshCollisionSystem();
const firstJogHits = continuousJogSystem.checkAll([cacheProbe, cacheObstacle], { now: 0 });
assert.equal(firstJogHits[0].stats.meshPairs, 24, 'The initial frame must discover the last exact CAD contact.');
const repeatedJogHits = continuousJogSystem.checkAll([cacheProbe, cacheObstacle], { now: 16 });
assert.equal(repeatedJogHits[0].stats.meshPairs, 0, 'A sustained collision must reuse its recently confirmed exact pair.');
assert.equal(repeatedJogHits[0].stats.warmHitReuses, 1, 'A sustained collision must avoid a second BVH walk during the warm-hit window.');
const expiredWarmHit = continuousJogSystem.checkAll([cacheProbe, cacheObstacle], { now: 250 });
assert.equal(expiredWarmHit[0].stats.meshPairs, 0, 'An expired warm hit must recheck its cached surface triangles before walking the BVH.');
assert.equal(expiredWarmHit[0].stats.cachedTriangleRechecks, 1, 'An expired warm hit must perform one exact cached-triangle test.');
assert.equal(expiredWarmHit[0].stats.triangleTests, 1, 'Cached surface validation must remain O(1).');
const staleCachedPair = [...continuousJogSystem.hitMeshPairCache.values()][0];
staleCachedPair.hit = { ...staleCachedPair.hit, triangleA: -1 };
const staleCachedFallbackHits = continuousJogSystem.checkAll([cacheProbe, cacheObstacle], { now: 500 });
assert.ok(staleCachedFallbackHits.length, 'Invalid cached surface metadata must fall back to a full collision search.');
assert.equal(staleCachedFallbackHits[0].stats.meshPairs, 1, 'A stale cached surface must retain the full BVH fallback.');

// Node-bound boxes belong to the JavaScript BVH; the engine path keeps them in Rust.
const nodeBoundsReuseSystem = new MeshCollisionSystem({ native: false });
const nodeBoundsReuseLeft = createBoxRoot(0);
const nodeBoundsReuseRight = createBoxRoot(0.5);
nodeBoundsReuseSystem.checkAll([nodeBoundsReuseLeft, nodeBoundsReuseRight], { now: 0, allowWarmHitReuse: false });
const nodeBoundsReuseCollider = nodeBoundsReuseSystem.meshCache.get(nodeBoundsReuseLeft)[0];
const nodeBoundsMap = nodeBoundsReuseCollider.nodeBounds;
const [nodeBoundsEntry] = nodeBoundsMap.values();
nodeBoundsReuseLeft.position.x = 0.05;
nodeBoundsReuseLeft.updateMatrixWorld(true);
nodeBoundsReuseSystem.hitMeshPairCache.clear();
nodeBoundsReuseSystem.checkAll([nodeBoundsReuseLeft, nodeBoundsReuseRight], {
    now: 500,
    allowWarmHitReuse: false
});
assert.equal(nodeBoundsReuseCollider.nodeBounds, nodeBoundsMap, 'Moving a collider must retain its allocated BVH node-bounds map.');
assert.equal(
    [...nodeBoundsReuseCollider.nodeBounds.values()].includes(nodeBoundsEntry),
    true,
    'Moving a collider must refresh existing node-bound boxes instead of allocating replacements.'
);

const staticLeft = createBoxRoot(0);
const staticRight = createBoxRoot(0.5);
const movingProbe = createBoxRoot(4);
const movingObstacle = createBoxRoot(4.5);
const partialRefreshSystem = new MeshCollisionSystem();
const partialRefreshRoots = [staticLeft, staticRight, movingProbe, movingObstacle];
partialRefreshRoots.forEach((root) => root.updateMatrixWorld(true));
const fullRefreshHits = partialRefreshSystem.checkAll(partialRefreshRoots);
assert.equal(fullRefreshHits.length, 2, 'The initial pass must cache both the static and moving collision pairs.');

movingProbe.position.x = 8;
movingProbe.updateMatrixWorld(true);
const partialRefreshHits = partialRefreshSystem.checkAll(partialRefreshRoots, {
    changedRoots: new Set([movingProbe])
});
assert.equal(partialRefreshHits.length, 1, 'A partial refresh must preserve the static collision while clearing the moved pair.');
assert.equal(
    partialRefreshSystem.lastStats.refreshedModelPairs,
    3,
    'A partial refresh must retest only model pairs that include a changed collision root.'
);

const viewerSource = await readFile(viewerModuleUrl, 'utf8');
const viewerHtml = readSimulationMarkup();
const autoPathTargetSource = viewerSource.slice(
    viewerSource.indexOf('function isAutoPathTargetInsideModel('),
    viewerSource.indexOf('function createAutoPathCollisionEvaluator(')
);
assert.match(
    autoPathTargetSource,
    /state\.collision\.system\?\.isPointInside\(obstacleModels, worldPoint\)/,
    'Automatic path planning must use exact mesh containment for target validation.'
);
assert.doesNotMatch(
    autoPathTargetSource,
    /setFromObject\(model\)/,
    'Automatic path planning must not classify target points using a model root AABB.'
);
assert.match(
    viewerSource,
    /const isAutoPathEndpoint = \(angles\) =>[\s\S]*?const isPathStateSafe = \(angles\) => isAutoPathEndpoint\(angles\) \|\| evaluator\.isSafe\(angles\)/,
    'Automatic path planning must allow taught endpoint contact while retaining collision checks for all non-endpoint states.'
);
assert.match(
    viewerSource,
    /const linearPath = await solveAutoPathLinear\([\s\S]*?if \(linearPath\)[\s\S]*?else if \(!settings\.holdOrientation && edgeIsSafe\(startAngles, planningTargetAngles\)\)/,
    'Automatic path planning must test the TCP straight route before falling back to a direct joint route.'
);
assert.match(
    viewerSource,
    /const updatedTargetIndex = program\.steps\.findIndex\(\(step\) => step\.id === targetStepId\)[\s\S]*?program\.steps\.splice\(updatedTargetIndex, 0, \.\.\.steps\)/,
    'Automatic path planning must insert generated detour points immediately before the selected target command.'
);
assert.match(
    viewerSource,
    /function getAutoPathPointSteps\([\s\S]*?isMotionPointMotion\(step\.motion\)/,
    'Automatic path planning must populate its endpoints from saved motion points.'
);
assert.match(
    viewerSource,
    /for \(let index = 1; index < path\.length - 1; index \+= 1\)/,
    'Automatic path application must keep the selected target command and insert only intermediate detour points.'
);
assert.match(
    viewerSource,
    /function buildAutoPathAxisEscapePoses\([\s\S]*?label: 'X\+'[\s\S]*?label: 'X-'[\s\S]*?label: 'Y\+'[\s\S]*?label: 'Y-'[\s\S]*?label: 'Z\+'[\s\S]*?label: 'Z-'/,
    'Automatic path planning must test all six Cartesian escape directions from the first collision.'
);
assert.match(
    viewerSource,
    /const userHintStates = program\.steps[\s\S]*?planJointWaypointGraph\(\{[\s\S]*?candidates: userHintStates/,
    'Automatic path planning must use existing motion points between the selected endpoints as avoidance hints.'
);
assert.match(
    viewerSource,
    /const hintStepIds = new Set\([\s\S]*?if \(hintStepIds\.size\)[\s\S]*?program\.steps\.splice\(updatedTargetIndex, 0, \.\.\.steps\)/,
    'Applying an optimized hinted route must replace the hint motion points instead of leaving a duplicate route.'
);
assert.match(viewerHtml, /id="auto-path-start"/i, 'Automatic path UI must expose a start motion-point selector.');
assert.match(viewerHtml, /id="auto-path-target"/i, 'Automatic path UI must expose a target motion-point selector.');
assert.match(
    viewerHtml,
    /id="model-transform-resize-handle"[^>]*role="separator"/i,
    'The model transform editor must expose a draggable split handle.'
);
assert.match(
    viewerSource,
    /function makeModelTransformSplitResizable\(/,
    'The model transform editor split handle must resize the model tree and transform editor.'
);
assert.match(viewerSource, /setTreeHeight\(treeRect\.height\)/, 'The model transform split handle must apply the dragged tree height.');
assert.match(viewerSource, /handle\.addEventListener\('pointerdown'/, 'The model transform split handle must receive pointer input.');
assert.match(viewerHtml, /id="auto-path-hold-orientation"[^>]*checked/i, 'Automatic path UI must enable TCP orientation hold by default.');
assert.doesNotMatch(
    viewerHtml,
    /data-auto-path-target=|data-auto-path-orientation=|data-auto-path-rotation=|id="auto-path-insert"|id="auto-path-motion"/i,
    'Automatic path UI must not require manual coordinates, insertion-position, or motion-type input.'
);
assert.doesNotMatch(
    viewerSource,
    /autoPathMotion|settings\.motion/,
    'Automatic path planning must decide MOVJ or MOVL without a user motion-type setting.'
);
assert.match(
    viewerSource,
    /holdOrientation:\s*el\.autoPathHoldOrientation\?\.checked !== false/,
    'Automatic path planning must preserve TCP orientation by default.'
);
assert.match(
    viewerSource,
    /const routeTargetPose = settings\.holdOrientation[\s\S]*?quaternion: startPose\.quaternion\.clone\(\)/,
    'Automatic path planning must use a fixed TCP orientation for held-orientation routes.'
);
assert.match(
    viewerSource,
    /function buildAutoPathCartesianWaypointPoses\([\s\S]*?add\(target\.x, start\.y, z\)[\s\S]*?add\(start\.x, target\.y, z\)/,
    'Automatic path planning must generate both X-first and Y-first Cartesian transition candidates.'
);
assert.match(
    viewerSource,
    /function solveAutoPathCartesianWaypointRoute\([\s\S]*?createAutoPathCartesianEdgeChecker\([\s\S]*?planJointWaypointGraph\(\{[\s\S]*?edgeIsSafe: cartesianEdgeIsSafe[\s\S]*?return \{ path, motion \}/,
    'Automatic path planning must connect multiple Cartesian waypoints using validated MOVL edges.'
);
assert.match(
    viewerSource,
    /if \(sampleIndex === samples && Array\.isArray\(finalAngles\)\)[\s\S]*?applyPlanningJointAngles\(robot, finalAngles\)/,
    'Cartesian path sampling must retain the selected IK branch at exact waypoint and target endpoints.'
);
assert.match(
    viewerSource,
    /const linearPath = await solveAutoPathLinear\([\s\S]*?if \(linearPath\)[\s\S]*?else if \(!settings\.holdOrientation && edgeIsSafe\(startAngles, planningTargetAngles\)\)[\s\S]*?path = \[startAngles\.slice\(\), planningTargetAngles\.slice\(\)\]/,
    'Automatic path planning must test the TCP straight route before falling back to a direct joint route.'
);
assert.match(
    viewerSource,
    /collectAutoPathTeachingCandidates\([\s\S]*?planJointWaypointGraph\(\{[\s\S]*?candidates: teachingCandidates\.map/,
    'Automatic path planning must build and connect collision-checked transition poses before random search.'
);
assert.match(
    viewerSource,
    /const changedRoots = new Set\(collisionModels\.filter\([\s\S]*?model === robot \|\| model\.userData\?\.attachmentHost === robot/,
    'Automatic path collision sampling must refresh only the moving robot and its attached tooling.'
);
assert.doesNotMatch(
    viewerSource,
    /splitJointPath\(/,
    'Automatic path planning must retain only collision-checked turning points instead of registering every sample as a teaching point.'
);
assert.match(
    viewerSource,
    /let requiredMotion = null;[\s\S]*?requiredMotion = 'MOVL';[\s\S]*?motion = requiredMotion \|\| \(movjPathIsSafe \? 'MOVJ' : 'MOVL'\)/,
    'A TCP-held Cartesian route must remain MOVL instead of being reclassified as a wrist-turning MOVJ route.'
);
assert.match(
    viewerSource,
    /const movjPathIsSafe = path\.every\([\s\S]*?motion = requiredMotion \|\| \(movjPathIsSafe \? 'MOVJ' : 'MOVL'\)/,
    'Automatic path planning must select MOVJ or MOVL from the collision result of the complete candidate path.'
);
assert.match(
    viewerSource,
    /targetOrientationWillChange[\s\S]*?solveAutoPathGoalCandidates\([\s\S]*?routeTargetPose[\s\S]*?const selectedCandidate = collisionFreeCandidate \|\| goalCandidates\[0\][\s\S]*?planningTargetAngles = selectedCandidate\.angles\.slice\(\)/,
    'Held-orientation planning must prefer a collision-free target configuration while still accepting a taught endpoint contact.'
);
assert.match(
    viewerSource,
    /path = appendAutoPathTarget\(path, planningTargetAngles, jointBounds\)/,
    'Automatic path planning must append the collision-checked target configuration selected for the route.'
);
assert.match(
    viewerSource,
    /targetConfigurationChanged \|\| endpointTcpSyncChanged[\s\S]*?syncMotionPointTcp\(targetStep, plannedTargetAngles, motion\)/,
    'Applying a held-orientation or TCP-adjusted route must update the selected target point instead of adding a final wrist-turning command.'
);
assert.match(
    viewerSource,
    /function resolveAutoPathPointPose\([\s\S]*?getAutoPathPointPoseAtJoints\(robot, angles\)[\s\S]*?needsSync: positionMismatch \|\| orientationMismatch/,
    'Automatic path planning must derive endpoint TCP poses from the selected joint targets and the active TCP profile.'
);
assert.match(
    viewerSource,
    /const endpointTcpSyncRequired = startEndpoint\.needsSync \|\| targetEndpoint\.needsSync[\s\S]*?state\.autoPath\.endpointTcpSyncRequired = endpointTcpSyncRequired/,
    'Automatic path planning must synchronize stale point TCP data when the active TCP profile has changed.'
);
assert.match(
    viewerSource,
    /verifyAutoPathTargetApproach\(/,
    'Automatic path planning must validate the final approach using the automatically selected motion.'
);
assert.match(
    viewerSource,
    /if \(motionChanged\) \{[\s\S]*?targetStep\.motion = motion;/,
    'Applying an automatic path must update the selected target command to the chosen motion.'
);
assert.match(
    viewerSource,
    /solveMovlSamples\(robot, motionStepTargetPose\(step, robot\), step\.name, \{[\s\S]*?isStateSafe:/,
    'Motion preflight must collision-check sampled MOVL states.'
);
assert.match(
    viewerSource,
    /autoPathJointEdgeChecker\(evaluator, autoPathJointBounds\(robot\)\)/,
    'Motion preflight must collision-check sampled MOVJ edges.'
);
assert.match(
    viewerSource,
    /const COLLISION_MODE = Object\.freeze\(\{[\s\S]*?OFF: 'off',[\s\S]*?STOP: 'stop',[\s\S]*?DISPLAY: 'display'/,
    'Collision detection must expose stop, display-only, and off modes.'
);
assert.match(
    viewerSource,
    /el\.btnToggleCollision\?\.addEventListener\('click', \(\) => \{[\s\S]*?setCollisionMode\(nextCollisionMode\(\)\)/,
    'The collision button must cycle through the three collision modes.'
);
assert.match(
    viewerSource,
    /function setCollisionMode\([\s\S]*?mode === COLLISION_MODE\.DISPLAY \? '충돌 감지 표시만'/,
    'The display-only mode must keep collision feedback while avoiding the stop action.'
);
assert.match(
    viewerSource,
    /const blockingMotionCollision = collisionStopsMotion\(\)[\s\S]*?getBlockingMotionCollision\(collision\)[\s\S]*?: null;/,
    'Display-only collision mode must not produce a blocking motion collision.'
);
assert.match(
    viewerSource,
    /collision:\s*\{[\s\S]*?enabled:\s*false,/,
    'New simulation sessions must keep collision detection disabled by default.'
);
assert.match(
    viewerHtml,
    /id="btn-toggle-collision"(?![^>]*class="active")[^>]*aria-pressed="false"/,
    'The collision toggle button must render as disabled on the initial page.'
);
assert.match(
    viewerSource,
    /outlineMode:\s*true,/,
    'New simulation sessions must show model outlines by default.'
);
assert.match(
    viewerHtml,
    /id="btn-toggle-outline"[^>]*class="active"[^>]*aria-pressed="true"/,
    'The outline toggle button must render as enabled on the initial page.'
);
const setupSceneSource = viewerSource.slice(
    viewerSource.indexOf('function setupScene()'),
    viewerSource.indexOf('function preventMiddleButtonAutoscroll')
);
assert.match(
    setupSceneSource,
    /state\.grid\.position\.z = 0;/,
    'The simulation grid must stay on the world XY plane.'
);
assert.match(
    setupSceneSource,
    /state\.grid\.renderOrder = -100;/,
    'The simulation grid must render before model geometry.'
);
assert.match(
    setupSceneSource,
    /material\.depthTest = true;[\s\S]*?material\.depthWrite = false;/,
    'The simulation grid must not write depth so model surfaces cover it.'
);
assert.match(
    viewerSource,
    /setCollisionModeState\(display\.collisionMode, display\.collisionEnabled === true\);/,
    'Workspace restore must preserve the three-state collision mode while supporting legacy boolean settings.'
);
assert.match(
    viewerSource,
    /display:\s*\{[\s\S]*?gridVisible: true,[\s\S]*?outlineMode: true,[\s\S]*?collisionMode: COLLISION_MODE\.OFF,[\s\S]*?collisionEnabled: false[\s\S]*?\}/,
    'Clean and legacy workspace defaults must show outlines while keeping collision detection disabled.'
);
assert.match(
    viewerSource,
    /const COLLISION_VISUAL_CLEAR_DELAY_MS = 180;/,
    'Collision feedback must debounce one-frame boundary misses.'
);
const collisionVisualLatchSource = viewerSource.slice(
    viewerSource.indexOf('function cancelCollisionVisualClearTimer('),
    viewerSource.indexOf('function collisionResultsKey(')
);
const visualState = {
    collision: {
        lastResult: null,
        lastVisualResult: null,
        lastVisualHitAt: 0,
        visualClearTimer: null,
        stopNotice: null
    }
};
let nextVisualTimerId = 1;
const visualTimers = new Map();
const visualUpdates = [];
let visualRenderRequests = 0;
const visualWindow = {
    setTimeout(callback, delay) {
        const id = nextVisualTimerId++;
        visualTimers.set(id, { callback, delay });
        return id;
    },
    clearTimeout(id) {
        visualTimers.delete(id);
    }
};
const createCollisionVisualLatch = new Function(
    'state',
    'window',
    'performance',
    'updateCollisionStatus',
    'requestRender',
    'asCollisionResults',
    'COLLISION_VISUAL_CLEAR_DELAY_MS',
    `${collisionVisualLatchSource}
    return { resolveCollisionVisualResult };`
);
const { resolveCollisionVisualResult: resolveVisualResultForTest } = createCollisionVisualLatch(
    visualState,
    visualWindow,
    { now: () => 0 },
    (result) => visualUpdates.push(result),
    () => { visualRenderRequests += 1; },
    (result) => (Array.isArray(result) ? result.filter(Boolean) : result ? [result] : []),
    180
);
const visualHit = { id: 'visual-hit' };
visualState.collision.lastResult = [visualHit];
visualState.collision.lastVisualResult = resolveVisualResultForTest([visualHit], { now: 100 });
visualState.collision.lastResult = [];
assert.deepEqual(
    resolveVisualResultForTest(null, { now: 180 }),
    [visualHit],
    'A short raw miss must retain the previous visual collision.'
);
assert.equal([...visualTimers.values()][0]?.delay, 100, 'Visual collision clearing must wait only for the remaining debounce interval.');
visualState.collision.lastResult = [visualHit];
visualState.collision.lastVisualResult = resolveVisualResultForTest([visualHit], { now: 220 });
assert.equal(visualTimers.size, 0, 'A reacquired collision must cancel the pending visual clear.');
visualState.collision.lastResult = [];
resolveVisualResultForTest(null, { now: 300 });
const pendingVisualClear = [...visualTimers.values()][0];
pendingVisualClear.callback();
assert.deepEqual(visualUpdates, [null], 'A sustained raw clear must eventually clear the visual collision.');
assert.equal(visualRenderRequests, 1, 'The delayed visual clear must request one final render.');
const collisionVisualSource = viewerSource.slice(
    viewerSource.indexOf('function cancelCollisionVisualClearTimer('),
    viewerSource.indexOf('function collisionInvolvesRobot(')
);
assert.match(
    collisionVisualSource,
    /if \(asCollisionResults\(state\.collision\.lastResult\)\.length \|\| state\.collision\.stopNotice\) return;/,
    'A delayed visual clear must be cancelled when a raw collision or stop latch is active.'
);
assert.match(
    viewerSource,
    /state\.collision\.lastResult = result;\s*updateCollisionStatus\(resolveCollisionVisualResult\(result, \{ now, immediate: force \}\)\);\s*return result;/,
    'Motion logic must retain the raw collision result while visual feedback is debounced separately.'
);
const collisionStatusSource = viewerSource.slice(
    viewerSource.indexOf('function updateCollisionStatus('),
    viewerSource.indexOf('function latchCollisionStopNotice(')
);
assert.doesNotMatch(
    collisionStatusSource,
    /state\.collision\.lastResult\s*=/,
    'Visual status updates must not overwrite the raw collision result used by motion logic.'
);
assert.match(
    viewerSource,
    /const rawResult = force \|\| changedRoots\.size === 0\s*\? state\.collision\.system\.checkAll\(collisionModels, \{ allowWarmHitReuse: false, pairFilter: isSimulationCollisionPair, meshPairFilter: shouldCheckSceneCollisionMeshes \}\)/,
    'A forced viewer scan must consume every collision hit without stale reuse.'
);
assert.doesNotMatch(viewerSource, /state\.collision\.system\??\.prepare\(collisionModels\)/);
assert.match(viewerSource, /if \(mode === COLLISION_MODE\.OFF && state\.collision\.enabled\) \{\s*state\.collision\.system\?\.clear\(\);/);
assert.match(
    viewerSource,
    /function collectCollisionHighlightMaterials\(result\)[\s\S]*?const attachedTools = new Set\(\)/,
    'Collision feedback must collect a de-duplicated set of attached Tools.'
);
assert.match(
    viewerSource,
    /attachedTools\.forEach\(\(model\) => \{[\s\S]*?model\.traverse\(/,
    'A Tool collision must colour every visible Tool mesh with one traversal per Tool.'
);
const collisionHighlightSource = viewerSource.slice(
    viewerSource.indexOf('function setCollisionMaterialHighlight('),
    viewerSource.indexOf('function setCollisionDebugForModel(')
);
assert.doesNotMatch(
    collisionHighlightSource,
    /needsUpdate/,
    'Collision colour and emissive uniform changes must not invalidate material programs.'
);
assert.match(
    viewerSource,
    /if \(state\.collision\.enabled\) state\.collision\.system\?\.prepare\(\[model\]\);\s*state\.models\.push\(model\);\s*state\.scene\.add\(model\);/,
    'Server-loaded models must prepare their collision BVHs while the loading flow is active.'
);
assert.match(
    viewerSource,
    /state\.models\.push\(importedModel\);\s*reportProgress\(90\);\s*markSceneCollisionDirty\(\);/,
    'Imported scene and Tool models must invalidate all collision pairs before interactive motion.'
);
assert.match(
    viewerSource,
    /if \(state\.collision\.enabled\) state\.collision\.system\?\.prepare\(\[robot\]\);\s*state\.models\.push\(robot\);\s*state\.scene\.add\(robot\);/,
    'Project-restored robots must prepare their collision BVHs before interactive motion.'
);
assert.match(
    viewerSource,
    /part\.visible = nextVisible; \}\);\s*markSceneCollisionDirty\(model\);/,
    'Changing part visibility must invalidate its collision pairs before the next collision frame.'
);
assert.match(viewerSource, /ignoredMotionCollisionKeys:\s*new Set\(\)/, 'Motion restart must track every existing collision pair.');
assert.match(viewerSource, /const currentCollisionResults = checkSceneCollisions\(\{ force: true \}\)/, 'Restart must accept the current collision pose.');
const animateSource = viewerSource.slice(viewerSource.indexOf('function animate('), viewerSource.indexOf('function onResize('));
const programStopSource = animateSource.slice(0, animateSource.indexOf('} else if (collisionFresh && asCollisionResults(collision).length && isVirtualControllerActive())'));
assert.doesNotMatch(programStopSource, /restoreCollisionSafeRobotPoses\(movingRobots\)/, 'Program collision stops must retain the detected pose.');

console.log('Mesh collision validation passed: transform-cache refresh, all-hit reporting, Tool/body detection, false-containment protection, BVH prewarming/reuse, cached-triangle rechecks, visual exit debounce, root-pair caching, and collision breakpoint flow.');
