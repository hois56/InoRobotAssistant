import * as THREE from 'three';
import { fetchCompressedMesh } from './compressed-mesh.mjs';
import { decodeStudioPart } from './studio-parts.mjs?v=20261214-motors-1';
import { refineCadSurface } from './studio-geometry.mjs?v=20261213-detail-1';
import { parseStl } from './stl-core.mjs';
import { computeSmoothTriangleNormals } from './smooth-triangle-normals-core.mjs';
import { buildCleanOutlinePositions } from './outline-geometry-core.mjs?v=20261213-detail-1';

const STL_WORKSPACE_FOLDERS = new Set([
    'IR-R30-185', 'IR-R35-185', 'IR-R35-320', 'IR-R50-250',
    'IR-R245-310', 'IR-R300-270', 'IR-PL130-320S7', 'IR-PL180-320S7',
    'IR-R60-210', 'IR-R80-210', 'IR-R130-310', 'IR-R170-270', 'IR-R220-270'
]);

async function readWorkspace(folder, signal) {
    const root = new URL('./models/' + encodeURIComponent(folder) + '/', import.meta.url);
    // These models already include an authored workspace in their STL sets.
    if (STL_WORKSPACE_FOLDERS.has(folder)) {
        const response = await fetch(new URL('work_range.stl', root), { signal });
        if (!response.ok) throw new Error('Workspace STL: HTTP ' + response.status);
        const { geometry } = parseStl(await response.arrayBuffer());
        const positions = geometry.attributes.position.array;
        const normals = computeSmoothTriangleNormals(positions, 42);
        // The two original STLs have coarse chords. Keep their sharp edges
        // and refine the curved patches with the viewer's CAD surface kernel.
        const surface = refineCadSurface(positions, null, normals, null, 200000);
        if (surface) return {
            attributes: { position: { array: surface.positions }, normal: { array: surface.normals } },
            index: { array: surface.indices }
        };
        geometry.attributes.normal.array = normals;
        return geometry;
    }
    const buffer = await fetchCompressedMesh(new URL('work_range.bin.gz?v=20261215-1', root), { signal });
    const data = buffer && decodeStudioPart(buffer, 0, 0, 1);
    if (!data) throw new Error('Missing or invalid CAD workspace for ' + folder);
    return data;
}

// Work in the CAD sphere's local depth range so a distant installation and
// a tabletop robot get the same precision. Larger values are nearer the eye.
const workspaceVertex = `
    uniform vec4 bounds;
    varying float proximity;
    varying vec3 viewNormal, toEye;
    varying vec4 clipPosition;
    void main() {
        vec4 p = modelViewMatrix * vec4(position, 1.0);
        vec3 axis = vec3(modelViewMatrix[0].z, modelViewMatrix[1].z, modelViewMatrix[2].z);
        proximity = 0.5 + 0.5 * dot(position - bounds.xyz, normalize(axis)) / bounds.w;
        viewNormal = normalMatrix * normal;
        toEye = isOrthographic ? vec3(0., 0., 1.) : -p.xyz;
        clipPosition = projectionMatrix * p;
        gl_Position = clipPosition;
    }`;

const visibilityShader = `
    uniform sampler2D nearestSurface;
    varying float proximity;
    varying vec4 clipPosition;
    float visibility() {
        vec2 uv = 0.5 + 0.5 * clipPosition.xy / clipPosition.w;
        float nearest = texture2D(nearestSurface, uv).r;
        // An empty sample (including WebGL 1 without an R8 target) must not
        // highlight both sides of a transparent shell at full intensity.
        if (nearest == 0.0) return gl_FrontFacing ? 0.8 : 0.3;
        // Let the line and its adjoining faces share the same highlight at a crease.
        return 1.0 - smoothstep(0.014, 0.068, nearest - proximity);
    }`;

// A six-axis envelope can fold back over itself several times at the rear.
// Keep a separate proximity map per robot; writing into the scene depth buffer
// would obscure other robots' workspaces, transparent models and guides.
function createWorkspaceDepth(geometry) {
    geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere;
    const bounds = { value: new THREE.Vector4(center.x, center.y, center.z, radius) };
    // A fixed single-channel target keeps each view below 0.6 MiB. MAX
    // blending selects the nearest fragment independently of triangle order.
    const target = new THREE.WebGLRenderTarget(768, 768, { format: THREE.RedFormat, depthBuffer: false });
    const uniforms = { bounds, nearestSurface: { value: null } };
    const pass = new THREE.Scene();
    pass.background = new THREE.Color(0);
    const proxy = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
        uniforms: { bounds }, vertexShader: workspaceVertex, side: THREE.DoubleSide,
        depthTest: false, depthWrite: false, blending: THREE.CustomBlending,
        blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
        fragmentShader: `
            varying float proximity;
            void main() { gl_FragColor = vec4(proximity, 0., 0., 1.); }`
    }));
    proxy.matrixAutoUpdate = false;
    pass.add(proxy);

    // Only orbit, zoom and base placement can change this map. Joint motion
    // does not. Each detached view uses its own WebGL context.
    const views = new WeakMap();
    function prepare(renderer, camera, shell) {
        uniforms.nearestSurface.value = renderer.capabilities.isWebGL2 ? target.texture : null;
        if (!uniforms.nearestSurface.value) return;
        camera.updateWorldMatrix(true, false);
        shell.updateWorldMatrix(true, false);
        let view = views.get(renderer);
        if (view && view.camera.equals(camera.matrixWorld) && view.projection.equals(camera.projectionMatrix)
            && view.base.equals(shell.matrixWorld)) return;
        proxy.matrix.copy(shell.matrixWorld);
        proxy.matrixWorldNeedsUpdate = true;
        const original = renderer.getRenderTarget();
        try {
            renderer.setRenderTarget(target);
            renderer.render(pass, camera);
        } finally {
            renderer.setRenderTarget(original);
        }
        if (!view) {
            view = { camera: new THREE.Matrix4(), projection: new THREE.Matrix4(), base: new THREE.Matrix4() };
            views.set(renderer, view);
        }
        view.camera.copy(camera.matrixWorld);
        view.projection.copy(camera.projectionMatrix);
        view.base.copy(shell.matrixWorld);
    }
    function dispose() {
        target.dispose();
        proxy.material.dispose();
    }
    return { uniforms, prepare, dispose };
}

// Keep the robot visible through the shell. Accentuate the silhouette with
// the CAD normals so curved boundaries remain legible as the camera orbits.
function workspaceMaterial(depth) {
    return new THREE.ShaderMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false, toneMapped: false,
        uniforms: depth?.uniforms ?? {},
        defines: depth ? { SIX_AXIS: 1 } : {},
        vertexShader: workspaceVertex,
        fragmentShader: `
            #ifdef SIX_AXIS
                ${visibilityShader}
            #endif
            varying vec3 viewNormal, toEye;
            void main() {
                vec3 n = normalize(viewNormal);
                float rim = pow(1.0 - min(abs(dot(n, normalize(toEye))), 1.0), 2.0);
                float light = 0.5 + 0.5 * dot(n, vec3(-0.42, 0.8, 0.42));
                vec3 color = mix(vec3(0.002, 0.13, 0.65), vec3(0.0, 0.56, 1.0), light);
                #ifdef SIX_AXIS
                    float face = 0.116 + 0.48 * rim + 0.136 * (1.0 - light);
                    float alpha = mix(0.019 + 0.022 * rim, face, visibility());
                #else
                    float alpha = (0.09 + 0.44 * rim + 0.05 * (1.0 - light)) * (gl_FrontFacing ? 1.0 : 0.7);
                #endif
                gl_FragColor = vec4(color, alpha);
                #include <colorspace_fragment>
            }`
    });
}

function workspaceOutlineMaterial(depth) {
    if (!depth) return new THREE.LineBasicMaterial({
        color: 0x0876bc, transparent: true, opacity: 0.72, depthWrite: false, toneMapped: false
    });
    return new THREE.ShaderMaterial({
        uniforms: depth.uniforms, transparent: true, depthWrite: false, toneMapped: false,
        vertexShader: workspaceVertex,
        fragmentShader: visibilityShader + `
            void main() {
                gl_FragColor = vec4(0.0025, 0.18, 0.59, mix(0.09, 0.54, visibility()));
                #include <colorspace_fragment>
            }`
    });
}

export async function loadRobotWorkspace(folder, robotType, signal) {
    const { attributes, index } = await readWorkspace(folder, signal);
    signal.throwIfAborted();
    const positions = attributes.position.array;
    const lines = buildCleanOutlinePositions(positions, index?.array, { thresholdAngle: 38, pruneDanglingEdges: true });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(attributes.normal.array, 3));
    if (index) geometry.setIndex(new THREE.BufferAttribute(index.array, 1));
    const depth = robotType === 'six-axis' ? createWorkspaceDepth(geometry) : null;
    const shell = new THREE.Mesh(geometry, workspaceMaterial(depth));
    if (depth) {
        shell.prepareView = (renderer, camera) => depth.prepare(renderer, camera, shell);
        shell.material.addEventListener('dispose', depth.dispose);
    }
    const outline = new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(lines, 3)),
        workspaceOutlineMaterial(depth)
    );
    shell.name = 'Robot working radius';
    shell.matrixAutoUpdate = false;
    shell.raycast = outline.raycast = () => {};
    shell.renderOrder = -2;
    outline.renderOrder = -1;
    shell.add(outline);
    return shell;
}
