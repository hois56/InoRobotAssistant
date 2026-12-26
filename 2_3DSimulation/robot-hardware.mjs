import { BufferAttribute, BufferGeometry, Mesh, Vector3 } from 'three';
import { parts, masks } from './s7-finish-faces.mjs?v=20261226-s7-b12';
import { positionFingerprint } from './studio-geometry.mjs?v=20261213-detail-1';
import { ROBOT_JOINT_ACCENT_COLOR, clipStudioBand } from './robot-joint-accent.mjs?v=20261226-s7-b12';

const black = { color: 0x292c2f };
const orangeLens = { color: 0xff8200, roughness: 0.32 };
const steel = { color: 0xc4c8cc, metalness: 0.55, roughness: 0.28 };

// Dimensions in the authored STL frame, in mm. Keep the flat panel under
// each nut in the body color, even when it shares vertices with the nut.
function onSocket(face, x, y, seatZ, radius) {
    return face.every(p => p.z >= seatZ - 0.05 && Math.hypot(p.x - x, p.y - y) <= radius)
        && face.some(p => p.z > seatZ + 0.05);
}

function rearPlugFinish(face) {
    // The two S7-50 rear plugs have a cap seam at X = -155 and seat at X = -142.
    if (!face.every(p => p.x <= -141.99)) return null;
    const onPlug = [-95.25, -127.25].some(z =>
        face.every(p => Math.hypot(p.y + 12, p.z - z) <= 15.05));
    if (!onPlug) return null;
    return face.every(p => p.x <= -154.99) ? black : steel;
}

export function applyScaraHardwareFinish(base, arm, tube, folder) {
    const { fitting, conduit } = tube.userData;
    const { baseHeight, baseRadius, footHeight, footRadius } = fitting.mounts;
    const { x, y } = conduit.anchor;
    const seatZ = base.geometry.boundingBox.max.z - baseHeight;
    const s7 = folder === 'IR-S7-50Z20';
    applyFinish(base, face => {
        if (onSocket(face, x, y, seatZ, baseRadius)) return black;
        return s7 ? rearPlugFinish(face) : null;
    });

    // Some assemblies put the entire fitting in TUBE.stl or in the swivel.
    // For the others J2 retains a stationary foot below the swivel seam.
    if (fitting.cableFaces || !footHeight) return;
    const pivot = -arm.position.x;
    applyFinish(arm, face => {
        if (onSocket(face, pivot, 0, fitting.seam - footHeight, footRadius)) return black;
        if (s7 && face.every(p => p.z >= 264.2 && Math.hypot(p.x - 274.4, p.y) <= 10)
            && face.some(p => p.z > 270)) return orangeLens;
        return null;
    });
}

// Exposed servo housings and plugs in the original STL coordinates (mm).
// Bounds are [minX, minY, minZ, maxX, maxY, maxZ]. The rounded corners
// stop the mask at the fins, clear of the white casting around the motor.
const motorTolerance = 0.005;
const maxMotorRadius = 87; // Largest housing corner is 86.23 mm. The R16 shroud starts at 88.93 mm inside its box.
const elbow = { body: [105, 34, 1275, 235, 234, 1405], plug: [146, 92, 1232, 194, 234, 1280] };
const motors = {
    'IR-R10-140': {
        J1: [
            { body: [85, 25, 385, 215, 234, 515], plug: [127, 90, 342, 173, 234, 390] },
            { vertical: true, body: [-81, 35, 328, 51, 168, 554], plug: [-38, 162, 410, 8, 210, 554] }
        ],
        J3: [{ body: [107, -25, 1005, 193, 150, 1103] }]
    },
    'IR-R16-210': { J3: [elbow] }, // The two lower drives are separate STEP meshes.
    'IR-R25-178': {
        J1: [
            { body: [105, -1, 435, 235, 217, 565], plug: [146, 80, 397.5, 194, 217, 440] },
            { vertical: true, body: [-84, 63, 381, 48, 195, 599], plug: [-121, 105, 440, -79, 153, 599] }
        ],
        J3: [{ ...elbow, leads: [78, 105, 1179, 186, 231, 1266] }]
    },
    'IR-R35-185': {
        J1: [
            { body: [105, -1, 435, 235, 260, 565], plug: [146, 105, 397, 194, 260, 440] },
            { vertical: true, body: [-84, 63, 381, 48, 195, 642], plug: [-121, 105, 440, -79, 153, 642] }
        ],
        J3: [{ body: [120, 34, 1290, 220, 239, 1390], plug: [146, 105, 1252, 194, 239, 1291] }]
    }
};

function inBox(p, bounds) {
    return bounds && p.x >= bounds[0] - motorTolerance && p.x <= bounds[3] + motorTolerance
        && p.y >= bounds[1] - motorTolerance && p.y <= bounds[4] + motorTolerance
        && p.z >= bounds[2] - motorTolerance && p.z <= bounds[5] + motorTolerance;
}

function onMotor(face, { body, vertical, plug, leads }) {
    // A shared, coplanar mounting face belongs to the support.
    if (!face.some(p => vertical ? p.z > body[2] + motorTolerance : p.y > body[1] + motorTolerance)) return false;
    return face.every(p => {
        if (inBox(p, plug) || inBox(p, leads)) return true;
        if (!inBox(p, body)) return false;
        const u = p.x - (body[0] + body[3]) / 2;
        const v = vertical ? p.y - (body[1] + body[4]) / 2 : p.z - (body[2] + body[5]) / 2;
        return u * u + v * v <= maxMotorRadius * maxMotorRadius;
    });
}

export function applyMotorFinish(mesh, folder) {
    const fingerprint = parts[folder]?.[mesh.name];
    if (fingerprint && !mesh.geometry.index && !Array.isArray(mesh.material)
        && positionFingerprint(mesh.geometry.attributes.position.array) === fingerprint) {
        applyS7Finish(mesh, masks[fingerprint]);
        return;
    }
    const drives = motors[folder]?.[mesh.name];
    if (drives) applyFinish(mesh, face => drives.some(drive => onMotor(face, drive)) ? black : null);
}

// The cap needs its own flat normals at the sharp rim. Append vertices to
// the smooth display mesh only, leaving the STL and collision proxy intact.
function appendCollarCap(geometry, { indices, normal }) {
    for (const name of ['position', 'normal']) {
        const source = geometry.attributes[name].array;
        const data = new Float32Array(source.length + 3 * indices.length);
        data.set(source);
        for (let i = 0; i < indices.length; i++) {
            const offset = 3 * indices[i];
            data.set(name === 'normal' ? normal : source.subarray(offset, offset + 3), source.length + 3 * i);
        }
        geometry.setAttribute(name, new BufferAttribute(data, 3));
    }
}

function applyS7Finish(mesh, { dark, blue, startX, cap }) {
    const geometry = mesh.geometry;
    if (cap) appendCollarCap(geometry, cap);
    const count = geometry.attributes.position.count;
    const colors = new Uint8Array(count / 3);
    const materials = [mesh.material];
    for (const [ranges, finish] of [[dark, black], [blue, {color: ROBOT_JOINT_ACCENT_COLOR}]]) {
        if (!ranges) continue;
        const material = materials[0].clone();
        material.setValues(finish);
        const id = materials.push(material) - 1;
        for (const [start, length] of ranges) colors.fill(id, start, start + length);
        if (cap && ranges === blue) colors.fill(id, -cap.indices.length / 3);
    }
    const indices = new Uint32Array(count);
    geometry.clearGroups();
    let end = 0;
    for (let id = 0; id < materials.length; id++) {
        const start = end;
        for (let i = 0; i < colors.length; i++) {
            if (colors[i] !== id) continue;
            indices[end++] = i*3;
            indices[end++] = i*3+1;
            indices[end++] = i*3+2;
        }
        geometry.addGroup(start, end - start, id);
    }
    geometry.setIndex(new BufferAttribute(indices, 1));
    if (startX !== undefined && clipStudioBand(geometry, startX, Infinity, 0, true)) {
        // Drop the superseded faces, keeping one vertex triplet per rendered face.
        mesh.geometry = geometry.toNonIndexed();
    }
    mesh.material = materials;
}

export function attachS7Motor(carrier, part) {
    const motor = createMotor(carrier, part);
    motor.name = carrier.name + ' servo';
    motor.castShadow = motor.receiveShadow = true;
    motor.userData.robotAssetFolder = carrier.userData.robotAssetFolder;
    motor.userData.collisionDisabled = true;
    carrier.add(motor);
}

function createMotor(carrier, part) {
    const geometry = new BufferGeometry();
    for (const key of ['position', 'normal']) {
        geometry.setAttribute(key, new BufferAttribute(part.attributes[key].array, 3));
    }
    geometry.setIndex(new BufferAttribute(part.index.array, 1));
    const material = (Array.isArray(carrier.material) ? carrier.material[0] : carrier.material).clone();
    material.setValues(black);
    return new Mesh(geometry, material);
}

// R16 INT STEP, occurrences 14 and 16. Both housings bolt to the J1
// carrier; only the output of the horizontal motor turns with J2.
export function attachR16Motors(carrier, part) {
    const vertical = createMotor(carrier, part);
    vertical.name = 'J1 motor';
    vertical.position.set(-18.1447, 129.1085, 381);
    const horizontal = new Mesh(vertical.geometry, vertical.material);
    horizontal.name = 'J2 motor';
    horizontal.position.set(170, -1, 500);
    horizontal.quaternion.set(-0.5, -0.5, -0.5, 0.5); // (x, y, z) -> (y, z, x)
    for (const motor of [vertical, horizontal]) {
        motor.castShadow = motor.receiveShadow = true;
        motor.userData.robotAssetFolder = carrier.userData.robotAssetFolder;
        motor.userData.collisionDisabled = true;
        carrier.add(motor);
    }
}

function applyFinish(mesh, finishFor) {
    const { geometry } = mesh;
    const position = geometry.getAttribute('position');
    const index = geometry.index;
    const groups = geometry.groups.length ? geometry.groups : [
        { start: 0, count: index?.count ?? position.count, materialIndex: 0 }
    ];
    const materials = [].concat(mesh.material);
    // Keep body, logo and cover groups in their original order even if
    // the first triangle in the STL belongs to a connector.
    const byMaterial = new Map(groups.map(group => [group.materialIndex, []]));
    const face = [new Vector3(), new Vector3(), new Vector3()];
    for (const group of groups) {
        for (let i = group.start; i < group.start + group.count; i += 3) {
            const a = index ? index.getX(i) : i;
            const b = index ? index.getX(i + 1) : i + 1;
            const c = index ? index.getX(i + 2) : i + 2;
            let key = group.materialIndex;
            if (key === 0) {
                face[0].fromBufferAttribute(position, a);
                face[1].fromBufferAttribute(position, b);
                face[2].fromBufferAttribute(position, c);
                key = finishFor(face) ?? key;
            }
            if (!byMaterial.has(key)) byMaterial.set(key, []);
            byMaterial.get(key).push(a, b, c);
        }
    }
    geometry.clearGroups();
    let start = 0;
    for (const [finish, indices] of byMaterial) {
        let materialIndex = finish;
        if (typeof finish !== 'number') {
            const material = materials[0].clone();
            material.setValues(finish);
            materialIndex = materials.push(material) - 1;
        }
        geometry.addGroup(start, indices.length, materialIndex);
        start += indices.length;
    }
    geometry.setIndex(Array.from(byMaterial.values()).flat());
    mesh.material = materials;
}
