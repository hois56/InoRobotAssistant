import * as THREE from 'three';

// A single CAD part may alternate between two paints hundreds of times.
// In the opaque pass Three sorts these ranges by material ID. Concatenate
// ranges of the same material in their existing order, with a display-only
// index. Picking, BREP face ranges and exports still see the original index.
const CACHE_BYTES = 8 * 1024 * 1024;
const FRAME_BYTES = 1024 * 1024;

// Display buffers are owned by one WebGL context and rebuilt on restore.
// Drop their CPU copies as soon as Three has sent the data to the driver.
// Source geometry stays intact for editing, selection and serialization.
export function releaseCopy() {
    this.array = null;
}

function groupedIndex(g) {
    const counts = new Map();
    let cursor = 0;
    for (const { start, count, materialIndex } of g.groups) {
        if (start !== cursor || count % 3 || count <= 0) return;
        counts.set(materialIndex, (counts.get(materialIndex) || 0) + count);
        cursor += count;
    }
    if (counts.size === g.groups.length || cursor !== g.index.count) return;
    const result = new THREE.BufferGeometry();
    for (const [key, attribute] of Object.entries(g.attributes)) result.setAttribute(key, attribute);
    const input = g.index.array, index = new input.constructor(input.length);
    let offset = 0;
    for (const [i, n] of counts) {
        result.addGroup(offset, n, i);
        counts.set(i, offset);
        offset += n;
    }
    for (const { start, count, materialIndex } of g.groups) {
        const write = counts.get(materialIndex);
        index.set(input.subarray(start, start + count), write);
        counts.set(materialIndex, write + count);
    }
    result.setIndex(new THREE.BufferAttribute(index, 1).onUpload(releaseCopy));
    result.boundingSphere = g.boundingSphere;
    result.boundingBox = g.boundingBox;
    return result;
}

export function sameRanges(groups, saved) {
    return groups.length === saved.length && groups.every((o, i) => o.start === saved[i].start
        && o.count === saved[i].count && o.materialIndex === saved[i].materialIndex);
}

export class StepDisplayGroups {
    constructor() {
        this.cache = new Map();
        this.bytes = 0;
        this.remaining = FRAME_BYTES;
    }

    apply(mesh, replaced) {
        const g = mesh.geometry, materials = mesh.material;
        if (!mesh.userData.stepShapeId || !g.index || g.drawRange.start || g.drawRange.count !== Infinity
            || g.groups.length < 3 || g.index.array.byteLength > FRAME_BYTES || mesh.isSkinnedMesh
            || mesh.isInstancedMesh || mesh.morphTargetInfluences
            || mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
            || mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender
            || !materials.every(m => m && m.visible && !m.transparent && m.opacity === 1
                && m.depthTest && m.depthWrite && !m.wireframe && !m.isShaderMaterial && !m.transmission)
            || new Set(materials).size !== materials.length) return;
        let item = this.cache.get(g);
        if (item) {
            if (g.index !== item.index || g.index.version !== item.version || !sameRanges(g.groups, item.groups)
                || Object.keys(g.attributes).length !== Object.keys(item.display.attributes).length
                || Object.keys(g.attributes).some(k => g.attributes[k] !== item.display.attributes[k])) return;
        } else {
            const bytes = g.index.array.byteLength;
            if (bytes > this.remaining || this.bytes + bytes > CACHE_BYTES) return;
            const display = groupedIndex(g);
            if (!display) return;
            item = { index: g.index, version: g.index.version, groups: g.groups.map(o => ({ ...o })), display, bytes };
            this.cache.set(g, item);
            this.bytes += bytes;
            this.remaining -= bytes;
        }
        item.used = true;
        replaced.push([mesh, g, item]);
        mesh.geometry = item.display;
    }

    get ready() { return this.remaining === FRAME_BYTES; }

    finish(all) {
        this.remaining = FRAME_BYTES;
        for (const [g, item] of this.cache) {
            if (all || !item.used) {
                // The model owns the vertex buffers. This object owns only the index.
                item.display.attributes = {};
                item.display.dispose();
                this.bytes -= item.bytes;
                this.cache.delete(g);
            }
            item.used = false;
        }
    }
}
