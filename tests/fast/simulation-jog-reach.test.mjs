import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { outsideSixAxisReach } from '../../2_3DSimulation/inverse-kinematics.mjs';
import { nativeSixFlangeRotation, nativeSixTcpPositionMm } from '../../2_3DSimulation/robot-rapid-kinematics.mjs';

const three = readFileSync(new URL('../../3_ToolSelector/vendor/three/three.module.js', import.meta.url));
const { Matrix4, Quaternion, Vector3 } = await import('data:text/javascript;base64,' + three.toString('base64'));
const models = JSON.parse(readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url), 'utf8'));
const rotation = q => {
    const m = nativeSixFlangeRotation(q);
    return new Quaternion().setFromRotationMatrix(new Matrix4().set(
        ...m.slice(0, 3), 0, ...m.slice(3, 6), 0, ...m.slice(6), 0, 0, 0, 0, 1
    ));
};

test('모든 6축 모델의 최대 신장과 회전된 툴을 실제 관절 위치 기준으로 판정한다', () => {
    for (const model of models.filter(m => m.robotType === 'six-axis')) {
        const dimensions = model.structure.slice();
        dimensions[2] += model.wristAxisZOffset || 0;
        const [base, upper, elbow, forearm, wrist, height] = dimensions;
        const joints = [[0, 0, 0], [base, 0, height], [0, 0, upper], [0, 0, elbow],
            [forearm, 0, 0], [wrist, 0, 0]].map(p => ({ basePosition: new Vector3(...p) }));
        const flangeFrame = { position: new Vector3(), quaternion: rotation([0, 0, 0, 0, 0, 0]) };
        const tcpFrame = { position: new Vector3(90, -35, 220),
            quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.8) };
        const robot = { userData: { manifest: model, joints, flangeFrame, tcpFrame } };
        const outside = target => outsideSixAxisReach(robot, target, 0.001, Math.PI / 180000);
        for (const yaw of [0, -1.7, 2.5]) {
            const q = [yaw, -Math.PI / 2, Math.atan2(forearm, elbow), 0.7, -0.4, 1.2];
            const target = {
                position: new Vector3(...nativeSixTcpPositionMm(q, dimensions, tcpFrame.position.toArray())),
                quaternion: rotation(q).multiply(tcpFrame.quaternion)
            };
            assert.equal(outside(target), false, model.folder);
            const direction = new Vector3(Math.cos(yaw), Math.sin(yaw), 0);
            target.position.addScaledVector(direction, 0.0009);
            assert.equal(outside(target), false, model.folder);
            target.position.addScaledVector(direction, 0.1);
            assert.equal(outside(target), true, model.folder);
        }
    }
});
