import * as THREE from 'three';
import { finishVersion } from './step-surface-palette.mjs?v=20261216-large-2';
import { sameRanges } from './step-display-groups.mjs?v=20261216-large-2';

// Renderer-local, valid only across consecutive draws. A STEP assembly can
// have thousands of pivots. Reuse its actual studio finishes and packed
// buffers only after the normal render path has warmed and validated them.
// This is a list of render leaves, not a replacement for the editing tree.
const EMPTY = [];
const MIN_PARTS = 64;
// Cap retained validation records per renderer on scenes with many imports.
const MAX_NODES = 40_000;
const tmp = new THREE.Box3();
const projection = new THREE.Matrix4();
const frustum = new THREE.Frustum();
const sphere = new THREE.Sphere();

export function dimStudioOutline(line, outlines) {
    const m = line.material;
    outlines.push([line, m.opacity, line.geometry]);
    m.opacity *= m.color.getHex() === 0xfacc15 ? 0.6 : 0.12;
}

function eligible(root) {
    const info = root.userData;
    return info.uploaded && !info.manifest && !info.testModel
        && (info.sourceExtension === 'step' || info.sourceExtension === 'stp')
        && info.importedParts?.length >= MIN_PARTS && root.parent?.isScene;
}

function stamp(studio, solids) {
    return { offset: solids.length, faces: studio?.remainingFaces, shadow: studio?.shadowInputs.index };
}

function defaultMesh(mesh) {
    return mesh.userData.stepShapeId && mesh.frustumCulled && !mesh.isInstancedMesh && !mesh.isSkinnedMesh
        && !mesh.morphTargetInfluences && !mesh.customDepthMaterial && !mesh.userData.conduit
        && !mesh.userData.virtualVisionHelper && !mesh.userData.simulationSnapFaceOverlay
        && mesh.onBeforeRender === THREE.Object3D.prototype.onBeforeRender
        && mesh.onAfterRender === THREE.Object3D.prototype.onAfterRender
        && mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow;
}

function unchanged(saved) {
    const { source: m, version, color, emissive, intensity, roughness, metalness, shader } = saved;
    return m.visible && m.transparent === saved.transparent && !m.wireframe && m.opacity === saved.opacity
        && m.side === saved.side && m.shadowSide === saved.shadowSide && finishVersion(m) === version
        && !m.alphaTest && !m.alphaHash && !m.displacementMap && !m.clipShadows
        && m.color.equals(color) && m.emissive.equals(emissive) && m.emissiveIntensity === intensity
        && m.roughness === roughness && m.metalness === metalness && m.onBeforeCompile === shader;
}

function inside(box, camera) {
    if (!camera.parent && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const { min, max } = box;
    for (const plane of frustum.planes) {
        const { x, y, z } = plane.normal;
        if (x * (x < 0 ? max.x : min.x) + y * (y < 0 ? max.y : min.y)
            + z * (z < 0 ? max.z : min.z) + plane.constant <= 0) return false;
    }
    // The contact pass uses the same view, with a near plane of at least 5 mm.
    const e = camera.matrixWorldInverse.elements;
    return e[2] * (e[2] < 0 ? min.x : max.x) + e[6] * (e[6] < 0 ? min.y : max.y)
        + e[10] * (e[10] < 0 ? min.z : max.z) + e[14] < -5;
}

function allVisible(block, camera) {
    for (const source of block) {
        const { shape, mesh } = source;
        if (!shape.boundingSphere) shape.computeBoundingSphere();
        sphere.copy(shape.boundingSphere).applyMatrix4(mesh.matrixWorld);
        if (!frustum.intersectsSphere(sphere)) return false;
        sphere.center.applyMatrix4(camera.matrixWorldInverse);
        if (sphere.center.z - sphere.radius > -5) return false;
    }
    return true;
}

// Cancelling an imported pivot under a rotated parent sometimes leaves
// a rounding residue. Keep a group only when the model and model-view
// translations sent to GL still agree and all linear terms are identical.
function aligned(block, camera) {
    const a = block[0].mesh.matrixWorld.elements;
    const view = camera.matrixWorldInverse.elements;
    for (let j = 1; j < block.length; j++) {
        const b = block[j].mesh.matrixWorld.elements;
        for (let i = 0; i < 12; i++) if (a[i] !== b[i]) return false;
        for (let i = 0; i < 3; i++) {
            if (Math.fround(a[i + 12]) !== Math.fround(b[i + 12])) return false;
            const x = view[i], y = view[i + 4], z = view[i + 8], d = view[i + 12];
            if (Math.fround(x * a[12] + y * a[13] + z * a[14] + d)
                !== Math.fround(x * b[12] + y * b[13] + z * b[14] + d)) return false;
        }
    }
    return true;
}

class Assembly {
    constructor({ root, start, end }, studio, solids, replaced, packed, masked, clipped) {
        this.root = root;
        this.placement = root.matrixWorld.clone();
        this.start = start;
        this.end = end;
        this.bounds = new THREE.Box3();
        this.nodes = [];
        this.sources = [];
        this.materials = [];
        this.lines = [];
        this.retained = new Set();
        this.display = [];
        // Keep the renderer's normal scene / helper updates. Only the prepared
        // leaves have their exact world matrices from the original pivot chain.
        const pass = new THREE.Group();
        pass.updateMatrixWorld = () => {};
        pass.children = this.display;
        this.view = [pass];
        this.groups = [];
        this.active = [];
        this.original = root.children;
        this.rootCount = root.children.length;
        const ids = new Set();
        const entries = new Map();
        let cursor = start.offset;
        const visit = (object, index) => {
            if (this.nodes.length >= MAX_NODES || (object.layers.mask !== 1 && !masked.has(object))
                || (object.renderOrder && !object.isLine) || (!object.isMesh && object.castShadow)) return false;
            if (object !== root) this.nodes.push({
                object, parent: object.parent, index, visible: object.visible,
                children: object.children, length: object.children.length
            });
            if (!object.visible) return object !== root;
            if (object.isMesh) {
                const row = solids[cursor++];
                const id = object.userData.stepShapeId;
                if (!row || row[0] !== object || !defaultMesh(object) || ids.has(id)
                    || object.children.some(child => !child.userData.outlineSource)) return false;
                ids.add(id);
                if (clipped.has(object)) this.waitForFit = true;
                const [, originalMaterial, cast, receive, originalGeometry, shared] = row;
                const origin = replaced.get(object);
                const source = originalMaterial || object.material;
                const geometry = originalGeometry || origin?.[1] || object.geometry;
                const shape = studio ? studio.stepInstances.get(id) : geometry;
                if (!shape || !geometry.index || !geometry.attributes.normal || !shape.boundingBox
                    || geometry.drawRange.start || geometry.drawRange.count !== Infinity) return false;
                this.bounds.union(tmp.copy(shape.boundingBox).applyMatrix4(object.matrixWorld));
                const materials = Array.isArray(source) ? source : [source];
                for (const m of materials) {
                    if (!m?.color || !m.emissive || m.isMeshPhysicalMaterial || m.userData.catalogFinish
                        || m.alphaTest || m.alphaHash || m.displacementMap || m.clipShadows || m.wireframe
                        || !m.visible || (!studio && (m.transparent || m.opacity !== 1))) return false;
                    if (studio) {
                        const cached = studio.surfaces.get(m);
                        if (!cached || !cached.used) return false;
                        this.retained.add(cached);
                    }
                    this.materials.push({ source: m, version: finishVersion(m), color: m.color.clone(), emissive: m.emissive.clone(),
                        intensity: m.emissiveIntensity, roughness: m.roughness, metalness: m.metalness,
                        side: m.side, shadowSide: m.shadowSide, transparent: m.transparent, opacity: m.opacity,
                        shader: m.onBeforeCompile });
                }
                if (studio?.shapes.get(geometry)?.used) this.retained.add(studio.shapes.get(geometry));
                if (origin) this.retained.add(origin[2]);
                const { position, normal, color } = geometry.attributes;
                const item = {
                    mesh: object, id, geometry, source, cast, receive, shape, shared, position, normal, color, index: geometry.index,
                    pv: position.version, nv: normal.version, cv: color?.version, iv: geometry.index.version,
                    displayCast: object.castShadow, world: object.matrixWorld.clone(),
                    children: object.children, surface: object.material,
                    finish: Array.isArray(source) ? source.slice() : null,
                    ranges: Array.isArray(source) ? geometry.groups.map(g => ({ ...g })) : null,
                    display: object.geometry, masked: masked.has(object), block: null
                };
                this.sources.push(item);
                entries.set(object, item);
            } else if (object.isLineSegments && object.userData.outlineSource && !object.children.length) {
                this.lines.push(object);
            } else if (!object.isGroup) return false;
            return object.children.every(visit);
        };
        if (!visit(root, 0) || cursor !== end.offset || !this.sources.length) return;
        for (const members of packed) {
            if (!entries.has(members[0])) continue;
            const block = members.map(o => entries.get(o));
            if (block.some(entry => !entry)) return;
            for (const member of block) member.block = block;
            this.groups.push(block);
        }
        this.ready = this.sources.every(row => !row.masked || row.block);
        this.pose = new Float64Array(this.nodes.length * 10);
        this.savePose();
    }

    savePose() {
        let i = 0;
        for (const n of this.nodes) {
            const o = n.object;
            o.position.toArray(this.pose, i);
            o.quaternion.toArray(this.pose, i + 3);
            o.scale.toArray(this.pose, i + 7);
            i += 10;
        }
    }

    // Check the hierarchy and local poses together, before any child list
    // is temporarily shortened. A moving pivot still uses the same leaves.
    checkTree() {
        let offset = 0, moved = false;
        const pose = this.pose;
        this.checked = false;
        for (const n of this.nodes) {
            const o = n.object;
            if (o.children !== n.children || o.children.length !== n.length || o.parent !== n.parent
                || n.parent.children[n.index] !== o || o.visible !== n.visible || o.layers.mask !== 1
                || (o.renderOrder && !o.isLine) || (!o.isMesh && o.castShadow)) return false;
            if (moved) continue;
            const p = o.position, q = o.quaternion, s = o.scale;
            if (!o.matrixAutoUpdate || !o.matrixWorldAutoUpdate || o.matrixWorldNeedsUpdate
                || pose[offset] !== p.x || pose[offset + 1] !== p.y || pose[offset + 2] !== p.z
                || pose[offset + 3] !== q.x || pose[offset + 4] !== q.y || pose[offset + 5] !== q.z || pose[offset + 6] !== q.w
                || pose[offset + 7] !== s.x || pose[offset + 8] !== s.y || pose[offset + 9] !== s.z) moved = true;
            offset += 10;
        }
        this.checked = true;
        return !moved;
    }

    current(studio) {
        if (!this.checked || this.root.children !== this.original || this.root.children.length !== this.rootCount
            || this.root.layers.mask !== 1 || this.root.renderOrder || !this.root.visible
            || this.start.faces !== studio?.remainingFaces || this.start.shadow !== studio?.shadowInputs.index) return false;
        for (const s of this.sources) {
            const { mesh, geometry: g } = s;
            if ((studio && (mesh.castShadow !== s.cast || mesh.receiveShadow !== s.receive))
                || mesh.material !== s.source || mesh.geometry !== g || mesh.userData.stepShapeId !== s.id
                || !defaultMesh(mesh) || (!this.moved && !mesh.matrixWorld.equals(s.world))
                || g.index !== s.index || g.attributes.position !== s.position || g.attributes.normal !== s.normal
                || g.attributes.color !== s.color || g.drawRange.start || g.drawRange.count !== Infinity
                || s.pv !== s.position.version || s.nv !== s.normal.version || s.cv !== s.color?.version
                || s.iv !== s.index.version) return false;
            // Clipboard copies keep the source shape ID. Reuse the same
            // surface only while an earlier instance supplies it this frame.
            if (studio && (s.shared ? studio.stepInstances.get(s.id) !== s.shape : studio.stepInstances.has(s.id))) return false;
            if (s.finish && (s.finish.length !== s.source.length || s.finish.some((m, i) => m !== s.source[i])
                || !sameRanges(g.groups, s.ranges))) return false;
        }
        for (const m of this.materials) if (!unchanged(m)) return false;
        return true;
    }

    refreshPose(studio) {
        this.placement.copy(this.root.matrixWorld);
        this.bounds.makeEmpty();
        this.savePose();
        for (const s of this.sources) {
            s.world.copy(s.mesh.matrixWorld);
            this.bounds.union(tmp.copy(s.shape.boundingBox).applyMatrix4(s.world));
        }
        for (const block of this.groups) {
            block.checkPose = block.some(member => !member.world.equals(block[0].world));
        }
        if (studio) studio.shadowInputs.moved(this.start.shadow, this.end.shadow);
    }

    apply(studio, camera, outlines) {
        this.applied = true;
        if (this.moved) this.refreshPose(studio);
        if (studio) {
            studio.remainingFaces = this.end.faces;
            // current() verified the same caster inputs and the exact slot
            // occupied in the last successful frame. Later casters still run.
            studio.shadowInputs.index = this.end.shadow;
            studio.bounds.union(this.bounds);
        }
        for (const item of this.retained) item.used = true;
        const full = this.full = inside(this.bounds, camera);
        for (const block of this.groups) {
            block.expanded = (block.checkPose && !aligned(block, camera)) || (!full && !allVisible(block, camera));
        }
        for (const s of this.sources) {
            if (studio && !s.shared) studio.stepInstances.set(s.id, s.shape);
            const expanded = s.block?.expanded;
            if (s.masked && !expanded) continue;
            const mesh = s.mesh;
            this.active.push(s);
            mesh.geometry = expanded ? s.shape : s.display;
            if (studio) {
                mesh.material = s.surface;
                mesh.castShadow = s.displayCast;
                mesh.receiveShadow = true;
            }
            mesh.children = EMPTY;
            this.display.push(mesh);
        }
        if (studio) for (const line of this.lines) dimStudioOutline(line, outlines);
        this.root.children = this.view;
    }

    restore(studio) {
        this.applied = false;
        this.root.children = this.original;
        for (const s of this.active) {
            const mesh = s.mesh;
            mesh.geometry = s.geometry;
            if (studio) {
                mesh.material = s.source;
                mesh.castShadow = s.cast;
                mesh.receiveShadow = s.receive;
            }
            mesh.children = s.children;
        }
        this.active.length = this.display.length = 0;
    }
}

export class StepRenderPlan {
    constructor() {
        this.items = new Map();
        this.jobs = [];
        this.retry = new WeakMap();
    }

    // Three updates every child when the scene matrix is recomposed. During
    // camera navigation, update the top-level placement and reuse the verified
    // local transforms without recursing into thousands of unchanged pivots.
    updateWorld(scene) {
        let paused;
        for (const item of this.items.values()) {
            item.moved = true;
            if (item.root.parent === scene && item.root.children === item.original
                && item.root.children.length === item.rootCount && item.checkTree()) {
                (paused ??= []).push(item);
                item.root.children = EMPTY;
            }
        }
        try { scene.updateMatrixWorld(); }
        finally {
            if (paused) for (const item of paused) item.root.children = item.original;
        }
        if (paused) for (const item of paused) {
            item.moved = !item.root.matrixWorld.equals(item.placement);
            if (item.moved) item.root.updateMatrixWorld(true);
        }
    }

    begin(root, studio, camera, solids, outlines) {
        if (!eligible(root)) return;
        const item = this.items.get(root);
        // An assembly first seen at a close zoom may not yet have packs
        // for its off-screen parts. Complete them once it fits in the view.
        if (item?.current(studio) && !(item.waitForFit && !item.moved && inside(item.bounds, camera))) {
            item.used = true;
            item.apply(studio, camera, outlines);
            return true;
        }
        // A change can be detected after skipping an otherwise static tree.
        // Make the very first edited frame use its new world transforms.
        if (item && !item.moved) root.updateMatrixWorld(true);
        const retry = this.retry.get(root);
        if (retry) {
            this.retry.set(root, retry - 1);
            return;
        }
        const job = { root, start: stamp(studio, solids) };
        this.jobs.push(job);
        return job;
    }

    end(job, studio, solids) {
        if (job && job !== true) job.end = stamp(studio, solids);
    }

    capture(studio, solids, batches) {
        if (!this.jobs.length || !batches.ready) return;
        const masked = new Set(batches.masked), replaced = new Map(batches.replaced.map(row => [row[0], row]));
        let available = MAX_NODES;
        for (const item of this.items.values()) if (item.applied) available -= item.nodes.length;
        for (const job of this.jobs) {
            if (!job.end || job.end.offset - job.start.offset < MIN_PARTS) continue;
            if (job.end.offset - job.start.offset > available) continue;
            // A preview or diagnostic pass can install temporary draw hooks.
            // Skip it without deferring the next normal frame.
            if (!defaultMesh(solids[job.start.offset][0])) continue;
            const item = new Assembly(job, studio, solids, replaced, batches.packed, masked, batches.clipped);
            if (item.ready && item.nodes.length <= available) {
                item.used = true;
                this.items.set(job.root, item);
                available -= item.nodes.length;
            } else {
                // Edited or custom trees may be unsuitable for compaction.
                this.retry.set(job.root, 12);
            }
        }
    }

    addLines(lines, ready) {
        for (const item of this.items.values()) if (item.applied && !ready?.has(item)) {
            for (const line of item.lines) lines.push(line);
        }
    }

    showLines(ready) {
        for (const item of this.items.values()) if (item.applied) {
            const lines = ready?.has(item) ? item.outlinePlan.display : item.lines;
            for (const line of lines) if (line.visible) item.display.push(line);
        }
    }

    finish(ok, studio) {
        this.jobs.length = 0;
        for (const [root, item] of this.items) {
            if (item.applied) item.restore(studio);
            if (!item.used || !ok) this.items.delete(root);
            item.checked = item.used = false;
        }
    }
}
