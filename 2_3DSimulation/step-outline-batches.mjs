import * as THREE from 'three';
import { releaseCopy } from './step-display-groups.mjs?v=20261216-large-2';

// Bound both retained GPU buffers and the work of warming a newly opened assembly.
const MAX_FLOATS = 196608;
const CACHE_BYTES = 32 * 1024 * 1024;
const FRAME_BYTES = 12 * 1024 * 1024;

function isModelOutline(line, geometry = line.geometry) {
    if (!line.isLineSegments || !line.userData.outlineSource || line.children.length) return false;
    const { material } = line;
    const position = geometry.attributes.position;
    return position?.isBufferAttribute && position.itemSize === 3 && !position.normalized
        && position.array instanceof Float32Array && position.count % 2 === 0
        && !geometry.index && geometry.drawRange.start === 0 && geometry.drawRange.count === Infinity
        && material.isLineBasicMaterial && material.transparent && !material.depthWrite && material.depthTest
        && material.depthFunc === THREE.LessEqualDepth && material.blending === THREE.NormalBlending
        && !material.map && !material.vertexColors && !material.toneMapped && !material.clippingPlanes
        && material.customProgramCacheKey() === 'clean-model-outline-depth-v1';
}

function sameStyle(a, b) {
    return a.opacity === b.opacity && a.linewidth === b.linewidth && a.color.equals(b.color);
}

function overlaps(depths, min, max) {
    let low = 0, high = depths.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (depths[mid] < min) low = mid + 1;
        else high = mid;
    }
    return low < depths.length && depths[low] <= max;
}

function pack(lines, length) {
    const sources = lines.map(line => line.geometry.attributes.position);
    const positions = new Float32Array(length);
    let offset = 0;
    for (const source of sources) {
        positions.set(source.array, offset);
        offset += source.array.length;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).onUpload(releaseCopy));
    // Keep the first line's transparent sort key. Enlarge its radius only:
    // every member has already passed its individual frustum test.
    const sphere = lines[0].geometry.boundingSphere.clone();
    for (const line of lines) {
        const other = line.geometry.boundingSphere;
        sphere.radius = Math.max(sphere.radius, sphere.center.distanceTo(other.center) + other.radius);
    }
    geometry.boundingSphere = sphere;
    return { geometry, sources, versions: sources.map(p => p.version), bytes: positions.byteLength };
}

export class StepOutlineBatches {
    constructor() {
        this.cache = new Map();
        this.bytes = 0;
        this.projection = new THREE.Matrix4();
        this.frustum = new THREE.Frustum();
        this.center = new THREE.Vector3();
        this.view = new THREE.Matrix4();
        this.other = new THREE.Matrix4();
    }

    dispose() {
        for (const item of this.cache.values()) item.geometry.dispose();
        this.cache.clear();
        this.bytes = 0;
    }

    depth(line) {
        const g = line.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        return this.center.copy(g.boundingSphere.center).applyMatrix4(line.matrixWorld).applyMatrix4(this.projection).z;
    }

    prepare(camera, objects, changed) {
        const blocks = [], lines = [];
        let primary, mixed = false, votes = 0;
        // The normal pass already collected these objects and updated their
        // world matrices. A locally visible child may have a hidden ancestor.
        next: for (const line of objects) {
            if (line.renderOrder !== 30 || line.material?.visible === false || !line.layers.test(camera.layers)) continue;
            let root;
            for (let node = line.parent; node; node = node.parent) {
                if (!node.visible) continue next;
                if (node.isGroup && node.renderOrder) return;
                if (node.userData.sourceExtension) root = node;
            }
            // Leave the entire pass alone for helpers in the same sort layer.
            if (!isModelOutline(line)) return;
            if (!votes) primary = line.material;
            if (sameStyle(primary, line.material)) votes++;
            else { votes--; mixed = true; }
            lines.push(line);
            if (!root || !line.parent.userData.stepShapeId || !line.frustumCulled) continue;
            const length = line.geometry.attributes.position.array.length;
            let block = blocks[blocks.length - 1];
            if (!block || block.root !== root || block.lines.length >= 32 || block.length + length > MAX_FLOATS) {
                block = { root, lines: [], length: 0 };
                blocks.push(block);
            }
            block.lines.push(line);
            block.length += length;
        }
        if (!blocks.length) return;
        if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
        this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        this.frustum.setFromProjectionMatrix(this.projection);
        // Three sorts transparent lines back to front by projected sphere
        // centre. Never move a line across a different colour or alpha, even
        // at equal depths. Normally only the selected part needs sorting.
        const depths = [];
        if (mixed) {
            for (const line of lines) if (!sameStyle(primary, line.material)) depths.push(this.depth(line));
            depths.sort((a, b) => a - b);
        }
        this.remaining = FRAME_BYTES;
        // Prefer the most draw calls saved per byte on first display.
        // Only the order of buffer preparation changes, never the order
        // of lines in a block or the transparent render list.
        if (!this.cache.size) blocks.sort((a, b) => a.length / a.lines.length - b.length / b.lines.length);
        for (const block of blocks) this.combine(block, camera, primary, depths, changed);
    }

    combine(block, camera, primary, depths, changed) {
        const { lines, length } = block;
        if (lines.length < 3 || !length) return;
        const first = lines[0], source = first.geometry;
        let item = this.cache.get(source);
        if (item) {
            if (item.sources.length !== lines.length || !lines.every((line, i) =>
                line.geometry.attributes.position === item.sources[i] && item.sources[i].version === item.versions[i])) return;
            item.used = true;
        }
        let min = Infinity, max = -Infinity, view;
        for (const line of lines) {
            if (!this.frustum.intersectsObject(line)) return;
            if (depths.length) {
                if (!sameStyle(primary, line.material)) return;
                const z = this.depth(line);
                min = Math.min(min, z);
                max = Math.max(max, z);
            }
            // Pivot cancellation can leave tiny differences in doubles. Use
            // exactly the Float32 model-view matrix WebGL would receive.
            if (!first.matrixWorld.equals(line.matrixWorld)) {
                view ??= this.view.multiplyMatrices(camera.matrixWorldInverse, first.matrixWorld).elements;
                const other = this.other.multiplyMatrices(camera.matrixWorldInverse, line.matrixWorld).elements;
                for (let i = 0; i < 16; i++) if (Math.fround(view[i]) !== Math.fround(other[i])) return;
            }
        }
        if (depths.length && overlaps(depths, min, max)) return;
        if (!item) {
            const bytes = length * Float32Array.BYTES_PER_ELEMENT;
            if (bytes > this.remaining || this.bytes + bytes > CACHE_BYTES) return;
            item = pack(lines, length);
            this.cache.set(source, item);
            this.remaining -= bytes;
            this.bytes += bytes;
            item.used = true;
        }
        block.source = source;
        changed.push(block);
        first.geometry = item.geometry;
        for (let i = 1; i < lines.length; i++) lines[i].visible = false;
    }

    // A fully visible assembly with one style can reuse its sorted groups.
    // Validate each instance separately so a partial view of one model does
    // not prevent reuse by neighbouring assemblies.
    reusable(plan, objects, camera) {
        if (!plan?.items.size || !camera.layers.isEnabled(0)) return;
        const ready = new Set();
        let primary;
        for (const item of plan.items.values()) {
            const saved = item.outlinePlan;
            if (!item.applied || !item.full || !saved) continue;
            const style = item.lines[0].material;
            const stable = saved.records.every(({ line, position, material, version, geometry, pv, matrix }) =>
                line.renderOrder === 30 && line.frustumCulled && line.material === material && material.visible
                && material.version === version && sameStyle(style, material) && line.geometry === geometry
                && geometry.attributes.position === position && position.version === pv && line.matrixWorld.equals(matrix));
            if (!stable || !saved.batches.every(b => this.cache.get(b.source) === b.batch)) continue;
            if (primary && !sameStyle(primary, style)) return;
            primary = style;
            ready.add(item);
        }
        // Other colours in this sort layer need the per-line depth checks.
        if (!ready.size) return;
        const compatible = o => o.renderOrder !== 30 || (isModelOutline(o) && sameStyle(primary, o.material));
        if (!objects.every(compatible)) return;
        for (const item of plan.items.values()) {
            if (item.applied && !ready.has(item) && !item.lines.every(compatible)) return;
        }
        return ready;
    }

    remember(plan, changed, ready) {
        if (!plan?.items.size) return;
        let map;
        for (const item of plan.items.values()) {
            if (!item.applied || !item.lines.length || ready?.has(item)) continue;
            item.outlinePlan = null;
            if (!item.full || this.remaining !== FRAME_BYTES) continue;
            map ??= new Map(changed.map(block => [block.lines[0], block]));
            const records = [], batches = [], display = [];
            const first = item.lines[0].material;
            for (const line of item.lines) {
                const material = line.material, b = map.get(line);
                // A displayed batch may already have released its CPU array.
                const geometry = b?.source || line.geometry;
                if (!sameStyle(first, material) || !isModelOutline(line, geometry) || line.renderOrder !== 30
                    || !line.frustumCulled || !material.visible || !line.matrixWorld.equals(line.parent.matrixWorld)) break;
                if (b && !b.lines.every(other => other.matrixWorld.equals(line.matrixWorld))) break;
                if (b) batches.push({ source: b.source, batch: this.cache.get(b.source), lines: [line] });
                if (line.visible) display.push(line);
                const position = geometry.attributes.position;
                records.push({ line, material, version: material.version, matrix: line.matrixWorld.clone(),
                    geometry, position, pv: position.version });
            }
            if (records.length === item.lines.length) item.outlinePlan = { records, display, batches };
        }
    }

    render(renderer, scene, camera, objects, plan) {
        const changed = [];
        try {
            const safe = renderer.sortObjects && !scene.overrideMaterial && !scene.fog && !camera.isArrayCamera;
            const ready = safe ? this.reusable(plan, objects, camera) : null;
            plan?.addLines(objects, ready);
            if (safe) {
                this.prepare(camera, objects, changed);
                this.remember(plan, changed, ready);
            }
            if (ready) for (const item of ready) {
                for (const b of item.outlinePlan.batches) {
                    changed.push(b);
                    b.batch.used = true;
                    b.lines[0].geometry = b.batch.geometry;
                }
            }
            plan?.showLines(ready);
            renderer.render(scene, camera);
        } finally {
            for (const { lines, source } of changed) {
                lines[0].geometry = source;
                for (let i = 1; i < lines.length; i++) lines[i].visible = true;
            }
            for (const [source, item] of this.cache) {
                if (!item.used) {
                    item.geometry.dispose();
                    this.bytes -= item.bytes;
                    this.cache.delete(source);
                }
                item.used = false;
            }
        }
    }
}
