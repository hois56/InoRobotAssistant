import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMovjDuration, calculateMovlDuration, createRapidMoveState } from '../../2_3DSimulation/motion-program-core.mjs';
import { auditSimulationMotion } from '../../tools/audit-simulation-motion.mjs';

const joints = [{ definition: { maxSpeed: 80, maxAcceleration: 100, maxDeceleration: 100 } }];

test('normal MOVJ duration observes acceleration and deceleration percentages independently', () => {
    const full = calculateMovjDuration([0], [10], joints, 100);
    const lowDec = calculateMovjDuration([0], [10], joints, 100, { acceleration: 100, deceleration: 10 });
    const lowAcc = calculateMovjDuration([0], [10], joints, 100, { accelerationPercent: 10, decelerationPercent: 100 });
    assert.ok(lowDec >= full * Math.sqrt(10) - 1e-10);
    assert.ok(Math.abs(lowAcc - lowDec) < 1e-10);
    assert.ok(calculateMovjDuration([0], [10], joints, 100, { deceleration: .5 }) >= full * Math.sqrt(200) - 1e-10);
    // Lower acceleration must not slow an already speed-limited long move.
    assert.equal(calculateMovjDuration([0], [10000], joints, 100, { acceleration: 10 }),
        calculateMovjDuration([0], [10000], joints, 100));
});

test('Cartesian and joint fallback planners honor separate SetAcc ratios, including 120%, without changing cruise speed', () => {
    const cart={maxSpeed:2000,maxAcceleration:100,stopDeceleration:100,maxRotationSpeed:100,maxRotationAcceleration:50,rotationStopDeceleration:50};
    for (const duration of [opts=>calculateMovlDuration(10,0,500,cart,opts),opts=>calculateMovlDuration(0,10,500,cart,opts),opts=>calculateMovjDuration([0],[10],joints,100,opts)]) {
        const full=duration({acceleration:100,deceleration:100});
        for (const low of [{acceleration:10,deceleration:100},{acceleration:100,deceleration:10}]) {
            assert.ok(Math.abs(duration(low)/full-Math.sqrt(10))<1e-8);
        }
        assert.ok(Math.abs(duration({acceleration:120,deceleration:120})/full-Math.sqrt(100/120))<1e-8);
    }
    assert.equal(calculateMovlDuration(2000,0,20,cart,{acceleration:10,deceleration:10}),calculateMovlDuration(2000,0,20,cart));
});

test('Rapid Move without an exact source respects catalog acceleration and instruction percentages', () => {
    const full = createRapidMoveState([0], [10], joints, 100, { enabled: true });
    const slow = createRapidMoveState([0], [10], joints, 50,
        { enabled: true, accelerationPercent: 20, decelerationPercent: 30 });
    assert.ok(full.maxProgressAcceleration <= 10);
    assert.ok(Math.abs(slow.maxProgressVelocity / full.maxProgressVelocity - .5) < 1e-10);
    assert.ok(Math.abs(slow.maxProgressAcceleration / full.maxProgressAcceleration - .2) < 1e-10);
    assert.ok(Math.abs(slow.maxProgressDeceleration / full.maxProgressDeceleration - .3) < 1e-10);
});

test('ordinary and Rapid Move data match their respective firmware records for all mapped models', () => {
    const rows = auditSimulationMotion();
    assert.equal(rows.length, 31);
    assert.equal(rows.filter(row => row.status === 'matched').length, 31);
    assert.deepEqual(rows.filter(row => row.status === 'source-selection-required').map(row => row.folder), []);
    assert.deepEqual(rows.filter(row => row.status === 'mismatch'), []);
});
