import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeEquipmentDefinition, EQUIPMENT_IO_TYPES, equipmentCommandOptions } from '../../2_3DSimulation/equipment-core.mjs';
import { normalizeIoFunctionMapping } from '../../2_3DSimulation/io-function-mapping-core.mjs';

const make = extras => normalizeEquipmentDefinition({ id: 'table', type: 'ROTARY_CYLINDER', movingRef: 'rotor', ...extras });

test('로터리 실린더는 부호 있는 각도·동일한 복귀 속도·실린더 IO 명령을 보존한다', () => {
    assert.ok(EQUIPMENT_IO_TYPES.includes('ROTARY_CYLINDER'));
    assert.deepEqual(equipmentCommandOptions('ROTARY_CYLINDER'), equipmentCommandOptions('CYLINDER'));
    for (const angle of [-90, 90, -270, 360]) {
        const config = make({ axis: 'Y', rotationAngle: angle, speed: 45, reverseSpeed: 99, feedbackHome: 512, feedbackEnd: 513 });
        assert.equal(config.rotationAngle, angle); assert.equal(config.travel, Math.abs(angle));
        assert.equal(config.reverseSpeed, 45); assert.equal(config.axis, 'Y');
        assert.deepEqual(config.pivot, [null, null, null]);
        assert.deepEqual(normalizeEquipmentDefinition(JSON.parse(JSON.stringify(config))), config);
    }
    const config = make({ pivot: [null, 17, 0] });
    assert.equal(config.rotationAngle, 90); assert.deepEqual(config.pivot, [null, 17, 0]);
    const mapping = normalizeIoFunctionMapping({ id: 'm', action: 'ROTARY_CYLINDER', address: 605, gripObjectRef: 'equipment:table', equipmentCommand: 'REVERSE' });
    assert.equal(mapping.action, 'ROTARY_CYLINDER'); assert.equal(mapping.direction, 'OUT'); assert.equal(mapping.equipmentCommand, 'REVERSE');
    for (const angle of [0, 0.03, -3700, 'oops']) assert.throws(() => make({ rotationAngle: angle }));
    assert.throws(() => make({ externalAxis: 1, robotRef: 'robot' }), /E축/);
});
