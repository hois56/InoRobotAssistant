// Compatibility exports for the original cycle fixtures.
export const R7H_SOURCE = 'IR-R7H-90S5-C2H-INT_01741200';
export const R10_SOURCE = 'IR-R10-140S5-D1NH-INT_01741041';
export { planAdaptiveJoint as planR7hJoint, planPlaybackJoint as planR10Joint,
    planPlaybackLinear, planPlaybackLinear as planR7hLinear, transitionMilliseconds } from './spc25-motion.mjs';
