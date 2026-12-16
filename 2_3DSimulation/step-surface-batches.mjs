import * as THREE from 'three';
import { StepDisplayGroups, sameRanges, releaseCopy } from './step-display-groups.mjs?v=20261216-large-2';
import {
    defaultDraw, supportPalette, canPaint, paint, matchesPaint, PALETTE_BYTES, PALETTE_SIZE
} from './step-surface-palette.mjs?v=20261216-large-2';

// Only small, untextured STEP solids benefit enough to justify a second buffer.
const MAX_PART_BYTES = 512 * 1024;
const MAX_CACHE_BYTES = 84 * 1024 * 1024;
// A very small first batch also uploads thousands of individual parts
// that will be replaced a few frames later. Bound the first pass as well.
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

function sameFinish(a, b) {
    return a.type === b.type && a.color.equals(b.color) && a.emissive.equals(b.emissive)
        && a.emissiveIntensity === b.emissiveIntensity
        && a.metalness === b.metalness && a.roughness === b.roughness
        && a.clearcoat === b.clearcoat && a.clearcoatRoughness === b.clearcoatRoughness;
}

function sizeOfPart(mesh) {
    if (!mesh.userData.stepShapeId || mesh.layers.mask !== 1 || mesh.renderOrder || !mesh.frustumCulled
        || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences || mesh.customDepthMaterial
        || mesh.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow
        || mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender
        || mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return 0;
    const g = mesh.geometry, { position, normal, color } = g.attributes;
    if (!g.index || color || g.drawRange.start || g.drawRange.count !== Infinity
        || !position?.isBufferAttribute || !normal?.isBufferAttribute || position.count !== normal.count
        || position.itemSize !== 3 || normal.itemSize !== 3 || normal.normalized || position.normalized
        || !(position.array instanceof Float32Array) || !(normal.array instanceof Float32Array)) return 0;
    const bytes = g.index.array.byteLength + position.array.byteLength + normal.array.byteLength;
    if (bytes > MAX_PART_BYTES || position.count >= 65535) return 0;
    for (let node = mesh.parent; node; node = node.parent) if (node.isGroup && node.renderOrder) return 0;
    return bytes;
}

function pack(parts, vertices, indices, materials) {
    const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
    const triangles = new Uint16Array(indices);
    const shade = !materials.every(m => sameFinish(m, materials[0]));
    const slots = shade ? new Uint8Array(vertices).fill(255) : null;
    const sources = [];
    let base = 0, offset = 0, firstSlot = 0;
    for (const { geometry: g, material } of parts) {
        const { position, normal } = g.attributes, index = g.index.array;
        positions.set(position.array, base * 3);
        normals.set(normal.array, base * 3);
        let ranges = null;
        if (Array.isArray(material)) {
            // Opaque groups draw by material ID, then by their original order.
            // When two paints need the same vertex, retain the ordinary path.
            ranges = g.groups.map(group => ({ ...group }));
            let cursor = 0;
            for (const group of ranges) {
                if (group.start !== cursor || group.count <= 0 || group.count % 3 || !material[group.materialIndex]) return;
                cursor += group.count;
            }
            if (cursor !== index.length) return;
            const sorted = ranges.slice().sort((a, b) => a.materialIndex - b.materialIndex);
            for (const { start, count, materialIndex } of sorted) {
                const slot = firstSlot + materialIndex;
                for (let i = start; i < start + count; i++) {
                    const v = base + index[i];
                    if (slots && slots[v] !== 255 && slots[v] !== slot) return;
                    if (slots) slots[v] = slot;
                    triangles[offset++] = v;
                }
            }
            firstSlot += material.length;
        } else {
            for (const i of index) triangles[offset++] = base + i;
            slots?.fill(firstSlot, base, base + position.count);
            firstSlot++;
        }
        base += position.count;
        sources.push({ position, normal, index: g.index, pv: position.version, nv: normal.version, iv: g.index.version,
            ranges, slots: Array.isArray(material) ? material.length : 1 });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(triangles, 1));
    if (Array.isArray(parts[0].material)) geometry.addGroup(0, triangles.length, 0);
    geometry.computeBoundingSphere();
    const cost = shade ? paint(geometry, materials, slots) : 0;
    for (const attr of Object.values(geometry.attributes)) attr.onUpload(releaseCopy);
    geometry.index.onUpload(releaseCopy);
    return { geometry, sources, shade, bytes: positions.byteLength + normals.byteLength + triangles.byteLength + cost };
}

function current(parts, sources) {
    return parts.length === sources.length && parts.every(({ geometry: g, material }, i) => {
        const s = sources[i];
        if (s.ranges ? !Array.isArray(material) || material.length !== s.slots || !sameRanges(g.groups, s.ranges)
            : Array.isArray(material)) return false;
        return s.position === g.attributes.position && s.normal === g.attributes.normal && s.index === g.index
            && s.pv === s.position.version && s.nv === s.normal.version && s.iv === s.index.version;
    });
}

function match(a, b, allowPalette) {
    return a.shadowSide === b.shadowSide && (sameFinish(a, b) || (allowPalette && canPaint(a, b)));
}

export class StepSurfaceBatches {
    constructor(palette = false) {
        this.allowPalette = palette;
        this.plain = new WeakSet();
        this.groups = new StepDisplayGroups();
        this.shared = new Set();
        this.cache = new Map();
        this.bytes = 0;
        this.masked = [];
        this.clipped = new Set();
        this.packed = [];
        this.replaced = [];
        this.projection = new THREE.Matrix4();
        this.visible = new THREE.Frustum();
        this.depth = new THREE.Frustum();
    }

    // Both standard and studio mode use this path. A material is registered
    // before the contact pass attaches its own shader.
    register(material, program = material.onBeforeCompile) {
        if (program !== THREE.Material.prototype.onBeforeCompile || material.transparent || material.alphaHash
            || !defaultDraw(material)
            || material.side !== THREE.FrontSide || material.vertexColors || material.flatShading
            || material.wireframe || material.polygonOffset || material.clippingPlanes || material.alphaTest
            || !material.depthTest || !material.depthWrite || material.depthFunc !== THREE.LessEqualDepth
            || !material.colorWrite || material.stencilWrite || !material.toneMapped
            || Object.values(material).some(value => value?.isTexture)) return;
        if (this.allowPalette) supportPalette(material);
        this.plain.add(material);
    }

    apply(changed, camera, depthCamera) {
        if (!camera.layers.isEnabled(0) || camera.isArrayCamera) return;
        for (const [view, frustum] of [[camera, this.visible], [depthCamera, this.depth]]) {
            if (!view.parent && view.matrixWorldAutoUpdate) view.updateMatrixWorld();
            frustum.setFromProjectionMatrix(this.projection.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse));
        }
        this.remaining = MAX_FRAME_BYTES;
        let parts = [], vertices = 0, indices = 0, materials = [];
        const flush = () => {
            if (materials.length > 1 && !this.combine(parts, vertices, indices, materials)) {
                for (const part of parts) if (Array.isArray(part.material)) this.groups.apply(part, this.replaced);
            }
            parts = [];
            materials = [];
            vertices = indices = 0;
        };
        const eligible = (m, i, list) => this.plain.has(m) && m.visible && m.opacity === 1 && !m.transparent
            && !this.shared.has(m) && !m.vertexColors && !m.wireframe && !m.map && !m.alphaMap && !m.alphaTest
            && !m.flatShading && !m.clippingPlanes && m.side === THREE.FrontSide && m.depthTest && m.depthWrite
            && m.colorWrite && !m.polygonOffset && defaultDraw(m)
            && (!i || (m.id === list[0].id + i && match(list[0], m, this.allowPalette)));
        for (const [mesh] of changed) {
            const multi = Array.isArray(mesh.material);
            const list = multi ? mesh.material : [mesh.material];
            if (!list.length || list.length > PALETTE_SIZE || !list.every(eligible) || !sizeOfPart(mesh)) {
                if (parts.length) flush();
                if (multi) this.groups.apply(mesh, this.replaced);
                continue;
            }
            const previous = parts[parts.length - 1];
            // Keep the opaque sort order even where coplanar faces meet.
            if (previous && (list[0].id !== materials.at(-1).id + 1
                || previous.castShadow !== mesh.castShadow || previous.receiveShadow !== mesh.receiveShadow
                || previous.parent?.parent !== mesh.parent?.parent || !match(materials[0], list[0], this.allowPalette)
                || !previous.matrixWorld.equals(mesh.matrixWorld) || materials.length + list.length > PALETTE_SIZE
                || vertices + mesh.geometry.attributes.position.count >= 65535)) flush();
            parts.push(mesh);
            materials.push(...list);
            vertices += mesh.geometry.attributes.position.count;
            indices += mesh.geometry.index.count;
        }
        flush();
    }

    combine(parts, vertices, indices, materials) {
        const first = parts[0], source = first.geometry;
        let item = this.cache.get(source);
        if (item) {
            if (!current(parts, item.sources)) return;
            if (item.shade ? !matchesPaint(item.geometry, materials)
                : !materials.every(m => sameFinish(m, materials[0]))) return;
            item.used = true;
        }
        if (!parts.every(mesh => this.visible.intersectsObject(mesh) && this.depth.intersectsObject(mesh))) {
            this.clipped.add(first);
            return;
        }
        if (!item) {
            const bytes = vertices * 25 + indices * 2 + PALETTE_BYTES;
            if (bytes > this.remaining || this.bytes + bytes > MAX_CACHE_BYTES) return;
            item = pack(parts, vertices, indices, materials);
            if (!item) return;
            this.remaining -= item.bytes;
            this.bytes += item.bytes;
            this.cache.set(source, item);
            item.used = true;
        }
        // Mask only the solid, leaving its outline and child tools independent.
        this.replaced.push([first, source, item]);
        this.packed.push(parts);
        first.geometry = item.geometry;
        for (let i = 1; i < parts.length; i++) {
            this.masked.push(parts[i]);
            parts[i].layers.mask = 0;
        }
        return true;
    }

    get ready() { return this.remaining === MAX_FRAME_BYTES && this.groups.ready; }

    finish(all = false) {
        for (const [first, source] of this.replaced) first.geometry = source;
        this.replaced.length = 0;
        this.groups.finish(all);
        for (const mesh of this.masked) mesh.layers.mask = 1;
        this.masked.length = this.packed.length = 0;
        this.shared.clear();
        this.clipped.clear();
        for (const [source, item] of this.cache) {
            if (all || !item.used) {
                item.geometry.dispose();
                this.bytes -= item.bytes;
                this.cache.delete(source);
            }
            item.used = false;
        }
    }
}
