import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import {
  combineStepParts,
  createCoordinateFrame,
  integrateStepMesh,
  measureStepGeometry,
  transformStepGeometry,
  requiresStepTopology,
  stepSourceDigest,
  pointInFrame
} from '../3_ToolSelector/tool-mass.mjs';

function createBoxMesh(x, y, z, offset = [0, 0, 0]) {
  const [ox, oy, oz] = offset;
  const points = [
    [0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0],
    [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]
  ].map(([px, py, pz]) => [px + ox, py + oy, pz + oz]);
  const triangles = [
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    3, 7, 6, 3, 6, 2,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5
  ];
  return {
    attributes: { position: { array: points.flat() } },
    index: { array: triangles }
  };
}

function nearlyEqual(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
}

const dimensions = [100, 200, 300];
const density = 7.85e-6;
const geometry = integrateStepMesh(createBoxMesh(...dimensions));
nearlyEqual(geometry.volumeMm3, 6_000_000, 1e-6, 'box volume');
geometry.centroidMm.forEach((value, axis) => nearlyEqual(value, dimensions[axis] / 2, 1e-9, `box centroid ${axis}`));

const identityFrame = createCoordinateFrame([0, 0, 0], [1, 0, 0], [0, 1, 0]);
const result = combineStepParts([{ geometry, densityKgPerMm3: density, enabled: true }], identityFrame);
const mass = dimensions.reduce((product, value) => product * value, density);
nearlyEqual(result.massKg, mass, 1e-12, 'box mass');

const expectedCenter = [
  mass * (dimensions[1] ** 2 + dimensions[2] ** 2) / 12 * 1e-6,
  mass * (dimensions[0] ** 2 + dimensions[2] ** 2) / 12 * 1e-6,
  mass * (dimensions[0] ** 2 + dimensions[1] ** 2) / 12 * 1e-6
];
expectedCenter.forEach((value, axis) => nearlyEqual(result.inertiaCenterKgM2[axis][axis], value, 1e-10, `center inertia ${axis}`));

const expectedOrigin = expectedCenter.map((value, axis) => {
  const otherAxes = [0, 1, 2].filter((candidate) => candidate !== axis);
  return value + mass * otherAxes.reduce((sum, otherAxis) => sum + (dimensions[otherAxis] / 2) ** 2, 0) * 1e-6;
});
expectedOrigin.forEach((value, axis) => nearlyEqual(result.inertiaOriginKgM2[axis][axis], value, 1e-10, `origin inertia ${axis}`));

const translatedGeometry = integrateStepMesh(createBoxMesh(...dimensions, [400, -150, 20]));
const translated = combineStepParts([{ geometry: translatedGeometry, densityKgPerMm3: density }], identityFrame);
nearlyEqual(translated.massKg, mass, 1e-10, 'translated mass invariance');
expectedCenter.forEach((value, axis) => nearlyEqual(translated.inertiaCenterKgM2[axis][axis], value, 1e-9, `translated center inertia ${axis}`));

const rotatedFrame = createCoordinateFrame([0, 0, 0], [0, 1, 0], [-1, 0, 0]);
const rotated = combineStepParts([{ geometry, densityKgPerMm3: density }], rotatedFrame);
nearlyEqual(rotated.inertiaCenterKgM2[0][0], expectedCenter[1], 1e-10, 'rotated Ixx');
nearlyEqual(rotated.inertiaCenterKgM2[1][1], expectedCenter[0], 1e-10, 'rotated Iyy');
nearlyEqual(rotated.inertiaCenterKgM2[2][2], expectedCenter[2], 1e-10, 'rotated Izz');

const toolPoint = pointInFrame([10, 20, 30], createCoordinateFrame([10, 10, 10], [1, 0, 0], [0, 1, 0]));
assert.deepEqual(toolPoint, [0, 10, 20]);

// Triangles for a single solid can be split across render chunks. In a
// translated frame the individual open chunks have opposite signed volumes.
const splitBox = createBoxMesh(10, 20, 30, [100, 200, 300]);
const chunks = [0, 1].map(chunkIndex => ({
  partId: 'a',
  chunkIndex,
  chunkCount: 2,
  positions: splitBox.attributes.position.array,
  indices: splitBox.index.array.slice(chunkIndex * 18, (chunkIndex + 1) * 18)
}));
const closed = measureStepGeometry(chunks.slice().reverse());
assert.equal(closed.source, 'closed-mesh');
nearlyEqual(closed.volumeMm3, 6000, 1e-7, 'signed chunk volume');
assert.deepEqual(closed.centroidMm, [105, 210, 315]);
assert.throws(() => measureStepGeometry(chunks.slice(1)), /Incomplete/);
assert.throws(() => measureStepGeometry([chunks[0], chunks[0]]), /duplicated/);
assert.throws(() => measureStepGeometry([{ ...chunks[0], chunkCount: 1 }]), /Open/);
assert.throws(() => measureStepGeometry([{ stepMass: { source: 'invalid' } }]), /Invalid STEP/);
assert.equal(measureStepGeometry([{ stepMass: { source: 'surface', solidCount: 0 } }]), null);

// The worker filters out sheets, preserves each solid's void-aware moments,
// checks validity and releases all occurrence handles even on failure.
const worker = { self: { addEventListener() {} }, console: { warn() {} } };
runInNewContext(readFileSync(new URL('../2_3DSimulation/step-import-worker.js', import.meta.url), 'utf8'), worker);
const released = [];
const kernel = {
  getSubShapes: (shape, type) => type === 'solid' ? shape : [],
  isValid: s => s.valid !== false,
  getVolume: s => s.volume,
  getCenterOfMass: s => ({ x: s.x, y: 0, z: 0 }),
  getInertia: () => [3, 0, 0, 0, 4, 0, 0, 0, 5],
  release: s => released.push(s)
};
const body = { volume: 5952, x: 10 };
const sheet = worker.measureStepSolids(kernel, []);
assert.equal(sheet.source, 'surface');
const properties = worker.measureStepSolids(kernel, [body, { ...body, x: 20 }]);
assert.equal(properties.solidCount, 2);
assert.equal(properties.centroidMm[0], 15);
assert.equal(properties.inertiaCentroidMm5[1][1], 8 + 2 * 5952 * 25);
assert.equal(worker.measureStepSolids(kernel, [body, { valid: false }]).source, 'invalid');
assert.equal(released.length, 4);
const stepMass = worker.combineStepSolids([properties, sheet]);
assert.equal(measureStepGeometry([{ ...chunks[0], stepMass }, chunks[1]]).volumeMm3, 11904);

// Flange frame (180° about Y, nonzero offset) and nonuniform scale with reflection.
const flange = transformStepGeometry(closed, [-1,0,0,0, 0,1,0,0, 0,0,-1,0, -26,8,101,1]);
assert.deepEqual(flange.centroidMm, [-131, 218, -214]);
nearlyEqual(flange.volumeMm3, closed.volumeMm3, 1e-7, 'flange volume invariance');
const reflected = transformStepGeometry(closed, [0,2,0,0, 3,0,0,0, 0,0,4,0, 0,0,0,1]);
const other = integrateStepMesh(createBoxMesh(60, 20, 120));
nearlyEqual(reflected.volumeMm3, other.volumeMm3, 1e-6, 'volume determinant');
for (let i = 0; i < 3; i++) {
  nearlyEqual(flange.inertiaCentroidMm5[i][i], closed.inertiaCentroidMm5[i][i], 1e-7, 'flange inertia');
  nearlyEqual(reflected.inertiaCentroidMm5[i][i], other.inertiaCentroidMm5[i][i], 1e-5, 'reflected inertia');
}
const encoder = new TextEncoder();
for (const token of ['BREP_WITH_VOIDS', 'OPEN_SHELL', 'SHELL_BASED_SURFACE_MODEL']) {
  assert.equal(requiresStepTopology(encoder.encode(' '.repeat(1024 * 1024 - 5) + token + '()').buffer), true);
}
assert.equal(requiresStepTopology(encoder.encode('MANIFOLD_SOLID_BREP()').buffer), false);
if (globalThis.crypto?.subtle) {
  assert.notEqual(await stepSourceDigest(encoder.encode('one')), await stepSourceDigest(encoder.encode('two')));
}
console.log('Tool Mode D mass-property validation passed.');
