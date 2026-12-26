// node tools/build-r26-motion-data.mjs <R26C2 SPC4 params_package/Standard/Body>
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('Supply the R26C2 SPC4 Standard/Body directory');
const directory = new URL('../2_3DSimulation/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('models/models.json', directory)));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const sources = [
    ['IR-R35-185', 'IR-R35-185S15-H1SD-INT_01741659', '820199b955434f61b0e9ce90ef6709a9e2e34f7b50c1d3fc746a5cc6b15ff72f'],
    ['IR-R50-250', 'IR-R50-250S7-H1N-TP-INT_01741577', 'f9c60afd408e89fd738641399cd149c332be16d4208598c49e4995c4181f78a2'],
    ['IR-R60-210', 'IR-R60-210S7-H1N-TP-INT_01741578', 'f15fc644fa6402ebb99593e1dcdd7ff6f61911ed0b36f9a9fbf39d01a6578b63'],
    ['IR-R80-210', 'IR-R80-210S7-H1N-TP-INT_01741579', '89492156d7a230850e69ec716fe21ab3b825a1a10cba908bfbe4c92dea116a9b'],
    ['IR-R130-310', 'IR-R130-310S7-H1N-TP-INT_01741580', '4b7e2168c43021a595654280cfe4908b6c2578eb31d34bf726e88849225fac4f'],
    ['IR-R170-270', 'IR-R170-270S7-H1N-TP-INT_01741581', '767a1fee6eeb780780568cfadf1fa5002f6f4b56ebf5425ff0e904bdc8a48598'],
    ['IR-R220-270', 'IR-R220-270S7-H1N-INT_01741582', '4378686f5f7919c4df26f98dfbb3d775f3923baf2fa0d4f5dea8095343a26167'],
    ['IR-R30-185', 'IR-R30-185S7-D1NH_01741003', 'b92a8f7559b63d9652b21313989956d41dd52bf1c65bca6a331ee35b840e1963'],
    ['IR-R35-320', 'IR-R35-320S7-H1NH_01741404', '17eb8741e7b3fbc3f35b5767ad5880d842dce3402cfcccf48e960f8739b60d83'],
    ['IR-R245-310', 'IR-R245-310S7-H1N-TP-INT_01741583', '60efa15919e2bf1aac42934f9ece6aeb051ad0a80b8d7196c0525b8d9dcac58d'],
    ['IR-R300-270', 'IR-R300-270S7-H1N-TP-INT_01741584', '525a034398bc5892b3fa6064e5a862bb75c1a05f34aebf612f5566b86a1fd92d'],
    ['IR-PL130-320S7', 'IR-PL130-320S7-H1S_01741505', '5ef46461abd5c49cb84f7df198079fd4d1716c0e25de57d65be0d14d5e2aef45'],
    ['IR-PL180-320S7', 'IR-PL180-320S7-H1S_01741503', '0965e900a1ab4dd250eafa8abc7647d0e6369a153ea99f5745b3290c8fc2f854']
];
const defaults = {}, records = {};
for (const [folder, id, hash] of sources) {
    const bytes = readFileSync(join(root, id, id + '.json'));
    assert.equal(sha256(bytes), hash, 'Unexpected R26C2 SPC4 Body file for ' + id);
    const {stRobotBody: body, stMotion, stJoint: joint} = JSON.parse(bytes.toString('utf8').trimStart());
    const robot = catalog.find(row => row.folder === folder);
    const axisCount = body.stBase.i32AxisNum;
    const axes = values => values.slice(0, axisCount);
    const structure = body.stKinematics.dRobotStructureParam;
    const best = body.stBest;
    assert.equal(body.cRobotName, id);
    const {stJoint, stCartesian} = stMotion.stPlayback;
    records[id] = {sourceSha256: hash, axisCount, playback: {stJoint, stCartesian}, rapidDefaults: best};
    assert.deepEqual(axes(joint.dNegLimit).map((min, i) => [min, joint.dPosLimit[i]]), robot.limits);
    assert.deepEqual(structure.slice(0, 6), robot.structure);
    if (robot.robotType === 'palletizer') {
        // The native six-axis and SCARA dynamics kernels do not implement PL parallel links.
        assert.equal(body.RobotType, 4180);
        assert.equal(axisCount, 4);
        assert.equal(robot.firmwareModel, id);
        continue;
    }
    const isIntVariant = id.includes('-INT_');
    assert.equal(axisCount, 6);
    assert.equal(body.RobotType, 6);
    assert.equal(best.key, 0);
    const {dStartJerk, dStopJerk} = body.stModalParams;
    // Retain the common six-axis planner's initialization and raw Body units.
    const parameters = {
        robotType: robot.robotType, axisCount, robotTypeCodeRaw: body.RobotType,
        kinematicVariant: null, joint2OffsetRadians: 0, kinematicStructure: structure,
        links: axes(body.stDynamics.stLink), installModeRaw: stMotion.stSpace.stInstall.stInstallMode,
        linkInputStage: 'packaged-raw-before-native-geometry-and-load-initialization',
        velocityDegPerSec: axes(best.defaultJointVel), accelerationDegPerSec2: axes(best.defaultJointAcc),
        jointMaxVelocityLimitRaw: axes(joint.dMaxVelLimit), jointPositiveLimitRaw: axes(joint.dPosLimit),
        jointNegativeLimitRaw: axes(joint.dNegLimit), jointGearRatioRaw: axes(joint.dRatio),
        couplingMatrixRaw: joint.dCoupParam, motorDirectionsRaw: axes(joint.i32MotorDir),
        screwLeadMm: null, nominalPayloadKg: body.stBase.u16LoadMass,
        ramp: {startMs: dStartJerk, stopMs: dStopJerk, statementPercent: 50},
        optimizationConfigKeyRaw: best.key, initialPlanningTorqueRatios: Array(axisCount).fill(2),
        mechanical: {
            massSlope: best.reserve2, referenceMassKg: best.reserve3, baseTimeMilliseconds: best.reserve1,
            referenceLengthMm: best.temperatureLimit[7], lengthSlopeMillisecondsPerMm: best.temperatureLimit[6]
        }
    };
    defaults[folder] = {
        modelName: id, catalogName: robot.name, sourceSha256: hash, isIntVariant,
        source: {firmware: 'R26C2SPC4', path: 'params_package/Standard/Body/' + id + '/' + id + '.json',
            sha256: hash, isIntVariant},
        ...parameters, planningParameterSha256: sha256(JSON.stringify(parameters))
    };
}
writeFileSync(new URL('rapid-model-r26.mjs', directory),
    '// Generated by tools/build-r26-motion-data.mjs from R26C2 SPC4 Standard/Body.\n'
    + 'export const R26_DEFAULTS = ' + JSON.stringify(defaults, null, 2) + ';\n');
writeFileSync(new URL('urdf/firmware-r26-motion.json', directory),
    JSON.stringify({firmware: 'R26C2SPC4', models: records}, null, 2) + '\n');
