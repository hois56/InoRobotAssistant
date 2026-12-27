import * as THREE from 'three';
import { renderCopySource } from './render-copy.mjs?v=20261215-record-2';
import { buildRobotOutlinePositions } from './outline-geometry-core.mjs?v=20261213-detail-1';
import { refineCadSurface } from './studio-geometry.mjs?v=20261213-detail-1';
import { prepareStepDisplay, takeStepSurface } from './step-geometry.mjs?v=20261216-large-2';
import { studioPart, isStandaloneSurface } from './studio-parts.mjs?v=20261227-r300';
import { studioBandSource, clipStudioBand } from './robot-joint-accent.mjs?v=20261226-s7-b12';
import { detailBallSpline } from './studio-ball-spline.mjs?v=20261213-spline-1';
import { robotPanel } from './studio-panel-layouts.mjs?v=20261213-fittings-2';
import { detailPanel, panelFinishes } from './studio-hardware.mjs?v=20261213-fittings-2';
import { robotFasteners } from './studio-fasteners.mjs?v=20261213-detail-1';
import { materialShaderBeforeAO, renderWithContactAO } from './contact-ambient-occlusion.mjs?v=20261226-shadow-b5';
import { allowStepColors, finishVersion } from './step-surface-palette.mjs?v=20261216-large-2';
import { StepSurfaceBatches } from './step-surface-batches.mjs?v=20261216-large-2';
import { StepRenderPlan, dimStudioOutline } from './step-render-plan.mjs?v=20261216-large-2';

// A filtered HDR room gives the machined parts long reflections even when the
// camera moves. Build it once per WebGL context, only on the first studio frame.
const studios = new WeakMap();
const idleShapes = new WeakMap();
const MAX_IDLE_SHAPE_BYTES = 32 * 1024 * 1024;

export function prepareStepSurfaces(renderer, geometries, highQuality, outline, cacheOutline) {
    const available = highQuality ? studios.get(renderer)?.remainingFaces ?? 1_600_000 : 0;
    return prepareStepDisplay(geometries, available, outline, cacheOutline);
}

function createEnvironment(renderer) {
    // A few WebGL implementations cannot render to the half-float PMREM target.
    if (!renderer.extensions.has('EXT_color_buffer_float')
        && !renderer.extensions.has('EXT_color_buffer_half_float')) return null;
    const room = new THREE.Scene();
    room.background = new THREE.Color(0.095, 0.11, 0.15);
    const rectangle = new THREE.PlaneGeometry();
    function panel(x, y, z, width, height, radiance, color = 0xffffff) {
        const material = new THREE.MeshBasicMaterial({ color, toneMapped: false });
        material.color.multiplyScalar(radiance);
        const panel = new THREE.Mesh(rectangle, material);
        panel.up.set(0, 0, 1);
        panel.position.set(x, y, z);
        panel.scale.set(width, height, 1);
        panel.lookAt(0, 0, 0);
        room.add(panel);
    }
    // Z is up. Separate overhead panels, tall strips and dark flags produce
    // distinct highlights on both the horizontal links and the vertical spindle.
    panel(0, 0, -5, 24, 24, 0.28, 0xf2f5ff);
    panel(-2, -1, 5, 5.5, 3.5, 4.1);
    panel(3, 2, 5, 4.5, 1.2, 5.8, 0xe4edff);
    panel(-4, -3, 1.2, 1.7, 6, 5.0, 0xfffbf5);
    panel(4, -2, 0.9, 1.0, 6, 6.2);
    panel(2, 5, 1, 3, 5, 3.8, 0xe3eeff);
    panel(-4, 2, 1, 0.65, 6, 6.5);
    panel(-1, -5, 0, 1.65, 4, 0.025);
    panel(5, 0.3, 0, 1.1, 5, 0.03);
    const generator = new THREE.PMREMGenerator(renderer);
    try { return generator.fromScene(room, 0.015, 0.1, 50); }
    finally {
        generator.dispose();
        rectangle.dispose();
        room.children.forEach(child => child.material.dispose());
    }
}

export function createBackdrop([center, mid, edge] = ['#f9fbff', '#d5dfe9', '#71859f']) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(260, 380, 10, 260, 380, 445);
    gradient.addColorStop(0, center);
    gradient.addColorStop(0.53, mid);
    gradient.addColorStop(1, edge);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function createSurface(source, robot, imported) {
    const finish = new THREE.MeshPhysicalMaterial();
    const view = renderCopySource(source);
    if (source.isMeshStandardMaterial) {
        THREE.MeshStandardMaterial.prototype.copy.call(finish, view);
        finish.defines.PHYSICAL = '';
    } else {
        // Large STEP files use Lambert for speed. OBJ/FBX often use Phong.
        THREE.Material.prototype.copy.call(finish, view);
        for (const key of ['map', 'alphaMap', 'normalMap', 'bumpMap', 'bumpScale', 'aoMap',
            'emissiveMap', 'lightMap', 'lightMapIntensity', 'aoMapIntensity', 'flatShading']) {
            if (key in source) finish[key] = source[key];
        }
        if (source.normalScale) finish.normalScale.copy(source.normalScale);
    }
    finish.onBeforeCompile = materialShaderBeforeAO(source);
    const key = source.customProgramCacheKey();
    finish.customProgramCacheKey = () => key + '|studio';
    const [r, g, b] = source.userData.catalogFinish?.original ?? source.color.toArray();
    const dark = Math.max(r, g, b) < 0.06;
    const neutral = Math.max(r, g, b) - Math.min(r, g, b) < 0.18;
    if (source.envMap?.userData.sharedSpindleReflections) {
        finish.envMap = null;
        finish.metalness = 0.95;
        finish.roughness = 0.19;
    } else if (robot && source.metalness >= 0.5) {
        finish.metalness = 0.82;
        finish.roughness = 0.26;
    } else if (robot && dark) {
        const flange = source.color.getHex() === 0x303030;
        finish.metalness = flange ? 0.58 : 0;
        finish.roughness = flange ? 0.32 : 0.48;
    } else if (robot && !neutral && b > r) {
        // Printed blue markings stay saturated under the bright panels.
        finish.metalness = 0.05;
        finish.roughness = 0.55;
        finish.specularIntensity = 0.2;
    } else if (!robot && !imported && neutral && !dark && !source.vertexColors && !source.map) {
        finish.metalness = 0.56;
        finish.roughness = 0.31;
    } else if (!robot && !imported && Math.max(r, g, b) < 0.15) {
        finish.metalness = 0.08;
        finish.roughness = 0.54;
    } else {
        finish.metalness = 0.04;
        // Soften white highlights on dark or saturated paint without tinting the base color.
        let soften = 0;
        if (imported && !robot) {
            const brightness = Math.max(r, g, b);
            const chroma = brightness - Math.min(r, g, b);
            const shadow = 1 - THREE.MathUtils.smoothstep(brightness, 0.02, 0.28);
            const vivid = THREE.MathUtils.smoothstep(chroma, 0.18, 0.8);
            soften = Math.max(shadow, 0.65 * vivid);
        }
        finish.roughness = robot || imported ? 0.35 + 0.06 * soften : 0.42;
        finish.clearcoat = robot || imported ? 0.42 - 0.12 * soften : 0.22;
        finish.clearcoatRoughness = 0.24 + 0.06 * soften;
    }
    return finish;
}

function lit(material) {
    return material?.isMeshStandardMaterial || material?.isMeshLambertMaterial || material?.isMeshPhongMaterial;
}

// Filter the light's depth map once in light space. Sampling per screen pixel
// would make the floor grain change with the view and the viewport resolution.
function setupGroundShadow(ground, light, software) {
    const size = software ? 192 : 384;
    // Pad both sides beyond the largest blur radius so edges fade to zero.
    const coverage = 1.4;
    const target = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
    const pass = new THREE.Scene();
    const camera = new THREE.Camera();
    const uniforms = {
        shadowDepth: { value: null },
        floorPlane: { value: new THREE.Vector4() }
    };
    const material = new THREE.ShaderMaterial({
        uniforms, depthTest: false, depthWrite: false, toneMapped: false,
        defines: { SAMPLES: software ? 32 : 96 },
        vertexShader: `varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `
#include <packing>
varying vec2 vUv;
uniform sampler2D shadowDepth;
uniform vec4 floorPlane;
void main() {
    const float reach = 0.17;
    vec2 center = (vUv - 0.5) * ${coverage} + 0.5;
    float angle = 6.2831853 * fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 dir = vec2(cos(angle), sin(angle));
    mat2 turn = mat2(-0.737369, 0.67549, -0.67549, -0.737369);
    float shade = 0.0;
    for (int i = 0; i < SAMPLES; ++i) {
        dir = turn * dir;
        float t = (float(i) + 0.5) / float(SAMPLES);
        float r = reach * t * t;
        vec2 uv = center + dir * r;
        if (any(greaterThan(abs(uv - 0.5), vec2(0.5)))) continue;
        #if __VERSION__ >= 300
        float depth = unpackRGBAToDepth(textureLod(shadowDepth, uv, 0.0));
        #else
        float depth = unpackRGBAToDepth(texture2D(shadowDepth, uv));
        #endif
        float gap = dot(floorPlane, vec4(uv, depth, 1.0));
        if (depth >= 0.99999 || gap <= 0.0002) continue;
        // Spread each caster over a disc that grows with its height. Weight
        // the smooth disc by annulus area (r varies quadratically with t).
        float radius = min(reach, 0.019 + 1.19 * gap);
        float q = r / radius;
        float falloff = max(0.0, 1.0 - q * q);
        float density = 1.12 / (1.0 + 14.0 * gap);
        shade += density * 12.0 * q * q * falloff * falloff / t;
    }
    gl_FragColor = vec4(shade / float(SAMPLES));
}`
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    pass.add(quad);
    const inverse = new THREE.Matrix4();
    let filtered = false;
    ground.onBeforeRender = (renderer, scene) => {
        // Skip the AO normal pass. The light map is current just before
        // the floor is drawn, including on the first frame after a seek.
        if (filtered || scene.overrideMaterial || !light.shadow.map) return;
        uniforms.shadowDepth.value = light.shadow.map.texture;
        // World Z in shadow coordinates, relative to the real floor, in
        // units of the light camera depth range. This includes its tilt.
        const e = inverse.copy(light.shadow.matrix).invert().elements;
        uniforms.floorPlane.value.set(e[2], e[6], e[10], e[14] - ground.position.z).divideScalar(-e[10]);
        const previous = renderer.getRenderTarget();
        try {
            renderer.setRenderTarget(target);
            renderer.render(pass, camera);
            filtered = true;
        } finally {
            renderer.setRenderTarget(previous);
        }
    };
    // Fade the virtual receiver after contact AO. The light map still casts
    // full shadows on actual parts, even when only a TCP offset changes.
    const mounts = { value: [] };
    const fadeEnabled = { value: false };
    ground.material.defines = { ...ground.material.defines, MOUNT_COUNT: 0 };
    ground.material.onBeforeCompile = shader => {
        shader.uniforms.floorMask = { value: target.texture };
        shader.uniforms.floorMounts = mounts;
        shader.uniforms.fadeFloor = fadeEnabled;
        shader.vertexShader = 'varying vec2 floorXY;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>', `#include <begin_vertex>
    floorXY = (modelMatrix * vec4(transformed, 1.0)).xy;`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <tonemapping_fragment>', `
#include <tonemapping_fragment>
#if MOUNT_COUNT > 0
    if (fadeFloor) {
        float fade = 0.0;
        float outsideBases = 1.0;
        for (int i = 0; i < MOUNT_COUNT; ++i) {
            vec4 mount = floorMounts[i];
            float d = distance(floorXY, mount.xy) / mount.z;
            outsideBases = min(outsideBases, smoothstep(0.15, 0.30, d));
            fade = max(fade, mount.w * (1.0 - smoothstep(1.1, 1.4, d)));
        }
        gl_FragColor.a *= 1.0 - fade * outsideBases;
    }
#endif`);
        shader.fragmentShader = shader.fragmentShader.replace('#include <shadowmask_pars_fragment>', `
varying vec2 floorXY;
#if MOUNT_COUNT > 0
uniform vec4 floorMounts[MOUNT_COUNT];
uniform bool fadeFloor;
#endif
uniform sampler2D floorMask;
float getShadowMask() {
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    vec2 uv = (vDirectionalShadowCoord[0].xy - 0.5) / ${coverage} + 0.5;
    vec2 d = vec2(0.75 / ${size}.0);
    return 1.0 - 0.25 * (texture2D(floorMask, uv + d).r + texture2D(floorMask, uv - d).r
        + texture2D(floorMask, uv + vec2(d.x, -d.y)).r + texture2D(floorMask, uv + vec2(-d.x, d.y)).r);
    #else
    return 1.0;
    #endif
}`);
    };
    return {
        setMounts(robots) {
            fadeEnabled.value = false;
            if (mounts.value.length !== robots.length) {
                mounts.value = robots.map(() => new THREE.Vector4());
                ground.material.defines.MOUNT_COUNT = robots.length;
                ground.material.needsUpdate = true;
            }
            robots.forEach((robot, i) => {
                const { manifest, tcpFrame } = robot.userData;
                const world = robot.matrixWorld.elements;
                const reach = manifest.workRadius;
                const depth = world[14] - tcpFrame.matrixWorld.elements[14];
                const fade = THREE.MathUtils.smoothstep(depth, 0, reach * 0.1);
                mounts.value[i].set(world[12], world[13], reach, fade);
                if (fade > 0) fadeEnabled.value = true;
            });
        },
        invalidate() { filtered = false; },
        dispose() {
            target.dispose();
            quad.geometry.dispose();
            material.dispose();
        }
    };
}

// Small SCARA models have only a few facets around the cable. Sweep a round
// cross-section along the existing bend, between the two live fittings. This
// display geometry is never used for measurements, picking or collisions.
function refineConduit(mesh, socket, output) {
    const { position } = mesh.geometry.attributes;
    const { anchor, sourceSpan } = mesh.userData.conduit;
    const [inletX, inletZ] = mesh.userData.fitting.inlet;
    const axis = socket.clone().sub(anchor).setZ(0);
    const span = axis.length() + inletX;
    axis.normalize();
    const sides = 64, bendSteps = 80, exitSteps = 40;
    if (!output) {
        // The first two rings in the STL give the cable radius and the end
        // of the straight vertical lead. Only the bend moves when J1 turns.
        let shoulder = Infinity, radius = 0;
        for (let i = 0; i < position.count; i++) {
            const z = position.getZ(i);
            if (z > anchor.z + 1) shoulder = Math.min(shoulder, z);
            else radius = Math.max(radius, Math.hypot(position.getX(i) - anchor.x, position.getY(i) - anchor.y));
        }
        output = new THREE.PlaneGeometry(1, 1, sides, 1 + bendSteps + exitSteps);
        output.userData = { shoulder, radius };
        output.attributes.position.setUsage(THREE.DynamicDrawUsage);
        output.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    }
    const { shoulder, radius } = output.userData;
    const top = mesh.geometry.boundingBox.max.z - radius;
    const apex = (top - shoulder) * span / sourceSpan;
    const side = new THREE.Vector3(-axis.y, axis.x, 0);
    const up = new THREE.Vector3(), center = new THREE.Vector3(), normal = new THREE.Vector3();
    function ring(row, x, z, tangent) {
        up.copy(axis).multiplyScalar(-tangent.y).setZ(tangent.x);
        center.copy(anchor).addScaledVector(axis, x).setZ(z);
        for (let i = 0; i <= sides; i++) {
            const theta = i * 2 * Math.PI / sides;
            normal.copy(up).multiplyScalar(Math.cos(theta)).addScaledVector(side, Math.sin(theta));
            const j = row * (sides + 1) + i;
            output.attributes.normal.setXYZ(j, normal.x, normal.y, normal.z);
            output.attributes.position.setXYZ(j, center.x + radius * normal.x,
                center.y + radius * normal.y, center.z + radius * normal.z);
        }
    }
    // A quarter ellipse at the base, then a tangent transition into the
    // angled gland. Reuse the vertex buffers even when the arm is moving.
    const point = (x, y) => new THREE.Vector2(x, y);
    const k = 4 * (Math.SQRT2 - 1) / 3;
    const turn = Math.min((span - apex) / 3, (top - inletZ) / Math.SQRT2);
    const bend = new THREE.CubicBezierCurve(point(0, shoulder), point(0, shoulder + k * (top - shoulder)),
        point((1 - k) * apex, top), point(apex, top));
    const exit = new THREE.CubicBezierCurve(point(apex, top), point(apex + (span - apex) / 3, top),
        point(span - turn, inletZ + turn), point(span, inletZ));
    ring(0, 0, anchor.z, point(0, 1));
    for (let i = 0; i <= bendSteps + exitSteps; i++) {
        const curve = i <= bendSteps ? bend : exit;
        const t = i <= bendSteps ? i / bendSteps : (i - bendSteps) / exitSteps;
        const p = curve.getPoint(t);
        ring(i + 1, p.x, p.y, curve.getTangent(t));
    }
    output.attributes.position.needsUpdate = true;
    output.attributes.normal.needsUpdate = true;
    output.computeBoundingBox();
    output.computeBoundingSphere();
    return output;
}

function curvedGeometry(source, cadNormals, budget, spindleX, panel, materialCount, scaraArmLength, robotPart, fasteners) {
    if (robotPart && isStandaloneSurface(source)) return null;
    // Only reconstruct static CAD triangles. Leave authored UVs, tangents,
    // skinning, morph targets and custom shader inputs completely untouched.
    if (source.isInstancedBufferGeometry || Object.keys(source.morphAttributes).length
        || Object.entries(source.attributes).some(([name, attr]) =>
            !['position', 'normal', 'color'].includes(name) || attr.itemSize !== 3
            || attr.isInterleavedBufferAttribute || attr.normalized || attr.usage !== THREE.StaticDrawUsage)
        || source.drawRange.start !== 0 || source.drawRange.count !== Infinity) return null;
    const part = robotPart && studioPart(source);
    const precise = part && part.index.count <= budget * 3 ? part : null;
    const band = !precise && robotPart && studioBandSource(source);
    const input = precise || band || source;
    const { position, normal, color } = input.attributes;
    const prepared = cadNormals && !robotPart ? takeStepSurface(source) : undefined;
    const surface = precise ? null : prepared !== undefined ? prepared
        : refineCadSurface(position.array, input.index?.array, cadNormals && normal?.array,
            color?.array, budget, spindleX, scaraArmLength, robotPart);
    if (band && !surface) return null;
    let data = precise ? { positions: position.array, normals: normal.array, indices: precise.index.array,
        groups: precise.groups } : surface;
    if ((panel || fasteners) && normal && !color && (input.index?.count ?? position.count) <= budget * 3) {
        const details = detailPanel(input, surface, panel, materialCount, fasteners, THREE);
        if (details && details.indices.length <= budget * 3) data = details;
    }
    if (!data) return null;
    const result = surfaceGeometry(data, input);
    if (band && !clipStudioBand(result, band.boundary, budget)) {
        result.dispose();
        return null;
    }
    return result;
}

// The directional light follows the scene bounds, not the viewer. Compare
// the actual depth inputs so camera-only navigation can reuse both maps.
// Deforming or custom depth shaders always get a fresh pass.
class ShadowInputs {
    constructor() {
        this.values = [];
        this.valid = false;
    }

    begin(camera) {
        this.index = 0;
        this.changed = !this.valid;
        this.valid = false;
        this.add(camera.layers.mask);
    }

    add(value) {
        if (this.values[this.index] !== value) {
            this.values[this.index] = value;
            this.changed = true;
        }
        this.index++;
    }

    moved(start, end) {
        if (start >= end) return;
        // This segment has new transforms. Redraw now and invalidate the
        // first caster ID so a later full traversal cannot match old values.
        this.changed = true;
        this.values[start] = null;
    }

    caster(object) {
        const geometry = object.geometry;
        if (!object.isMesh || object.isSkinnedMesh || object.isInstancedMesh || object.morphTargetInfluences
            || object.customDepthMaterial || object.onBeforeShadow !== THREE.Object3D.prototype.onBeforeShadow) {
            this.changed = true;
            return;
        }
        this.add(object.id);
        this.add(object.layers.mask);
        this.add(object.frustumCulled);
        const matrix = object.matrixWorld.elements;
        for (let i = 0; i < 16; ++i) this.add(matrix[i]);
        this.add(geometry.id);
        const position = geometry.attributes.position;
        this.add(position);
        this.add(position?.version ?? position?.data?.version);
        this.add(geometry.index);
        this.add(geometry.index?.version);
        this.add(geometry.drawRange.start);
        this.add(geometry.drawRange.count);
        if (Array.isArray(object.material)) {
            this.add(geometry.groups.length);
            for (const group of geometry.groups) {
                this.add(group.start);
                this.add(group.count);
                this.add(group.materialIndex);
            }
            this.add(object.material.length);
            for (const material of object.material) this.material(material);
        } else this.material(object.material);
    }

    material(material) {
        if (!material || material.alphaTest || material.alphaHash || material.displacementMap
            || material.clipShadows || material.wireframe || material.isShaderMaterial) this.changed = true;
        this.add(material?.id);
        this.add(material?.visible);
        this.add(material?.side);
        this.add(material?.shadowSide);
    }

    finish(bounds) {
        this.add(bounds.min.x); this.add(bounds.min.y); this.add(bounds.min.z);
        this.add(bounds.max.x); this.add(bounds.max.y); this.add(bounds.max.z);
        if (this.values.length !== this.index) this.changed = true;
        this.values.length = this.index;
        return this.changed;
    }
}

class Studio {
    constructor(renderer, software) {
        this.surfaces = new Map();
        this.conduits = new Map();
        this.shapes = new Map();
        this.heldShapes = idleShapes.get(renderer);
        idleShapes.delete(renderer);
        this.stepInstances = new Map();
        this.stepBatches = new StepSurfaceBatches(!software && allowStepColors(renderer));
        this.steps = new StepRenderPlan();
        this.backdrop = createBackdrop();
        this.environment = createEnvironment(renderer);
        this.group = new THREE.Group();
        if (!this.environment) {
            const fill = new THREE.HemisphereLight(0xfffeff, 0x778699, 1.7);
            fill.position.set(0, 0, 1);
            this.group.add(fill);
        }
        const key = this.key = new THREE.DirectionalLight(0xfffeff, 2.35);
        key.castShadow = true;
        const resolution = Math.min(renderer.capabilities.maxTextureSize, software ? 1024 : 2048);
        key.shadow.mapSize.setScalar(resolution);
        key.shadow.radius = 3;
        key.shadow.bias = -0.00014;
        const rim = new THREE.DirectionalLight(0xdceaff, 1.2);
        rim.position.set(1, 1.4, 0.8);
        // At factory viewing distances the 0.1 mm gap under the mounting
        // plate can be smaller than a depth step. Bias only the transparent
        // receiver so a changing floor mesh cannot shade the plate twice.
        const ground = this.ground = new THREE.Mesh(new THREE.PlaneGeometry(),
            new THREE.ShadowMaterial({ color: 0x1d2b40, opacity: 0.46, depthWrite: false,
                polygonOffset: true, polygonOffsetUnits: 4 }));
        ground.geometry.setAttribute('aoFloor', new THREE.Float32BufferAttribute([1, 1, 1, 1], 1));
        this.groundShadow = setupGroundShadow(ground, key, software);
        this.shadowInputs = new ShadowInputs();
        this.canvas = renderer.domElement;
        // The environment and packed display buffers are context-local.
        this.onLost = () => disposeStudio(renderer);
        this.canvas.addEventListener('webglcontextlost', this.onLost);
        ground.receiveShadow = true;
        ground.renderOrder = -90;
        this.group.add(key, key.target, rim, ground);
        this.bounds = new THREE.Box3();
        this.meshBounds = new THREE.Box3();
    }

    surface(source, robot, authored, imported) {
        // Authored PBR surfaces keep their maps and all their original parameters.
        if (!lit(source) || source.isMeshPhysicalMaterial || authored || source.roughnessMap
            || (source.envMap && (!this.environment || !source.envMap.userData.sharedSpindleReflections))
            || source.metalnessMap || source.wireframe) return source;
        let entry = this.surfaces.get(source);
        const version = finishVersion(source);
        if (!entry || entry.version !== version) {
            entry?.material.dispose();
            entry?.details?.forEach(material => material.dispose());
            entry = { version, material: createSurface(source, robot, imported) };
            if (imported && !robot) this.stepBatches.register(entry.material);
            this.surfaces.set(source, entry);
        }
        if (entry.used) this.stepBatches.shared.add(entry.material);
        entry.used = true;
        // Follow edits, selection and collision feedback without copying a mesh
        // or storing studio materials in the model tree or the undo history.
        const material = entry.material;
        const catalog = source.userData.catalogFinish;
        if (catalog && source.color.getHex() === catalog.display) material.color.fromArray(catalog.original);
        else material.color.copy(source.color);
        material.opacity = source.opacity;
        material.emissive.copy(source.emissive);
        material.emissiveIntensity = source.emissiveIntensity;
        material.visible = source.visible;
        return material;
    }

    detail(source, kind, fallback) {
        const entry = this.surfaces.get(source);
        return panelMaterial(entry, source, kind, fallback, true);
    }

    conduit(object, swivel) {
        const source = object.geometry;
        // Read the swivel itself: replay can interpolate the joint between
        // two samples of the original STL position buffer.
        const socket = object.worldToLocal(swivel.getWorldPosition(new THREE.Vector3()));
        let entry = this.conduits.get(source);
        if (!entry) {
            entry = {};
            this.conduits.set(source, entry);
        }
        if (!entry.socket || entry.socket.distanceToSquared(socket) > 1e-12) {
            // Three r156 marks shadow casters as already uploaded for the next
            // depth pass. Alternate two buffers so AO follows the current pose.
            const next = entry.previous ?? entry.current?.clone();
            entry.previous = entry.current;
            entry.current = refineConduit(object, socket, next);
            entry.socket = socket;
        }
        entry.used = true;
        return entry.current;
    }

    shape(source, cadNormals, spindleX, folder, object, materialCount, manifest) {
        const stepId = cadNormals && object.userData.stepShapeId;
        if (stepId && this.stepInstances.has(stepId)) return this.stepInstances.get(stepId);
        if (stepId && source.index.count > this.remainingFaces * 3) {
            this.stepInstances.set(stepId, source);
            return source;
        }
        let entry = this.shapes.get(source);
        if (!entry && this.heldShapes) {
            entry = this.heldShapes.get(source);
            if (entry) this.shapes.set(source, entry);
        }
        if (!stepId && entry?.used) return entry.current ?? source;
        // The original per-import face allowance still applies to each STEP
        // instance. Only the reconstruction and physical buffers are shared.
        const budget = stepId ? 600_000 : Math.min(this.remainingFaces, 600_000);
        const { position, normal, color } = source.attributes;
        // Recorded models retain the structure, including J3 travel per turn.
        const lead = folder && manifest?.robotType === 'scara' && Number.isFinite(spindleX)
            ? manifest.structure?.[3] : undefined;
        const version = [position, position.version, normal, normal?.version, color, color?.version,
            source.index, source.index?.version, source.drawRange.start, source.drawRange.count, studioPart(source), lead];
        if (!entry || entry.budget !== budget || entry.version.some((value, i) => value !== version[i])) {
            if (entry?.current) {
                entry.outline?.dispose();
                entry.current.dispose();
            }
            const panel = robotPanel(folder, object.name, -object.position.x);
            const cover = object.name === 'J2' && manifest?.robotType === 'scara' ? manifest.structure?.[1] : 0;
            const current = curvedGeometry(source, cadNormals, budget,
                spindleX, panel, materialCount, cover, Boolean(folder), robotFasteners(folder, object.name, -object.position.x, cover));
            if (current) {
                if (lead) detailBallSpline(current, folder, object.name, (source.index?.count ?? position.count) / 3,
                    spindleX, lead, budget);
                current.computeBoundingBox();
                current.computeBoundingSphere();
            }
            entry = { version, current, budget };
            this.shapes.set(source, entry);
        }
        const current = entry.current && entry.current.index.count <= this.remainingFaces * 3 ? entry.current : source;
        if (current !== source) this.remainingFaces -= current.index.count / 3;
        if (stepId) this.stepInstances.set(stepId, current);
        entry.used = true;
        return current;
    }

    aimLights(mountZ) {
        const { bounds, key, ground } = this;
        ground.visible = !bounds.isEmpty();
        if (bounds.isEmpty()) return;
        const target = bounds.getCenter(key.target.position);
        const radius = Math.max(1, bounds.min.distanceTo(bounds.max) * 0.56);
        key.position.set(-0.78, -1.1, 2).normalize().multiplyScalar(3 * radius).add(target);
        const camera = key.shadow.camera;
        Object.assign(camera, { left: -radius, right: radius, top: radius, bottom: -radius,
            near: radius, far: 6 * radius });
        camera.updateProjectionMatrix();
        key.shadow.normalBias = radius * 1.7 / key.shadow.mapSize.x;
        // The light follows the whole pose, but the floor must not follow the
        // wrist. Keep its depth offset fixed in mm even as the light radius changes.
        const floorZ = Number.isFinite(mountZ)
            ? Math.min(0, mountZ) - 0.1
            : Math.min(0, bounds.min.z) - radius * 0.0001;
        ground.position.set(target.x, target.y, floorZ);
        ground.scale.setScalar(radius * 6);
    }

    draw(renderer, scene, camera, models, software, capture) {
        const { group, bounds, meshBounds } = this;
        const original = {
            environment: scene.environment, background: scene.background,
            toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure,
            shadows: renderer.shadowMap.enabled, shadowType: renderer.shadowMap.type
        };
        const hiddenLights = scene.children.filter(child => child.isLight && child.visible);
        const roots = new Set(models);
        const combine = renderer.sortObjects && !scene.overrideMaterial
            && !camera.isArrayCamera && camera.layers.isEnabled(0);
        const changed = [];
        const outlines = [];
        // A model replacement or recording seek can change every geometry
        // at once. Charge only the first occurrence of each visible shape
        // in this pass, even while the previous pass is awaiting disposal.
        this.remainingFaces = 1_600_000;
        this.shadowInputs.begin(camera);
        bounds.makeEmpty();
        let mountZ = Infinity;
        const mountedRobots = [];
        const visit = (object, model, parentShape) => {
            if (!object.visible) return;
            let shape;
            let job;
            if (roots.has(object)) {
                model = object;
                // Upright robot origins lie on the mounting surface. Only one
                // horizontal receiver is shared by all visible models.
                const { manifest } = model.userData;
                const world = model.matrixWorld.elements;
                if (manifest && manifest.kinematicVariant !== 'ceiling-scara' && world[10] > 0.9999) {
                    mountZ = Math.min(mountZ, world[14]);
                    if (model.userData.tcpFrame && manifest.workRadius > 0) mountedRobots.push(model);
                }
                if (combine) {
                    job = this.steps.begin(model, this, camera, changed, outlines);
                    if (job === true) return;
                }
            }
            if (model && object.userData.outlineSource) {
                dimStudioOutline(object, outlines);
                const parent = object.parent;
                const entry = parentShape;
                if (entry?.current && entry.current === parent.geometry) {
                    object.geometry = panelOutline(entry, parent);
                }
            }
            if (model && object.isMesh && object.geometry?.attributes.position
                && !object.userData.virtualVisionHelper && !object.userData.simulationSnapFaceOverlay) {
                const source = object.material;
                const multi = Array.isArray(source);
                const materials = multi ? source : [source];
                if (materials.some(lit)) {
                    const robot = Boolean(model.userData.manifest);
                    const authored = !model.userData.testModel && ['glb', 'gltf'].includes(model.userData.sourceExtension);
                    const imported = model.userData.uploaded && !model.userData.testModel;
                    const surfaces = materials.map(m => this.surface(m, robot, authored, imported));
                    const id = object.userData.stepShapeId;
                    changed.push([object, source, object.castShadow, object.receiveShadow, object.geometry,
                        Boolean(id && this.stepInstances.has(id))]);
                    const geometry = object.geometry;
                    if (!geometry.boundingBox) geometry.computeBoundingBox();
                    const swivel = robot && object.userData.conduit && object.userData.fitting?.inlet[0] < 0
                        && geometry.attributes.position.count < 1500 && model.getObjectByName('CD conduit swivel');
                    if (swivel) {
                        object.geometry = this.conduit(object, swivel);
                    } else if (!object.userData.conduit && !object.isSkinnedMesh && !authored
                        && !materials.some(m => m?.wireframe)) {
                        const ext = model.userData.sourceExtension;
                        const cad = ['step', 'stp', 'sldprt', 'sldasm'].includes(ext);
                        if (robot || cad || ext === 'stl') {
                            const spindle = robot && materials.some(m => m?.envMap?.userData.sharedSpindleReflections);
                            const folder = robot && object.userData.robotAssetFolder;
                            object.geometry = this.shape(geometry, cad, spindle ? -object.position.x : undefined,
                                folder, object, materials.length, model.userData.manifest);
                            if (folder) shape = this.shapes.get(geometry);
                            if (folder && object.geometry !== geometry && object.geometry.userData.panelFinishes) {
                                for (const { kind, parent } of object.geometry.userData.panelFinishes) {
                                    surfaces.push(this.detail(materials[parent], kind, surfaces[parent]));
                                }
                            }
                        }
                    }
                    object.material = multi || surfaces.length > 1 ? surfaces : surfaces[0];
                    object.castShadow = materials.some(m => lit(m) && m.visible && !m.transparent && m.opacity >= 0.99);
                    object.receiveShadow = true;
                    bounds.union(meshBounds.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld));
                }
            }
            if (object.castShadow && !object.isLight) this.shadowInputs.caster(object);
            for (const child of object.children) visit(child, model, shape);
            if (job) this.steps.end(job, this, changed);
        };
        try {
            this.steps.updateWorld(scene);
            visit(scene, null);
            this.aimLights(mountZ);
            this.groundShadow.setMounts(mountedRobots);
            this.shadowInputs.add(this.ground.position.z);
            hiddenLights.forEach(light => { light.visible = false; });
            scene.add(group);
            const shadow = this.key.shadow;
            shadow.autoUpdate = this.shadowInputs.finish(bounds) || !shadow.map || shadow.needsUpdate;
            if (shadow.autoUpdate) this.groundShadow.invalidate();
            // Keep the same reflections and self-shadowing on a cutout.
            if (capture) this.ground.visible = false;
            else scene.background = this.backdrop;
            scene.environment = this.environment?.texture ?? original.environment;
            renderer.shadowMap.enabled = true;
            renderer.shadowMap.type = THREE.PCFShadowMap;
            renderer.toneMapping = THREE.ACESFilmicToneMapping;
            renderer.toneMappingExposure = 0.82 * (capture ? original.background?.userData?.exposureScale ?? 1 : 1);
            renderWithContactAO(renderer, scene, camera, models, {
                ground: this.ground, software, studioPlan: this.steps,
                beforePasses: depthCamera => {
                    if (combine && this.stepInstances.size) {
                        this.stepBatches.apply(changed, camera, depthCamera);
                        this.steps.capture(this, changed, this.stepBatches);
                    }
                }
            });
            this.shadowInputs.valid = Boolean(shadow.map) && !renderer.getContext().isContextLost();
        } finally {
            group.removeFromParent();
            scene.background = original.background;
            scene.environment = original.environment;
            renderer.shadowMap.enabled = original.shadows;
            renderer.shadowMap.type = original.shadowType;
            renderer.toneMapping = original.toneMapping;
            renderer.toneMappingExposure = original.exposure;
            hiddenLights.forEach(light => { light.visible = true; });
            this.steps.finish(this.shadowInputs.valid, this);
            this.stepBatches.finish();
            for (const [object, material, cast, receive, geometry] of changed) {
                object.geometry = geometry;
                object.material = material;
                object.castShadow = cast;
                object.receiveShadow = receive;
            }
            for (const [line, opacity, geometry] of outlines) {
                line.material.opacity = opacity;
                line.geometry = geometry;
            }
            this.stepInstances.clear();
            this.heldShapes = null;
            this.releaseUnused();
        }
    }

    releaseUnused(all = false) {
        for (const cache of [this.surfaces, this.conduits, this.shapes]) {
            for (const [source, entry] of cache) {
                if (all || !entry.used) {
                    entry.material?.dispose();
                    entry.details?.forEach(material => material.dispose());
                    entry.current?.dispose();
                    entry.outline?.dispose();
                    entry.previous?.dispose();
                    cache.delete(source);
                }
                entry.used = false;
            }
        }
    }

    dispose() {
        this.environment?.dispose();
        this.backdrop.dispose();
        this.canvas.removeEventListener('webglcontextlost', this.onLost);
        this.groundShadow.dispose();
        this.key.shadow.dispose();
        this.ground.geometry.dispose();
        this.ground.material.dispose();
        this.steps.finish(false, this);
        this.stepBatches.finish(true);
        this.releaseUnused(true);
    }
}

function surfaceGeometry(data, input) {
    const result = new THREE.BufferGeometry();
    result.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    result.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
    if (data.colors) result.setAttribute('color', new THREE.BufferAttribute(data.colors, 3));
    result.setIndex(new THREE.BufferAttribute(data.indices, 1));
    if (data.groups) {
        result.groups = data.groups;
        if (data.finishes) result.userData.panelFinishes = data.finishes;
    } else {
        for (const { start, count, materialIndex } of input.groups) {
            const begin = data.offsets[start / 3];
            result.addGroup(begin, data.offsets[(start + count) / 3] - begin, materialIndex);
        }
    }
    return result;
}

function panelOutline(entry, parent) {
    if (!entry.outline) {
        const positions = buildRobotOutlinePositions(entry.current.attributes.position.array,
            entry.current, parent.userData, true);
        entry.outline = new THREE.BufferGeometry();
        entry.outline.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    }
    return entry.outline;
}

function panelMaterial(entry, source, kind, fallback, studio) {
    // A collision or a user color always takes precedence over catalog finishes.
    if (!entry || ![0xd8d7df, 0xb6b6bb, 0xc4c8cc, 0x292c2f, 0x303030, 0xff8200].includes(source.color.getHex())) return fallback;
    if (kind === 'fastener' && source.color.getHex() === 0x303030) kind = 'oxide';
    entry.details ??= new Map();
    let material = entry.details.get(kind);
    if (!material) {
        const { color, roughness, metalness } = panelFinishes[kind];
        material = studio ? new THREE.MeshPhysicalMaterial({
            ...panelFinishes[kind], name: 'studio-' + kind, side: source.side,
            transparent: source.transparent, depthWrite: source.depthWrite
        }) : new THREE.MeshStandardMaterial({ color, roughness, metalness: metalness ?? 0 });
        entry.details.set(kind, material);
    }
    material.transparent = source.transparent;
    material.depthWrite = source.depthWrite;
    material.side = source.side;
    material.opacity = source.opacity;
    material.visible = source.visible;
    material.emissive.copy(source.emissive);
    material.emissiveIntensity = source.emissiveIntensity;
    return material;
}

// Keep the original body tessellation and swap only during drawing so
// measurements and collision checks still use the authored STL.
const standardPanels = new WeakMap();

function standardPanel(mesh, folder, count) {
    const source = mesh.geometry;
    if (standardPanels.has(source)) return standardPanels.get(source);
    const panel = robotPanel(folder, mesh.name, -mesh.position.x);
    const data = panel && detailPanel(source, null, panel, count, null, THREE);
    const entry = data && { current: surfaceGeometry(data, source), slots: [] };
    standardPanels.set(source, entry);
    if (entry) {
        function release() {
            source.removeEventListener('dispose', release);
            standardPanels.delete(source);
            entry.current.dispose();
            entry.outline?.dispose();
            for (const slot of entry.slots) {
                slot?.details?.forEach(material => material.dispose());
            }
        }
        source.addEventListener('dispose', release);
    }
    return entry;
}

export function renderStandard(renderer, scene, camera, models, software, keepStudioBackdrop = false) {
    const changed = [];
    const background = scene.background;
    try {
        // Keep the viewer background steady while the camera is in motion.
        if (keepStudioBackdrop) scene.background = studios.get(renderer)?.backdrop ?? background;
        for (const model of models) {
            if (!model.visible || !model.userData.manifest) continue;
            model.traverseVisible(mesh => {
                const folder = mesh.userData.robotAssetFolder;
                if (!folder || !mesh.isMesh) return;
                const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
                if (materials.some(m => m.wireframe)) return;
                const entry = standardPanel(mesh, folder, materials.length);
                if (!entry) return;
                const surfaces = materials.slice();
                for (const { parent, kind } of entry.current.userData.panelFinishes) {
                    const source = materials[parent];
                    surfaces.push(panelMaterial(entry.slots[parent] ??= {}, source, kind, source, false));
                }
                changed.push([mesh, mesh.geometry, mesh.material]);
                mesh.geometry = entry.current;
                mesh.material = surfaces;
                for (const line of mesh.children) {
                    if (!line.visible || !line.userData.outlineSource) continue;
                    changed.push([line, line.geometry, line.material]);
                    line.geometry = panelOutline(entry, mesh);
                }
            });
        }
        renderWithContactAO(renderer, scene, camera, models, { software });
    } finally {
        scene.background = background;
        for (const [object, geometry, material] of changed) {
            object.geometry = geometry;
            object.material = material;
        }
    }
}

export function renderStudio(renderer, scene, camera, models, software, capture = false) {
    let studio = studios.get(renderer);
    if (!studio) {
        studio = new Studio(renderer, software);
        studios.set(renderer, studio);
    }
    studio.draw(renderer, scene, camera, models, software, capture);
}

// The main view can keep the last frame's expensive CPU refinements without
// retaining the model or its GPU buffers. Three uploads disposed geometry
// again on demand. shape() still checks the source versions and face budget.
export function suspendStudio(renderer) {
    const studio = studios.get(renderer);
    if (!studio) return;
    const shapes = new WeakMap();
    let remaining = MAX_IDLE_SHAPE_BYTES;
    for (const [source, entry] of studio.shapes) {
        if (!entry.current) continue;
        const geometry = entry.current;
        let bytes = geometry.index.array.buffer.byteLength
            + (entry.outline?.attributes.position.array.buffer.byteLength ?? 0);
        for (const attr of Object.values(geometry.attributes)) bytes += attr.array.buffer.byteLength;
        if (bytes > remaining) continue;
        remaining -= bytes;
        shapes.set(source, entry);
    }
    disposeStudio(renderer);
    idleShapes.set(renderer, shapes);
}

export function disposeStudio(renderer) {
    idleShapes.delete(renderer);
    studios.get(renderer)?.dispose();
    studios.delete(renderer);
}
