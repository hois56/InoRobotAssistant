import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { parseStl } from '../../2_3DSimulation/stl-core.mjs';
import { decodeStudioPart } from '../../2_3DSimulation/studio-parts.mjs';

const models = new URL('../../2_3DSimulation/models/', import.meta.url);
const catalog = JSON.parse(readFileSync(new URL('models.json', models), 'utf8'));

test('각 로봇의 CAD 작업 영역이 베이스 기준 도달 반경과 상하 이동 범위에 맞는다', () => {
    for (const { folder, robotType, structure, limits } of catalog.filter(m => m.type === 'articulated-stl')) {
        const stl = new URL(folder + '/work_range.stl', models);
        const rawStl = existsSync(stl);
        let mesh;
        if (rawStl) {
            mesh = parseStl(readFileSync(stl)).geometry;
        } else {
            const binary = readFileSync(new URL(folder + '/work_range.bin.gz', models));
            mesh = decodeStudioPart(Uint8Array.from(gunzipSync(binary)).buffer, 0, 0, 1);
            assert.ok(mesh, folder + ' CAD data');
        }
        const vertices = mesh.attributes.position.array;
        let inner = Infinity, outer = 0, rear = Infinity, bottom = Infinity, top = -Infinity;
        for (let i = 0; i < vertices.length; i += 3) {
            const radius = Math.hypot(vertices[i], vertices[i + 1]);
            inner = Math.min(inner, radius);
            outer = Math.max(outer, radius);
            rear = Math.min(rear, vertices[i]);
            bottom = Math.min(bottom, vertices[i + 2]);
            top = Math.max(top, vertices[i + 2]);
        }
        const [a, b, c, d] = structure;
        const scara = robotType === 'scara';
        const maxJ2Rad = Math.min(90, Math.max(Math.abs(limits[1][0]), Math.abs(limits[1][1]))) * Math.PI / 180;
        const pl = robotType === 'palletizer';
        const reach = a + (scara ? b : b * Math.sin(maxJ2Rad) + (pl ? c + d : Math.hypot(c, d)));
        // The two original STL files approximate the outer arc with coarse chords.
        assert.ok(Math.abs(outer - reach) < (rawStl ? 5 : 1), folder + ' reach ' + outer);
        if (scara) {
            const [lower, upper] = limits[2];
            assert.ok(Math.abs(top - bottom - (upper - lower)) < 0.02, folder + ' J3 stroke');
            assert.ok(Math.abs(top) < 4, folder + ' J3 origin');
            if (folder === 'IR-S7-60Z20') {
                assert.ok(Math.abs(inner - 162.63) < 0.1 && Math.abs(rear + 492.46) < 0.1, 'S7 center and rear cutouts');
            }
        } else if (pl) {
            assert.ok(bottom < 0 && top > structure[5] + b - structure[4], folder + ' PL vertical reach');
        } else {
            assert.ok(bottom < 0 && top > reach, folder + ' vertical reach');
        }
    }
});
