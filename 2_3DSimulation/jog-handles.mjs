import * as THREE from 'three';

const HIT_MARGIN_PX = 4;
const DIM_OPACITY = 0.38;
const ARC_RADIUS = 0.39;
const SHAFT_LENGTH = 0.53;
const ARC_SPAN = Math.PI / 2;
const SHAFT_RADIUS = 0.0075 * 1.55;
const BORDER = 0.00525;
const TIP_WIDTH = 0.031;
const TIP_LENGTH = 0.064;
const AXES = ['X', 'Y', 'Z'];
const ORDER = Number.MAX_SAFE_INTEGER - 12;

function arrowGeometry(axis, curved, width) {
    let shape;
    if (curved) {
        // Join the two positive axes perpendicular to the rotation axis.
        shape = new THREE.TorusGeometry(ARC_RADIUS, width, 10, 32, ARC_SPAN);
        if (axis === 'X') shape.rotateY(-Math.PI / 2);
        if (axis === 'Y') shape.rotateX(Math.PI / 2);
    } else {
        const direction = new THREE.Vector3().setComponent(AXES.indexOf(axis), 1);
        shape = new THREE.CylinderGeometry(width, width, SHAFT_LENGTH, 12);
        shape.translate(0, SHAFT_LENGTH / 2, 0);
        shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction));

        // The camera-facing move tip is part of the pick mesh.
        const { position } = shape.attributes;
        const vertices = new Float32Array(position.array.length + 9);
        vertices.set(position.array);
        const indices = new Uint16Array(shape.index.count + 3);
        indices.set(shape.index.array);
        indices.set([position.count, position.count + 1, position.count + 2], shape.index.count);
        shape.setIndex(new THREE.BufferAttribute(indices, 1));
        shape.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    }
    shape.clearGroups();
    shape.deleteAttribute('normal');
    shape.deleteAttribute('uv');
    shape.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.68);
    return shape;
}

function drawTip(geometry, base, direction, side, width, length, inset) {
    const p = geometry.attributes.position;
    const start = p.count - 3;
    const x = base.x - inset * direction.x;
    const y = base.y - inset * direction.y;
    const z = base.z - inset * direction.z;
    p.setXYZ(start, x - width * side.x, y - width * side.y, z - width * side.z);
    p.setXYZ(start + 1, base.x + length * direction.x, base.y + length * direction.y, base.z + length * direction.z);
    p.setXYZ(start + 2, x + width * side.x, y + width * side.y, z + width * side.z);
    p.needsUpdate = true;
}

function configureArrow(handle, curved) {
    const axis = handle.name;
    handle.geometry.dispose();
    handle.geometry = arrowGeometry(axis, curved, SHAFT_RADIUS);
    handle.material = handle.material.clone();
    const outline = new THREE.Mesh(arrowGeometry(axis, curved, SHAFT_RADIUS + BORDER), handle.material.clone());
    outline.material.color.setHex(0xffffff);
    handle.add(outline);
    const axisIndex = AXES.indexOf(axis);
    const tangent = new THREE.Vector3().setComponent(axisIndex, 1);
    const base = tangent.clone().multiplyScalar(SHAFT_LENGTH);
    // The two meshes have matching vertices. While dragging, widen the
    // shaft by one border width without scaling its length or arrowheads.
    const fill = handle.geometry.attributes.position.array;
    const edge = outline.geometry.attributes.position.array;
    const idleFill = fill.slice(0, curved ? fill.length : -9);
    const idleEdge = edge.slice(0, idleFill.length);
    let pressed = false;
    const inverse = new THREE.Quaternion();
    const eye = new THREE.Vector3();
    const lastEye = new THREE.Vector3();
    const direction = new THREE.Vector3();
    const side = new THREE.Vector3();
    return (view, controls) => {
        // A move shaft and its rotation arc share a name, but only one owns focus.
        const selected = controls.mode === handle.userData.baseJogMode ? controls.axis : null;
        const active = controls.dragging && selected === axis;
        const dim = controls.axis && selected !== axis;
        eye.copy(view).applyQuaternion(inverse.copy(handle.quaternion).invert());
        // A quarter circle seen edge-on lies on top of the straight axes.
        // Fade only that projection, without changing the pose of the arc.
        const opacity = curved && !active
            ? THREE.MathUtils.smoothstep(Math.abs(eye.getComponent(axisIndex)), 0, 0.10) : 1;
        handle.userData.edgeOn = opacity <= 0.05;
        handle.material.opacity = opacity * (dim ? DIM_OPACITY : 1);
        outline.material.opacity = opacity * (dim ? 0.34 : 0.90);
        // Keep the entire rotation stroke (including its white rim) in front
        // even when the pointer approaches from a highlighted move shaft.
        handle.renderOrder = ORDER + (curved ? 4 : 0) + (selected === axis ? 2 : 0);
        outline.renderOrder = handle.renderOrder - 1;
        if (pressed !== active) {
            pressed = active;
            fill.set(pressed ? idleEdge : idleFill);
            for (let i = 0; i < idleEdge.length; i++) {
                edge[i] = pressed ? 2 * idleEdge[i] - idleFill[i] : idleEdge[i];
            }
            handle.geometry.attributes.position.needsUpdate = true;
            outline.geometry.attributes.position.needsUpdate = true;
        }
        if (curved || eye.distanceToSquared(lastEye) < 1e-12) return;
        lastEye.copy(eye);
        side.crossVectors(eye, tangent).normalize();
        direction.crossVectors(side, eye);
        drawTip(handle.geometry, base, direction, side, TIP_WIDTH, TIP_LENGTH, 0.003);
        drawTip(outline.geometry, base, direction, side, TIP_WIDTH + 0.009, TIP_LENGTH + 0.012, 0.009);
    };
}

// TransformControls normally draws only the active mode. Update both layers, leaving
// its drag plane, helpers and pointer capture under the one active controller.
export function configureJogHandles(controls, distanceToSegmentSq) {
    const layer = controls.children.find(child => child.isTransformControlsGizmo);
    const { gizmo, picker } = layer;
    const arrows = [];
    for (const mode of ['translate', 'rotate']) {
        for (const guide of [...layer.helper[mode].children]) {
            if (AXES.includes(guide.name) || guide.name === 'AXIS') guide.removeFromParent();
        }
        picker[mode].clear();
        const group = gizmo[mode];
        for (const handle of [...group.children]) {
            handle.userData.baseJogMode = mode;
            if (!AXES.includes(handle.name)) continue;
            // Replace the stock shaft and two separate cones with one mesh per axis.
            if (group.getObjectByName(handle.name) !== handle) {
                group.remove(handle);
                handle.geometry.dispose();
                continue;
            }
            arrows.push({ handle, update: configureArrow(handle, mode === 'rotate') });
        }
    }

    const center = gizmo.translate.getObjectByName('XYZ');
    center.geometry.dispose();
    center.geometry = new THREE.SphereGeometry(0.034, 24, 16);
    center.material.opacity = 1;
    center.renderOrder = ORDER + 10;
    const halo = new THREE.Mesh(new THREE.SphereGeometry(0.042, 24, 16), center.material.clone());
    halo.material.color.setHex(0xffffff);
    halo.renderOrder = center.renderOrder - 1;
    center.add(halo);
    // Keep the planar drag targets, with the arrows and centre drawn on top.
    const planes = gizmo.translate.children.filter(handle => handle.name.length === 2);
    for (const plane of planes) plane.renderOrder = ORDER - 2;
    const rings = AXES.map(name => gizmo.rotate.getObjectByName(name));
    // The coloured joints belong to the straight axes. Only show a joint
    // where a supported rotation arc ends (X and Y only on a SCARA).
    const joints = AXES.map((axis, index) => {
        const move = gizmo.translate.getObjectByName(axis);
        const joint = new THREE.Mesh(new THREE.SphereGeometry(0.028, 16, 12), move.material);
        joint.position.setComponent(index, ARC_RADIUS);
        joint.renderOrder = ORDER + 8;
        const rim = new THREE.Mesh(new THREE.SphereGeometry(0.033, 16, 12), move.children[0].material);
        rim.renderOrder = joint.renderOrder - 1;
        joint.add(rim);
        move.add(joint);
        return joint;
    });
    const update = layer.updateMatrixWorld;
    layer.updateMatrixWorld = function (force) {
        // Fixed views temporarily hide the whole control and must not reset either layer.
        if (!controls.visible || !controls.object) return;
        const active = controls.mode;
        const other = active === 'translate' ? 'rotate' : 'translate';
        this.mode = other;
        this.axis = null;
        update.call(this, force);
        this.mode = active;
        this.axis = controls.axis;
        update.call(this, force);
        gizmo[other].visible = true;
        const axis = controls.axis;
        center.material.opacity = halo.material.opacity = axis && axis !== center.name ? DIM_OPACITY : 1;
        for (const plane of planes) {
            plane.material.opacity = 0.33 * (axis && axis !== plane.name ? DIM_OPACITY : 1);
        }
        for (const ring of rings) {
            ring.visible = ring.visible && controls.userData.rotationAxes?.has(ring.name.toLowerCase());
            if (!ring.visible) continue;
            // TransformControls normally turns rotation handles toward the camera.
            ring.quaternion.copy(this.worldQuaternion);
            ring.updateMatrixWorld(true);
        }

        for (const joint of joints) {
            const move = joint.parent;
            joint.visible = move.visible && rings.some(r => r.visible && r.name !== move.name);
        }
        for (const { handle, update } of arrows) {
            if (handle.visible) update(this.eye, controls);
        }
    };

    const handles = [...gizmo.translate.children, ...gizmo.rotate.children, ...joints];
    const ray = new THREE.Raycaster();
    const hits = [];
    const viewProjection = new THREE.Matrix4();
    const matrix = new THREE.Matrix4();
    const point = new THREE.Vector3();
    const coords = new Float32Array(2 * Math.max(...handles.map(h => h.geometry.attributes.position.count)));

    // Measure the distance to the actual silhouette in CSS pixels, independent of
    // camera distance, device pixel ratio, and foreshortening of the rotation arcs.
    function gapSquared(handle, pointer, rect, limit) {
        const { position } = handle.geometry.attributes;
        const index = handle.geometry.index?.array;
        matrix.multiplyMatrices(viewProjection, handle.matrixWorld);
        let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
        for (let i = 0; i < position.count; i++) {
            point.fromBufferAttribute(position, i).applyMatrix4(matrix);
            if (Math.abs(point.z) > 1) return Infinity;
            const x = coords[2 * i] = (point.x - pointer.x) * rect.width / 2;
            const y = coords[2 * i + 1] = (point.y - pointer.y) * rect.height / 2;
            xMin = Math.min(xMin, x);
            xMax = Math.max(xMax, x);
            yMin = Math.min(yMin, y);
            yMax = Math.max(yMax, y);
        }
        if (xMin > HIT_MARGIN_PX || xMax < -HIT_MARGIN_PX
            || yMin > HIT_MARGIN_PX || yMax < -HIT_MARGIN_PX) return Infinity;
        const count = index?.length ?? position.count;
        let best = limit;
        for (let i = 0; i < count; i += 3) {
            const a = 2 * (index ? index[i] : i);
            const b = 2 * (index ? index[i + 1] : i + 1);
            const c = 2 * (index ? index[i + 2] : i + 2);
            best = Math.min(best,
                distanceToSegmentSq(0, 0, coords[a], coords[a + 1], coords[b], coords[b + 1]),
                distanceToSegmentSq(0, 0, coords[b], coords[b + 1], coords[c], coords[c + 1]),
                distanceToSegmentSq(0, 0, coords[c], coords[c + 1], coords[a], coords[a + 1]));
        }
        return best;
    }

    // Dimming a handle must not change its hit area.
    const pickable = handle => handle.visible && !handle.userData.edgeOn && handle.layers.test(ray.layers);

    function pick(pointer) {
        const rect = controls.domElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        ray.setFromCamera(pointer, controls.camera);
        hits.length = 0;
        for (const handle of handles) {
            if (pickable(handle)) handle.raycast(ray, hits);
        }
        // At a crossing the visible, topmost stroke owns the drag.
        if (hits.length) {
            hits.sort((a, b) => b.object.renderOrder - a.object.renderOrder || a.distance - b.distance);
            return hits[0].object;
        }
        viewProjection.multiplyMatrices(controls.camera.projectionMatrix, controls.camera.matrixWorldInverse);
        let best = HIT_MARGIN_PX ** 2 + 1e-6;
        let nearest = null;
        for (const handle of handles) {
            if (!pickable(handle)) continue;
            const gap = gapSquared(handle, pointer, rect, best);
            if (gap < best) {
                best = gap;
                nearest = handle;
            }
        }
        return nearest;
    }

    controls.pointerHover = pointer => {
        if (!controls.enabled || !controls.object || !controls.visible || controls.dragging) return;
        controls.updateMatrixWorld(true);
        const hit = pick(pointer);
        const handle = joints.includes(hit) ? hit.parent : hit;
        const axis = handle?.name ?? null;
        if (handle && controls.mode !== handle.userData.baseJogMode) controls.setMode(handle.userData.baseJogMode);
        if (controls.axis !== axis) {
            controls.axis = axis;
            // A press can arrive before the next frame or without a preceding move.
            controls.updateMatrixWorld(true);
        }
    };
}
