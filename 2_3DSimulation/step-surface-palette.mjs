import * as THREE from 'three';

// One byte per vertex selects a finish. Flat varyings keep the exact uniform
// values on all three corners, including dark colours and metallic highlights.
// Keep the original first material (and thus Three's opaque sort order).
const packed = new WeakMap();
const enabled = new WeakMap();
export const PALETTE_SIZE = 32;
export const PALETTE_BYTES = PALETTE_SIZE * 7 * Float32Array.BYTES_PER_ELEMENT;
const lights = THREE.ShaderChunk.lights_physical_fragment;
const clearcoat = 'material.clearcoat = clearcoat;';
const gloss = 'material.clearcoatRoughness = clearcoatRoughness;';

export function allowStepColors(renderer) {
    const caps = renderer.capabilities;
    return caps.isWebGL2 && caps.maxVertexUniforms >= 192 && caps.maxVaryings >= 16;
}

export function canPaint(a, b) {
    return a.type === b.type && a.onBeforeRender === selectPaint && b.onBeforeRender === selectPaint && a.emissive.equals(b.emissive)
        && a.emissiveIntensity === b.emissiveIntensity;
}

export function defaultDraw(m) {
    return m.onBeforeRender === THREE.Material.prototype.onBeforeRender || m.onBeforeRender === selectPaint;
}

function selectPaint(renderer, scene, camera, geometry) {
    const palette = packed.get(geometry);
    const state = enabled.get(this);
    if (Boolean(state.rgb.value) !== Boolean(palette)) {
        this.needsUpdate = true;
        state.switches++;
    }
    state.rgb.value = palette?.rgb;
    state.finish.value = palette?.finish;
}

// Switching GL programs is not an edit to the source finish. Recreating
// only some studio materials would change the draw order of coplanar faces.
export function finishVersion(m) {
    return m.version - (enabled.get(m)?.switches || 0);
}

export function supportPalette(m) {
    if (enabled.has(m)) return;
    if (m.isMeshPhysicalMaterial) {
        if (!m.clearcoat || m.transmission || m.anisotropy || m.sheen || m.specularIntensity !== 1
            || !lights.includes(clearcoat) || !lights.includes(gloss)) return;
    } else if (!m.isMeshStandardMaterial && !m.isMeshLambertMaterial) return;
    enabled.set(m, { switches: 0, rgb: { value: null }, finish: { value: null } });
    m.onBeforeRender = selectPaint;
}

// A separate program key keeps plain and painted draws independent. Never
// store the current palette in a source material, its defines or its export.
export function stepPaintKey(m) {
    return enabled.get(m)?.rgb.value ? '|step-paint-v1' : '';
}

export function configurePaint(m, shader) {
    const state = enabled.get(m);
    if (!state) return;
    // Three r156 can reselect a cached program with the last variant's
    // uniforms. Keep these bindings in both variants after a clip or edit.
    const { rgb, finish } = state;
    shader.uniforms.stepRGB = rgb;
    shader.uniforms.stepFinish = finish;
    if (!rgb.value) return;
    shader.vertexShader = `attribute float stepSlot;
uniform vec3 stepRGB[${PALETTE_SIZE}];
uniform vec4 stepFinish[${PALETTE_SIZE}];
flat out vec3 stepColor;
flat out vec4 stepCoating;
` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
stepColor = stepRGB[int(stepSlot)];
stepCoating = stepFinish[int(stepSlot)];`);
    shader.fragmentShader = `flat in vec3 stepColor;
flat in vec4 stepCoating;
` + shader.fragmentShader
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = stepColor;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = stepCoating.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = stepCoating.y;')
        .replace('#include <lights_physical_fragment>', lights
            .replace(clearcoat, 'material.clearcoat = stepCoating.z;')
            .replace(gloss, 'material.clearcoatRoughness = stepCoating.w;'));
}

export function paint(geometry, materials, slots) {
    const rgb = new Float32Array(PALETTE_SIZE * 3), finish = new Float32Array(PALETTE_SIZE * 4);
    for (const [i, m] of materials.entries()) {
        m.color.toArray(rgb, i * 3);
        finish.set([m.roughness ?? 0, m.metalness ?? 0, m.clearcoat ?? 0, m.clearcoatRoughness ?? 0], i * 4);
    }
    geometry.setAttribute('stepSlot', new THREE.BufferAttribute(slots, 1));
    packed.set(geometry, { rgb, finish });
    return slots.byteLength + rgb.byteLength + finish.byteLength;
}

export function matchesPaint(geometry, materials) {
    const { rgb, finish } = packed.get(geometry);
    return materials.every((m, i) => canPaint(materials[0], m)
        && rgb[i * 3] === Math.fround(m.color.r) && rgb[i * 3 + 1] === Math.fround(m.color.g)
        && rgb[i * 3 + 2] === Math.fround(m.color.b) && finish[i * 4] === Math.fround(m.roughness ?? 0)
        && finish[i * 4 + 1] === Math.fround(m.metalness ?? 0) && finish[i * 4 + 2] === Math.fround(m.clearcoat ?? 0)
        && finish[i * 4 + 3] === Math.fround(m.clearcoatRoughness ?? 0));
}
