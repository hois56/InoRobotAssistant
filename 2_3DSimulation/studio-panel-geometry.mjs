// Rotational surfaces in panel space. Each profile entry gives radius,
// height and the outward normal's elevation. Duplicate edge rings allow a
// crisp step without facets on the adjoining cylindrical surface.
export function turn(buffers, material, center, profile, segments = 48) {
    const { axes: [, U, V, W], positions, normals, indices, flip } = buffers;
    const faces = indices.get(material);
    const triangle = (a, b, c) => flip ? faces.push(a, c, b) : faces.push(a, b, c);

    let previous;
    for (const row of profile) {
        const first = buffers.offset + positions.length / 3;
        const pole = row[0] === 0;
        for (let i = 0; i < (pole ? 1 : segments); i++) {
            const a = i * 2 * Math.PI / segments, c = Math.cos(a), s = Math.sin(a);
            const [radius, height, tilt] = typeof row === 'function' ? row(c, s) : row;
            const z = Math.sin(tilt), radial = Math.cos(tilt);
            for (let k = 0; k < 3; k++) {
                const dir = U[k] * c + V[k] * s;
                positions.push(center[k] + radius * dir + height * W[k]);
                normals.push(radial * dir + z * W[k]);
            }
        }
        if (previous && (previous.row[0] !== row[0] || previous.row[1] !== row[1] || typeof row === 'function')) {
            for (let i = 0; i < segments; i++) {
                const j = (i + 1) % segments;
                triangle(previous.first + i, previous.first + j, pole ? first : first + i);
                if (!pole) triangle(first + i, previous.first + j, first + j);
            }
        }
        previous = { row, first };
    }
}

// Reconstruct only measured 8 mm pan heads. The cross is a recessed
// opening with its own side walls, so it remains visible from an angle.
export function panHead(buffers, slot, center) {
    const slotRadius = (c, s) => {
        const a = Math.max(Math.abs(c), Math.abs(s)), b = Math.min(Math.abs(c), Math.abs(s));
        return Math.min(2.05 / a, 0.49 / b);
    };
    const crown = r => [r, Math.sqrt(6.5 ** 2 - r * r) - 3.4, Math.acos(r / 6.5)];
    const edge = (c, s) => crown(slotRadius(c, s));
    turn(buffers, slot('fastener'), center, [
        [3.94, -0.25, 0], [4, 0.14, 0], [4, 1.52, 0], [3.96, 1.69, 0.51],
        crown(3.86), crown(3.42), crown(2.82), crown(2.32), edge
    ]);
    turn(buffers, slot('steel'), center, [
        (c, s) => [slotRadius(c, s), edge(c, s)[1], 2.7],
        (c, s) => [slotRadius(c, s) * 0.9, edge(c, s)[1] - 0.21, 2.92]
    ]);
    turn(buffers, slot('recess'), center, [
        (c, s) => [slotRadius(c, s) * 0.9, edge(c, s)[1] - 0.21, 2.92],
        (c, s) => [slotRadius(c, s) * 0.56, 0.93, 2.92],
        [0, 0.93, Math.PI / 2]
    ]);
}

export function circle(THREE, u, v, radius, segments) {
    return Array.from({ length: segments }, (_, i) => {
        const angle = i * 2 * Math.PI / segments;
        return new THREE.Vector2(u + radius * Math.cos(angle), v + radius * Math.sin(angle));
    });
}

// The edge of each hole shares the exact coordinates of the turned wall.
export function perforatedFace(buffers, material, center, THREE, contour, holes, h) {
    const triangles = THREE.ShapeUtils.triangulateShape(contour, holes);
    const first = buffers.offset + buffers.positions.length / 3;
    for (const loop of [contour, ...holes]) {
        for (const p of loop) {
            buffers.positions.push(...center(p.x, p.y, h));
            buffers.normals.push(...buffers.axes[3]);
        }
    }
    const faces = buffers.indices.get(material);
    for (const [a, b, c] of triangles) {
        faces.push(first + a, first + (buffers.flip ? c : b), first + (buffers.flip ? b : c));
    }
}

// Sweep a rolled metal lip around either a rectangular or a tapered socket.
// Each row of the profile gives the corner radius, panel height and normal tilt.
export function connectorRim(buffers, slot, center, point, top, bottom, halfHeight, profile, finish = 'steel') {
    const [, U, V, W] = buffers.axes;
    const origin = point(0, 0);
    const up = Math.PI / 2, slope = Math.atan((top - bottom) / (2 * halfHeight));
    const corners = [[top, halfHeight, -slope, up], [-top, halfHeight, up, Math.PI + slope],
        [-bottom, -halfHeight, Math.PI + slope, 3 * up], [bottom, -halfHeight, 3 * up, 4 * up - slope]];
    const arc = corners.flatMap(([a, b, start, end]) => Array.from({ length: 13 }, (_, i) => {
        const t = start + (end - start) * i / 12;
        const c = Math.cos(t), s = Math.sin(t), dir = point(c, s);
        return { at: r => point(a + r * c, b + r * s), u: dir.x - origin.x, v: dir.y - origin.y };
    }));
    const metal = buffers.indices.get(slot(finish));
    const triangle = (a, b, c) => buffers.flip ? metal.push(a, c, b) : metal.push(a, b, c);
    let previous;
    for (const [radius, height, tilt] of profile) {
        const first = buffers.offset + buffers.positions.length / 3;
        for (const { at, u, v } of arc) {
            const p = at(radius);
            buffers.positions.push(...center(p.x, p.y, height));
            for (let k = 0; k < 3; k++) buffers.normals.push(Math.cos(tilt) * (u * U[k] + v * V[k]) + Math.sin(tilt) * W[k]);
        }
        if (previous !== undefined) {
            for (let i = 0; i < arc.length; ++i) {
                const j = (i + 1) % arc.length;
                triangle(previous + i, previous + j, first + i);
                triangle(first + i, previous + j, first + j);
            }
        }
        previous = first;
    }
    return arc.map(p => p.at(profile.at(-1)[0]));
}
