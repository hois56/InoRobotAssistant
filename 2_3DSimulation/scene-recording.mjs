import * as THREE from 'three';
import { renderCopySource } from './render-copy.mjs?v=20261215-record-2';
import { deformScaraConduit } from './scara-conduit.mjs?v=20261215-record-2';
import { materialShaderBeforeAO } from './contact-ambient-occlusion.mjs?v=20261226-shadow-b5';

function sameValues(a, b) {
    if (!b || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
}

// Only moving objects need a pose per sample. Keep the end of a stationary
// interval so starting a move does not interpolate across the preceding wait.
class Keyframes {
    constructor(apply, recording) {
        this.apply = apply;
        this.recording = recording;
        this.keys = [];
        this.cursor = 0;
    }

    sample(values, cut = false) {
        const previous = this.keys[this.keys.length - 1];
        if (!previous || !sameValues(values, previous.values)) {
            const { time, previousTime, animated } = this.recording;
            if (previous && previousTime > previous.time) {
                this.keys.push({ time: previousTime, values: previous.values });
            }
            const key = { time, values: values.slice(), cut };
            this.keys.push(key);
            if (previous) animated.add(this);
            else this.apply(key.values, key.values, 0);
        }
    }

    play(time) {
        if (this.keys[this.cursor].time > time || this.keys[this.cursor + 2]?.time <= time) {
            let low = 0, high = this.keys.length;
            while (low < high) {
                const mid = Math.floor((low + high) / 2);
                if (this.keys[mid].time <= time) low = mid + 1; else high = mid;
            }
            this.cursor = Math.max(0, low - 1);
        } else if (this.keys[this.cursor + 1]?.time <= time) this.cursor++;
        const a = this.keys[this.cursor];
        const b = this.keys[this.cursor + 1];
        const fraction = b && !b.cut ? Math.max(0, (time - a.time) / (b.time - a.time)) : 0;
        this.apply(a.values, b?.values ?? a.values, fraction);
        // A held pose shares its values with the end key. Interpolated motion
        // must still be drawn at each output timestamp, even between samples.
        if (!b) return Infinity;
        return b.cut || a.values === b.values ? b.time : time;
    }
}

const position = new THREE.Vector3(), rotation = new THREE.Quaternion(), scale = new THREE.Vector3();
const nextRotation = new THREE.Quaternion();
const pose = new Array(10);
const mix = THREE.MathUtils.lerp;

function readPose(source) {
    if (source.matrixAutoUpdate) {
        source.position.toArray(pose, 0);
        source.quaternion.toArray(pose, 3);
        source.scale.toArray(pose, 7);
    } else {
        source.matrix.decompose(position, rotation, scale);
        position.toArray(pose, 0);
        rotation.toArray(pose, 3);
        scale.toArray(pose, 7);
    }
    return pose;
}

function applyPose(copy, a, b, t) {
    copy.position.set(mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t));
    copy.quaternion.fromArray(a, 3).slerp(nextRotation.fromArray(b, 3), t);
    copy.scale.set(mix(a[7], b[7], t), mix(a[8], b[8], t), mix(a[9], b[9], t));
}

function copyNode(source) {
    const view = renderCopySource(source);
    let copy;
    if (source.isScene || source.isLight || source.isCamera || source.isSkinnedMesh || source.isInstancedMesh) {
        copy = view.clone(false);
    } else {
        const Type = source.isMesh ? THREE.Mesh : source.isLineSegments ? THREE.LineSegments
            : source.isLineLoop ? THREE.LineLoop : source.isLine ? THREE.Line
            : source.isPoints ? THREE.Points : source.isSprite ? THREE.Sprite
            : source.isBone ? THREE.Bone : THREE.Group;
        copy = (source.geometry && !source.isSprite
            ? new Type(source.geometry, source.material) : new Type()).copy(view, false);
    }
    copy.matrixAutoUpdate = true;
    copy.matrixWorldAutoUpdate = true;
    // Only retain the display hints required for replay, never the live robot.
    if (source.userData.manifest) {
        const { robotType, kinematicVariant, workRadius, structure } = source.userData.manifest;
        copy.userData.manifest = { robotType, kinematicVariant, workRadius, structure: structure?.slice() };
    }
    if (source.userData.conduit?.anchor?.isVector3 && source.userData.fitting?.inlet) {
        const { anchor, sourceSpan } = source.userData.conduit;
        copy.userData.conduit = { anchor: anchor.clone(), sourceSpan };
        copy.userData.fitting = source.userData.fitting;
    }
    for (const key of ['sourceExtension', 'testModel', 'robotAssetFolder', 'outlineSource', 'stepShapeId',
        'robotLogoMaterialIndex', 'robotLogoProjection',
        'virtualVisionHelper', 'simulationSnapFaceOverlay']) {
        if (source.userData[key]) copy.userData[key] = source.userData[key];
    }
    return copy;
}

function updateBuffer(source, copy, previous, addEvent) {
    const data = source.array;
    let first = 0, end = data.length;
    while (first < end && data[first] === previous[first]) first++;
    while (end > first && data[end - 1] === previous[end - 1]) end--;
    if (end === first) return;
    const changed = data.slice(first, end);
    previous.set(changed, first);
    addEvent(() => { copy.array.set(changed, first); copy.needsUpdate = true; });
}

export class SceneRecording {
    constructor(getBeltAnimation) {
        this.getBeltAnimation = getBeltAnimation;
        this.nodes = new Map();
        this.materials = new Map();
        this.geometries = new Map();
        this.animated = new Set();
        this.events = [];
        this.nextEvent = 0;
        this.serial = 0;
        this.time = 0;
        this.playbackNodes = [];
        this.resources = [];
        this.rewindBuffers = [];
        this.modelRoots = new Set();
    }

    event = apply => { this.events.push({ time: this.time, apply }); };

    material(source) {
        let entry = this.materials.get(source);
        if (!entry) {
            const copy = renderCopySource(source).clone();
            this.resources.push(copy);
            if (source.userData.catalogFinish) copy.userData.catalogFinish = source.userData.catalogFinish;
            const belt = this.getBeltAnimation(source);
            const shader = materialShaderBeforeAO(source);
            const travel = { value: belt?.travel.value ?? 0 };
            copy.onBeforeCompile = function(program, renderer) {
                shader.call(this, program, renderer);
                if (belt) program.uniforms.conveyorTravel = travel;
            };
            const cacheKey = source.customProgramCacheKey();
            copy.customProgramCacheKey = () => cacheKey;
            entry = { copy, belt };
            if (belt) entry.phase = new Keyframes(([a], [b], t) => {
                const delta = b - a;
                travel.value = a + t * (delta - Math.round(delta / belt.length) * belt.length);
            }, this);
            this.materials.set(source, entry);
        }
        if (entry.serial !== this.serial) {
            entry.serial = this.serial;
            const { color, emissive, opacity, transparent, visible, wireframe, depthWrite, emissiveIntensity } = source;
            const last = entry.style;
            if (!last || color?.r !== last[0] || color?.g !== last[1] || color?.b !== last[2]
                || emissive?.r !== last[3] || emissive?.g !== last[4] || emissive?.b !== last[5]
                || opacity !== last[6] || transparent !== last[7] || visible !== last[8]
                || wireframe !== last[9] || depthWrite !== last[10] || emissiveIntensity !== last[11]) {
                const style = entry.style = [color?.r, color?.g, color?.b, emissive?.r, emissive?.g, emissive?.b,
                    opacity, transparent, visible, wireframe, depthWrite, emissiveIntensity];
                const copy = entry.copy;
                this.event(() => {
                    copy.color?.fromArray(style);
                    copy.emissive?.fromArray(style, 3);
                    [copy.opacity, copy.transparent, copy.visible, copy.wireframe, copy.depthWrite, copy.emissiveIntensity] = style.slice(6);
                    copy.needsUpdate = true;
                });
            }
            if (entry.belt) entry.phase.sample([entry.belt.travel.value], this.discontinuous);
        }
        return entry.copy;
    }

    geometry(mesh) {
        const source = mesh.geometry;
        let entry = this.geometries.get(source);
        if (!entry) {
            const mutable = Object.entries(source.attributes).filter(([, attribute]) =>
                !attribute.isInterleavedBufferAttribute && (attribute.usage === THREE.DynamicDrawUsage || attribute.count <= 64));
            // Large CAD vertex buffers are shared. Mutable path/guide buffers
            // retain only the changed ranges while recording.
            const copy = source.isInstancedBufferGeometry ? new THREE.InstancedBufferGeometry() : new THREE.BufferGeometry();
            if (source.isInstancedBufferGeometry) copy.instanceCount = source.instanceCount;
            copy.index = source.index;
            copy.attributes = { ...source.attributes };
            copy.morphAttributes = source.morphAttributes;
            copy.morphTargetsRelative = source.morphTargetsRelative;
            copy.groups = source.groups.slice();
            copy.boundingBox = source.boundingBox?.clone() ?? null;
            copy.boundingSphere = source.boundingSphere?.clone() ?? null;
            this.resources.push(copy);
            const buffers = [];
            entry = { copy, buffers };
            // A SCARA hose is a deterministic deformation of its authored
            // mesh. Keep two socket coordinates per change, not two complete
            // vertex buffers per frame. Only the replay attributes are written.
            const { conduit, fitting } = mesh.userData;
            if (conduit?.originalPositions && conduit.originalNormals && fitting?.inlet
                && source.attributes.position?.usage === THREE.DynamicDrawUsage
                && source.attributes.normal?.usage === THREE.DynamicDrawUsage
                && Number.isFinite(conduit.lastX) && Number.isFinite(conduit.lastY)) {
                entry.conduit = conduit;
                const replay = { ...conduit };
                entry.socket = new Keyframes(([x, y]) => {
                    deformScaraConduit(copy, replay, fitting.inlet, x, y);
                }, this);
            }
            for (const [name, attr] of mutable) {
                copy.setAttribute(name, attr.clone());
                if (entry.socket && (name === 'position' || name === 'normal')) continue;
                buffers.push({ attr, copy: copy.attributes[name], last: attr.array.slice(), version: attr.version });
            }
            this.geometries.set(source, entry);
        }
        if (entry.serial !== this.serial) {
            entry.serial = this.serial;
            const { copy } = entry;
            if (entry.socket) {
                const { lastX, lastY } = entry.conduit;
                entry.socket.sample([lastX, lastY], true);
            }
            for (const buffer of entry.buffers) {
                if (buffer.attr.version === buffer.version) continue;
                buffer.version = buffer.attr.version;
                if (!buffer.tracked) {
                    buffer.tracked = true;
                    this.rewindBuffers.push({ geometry: copy, attribute: buffer.copy, initial: buffer.last.slice() });
                }
                updateBuffer(buffer.attr, buffer.copy, buffer.last, this.event);
                this.event(() => { copy.boundingSphere = null; copy.boundingBox = null; });
            }
            const { start, count } = source.drawRange;
            if (entry.start !== start || entry.count !== count) {
                entry.start = start;
                entry.count = count;
                this.event(() => copy.setDrawRange(start, count));
            }
        }
        return entry.copy;
    }

    visit(source, parent) {
        let node = this.nodes.get(source);
        const firstVisit = !node;
        if (firstVisit) {
            const copy = copyNode(source);
            this.playbackNodes.push(copy);
            node = { copy, pose: new Keyframes((a, b, t) => applyPose(copy, a, b, t), this) };
            this.nodes.set(source, node);
        }
        if (node.seen === this.serial) return node.copy;
        node.seen = this.serial;
        const copy = node.copy;
        const reparented = node.parent !== parent;
        if (reparented) {
            node.parent = parent;
            this.event(() => { if (parent) parent.add(copy); else copy.removeFromParent(); });
        }
        // Static CAD nodes use local matrices. Decomposing thousands of identical
        // transforms on every tick competes with the live simulation.
        if (source.matrixAutoUpdate || !node.matrix?.equals(source.matrix)) {
            node.matrix = source.matrixAutoUpdate ? null : (node.matrix ?? new THREE.Matrix4()).copy(source.matrix);
            node.pose.sample(readPose(source), this.discontinuous || (reparented && node.pose.keys.length > 0));
        }
        if (node.visible !== source.visible || node.layers !== source.layers.mask) {
            const visible = node.visible = source.visible, layers = node.layers = source.layers.mask;
            this.event(() => { copy.visible = visible; copy.layers.mask = layers; });
        }
        if (source.geometry) {
            const geometry = this.geometry(source);
            if (node.geometry !== geometry) {
                node.geometry = geometry;
                this.event(() => { copy.geometry = geometry; });
            }
        }
        if (source.material) {
            const material = source.material;
            if (Array.isArray(material)) {
                const previous = node.material;
                let values = Array.isArray(previous) && previous.length === material.length ? previous : new Array(material.length);
                for (let i = 0; i < material.length; i++) {
                    const value = this.material(material[i]);
                    if (value === values[i]) continue;
                    if (values === previous) values = previous.slice();
                    values[i] = value;
                }
                if (values !== previous) {
                    node.material = values;
                    this.event(() => { copy.material = values; });
                }
            } else {
                const value = this.material(material);
                if (node.material !== value) {
                    node.material = value;
                    this.event(() => { copy.material = value; });
                }
            }
        }
        // Mesh.copy starts with live references. Release them even when the
        // user keeps the last take without ever opening its preview.
        if (firstVisit) {
            if (node.geometry) copy.geometry = node.geometry;
            if (node.material) copy.material = node.material;
        }
        if (source.morphTargetInfluences?.length) {
            node.morphs ??= new Keyframes((a, b, t) => a.forEach((v, i) => { copy.morphTargetInfluences[i] = mix(v, b[i], t); }), this);
            node.morphs.sample(source.morphTargetInfluences, this.discontinuous);
        }
        for (const child of source.children) {
            if (!child.isTransformControls) this.visit(child, copy);
        }
        return copy;
    }

    // The render scheduler can extend a stationary interval without visiting
    // any objects. All tracks use its end as the next interpolation boundary.
    hold(time) {
        this.time = time;
        this.serial++;
    }

    sample(scene, camera, time, models = [], discontinuous = false, highQuality = false, capture = false) {
        this.previousTime = this.time;
        this.hold(time);
        if (this.lastHighQuality !== highQuality) {
            this.lastHighQuality = highQuality;
            this.event(() => { this.highQuality = highQuality; });
        }
        this.discontinuous = discontinuous;
        const sceneCopy = this.visit(scene, null);
        if (this.sourceScene !== scene || this.lastBackground !== scene.background || this.lastCapture !== capture) {
            // A background change is a cut. Seeking backwards must restore the
            // prior backdrop, exposure and studio rendering mode together.
            const background = this.sourceScene === scene ? scene.background?.clone() ?? null : sceneCopy.background;
            const exposureScale = capture ? scene.background?.userData?.exposureScale ?? 1 : 1;
            if (background?.isTexture) this.resources.push(background);
            this.lastBackground = scene.background;
            this.lastCapture = capture;
            this.event(() => {
                sceneCopy.background = background;
                this.capture = capture;
                this.exposureScale = exposureScale;
            });
        }
        if (this.sourceScene !== scene) {
            this.sourceScene = scene;
            this.event(() => { this.scene = sceneCopy; });
        }
        for (const model of models) {
            const copy = this.nodes.get(model)?.copy;
            if (copy) this.modelRoots.add(copy);
        }
        const copy = this.visit(camera, this.nodes.get(camera.parent)?.copy ?? null);
        if (this.sourceCamera !== camera) {
            this.sourceCamera = camera;
            this.event(() => { this.camera = copy; });
        }
        const node = this.nodes.get(camera);
        const fields = camera.isPerspectiveCamera ? ['near', 'far', 'zoom', 'aspect', 'fov'] :
            ['near', 'far', 'zoom', 'left', 'right', 'top', 'bottom'];
        node.lens ??= new Keyframes((a, b, t) => {
            fields.forEach((key, i) => { copy[key] = mix(a[i], b[i], t); });
            copy.updateProjectionMatrix();
        }, this);
        node.lens.sample(fields.map(key => camera[key]), this.discontinuous);
        for (const entry of this.nodes.values()) {
            if (entry.seen === this.serial || !entry.parent) continue;
            entry.parent = null;
            this.event(() => entry.copy.removeFromParent());
        }
    }

    prepare() {
        if (this.preparedNodes === this.nodes.size) return;
        this.preparedNodes = this.nodes.size;
        // Skeletons and light targets can refer across branches of the scene.
        for (const [source, node] of this.nodes) {
            const { copy } = node;
            if (source.isSkinnedMesh && source.skeleton && !node.skeletonReady) {
                copy.skeleton = new THREE.Skeleton(source.skeleton.bones.map(bone => this.nodes.get(bone)?.copy),
                    source.skeleton.boneInverses.map(matrix => matrix.clone()));
                this.resources.push(copy.skeleton);
                node.skeletonReady = source.skeleton.bones.every(bone => this.nodes.has(bone));
            }
            if (source.target && this.nodes.has(source.target)) copy.target = this.nodes.get(source.target).copy;
            if (source.userData.tcpFrame) copy.userData.tcpFrame = this.nodes.get(source.userData.tcpFrame)?.copy;
        }
    }

    finish() {
        // Resolve cross-branch references before dropping the capture indexes.
        // Replaying, seeking and disposing only need the copies and keyframes.
        this.prepare();
        this.nodes.clear();
        this.materials.clear();
        this.geometries.clear();
        this.sourceScene = this.sourceCamera = this.getBeltAnimation = this.lastBackground = null;
    }

    play(time) {
        this.prepare();
        // Poses support random access. Rebuild discrete changes only when a
        // backwards seek crosses one (hierarchy, visibility, materials or geometry).
        if (this.nextEvent && this.events[this.nextEvent - 1].time > time) {
            for (const copy of this.playbackNodes) copy.removeFromParent();
            for (const { geometry, attribute, initial } of this.rewindBuffers) {
                attribute.array.set(initial);
                attribute.needsUpdate = true;
                geometry.boundingSphere = null;
                geometry.boundingBox = null;
            }
            this.nextEvent = 0;
        }
        while (this.nextEvent < this.events.length && this.events[this.nextEvent].time <= time) {
            this.events[this.nextEvent++].apply();
        }
        let unchangedUntil = this.events[this.nextEvent]?.time ?? Infinity;
        for (const track of this.animated) unchangedUntil = Math.min(unchangedUntil, track.play(time));
        return Math.min(unchangedUntil, this.time);
    }

    dispose() {
        for (const resource of this.resources) resource.dispose();
    }
}
