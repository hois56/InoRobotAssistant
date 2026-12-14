import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { measureScaraToolSeat } from '../../2_3DSimulation/collision-policy-core.mjs';
import { loadCollisionSystem } from '../support/load-collision-system.mjs';

const threeUrl = new URL('../../3_ToolSelector/vendor/three/three.module.js', import.meta.url).href;
const THREE = await import(threeUrl);
const { MeshCollisionSystem } = await loadCollisionSystem(threeUrl);

function random(seed) {
    let state = seed >>> 0;
    return () => {
        state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
        return state / 2 ** 32;
    };
}

function stlGeometry(file) {
    const stl = readFileSync(new URL(`../../2_3DSimulation/models/${file}`, import.meta.url));
    const count = stl.readUInt32LE(80);
    const positions = Float32Array.from({ length: count * 9 }, (_, i) => stl.readFloatLE(84 + Math.floor(i / 9) * 50 + 12 + i % 9 * 4));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return geometry;
}

const shapes = [
    () => new THREE.BoxGeometry(40, 30, 20),
    () => new THREE.SphereGeometry(18, 24, 16),
    () => new THREE.TorusKnotGeometry(14, 4, 96, 12),
    () => new THREE.CylinderGeometry(8, 12, 40, 20),
    () => new THREE.IcosahedronGeometry(16, 2),
    () => stlGeometry('IR-R10H-120/P2.stl')
];

function root(name, geometry, next, spread) {
    const group = new THREE.Group();
    group.name = name;
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.name = name + '/mesh';
    group.add(mesh);
    place(group, next, spread);
    return group;
}

function place(group, next, spread) {
    group.position.set((next() - 0.5) * spread, (next() - 0.5) * spread, (next() - 0.5) * spread);
    group.rotation.set(next() * Math.PI * 2, next() * Math.PI * 2, next() * Math.PI * 2);
    group.scale.set(0.6 + next(), 0.6 + next(), 0.6 + next());
    group.updateMatrixWorld(true);
}

function fixed(name, geometry) {
    const group = new THREE.Group();
    group.name = name;
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
    mesh.name = name + '/mesh';
    group.add(mesh);
    group.updateMatrixWorld(true);
    return group;
}

const describeHit = hit => [hit.objectA.name, hit.objectB.name, hit.meshA.name, hit.meshB.name, hit.kind,
    hit.triangleA, hit.triangleB, hit.point.x, hit.point.y, hit.point.z];
const describeStats = stats => [stats.modelPairs, stats.meshPairs, stats.triangleTests, stats.warmHitReuses, stats.cachedTriangleRechecks, stats.collisionCount];

function both(run) {
    const native = new MeshCollisionSystem();
    const reference = new MeshCollisionSystem({ native: false });
    return { native: run(native), reference: run(reference), native_system: native, reference_system: reference };
}

test('Rust collision BVH reports the same hits, points and triangle tests as the JavaScript reference', () => {
    let hits = 0, triangleTests = 0;
    for (const seed of [1, 7, 19, 42]) {
        const next = random(seed);
        const geometries = shapes.map(make => make());
        const roots = geometries.map((geometry, index) => root(`r${index}`, geometry, next, 70));
        const native = new MeshCollisionSystem();
        const reference = new MeshCollisionSystem({ native: false });
        for (let frame = 0; frame < 5; frame += 1) {
            const options = { now: frame * 100 };
            const left = native.checkAll(roots, options);
            const right = reference.checkAll(roots, options);
            assert.deepEqual(left.map(describeHit), right.map(describeHit), `seed ${seed} frame ${frame}`);
            assert.deepEqual(describeStats(native.lastStats), describeStats(reference.lastStats), `seed ${seed} frame ${frame} stats`);
            hits += left.length;
            triangleTests += native.lastStats.triangleTests;
            const moved = roots[frame % roots.length];
            place(moved, next, 50);
        }
        assert.ok([...native.geometryCache.values()].every(bvh => bvh.native), 'the engine builds every BVH');
        assert.ok([...reference.geometryCache.values()].every(bvh => !bvh.native));
        native.clear();
    }
    assert.ok(hits > 10 && triangleTests > 1000, `scenes exercise the narrow phase (${hits} hits, ${triangleTests} tests)`);
});

test('a collapsed STL facet cannot project onto a separated tilted tool face', () => {
    const triangle = (name, vertices) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        const group = fixed(name, g);
        group.rotation.set(0.24, -0.9, 0.31);
        group.position.set(120, -70, 300);
        group.updateMatrixWorld(true);
        return group;
    };
    const face = triangle('tool', [-22, 22, 0, -22, -22, 0, 22, 22, 0]);
    const facet = z => triangle('stop', [-13, 11, z, -12, 12, z, -11, 13, z]);
    const outside = triangle('point in bounds but outside face', [3, -4, 0, 3, -4, 0, 3, -4, 0]);
    const crossing = triangle('edge', [-13, 11, -1, -12, 12, 1, -11, 13, -1]);
    const coplanar = triangle('flush', [-13, 11, 0, -12, 12, 0, -10, 11, 0]);
    const { native, reference } = both(system =>
        [facet(5), outside, crossing, coplanar].flatMap(other =>
            [[other, face], [face, other]].map(roots => system.checkAll(roots).length)));
    assert.deepEqual(native, [0, 0, 0, 0, 1, 1, 1, 1]);
    assert.deepEqual(reference, native);
});

test('SCARA screw and stop contacts follow the real P3/P4 meshes in both collision engines', () => {
    const catalog = JSON.parse(readFileSync(new URL('../../2_3DSimulation/models/models.json', import.meta.url)));
    const models = catalog.filter(m => m.robotType === 'scara');
    assert.ok(models.length >= 17);
    for (const model of models) {
        const { folder, structure, kinematicVariant } = model;
        const tcp = [structure[0] + (kinematicVariant === 'ceiling-scara' ? -1 : 1) * structure[1], 0, 0];
        const carriage = model.j3Mesh ? stlGeometry(folder + '/P3.stl') : null;
        const spindle = stlGeometry(folder + '/P4.stl');
        const seat = measureScaraToolSeat(tcp, carriage, spindle);
        const stop = folder === 'IR-S4-40Z15' ? 26.7 : /^IR-G?S60-/.test(folder) ? 34 : 30;
        assert.ok(seat && Math.abs(seat.stop - stop) < 0.05, folder);
        const robot = new THREE.Group(), flange = new THREE.Group();
        robot.userData = { manifest: model, tcpFrame: {}, flangeFrame: flange, scaraToolSeat: seat };
        robot.add(flange);
        for (const geometry of [carriage, spindle].filter(Boolean)) {
            const link = new THREE.Mesh(geometry);
            link.position.set(-tcp[0], 0, 0);
            link.userData.collisionToolMountCarrier = true;
            robot.add(link);
        }
        const tool = fixed('clamp', new THREE.BoxGeometry(44, 44, 12));
        tool.userData = { placement: 'tcp', attachmentHost: robot };
        flange.add(tool);
        robot.rotation.set(0.24, -0.9, 0.31);
        robot.position.set(120, -70, 300);
        const { native, reference, native_system, reference_system } = both(system => {
            const scan = (z, reverse) => {
                tool.position.z = z - 6;
                robot.updateMatrixWorld(true);
                return system.checkAll(reverse ? [tool, robot] : [robot, tool]).length > 0;
            };
            const hits = [scan(stop, false), scan(stop + 2, true), scan(stop + 2.05, false), scan(stop, false)];
            tool.userData.placement = 'scene';
            delete tool.userData.attachmentHost;
            hits.push(scan(stop, true));
            tool.userData = { placement: 'tcp', attachmentHost: robot };
            return hits;
        });
        assert.deepEqual(native, [false, false, true, false, true], folder);
        assert.deepEqual(reference, native, folder);
        native_system.clear();
        reference_system.clear();
    }
});

test('containment, mount contact, point inside and surface distance match the JavaScript reference', () => {
    // A closed sphere entirely inside another reports containment, not a surface hit.
    const outer = fixed('outer', new THREE.SphereGeometry(30, 24, 16));
    const inner = fixed('inner', new THREE.SphereGeometry(5, 12, 8));
    [outer, inner].forEach(group => { group.position.set(2, -1, 3); group.updateMatrixWorld(true); });
    let { native, reference } = both(system => system.checkAll([outer, inner]).map(describeHit));
    assert.deepEqual(native, reference);
    assert.equal(native[0]?.[4], 'containment');

    // A robot base resting on a scene plate is permitted; pushing it into the plate is not.
    const robot = fixed('robot', new THREE.BoxGeometry(20, 20, 20));
    robot.userData.tcpFrame = new THREE.Object3D();
    robot.children[0].userData.collisionMountPlane = { z: -10, inwardSign: 1 };
    const plate = fixed('plate', new THREE.BoxGeometry(60, 60, 4));
    plate.userData.placement = 'scene';
    const outcomes = [];
    for (const depth of [-12, -11.5, -9.9]) {
        plate.position.set(0, 0, depth);
        plate.updateMatrixWorld(true);
        ({ native, reference } = both(system => system.checkAll([robot, plate]).map(describeHit)));
        assert.deepEqual(native, reference, `plate at ${depth}`);
        outcomes.push(native.length);
    }
    assert.deepEqual(outcomes, [0, 0, 1], 'resting on the plate is permitted, sinking into it is a collision');

    const next = random(5);
    const solids = [root('box', new THREE.BoxGeometry(30, 20, 10), next, 40), root('ball', new THREE.SphereGeometry(12, 20, 14), next, 40)];
    const points = Array.from({ length: 120 }, () => new THREE.Vector3((next() - 0.5) * 60, (next() - 0.5) * 60, (next() - 0.5) * 60));
    ({ native, reference } = both(system => points.map(point => system.isPointInside(solids, point))));
    assert.deepEqual(native, reference);
    assert.ok(native.some(Boolean) && native.some(inside => !inside));

    const near = root('near', new THREE.TorusKnotGeometry(10, 3, 64, 8), next, 60);
    const far = root('far', new THREE.CylinderGeometry(6, 6, 30, 16), next, 60);
    const distances = [0, 0.5, 2, 5, 10, 20, 40];
    ({ native, reference } = both(system => distances.map(distance => system.isWithinDistance(near, far, distance))));
    assert.deepEqual(native, reference);
});

test('geometry the engine declines keeps the JavaScript BVH and mixed pairs still match', () => {
    const broken = new THREE.SphereGeometry(10, 12, 8);
    const position = broken.getAttribute('position');
    // An unreferenced vertex after the indexed ones does not matter to either path,
    // but a NaN in a referenced vertex sends the geometry to the JavaScript BVH.
    position.setXYZ(0, NaN, 0, 0);
    const left = fixed('nan', broken);
    const right = fixed('ok', new THREE.BoxGeometry(12, 12, 12));
    right.position.set(6, 0, 0);
    right.updateMatrixWorld(true);
    const { native, reference, native_system: system } = both(system => system.checkAll([left, right]).map(describeHit));
    assert.deepEqual(native, reference);
    const kinds = [...system.geometryCache.values()].map(bvh => Boolean(bvh.native)).sort();
    assert.deepEqual(kinds, [false, true]);
});

test('surface distance detects intersecting triangle interiors even when vertices and edges are farther away', () => {
    function triangle(name, vertices) {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
        return fixed(name, geometry);
    }
    const pad = triangle('pad', [-40, -40, 0, 40, -40, 0, 0, 40, 0]);
    const workpiece = triangle('workpiece', [0, -10, -12, 0, -10, 12, 0, 10, 12]);
    const { native, reference } = both(system => [
        system.isWithinDistance(pad, workpiece, 0),
        system.isWithinDistance(pad, workpiece, 2)
    ]);
    assert.deepEqual({ native, reference }, { native: [true, true], reference: [true, true] });
});
