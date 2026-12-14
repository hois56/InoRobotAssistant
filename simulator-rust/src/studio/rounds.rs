//! Curved seams on robot bases, castings, motors and flanges.
//! Fit in the original part frame. Some wrists have a slight tilt in the STL.
use super::{add, cross, dot, length, next, scale, sub, unit, Mesh, CREASE, NONE, PLANE, V, ZERO};

// A near-flat sliver at a screw hole can tilt one corner of a whole panel.
// Use the two flanking normals only when they agree across the long edge.
// Then diffuse small variations within a smooth fan, never across a crease.
pub(super) fn soften(
    mesh: &mut Mesh,
    corners: &[u32],
    areas: &[f64],
    faces: &[V],
    other: &[usize],
) {
    let mut averages = vec![(ZERO, 0.); mesh.positions.len()];
    for (f, tri) in corners.chunks_exact(3).enumerate() {
        for k in 0..3 {
            let [a, b, c] = [0, 1, 2].map(|j| tri[(j + k) % 3]);
            let u = sub(mesh.point(b), mesh.point(a));
            let v = sub(mesh.point(c), mesh.point(a));
            let chord = sub(u, v);
            let across = other[3 * f + (k + 1) % 3];
            if across == NONE
                || dot(chord, chord) < 64.
                || dot(u, v) >= -0.96 * length(u) * length(v)
                || dot(mesh.normal(a), faces[f]) < 0.994
            {
                continue;
            }
            let (m, n) = (mesh.normal(b), mesh.normal(c));
            if dot(m, n) < 0.985 {
                continue;
            }
            let normal = unit(add(scale(m, length(v)), scale(n, length(u))));
            if dot(normal, mesh.normal(a)) < CREASE || dot(normal, faces[across / 3]) < 0.989 {
                continue;
            }
            let (sum, mass) = &mut averages[a as usize];
            *sum = add(*sum, scale(normal, length(chord)));
            *mass += length(chord);
        }
    }
    for (i, (sum, mass)) in averages.iter_mut().enumerate() {
        if *mass > 0. {
            mesh.normals[i] = unit(*sum).map(|x| x as f32);
            *sum = ZERO;
            *mass = 0.;
        }
    }
    for _ in 0..3 {
        for (f, t) in corners.chunks_exact(3).enumerate() {
            let w = areas[f].sqrt();
            for i in 0..3 {
                let (a, b) = (t[i], t[(i + 1) % 3]);
                let (m, n) = (mesh.normal(a), mesh.normal(b));
                let e = sub(mesh.point(a), mesh.point(b));
                let strength =
                    (1. - (1. - dot(m, n)) * 27.).clamp(0., 1.).powi(2) / (1. + dot(e, e) / 650.);
                for (k, from, to) in [(a, m, n), (b, n, m)] {
                    let (s, v) = &mut averages[k as usize];
                    *s = add(*s, scale(sub(to, from), strength * w));
                    *v += w;
                }
            }
        }
        for (i, (s, v)) in averages.iter_mut().enumerate() {
            if *v > 0. {
                mesh.normals[i] =
                    unit(add(mesh.normal(i as u32), scale(*s, 0.72 / *v))).map(|x| x as f32);
            }
            *v = 0.;
            *s = ZERO;
        }
    }
}

// The R25 cap has eight chords (45°), with a little STL rounding.
// Permit these measured arcs without softening 60° hexagonal flats
// or relaxing the 40° crease threshold for unrelated faces.
const ARC_COS: f64 = 0.69465837; // cos(46°)

#[derive(Clone, Copy)]
struct Circle {
    center: V,
    axis: V,
    radius: f64,
}

impl Circle {
    // Circumcenter relative to b. Reject straight chains and sharp corners,
    // in particular the flats of hex keys and nuts.
    fn through(a: V, b: V, c: V) -> Option<Self> {
        let u = sub(a, b);
        let v = sub(c, b);
        let cosine = -dot(u, v) / (length(u) * length(v));
        if !(ARC_COS..0.99985).contains(&cosine) {
            return None;
        }
        let n = cross(u, v);
        let d = scale(
            add(scale(cross(v, n), dot(u, u)), scale(cross(n, u), dot(v, v))),
            0.5 / dot(n, n),
        );
        let radius = length(d);
        if !(1.0..=500.).contains(&radius)
            || dot(u, u).max(dot(v, v)) > 2. * (1. - ARC_COS) * radius * radius
        {
            return None;
        }
        Some(Self {
            center: add(b, d),
            axis: unit(n),
            radius,
        })
    }

    fn radial(self, p: V) -> V {
        let v = sub(p, self.center);
        sub(v, scale(self.axis, dot(v, self.axis)))
    }

    fn continues(self, b: V, c: V, d: V) -> bool {
        let u = sub(d, c);
        let q = sub(d, self.center);
        let eps = 0.002 + 0.00004 * self.radius;
        dot(u, sub(c, b)) > 0.
            && dot(u, u) > 0.01
            && dot(u, u) <= 2. * (1. - ARC_COS) * self.radius * self.radius
            && dot(q, self.axis).abs() < eps
            && (length(q) - self.radius).abs() < eps
    }

    fn sag(self, a: V, b: V) -> V {
        let (u, v) = (self.radial(a), self.radial(b));
        let mid = scale(add(u, v), 0.5);
        sub(scale(unit(mid), (length(u) + length(v)) * 0.5), mid)
    }
}

// Estimate the working extent from rings on both sides of a joint. The
// largest rim often happens to be on the back of a wide casting.
struct Shaft {
    arc: Circle,
    level: usize,
    min: f64,
    max: f64,
    samples: usize,
}

impl Shaft {
    fn near(&self, p: V) -> bool {
        let margin = self.arc.radius;
        (self.min - margin..=self.max + margin).contains(&p[self.level])
    }
}

fn joint_axes(circles: &[Circle]) -> Vec<Shaft> {
    let mut axes: Vec<Shaft> = Vec::new();
    for &arc in circles {
        if arc.radius < 25. {
            continue;
        }
        let Some(level) = arc.axis.iter().position(|v| v.abs() > 0.99999) else {
            continue;
        };
        let z = arc.center[level];
        if let Some(shaft) = axes
            .iter_mut()
            .find(|s| s.level == level && length(s.arc.radial(arc.center)) < 0.25)
        {
            shaft.samples += 1;
            shaft.min = shaft.min.min(z);
            shaft.max = shaft.max.max(z);
            if arc.radius > shaft.arc.radius {
                shaft.arc = arc;
            }
        } else if axes.len() < 64 {
            axes.push(Shaft {
                arc,
                level,
                min: z,
                max: z,
                samples: 1,
            });
        }
    }
    axes.retain(|s| s.samples >= 12);
    axes.sort_by_key(|s| std::cmp::Reverse(s.samples));
    axes.truncate(4);
    axes
}

pub(super) fn rebuild(
    mesh: &mut Mesh,
    corners: &[u32],
    ids: &[u32],
    points: &[V],
    faces: &[V],
    other: &[usize],
    bends: &mut [V],
) {
    let point = |i: usize| points[ids[i] as usize];
    // Only follow geometric seams. Diagonals across flat caps must never
    // become arcs just because both ends lie on the same circle.
    let mut links = vec![Vec::new(); points.len()];
    for (c, &d) in other.iter().enumerate() {
        if d != NONE && dot(faces[c / 3], faces[d / 3]) < PLANE {
            links[ids[c] as usize].push(c);
        }
    }
    let mut circles = Vec::new();
    let mut rims = vec![NONE; ids.len()];
    for (b, &reverse) in other.iter().enumerate() {
        if reverse == NONE || b > reverse || dot(faces[b / 3], faces[reverse / 3]) >= PLANE {
            continue;
        }
        let c = next(b);
        let (pb, pc) = (point(b), point(c));
        if length(sub(pc, pb)) < 0.4 {
            continue;
        }
        // Verify the fit at a fourth consecutive point. Keep both end
        // chords as well so interrupted rings reach the cutout exactly.
        'chain: for &prev in &links[ids[b] as usize] {
            let pa = point(next(prev));
            let Some(circle) = Circle::through(pa, pb, pc) else {
                continue;
            };
            for &after in &links[ids[c] as usize] {
                let end = next(after);
                let pd = point(end);
                if !circle.continues(pb, pc, pd) {
                    continue;
                }
                // Symmetric holes on a flange can give four concyclic
                // points across the flats. Require another point for
                // unequal steps, and never infer across a large gap.
                let lengths = [
                    length(sub(pa, pb)),
                    length(sub(pb, pc)),
                    length(sub(pc, pd)),
                ];
                let ratio = lengths.into_iter().fold(0., f64::max)
                    / lengths.into_iter().fold(f64::INFINITY, f64::min);
                if ratio > 6.
                    || (ratio > 1.5
                        && !links[ids[end] as usize]
                            .iter()
                            .any(|&e| circle.continues(pc, pd, point(next(e))))
                        && !links[ids[next(prev)] as usize]
                            .iter()
                            .any(|&e| circle.continues(pb, pa, point(next(e)))))
                {
                    continue;
                }
                let id = circles.len();
                circles.push(circle);
                for edge in [prev, b, after] {
                    if edge == b || rims[edge] == NONE {
                        rims[edge] = id;
                        rims[other[edge]] = id;
                    }
                }
                break 'chain;
            }
        }
    }
    // An interrupted fillet may have only one chord between two ribs.
    // Recover it from a neighbouring ring only when both ends share its
    // axial level and radius (within the STL approximation).
    let mut nearby = vec![NONE; points.len()];
    for (i, &id) in rims.iter().enumerate() {
        if id == NONE {
            continue;
        }
        let k = ids[next(next(i))] as usize;
        let p = points[k];
        let arc = circles[id];
        let dr = length(arc.radial(p)) - arc.radius;
        let dz = dot(sub(p, arc.center), arc.axis);
        if dr * dr + dz * dz < (arc.radius * 0.15).powi(2)
            && (nearby[k] == NONE || circles[nearby[k]].radius < arc.radius)
        {
            nearby[k] = id;
        }
    }
    for (i, &back) in other.iter().enumerate() {
        let id = nearby[ids[i] as usize];
        if id == NONE
            || back == NONE
            || rims[i] != NONE
            || dot(faces[i / 3], faces[back / 3]) >= PLANE
        {
            continue;
        }
        let arc = circles[id];
        let (a, b) = (point(i), point(next(i)));
        let (u, v) = (arc.radial(a), arc.radial(b));
        let radius = length(u);
        let tol = (radius * 0.001).clamp(0.004, 0.08);
        if (length(v) - radius).abs() < tol
            && dot(sub(a, b), arc.axis).abs() < tol
            && dot(unit(u), unit(v)) > ARC_COS
            && length(sub(a, b)) > 0.4
        {
            let center = sub(a, u);
            rims[i] = circles.len();
            rims[back] = circles.len();
            circles.push(Circle {
                center,
                radius,
                axis: arc.axis,
            });
        }
    }
    let mut ring = vec![NONE; points.len()];
    for (i, &id) in rims.iter().enumerate() {
        if id == NONE {
            continue;
        }
        ring[ids[i] as usize] = id;
        let arc = circles[id];
        bends[i] = arc.sag(point(i), point(next(i)));
        // A turned surface has no tangential component in its normal.
        // Preserve the axial slope of the bevel and distinct cap normals.
        let k = corners[i];
        let n = mesh.normal(k);
        let radial = unit(arc.radial(point(i)));
        let axial = dot(n, arc.axis);
        let r = dot(n, radial);
        if r.abs() > 0.15 {
            let normal = unit(add(scale(arc.axis, axial), scale(radial, r)));
            mesh.normals[k as usize] = normal.map(|x| x as f32);
        }
    }
    // The openings in cast links slope along the shaft. They follow the
    // joint's curvature but are not planar circles. Infer the major axes
    // from several measured rims, then follow only circumferential edges
    // near those rims. Leave flat panels and short fastener edges alone.
    let axes = joint_axes(&circles);
    for (i, &back) in other.iter().enumerate() {
        if back == NONE || back < i || rims[i] != NONE || dot(faces[i / 3], faces[back / 3]) > PLANE
        {
            continue;
        }
        let (a, b) = (point(i), point(next(i)));
        let v = sub(b, a);
        if dot(v, v) < 64. {
            continue;
        }
        for shaft in &axes {
            if !shaft.near(a) || !shaft.near(b) {
                continue;
            }
            let arc = shaft.arc;
            let u = arc.radial(a);
            let w = arc.radial(b);
            let r = length(u);
            let span = length(sub(w, u));
            if r < 0.52 * arc.radius
                || r > 1.35 * arc.radius
                || span < 0.14 * r
                || span > 0.62 * r
                || (length(w) - r).abs() > 0.20 * span
                || dot(v, arc.axis).abs() > 0.58 * span
            {
                continue;
            }
            let ray = unit(add(u, w));
            let outward = [faces[i / 3], faces[back / 3]].map(|n| dot(n, ray).abs());
            if outward[0].max(outward[1]) < 0.16 {
                continue;
            }
            let bend = add(arc.sag(a, b), scale(arc.axis, dot(bends[i], arc.axis)));
            bends[i] = bend;
            bends[back] = bend;
            break;
        }
    }
    // The diagonals of a narrow chamfer or step must bend with both rims.
    // Moving just the outlines can invert an entire strip of triangles.
    for (i, &id) in rims.iter().enumerate() {
        if id == NONE {
            continue;
        }
        let arc = circles[id];
        let j = next(i);
        let k = next(j);
        let third = point(k);
        let dr = (length(arc.radial(third)) - arc.radius).abs();
        let dz = dot(sub(third, arc.center), arc.axis).abs();
        let other_id = ring[ids[k] as usize];
        let wall = dr < 0.012 && dz > 0.01;
        let fillet = dr > 0.01 && dz > 0.01 && (dr + dz) < arc.radius * 0.10;
        if !wall && !fillet {
            if other_id == NONE || dr < 0.01 || dr > arc.radius * 0.4 {
                continue;
            }
            let opposite = circles[other_id];
            if dot(arc.axis, opposite.axis).abs() < 0.9999
                || length(arc.radial(opposite.center)) > 0.08
            {
                continue;
            }
        }
        for edge in [j, k] {
            let a = point(edge);
            let b = point(next(edge));
            if other[edge] == NONE
                || rims[edge] != NONE
                || dot(unit(arc.radial(a)), unit(arc.radial(b))) < ARC_COS
            {
                continue;
            }
            let mut bend = arc.sag(a, b);
            if fillet && length(bend) < 0.025 {
                continue;
            }
            if fillet {
                // Keep the axial curvature across a rounded cross section.
                let axial = dot(bends[edge], arc.axis).clamp(-0.1 * dz, 0.1 * dz);
                bend = add(bend, scale(arc.axis, axial));
            }
            bends[edge] = bend;
            bends[other[edge]] = bend;
        }
    }
    // On a cylinder with a slot or a sloping end, some faces touch neither
    // rim. Match the whole triangle to a measured axis, including its long
    // internal diagonals, so the shading stays radial up to the cut.
    for (f, &normal) in faces.iter().enumerate() {
        let edges = [3 * f, 3 * f + 1, 3 * f + 2];
        let p = edges.map(point);
        for shaft in &axes {
            if !shaft.near(p[0]) {
                continue;
            }
            let arc = shaft.arc;
            let u = arc.radial(p[0]);
            let r = length(u);
            if r < 0.50 * arc.radius || r > 1.35 * arc.radius || dot(normal, u).abs() < 0.76 * r {
                continue;
            }
            let radial = [u, arc.radial(p[1]), arc.radial(p[2])];
            if radial.iter().any(|&v| (length(v) - r).abs() > 0.012)
                || (0..3).any(|i| dot(radial[i], radial[(i + 1) % 3]) < ARC_COS * r * r)
            {
                continue;
            }
            for (i, &edge) in edges.iter().enumerate() {
                let k = corners[edge];
                let n = mesh.normal(k);
                let alignment = dot(n, radial[i]) / r;
                if alignment.abs() > 0.75 {
                    mesh.normals[k as usize] =
                        scale(unit(radial[i]), alignment.signum()).map(|x| x as f32);
                }
                if other[edge] != NONE {
                    let bend = arc.sag(p[i], p[(i + 1) % 3]);
                    bends[edge] = bend;
                    bends[other[edge]] = bend;
                }
            }
            break;
        }
    }
}
