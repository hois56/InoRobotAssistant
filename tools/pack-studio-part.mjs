import { gzipSync } from 'node:zlib';

// Keep the exact float32 positions of shared seams. Delta coding the index
// stream and storing unit normals as signed 16-bit values reduces transfers.
export function packStudioPart(geometry) {
    const p = geometry.attributes.position.array, n = geometry.attributes.normal.array;
    const order = geometry.index.array;
    const remap = new Int32Array(p.length / 3).fill(-1);
    let vertices = 0;
    for (const i of order) if (remap[i] < 0) remap[i] = vertices++;
    const positions = new Float32Array(vertices * 3);
    const normals = new Int16Array(vertices * 3);
    for (let i = 0; i < remap.length; i++) {
        const v = remap[i];
        if (v < 0) continue;
        for (let k = 0; k < 3; k++) {
            positions[3 * v + k] = p[3 * i + k];
            normals[3 * v + k] = Math.round(32767 * Math.max(-1, Math.min(1, n[3 * i + k])));
        }
    }
    let last = 0;
    const indices = Int32Array.from(order, i => {
        const delta = remap[i] - last;
        last = remap[i];
        return delta;
    });
    const header = new Uint32Array([0x31505249, vertices, order.length, 0, 0, 0, 0]);
    for (const { materialIndex, count } of geometry.groups) header[3 + materialIndex] = count;
    const data = [header, positions, indices, normals].map(a => Buffer.from(a.buffer));
    return gzipSync(Buffer.concat(data), { level: 9 });
}
