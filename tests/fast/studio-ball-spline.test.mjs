import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from '../../3_ToolSelector/vendor/three/three.module.js';
import { parseStl } from '../../2_3DSimulation/stl-core.mjs';
import { refineCadSurface } from '../../2_3DSimulation/studio-geometry.mjs';
import { detailBallSpline } from '../../2_3DSimulation/studio-ball-spline.mjs';

const root = new URL('../../2_3DSimulation/models/', import.meta.url);
const models = JSON.parse(readFileSync(new URL('models.json', root)));

test('스카라 J4는 기종별 리드와 세로 홈을 유지하고 이미 나선이 있는 축은 보존한다', () => {
    for (const { folder, kinematicVariant, structure, robotType } of models) {
        if (!folder || robotType !== 'scara') continue;
        const [arm, forearm, , lead] = structure;
        const x = arm + (kinematicVariant === 'ceiling-scara' ? -forearm : forearm);
        const source = parseStl(readFileSync(new URL(folder + '/P4.stl', root))).geometry.attributes.position.array;
        const { positions, normals, indices } = refineCadSurface(source, null, null, null, 600_000, x, 0, true);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        g.setIndex(new THREE.BufferAttribute(indices, 1));
        const draw = budget => detailBallSpline(g, folder, 'J4', source.length / 9, x, lead, budget);
        if (folder === 'IR-S7-50Z20') {
            draw(indices.length / 3);
            assert.equal(g.index.array, indices);
            assert.equal(g.attributes.position.array, positions);
        }
        draw(600_000);
        if (folder.startsWith('IR-S25-') || folder === 'IR-S35-120Z42') {
            assert.equal(g.index.array, indices, folder);
            continue;
        }
        const mesh = new THREE.Mesh(g);
        const ray = new THREE.Raycaster();
        function radius(degrees, z) {
            const t = degrees * Math.PI / 180;
            const dir = new THREE.Vector3(Math.cos(t), Math.sin(t), 0);
            ray.set(new THREE.Vector3(x, 0, z).addScaledVector(dir, 17), dir.negate());
            const [hit] = ray.intersectObject(mesh, false);
            assert.ok(hit, folder + ' ' + [degrees, z]);
            return 17 - hit.distance;
        }
        const z = 10 * lead;
        const crest = radius(0, z + lead / 4);
        assert.ok(crest - radius(0, z) > 0.6, folder);
        assert.ok(crest - radius(90, z + lead / 4) > 0.6, folder);
        assert.ok(crest - radius(0, z + lead) > 0.6, folder);
        // Half a revolution returns to the other race only on a double-start screw.
        assert.equal(crest - radius(0, z + lead / 2) > 0.6, lead === 50, folder);
        const lower = lead === 50 || folder.includes('S60-') ? 95 : 54;
        assert.ok(Math.abs(crest - radius(0, lower)) < 0.02, folder);
        assert.ok(crest - radius(15, lower) > 0.25, folder);
        assert.equal(g.groups.reduce((sum, group) => sum + group.count, 0), g.index.count);
        assert.ok(g.index.array.every(i => i < g.attributes.position.count));
    }
});
