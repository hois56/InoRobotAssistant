//! Display-only reconstruction of tessellated CAD. Adjacent faces may use
//! different indices (STL, STEP seams, separate draw groups). Connect corners
//! through shared edges only, so parts touching at one point stay independent.
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

mod rounds;

type V = [f64; 3];
const ZERO: V = [0.; 3];
const NONE: usize = usize::MAX;
const CREASE: f64 = 0.766044443; // 40 degrees
const PLANE: f64 = 0.9999985; // 0.1 degree, including float32 noise

fn add(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: V, s: f64) -> V {
    a.map(|v| v * s)
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn length(a: V) -> f64 {
    dot(a, a).sqrt()
}
fn unit(a: V) -> V {
    let l = length(a);
    if l > 1e-15 {
        scale(a, 1. / l)
    } else {
        ZERO
    }
}
fn next(c: usize) -> usize {
    if c % 3 == 2 {
        c - 2
    } else {
        c + 1
    }
}
fn pair(a: u32, b: u32) -> u64 {
    ((a.min(b) as u64) << 32) | a.max(b) as u64
}

struct Sets(Vec<usize>);
impl Sets {
    fn new(n: usize) -> Self {
        Self((0..n).collect())
    }
    fn root(&mut self, mut i: usize) -> usize {
        while self.0[i] != i {
            self.0[i] = self.0[self.0[i]];
            i = self.0[i];
        }
        i
    }
    fn join(&mut self, a: usize, b: usize) {
        let (i, j) = (self.root(a), self.root(b));
        self.0[i.max(j)] = i.min(j);
    }
}

#[derive(Default)]
struct Mesh {
    positions: Vec<[f32; 3]>,
    normals: Vec<[f32; 3]>,
    colors: Vec<[f32; 3]>,
    indices: Vec<u32>,
    // Source face -> first output index, for the original draw groups.
    offsets: Vec<u32>,
}
impl Mesh {
    fn point(&self, i: u32) -> V {
        self.positions[i as usize].map(f64::from)
    }
    fn normal(&self, i: u32) -> V {
        self.normals[i as usize].map(f64::from)
    }
    fn orientation(&self, triangle: &[u32], face: V) -> f64 {
        let a = self.point(triangle[0]);
        let n = cross(
            sub(self.point(triangle[1]), a),
            sub(self.point(triangle[2]), a),
        );
        dot(n, face)
    }
    fn push(&mut self, p: V, n: V, color: Option<[f32; 3]>) -> u32 {
        let index = self.positions.len() as u32;
        self.positions.push(p.map(|v| v as f32));
        self.normals.push(n.map(|v| v as f32));
        if let Some(rgb) = color {
            self.colors.push(rgb)
        }
        index
    }
}

#[derive(Default, Clone, Copy)]
struct Patch {
    area: f64,
    sum: V,
    count: u32,
}

fn reconstruct(
    input: &Mesh,
    tolerance: f64,
    max_faces: usize,
    spindle_x: f64,
    cover: f64,
    robot_part: bool,
) -> Option<Mesh> {
    let count = input.indices.len();
    // At asset build time a STEP casting already has exact positions and CAD
    // normals. Only resolve the highlight field, without curving a second time.
    let casting = cover > 0. && !input.normals.is_empty();
    let mut points = Vec::new();
    let mut ids = Vec::with_capacity(count);
    // Sub-micron weld in millimetre models. Do not bridge assembly gaps.
    let mut welded = HashMap::new();
    for &index in &input.indices {
        if index as usize >= input.positions.len() {
            return None;
        }
        let p = input.point(index);
        if p.iter().any(|v| !v.is_finite()) {
            return None;
        }
        let key = p.map(|x| (x * 100_000.).round() as i64);
        let id = *welded.entry(key).or_insert_with(|| {
            points.push(p);
            points.len() as u32 - 1
        });
        ids.push(id);
    }
    drop(welded);
    let point = |c: usize| points[ids[c] as usize];
    let mut faces = Vec::with_capacity(count / 3);
    let mut areas = Vec::with_capacity(count / 3);
    let mut other = vec![NONE; count];
    let mut edges = HashMap::with_capacity(count / 2);
    for i in (0..count).step_by(3) {
        let normal = cross(sub(point(i + 1), point(i)), sub(point(i + 2), point(i)));
        let area = length(normal);
        faces.push(unit(normal));
        areas.push(area);
        if area < 1e-15 {
            continue;
        }
        for c in i..i + 3 {
            let k = pair(ids[c], ids[next(c)]);
            // Edges with three or more incident faces are not safe to curve.
            if let Some(first) = edges.insert(k, c) {
                if first == NONE {
                    edges.insert(k, NONE);
                    continue;
                }
                if other[first] != NONE {
                    let prior = other[first];
                    other[prior] = NONE;
                    other[first] = NONE;
                    edges.insert(k, NONE);
                } else if ids[first] == ids[next(c)] {
                    other[first] = c;
                    other[c] = first;
                } else {
                    edges.insert(k, NONE);
                }
            }
        }
    }
    drop(edges);
    let mut fans = Sets::new(count);
    let mut planes = Sets::new(count / 3);
    for (c, &d) in other.iter().enumerate() {
        if d >= c {
            continue;
        }
        let cosine = dot(faces[c / 3], faces[d / 3]);
        if cosine > PLANE {
            planes.join(c / 3, d / 3)
        }
        if cosine > CREASE {
            fans.join(c, next(d));
            fans.join(next(c), d);
        }
    }
    let mut patches = vec![Patch::default(); count / 3];
    for f in 0..faces.len() {
        let p = &mut patches[planes.root(f)];
        p.area += areas[f];
        p.count += 1;
        p.sum = add(p.sum, scale(faces[f], areas[f]));
    }
    // Corner angle, not triangle count: changing either diagonal of a
    // cylinder panel must give the same continuous radial reflection.
    let mut sums = vec![ZERO; count];
    let mut largest = vec![0.0_f64; count];
    for c in 0..count {
        let id = fans.root(c);
        largest[id] = largest[id].max(patches[planes.root(c / 3)].area);
    }
    for c in 0..count {
        let id = fans.root(c);
        let a = sub(point(next(c)), point(c));
        let b = sub(point(next(next(c))), point(c));
        let f = c / 3;
        let angle = areas[f].atan2(dot(a, b));
        let patch = patches[planes.root(f)];
        // A thin bevel or screw recess can take up half the corner angle.
        // Weight by connected planar area, saturating for similarly sized
        // panels, so the bevel cannot tilt a broad painted surface.
        let ratio = (patch.area * 1.6 / largest[id].max(1e-15)).min(1.);
        let n = if casting {
            unit(input.normal(input.indices[c]))
        } else if patch.count > 1 {
            unit(patch.sum)
        } else {
            faces[f]
        };
        sums[id] = add(sums[id], scale(n, angle * ratio * ratio));
    }
    let mut mesh = Mesh::default();
    let mut vertex = vec![u32::MAX; count];
    let mut corners = Vec::with_capacity(count);
    for c in 0..count {
        let id = fans.root(c);
        let raw = input.indices[c] as usize;
        let color = input.colors.get(raw).copied();
        let mut n = unit(sums[id]);
        if n == ZERO {
            n = [0., 0., 1.]
        }
        if !casting && !input.normals.is_empty() {
            let cad = unit(input.normal(raw as u32));
            if dot(cad, faces[c / 3]) > CREASE {
                n = cad;
            }
        }
        let i = vertex[id];
        if i == u32::MAX
            || (color.is_some() && color != mesh.colors.get(i as usize).copied())
            || (!casting && !input.normals.is_empty() && dot(mesh.normal(i), n) < 0.9999999)
        {
            // Welding can collapse a tiny, isolated STL facet into a line.
            // It has no neighbours in this mesh. Retain its input vertices.
            let position = if (robot_part || casting) && areas[c / 3] < 1e-15 {
                input.point(raw as u32)
            } else {
                point(c)
            };
            vertex[id] = mesh.push(position, n, color);
        }
        corners.push(vertex[id]);
    }
    drop(sums);
    drop(largest);
    drop(patches);
    drop(vertex);
    drop(fans);
    drop(planes);
    if input.normals.is_empty() {
        align_normals(&mut mesh, &corners, &areas)
    }
    if robot_part {
        rounds::soften(&mut mesh, &corners, &areas, &faces, &other);
    }
    let rims = spindle_faces(&mut mesh, &corners, &faces, spindle_x);
    let mut bends = vec![ZERO; count];
    for (c, &d) in other.iter().enumerate() {
        if casting {
            break;
        }
        if d < c {
            continue;
        }
        let v = sub(point(next(c)), point(c));
        let curve = |a: usize, b: usize| bow(v, mesh.normal(corners[a]), mesh.normal(corners[b]));
        if !rims.is_empty() && (rims[c / 3] || (d != NONE && rims[d / 3])) {
            // The cylindrical wall and its chamfer must follow the same arc.
            // At the edge of a cross bore, retain its tangential curvature.
            let cut = if d == NONE || rims[c / 3] == rims[d / 3] {
                ZERO
            } else if rims[c / 3] {
                curve(next(d), d)
            } else {
                curve(c, next(c))
            };
            let a = radial(point(c), spindle_x);
            let b = radial(point(next(c)), spindle_x);
            let axis = unit(add(unit(a), unit(b)));
            let mid = scale(axis, 0.5 * (length(a) + length(b)));
            let arc = sub(mid, scale(add(a, b), 0.5));
            bends[c] = add(arc, sub(cut, scale(axis, dot(axis, cut))));
            if d != NONE {
                bends[d] = bends[c];
            }
            continue;
        }
        let mut arc = curve(c, next(c));
        if d != NONE {
            // A round rim and its flat cap must use exactly the same points.
            let back = curve(next(d), d);
            if dot(back, back) > dot(arc, arc) {
                arc = back
            }
        }
        if dot(arc, arc) <= tolerance * tolerance {
            continue;
        }
        for side in [c, d] {
            if side == NONE {
                continue;
            }
            // Bound the displacement in barycentric coordinates on BOTH
            // triangles. A short edge beside a hole can have a very long,
            // thin neighbour that would fold if only its own height were used.
            let f = side / 3;
            let tangent = cross(arc, faces[f]);
            let limit = areas[f] * 0.08;
            let drift = (f * 3..f * 3 + 3)
                .map(|i| dot(tangent, sub(point(next(i)), point(i))).abs())
                .fold(0., f64::max);
            if drift > limit {
                arc = scale(arc, limit / drift);
            }
        }
        bends[c] = arc;
        if d != NONE {
            bends[d] = arc
        }
    }
    if robot_part {
        rounds::rebuild(
            &mut mesh, &corners, &ids, &points, &faces, &other, &mut bends,
        );
    }
    let mut builder = Builder {
        cover,
        robot_part,
        mesh,
        midpoints: HashMap::new(),
        unsplit: HashSet::new(),
        threshold: tolerance * tolerance,
        max_faces,
    };
    let sources = builder.mesh.positions.len();
    if robot_part {
        builder.limit_folds(&corners, &faces, &areas, &other, &mut bends)?;
    }
    for pass in 0..=6 {
        for ((tri, arc), area) in corners
            .chunks_exact(3)
            .zip(bends.chunks_exact(3))
            .zip(&areas)
        {
            builder.mesh.offsets.push(builder.mesh.indices.len() as u32);
            if *area < 1e-15 {
                // A seam may be narrower than the weld tolerance. Its three
                // input positions survive, but a float32 midpoint would not.
                if builder.mesh.indices.len() >= max_faces * 3 {
                    return None;
                }
                builder.mesh.indices.extend_from_slice(tri);
                continue;
            }
            builder.split([tri[0], tri[1], tri[2]], [arc[0], arc[1], arc[2]], 0)?;
        }
        builder.mesh.offsets.push(builder.mesh.indices.len() as u32);
        if (rims.is_empty() && cover == 0.)
            || !reduce_folds(&mut builder, &corners, &faces, &other, &mut bends, pass)
        {
            if cover > 0. {
                smooth_cover(&mut builder.mesh, cover);
            }
            return Some(builder.mesh);
        }
        builder.reset(sources);
    }
    None
}

fn radial([x, y, _]: V, axis: f64) -> V {
    [x - axis, y, 0.]
}

// SCARA J4 has a known axis in its untransformed frame. Identify the
// outside of a cylinder or a short chamfer between two concentric rims.
// Preserve the slope of the chamfer and leave the caps and bores alone.
fn spindle_faces(mesh: &mut Mesh, corners: &[u32], faces: &[V], axis: f64) -> Vec<bool> {
    if !axis.is_finite() {
        return Vec::new();
    }
    let mut rims = vec![false; faces.len()];
    for (f, tri) in corners.chunks_exact(3).enumerate() {
        let points = [tri[0], tri[1], tri[2]].map(|i| mesh.point(i));
        let rays = points.map(|p| radial(p, axis));
        let radius = rays.map(length);
        if radius[0] <= 1. || rays.iter().any(|&v| dot(faces[f], unit(v)) <= 0.5) {
            continue;
        }
        let wall = radius.iter().all(|&r| (r - radius[0]).abs() < 0.005);
        let chamfer = (0..3).any(|a| {
            let b = (a + 1) % 3;
            let c = (a + 2) % 3;
            let dr = (radius[c] - radius[a]).abs();
            let dz = (points[c][2] - points[a][2]).abs();
            (radius[a] - radius[b]).abs() < 0.005
                && (points[a][2] - points[b][2]).abs() < 0.005
                && dr < 2.
                && dr < 1.1 * dz
        });
        if wall || chamfer {
            rims[f] = true;
            for (&i, ray) in tri.iter().zip(rays) {
                let z = if wall { 0. } else { mesh.normal(i)[2] };
                let mut n = scale(unit(ray), (1. - z * z).max(0.).sqrt());
                n[2] = z;
                mesh.normals[i as usize] = n.map(|x| x as f32);
            }
        }
    }
    rims
}

// The narrow bevel is often thinner than the sagitta. Clamping each
// edge independently would make a scalloped rim. Check its triangles
// together and reduce only the arcs that fold near an interrupted bore.
// Adjacent faces, including caps with their own normals, share the update.
fn reduce_folds(
    builder: &mut Builder,
    corners: &[u32],
    faces: &[V],
    other: &[usize],
    bends: &mut [V],
    pass: usize,
) -> bool {
    let mesh = &builder.mesh;
    let mut folded = false;
    for (f, range) in mesh.offsets.windows(2).enumerate() {
        let indices = &mesh.indices[range[0] as usize..range[1] as usize];
        if indices.len() > 3
            && faces[f] != ZERO
            && indices
                .chunks_exact(3)
                .any(|t| mesh.orientation(t, faces[f]) <= 0.)
        {
            // A colour cut can leave a sliver thinner than one float32 step.
            // Even the midpoint of its unbent edge may then lie outside the
            // face. Suppress length-only splits on both copies of that edge.
            let lock = builder.cover > 0.
                && (pass >= 3
                    || bends[f * 3..f * 3 + 3]
                        .iter()
                        .all(|&v| dot(v, v) <= builder.threshold));
            for c in f * 3..f * 3 + 3 {
                let bend = if !lock && pass < 4 {
                    scale(bends[c], 0.5)
                } else {
                    ZERO
                };
                for side in [c, other[c]] {
                    if side == NONE {
                        continue;
                    }
                    bends[side] = bend;
                    if lock {
                        builder
                            .unsplit
                            .insert(pair(corners[side], corners[next(side)]));
                    }
                }
            }
            folded = true;
        }
    }
    folded
}

// On a sampled circular section, the two endpoint normals sum to a
// vector perpendicular to the chord. Fit this constraint across each fan
// to reduce ripples from uneven angular sampling and skewed triangles.
// Never propagate through the hard edge between a shaft and its end cap.
fn align_normals(m: &mut Mesh, corners: &[u32], areas: &[f64]) {
    let mut corrections = vec![(ZERO, 0.); m.positions.len()];
    for _ in 0..4 {
        for (f, t) in corners.chunks_exact(3).enumerate() {
            let w = areas[f];
            for i in 0..3 {
                let (a, b) = (t[i], t[(i + 1) % 3]);
                let edge = sub(m.point(b), m.point(a));
                let chord = dot(edge, edge);
                if chord < 1e-12 {
                    continue;
                }
                let n = add(m.normal(a), m.normal(b));
                let error = dot(n, edge);
                let delta = scale(edge, -w * error / chord);
                for id in [a, b] {
                    let (sum, weight) = &mut corrections[id as usize];
                    *sum = add(*sum, delta);
                    *weight += w;
                }
            }
        }
        for (i, (sum, w)) in corrections.iter_mut().enumerate() {
            if *w > 0. {
                let n = m.normal(i as u32);
                let updated = unit(add(n, scale(*sum, 0.8 / *w)));
                m.normals[i] = updated.map(|x| x as f32);
                *sum = ZERO;
                *w = 0.;
            }
        }
    }
}

// Sagitta of the circular arc between endpoint tangents. Using the projected
// chord also works for a long diagonal across a short cylindrical arc.
fn bow(edge: V, a: V, b: V) -> V {
    let (u, v) = (-dot(edge, a), dot(edge, b));
    let cosine = dot(a, b);
    if u * v <= 0. || cosine < 0.55 || u.abs().min(v.abs()) < 0.25 * u.abs().max(v.abs()) {
        return ZERO;
    }
    let half = ((1. + cosine) * 0.5).sqrt();
    scale(unit(add(a, b)), (u + v) / (4. * (1. + half)))
}

// On the free-form SCARA cover the sampling density changes abruptly near
// the label and screw pockets. Average shading over a physical distance,
// with separate grids for surfaces disconnected by a crease. Quadratic
// B-spline weights keep the result continuous across grid cell boundaries.
fn smooth_cover(mesh: &mut Mesh, cell: f64) {
    let count = mesh.positions.len();
    let mut shells = Sets::new(count);
    let mut weights = vec![0.; count];
    for face in mesh.indices.chunks_exact(3) {
        let [a, b, c] = [face[0], face[1], face[2]];
        let area = length(cross(
            sub(mesh.point(b), mesh.point(a)),
            sub(mesh.point(c), mesh.point(a)),
        ));
        for &i in face {
            shells.join(a as usize, i as usize);
            weights[i as usize] += area;
        }
    }
    let mut areas = vec![0.; count];
    for (i, &w) in weights.iter().enumerate() {
        areas[shells.root(i)] += w;
    }
    // Sum of the doubled face areas at all three corners, in mm².
    const MIN_SHELL_WEIGHT: f64 = 6. * 4000.;
    let origin_x = mesh
        .positions
        .iter()
        .map(|p| p[0] as f64)
        .fold(f64::INFINITY, f64::min);
    let sample = |mut p: V, visit: &mut dyn FnMut([i32; 3], f64)| {
        p[0] -= origin_x;
        let basis = p.map(|x| {
            let x = x / cell;
            let k = x.round();
            let d = x - k;
            [
                (k as i32 - 1, 0.5 * (0.5 - d).powi(2)),
                (k as i32, 0.75 - d * d),
                (k as i32 + 1, 0.5 * (0.5 + d).powi(2)),
            ]
        });
        for (x, a) in basis[0] {
            for (y, b) in basis[1] {
                for (z, c) in basis[2] {
                    visit([x, y, z], a * b * c);
                }
            }
        }
    };
    let mut grid = HashMap::new();
    for (i, &w) in weights.iter().enumerate() {
        let shell = shells.root(i);
        if areas[shell] < MIN_SHELL_WEIGHT || w == 0. {
            continue;
        }
        let n = mesh.normal(i as u32);
        sample(mesh.point(i as u32), &mut |key, t| {
            let entry = grid.entry((shell, key)).or_insert((ZERO, 0.));
            entry.0 = add(entry.0, scale(n, w * t));
            entry.1 += w * t;
        });
    }
    for (i, &w) in weights.iter().enumerate() {
        let shell = shells.root(i);
        if areas[shell] < MIN_SHELL_WEIGHT || w == 0. {
            continue;
        }
        let n = mesh.normal(i as u32);
        let mut sum = ZERO;
        let mut total = 0.;
        sample(mesh.point(i as u32), &mut |key, t| {
            let (v, mass) = grid[&(shell, key)];
            sum = add(sum, scale(v, t));
            total += mass * t;
        });
        // Keep the original normal in tight fillets, recessed fasteners
        // and narrow returns where nearby surfaces face different ways.
        let blend = ((dot(sum, n) / total - 0.75) / 0.18).clamp(0., 1.);
        let blend = blend * blend * (3. - 2. * blend);
        mesh.normals[i] =
            unit(add(scale(n, 1. - blend), scale(unit(sum), blend))).map(|x| x as f32);
    }
}

struct Builder {
    cover: f64,
    robot_part: bool,
    mesh: Mesh,
    midpoints: HashMap<u64, u32>,
    unsplit: HashSet<u64>,
    threshold: f64,
    max_faces: usize,
}
impl Builder {
    fn reset(&mut self, sources: usize) {
        self.midpoints.clear();
        self.mesh.positions.truncate(sources);
        self.mesh.normals.truncate(sources);
        self.mesh.colors.truncate(sources);
        self.mesh.indices.clear();
        self.mesh.offsets.clear();
    }

    // Check only the thin triangles where the displacement exceeds the
    // usual barycentric limit. A cut through a lip may affect its neighbour,
    // but must not cause repeated rebuilding of the entire robot link.
    fn limit_folds(
        &mut self,
        corners: &[u32],
        faces: &[V],
        areas: &[f64],
        other: &[usize],
        bends: &mut [V],
    ) -> Option<()> {
        let source = self.mesh.positions.len();
        let mut pending = Vec::new();
        for (f, tri) in corners.chunks_exact(3).enumerate() {
            let points = [tri[0], tri[1], tri[2]].map(|i| self.mesh.point(i));
            let edges = [0, 1, 2].map(|i| sub(points[(i + 1) % 3], points[i]));
            let thin = edges
                .iter()
                .any(|&v| areas[f] * areas[f] < dot(v, v) * 1e-6);
            if bends[3 * f..3 * f + 3].iter().any(|&bend| {
                let tangent = cross(bend, faces[f]);
                dot(bend, bend) > self.threshold
                    && (thin
                        || edges
                            .iter()
                            .any(|&v| dot(tangent, v).abs() > areas[f] * 0.08))
            }) {
                pending.push(f);
            }
        }
        while let Some(f) = pending.pop() {
            let tri = [0, 1, 2].map(|i| corners[3 * f + i]);
            let arcs = [0, 1, 2].map(|i| bends[3 * f + i]);
            if arcs.iter().all(|&v| dot(v, v) <= self.threshold) {
                continue;
            }
            self.split(tri, arcs, 0)?;
            let folded = self
                .mesh
                .indices
                .chunks_exact(3)
                .any(|t| self.mesh.orientation(t, faces[f]) <= 0.);
            self.reset(source);
            if folded {
                pending.push(f);
                for i in 3 * f..3 * f + 3 {
                    if dot(bends[i], bends[i]) <= self.threshold {
                        continue;
                    }
                    bends[i] = scale(bends[i], 0.5);
                    if other[i] != NONE {
                        bends[other[i]] = bends[i];
                        pending.push(other[i] / 3);
                    }
                }
            }
        }
        Some(())
    }

    fn mid(&mut self, a: u32, b: u32, bend: V) -> u32 {
        let m = &mut self.mesh;
        *self.midpoints.entry(pair(a, b)).or_insert_with(|| {
            let center = scale(add(m.point(a), m.point(b)), 0.5);
            let normal = unit(add(m.normal(a), m.normal(b)));
            let color = (!m.colors.is_empty()).then(|| {
                std::array::from_fn(|k| 0.5 * (m.colors[a as usize][k] + m.colors[b as usize][k]))
            });
            m.push(add(center, bend), normal, color)
        })
    }
    // Red/green refinement. A split depends only on that edge, not the size
    // of its neighbour. Thus long flat faces stay cheap and no T-junctions
    // appear along the transition from a curved wall to its cap.
    fn split(&mut self, mut tri: [u32; 3], mut arcs: [V; 3], level: u8) -> Option<()> {
        let mut mask = arcs.map(|v| dot(v, v) > self.threshold);
        if self.cover > 0. && level < 3 {
            // Resolve the filtered highlights even on long, nearly flat triangles.
            for k in 0..3 {
                let edge = sub(self.mesh.point(tri[k]), self.mesh.point(tri[(k + 1) % 3]));
                mask[k] |= dot(edge, edge) > (self.cover * 0.48).powi(2)
                    && !self.unsplit.contains(&pair(tri[k], tri[(k + 1) % 3]));
            }
        }
        let n = mask.iter().filter(|&&flag| flag).count();
        if n == 0 || level == 3 {
            if self.mesh.indices.len() >= self.max_faces * 3 {
                return None;
            }
            self.mesh.indices.extend_from_slice(&tri);
            return Some(());
        }
        let turn = match n {
            1 => mask.iter().position(|&v| v)?,
            2 => (mask.iter().position(|&v| !v)? + 2) % 3,
            _ => 0,
        };
        tri.rotate_left(turn);
        arcs.rotate_left(turn);
        let [a, b, c] = tri;
        let [x, y, z] = arcs.map(|v| scale(v, 0.25));
        let i = self.mid(a, b, arcs[0]);
        let l = level + 1;
        if n == 1 {
            let cut = ZERO;
            self.split([a, i, c], [x, cut, ZERO], l)?;
            self.split([i, b, c], [x, ZERO, cut], l)?;
        } else {
            let j = self.mid(c, a, arcs[2]);
            self.split([a, i, j], [x, y, z], l)?;
            if n == 2 {
                // For a quadratic patch the sag on the new diagonal
                // AC - AB/2 follows from the three original edge sags.
                // An average can flatten or fold a sliver beside a slot.
                let cut = if self.robot_part {
                    sub(scale(add(y, z), 2.), x)
                } else {
                    scale(add(x, z), 0.5)
                };
                self.split([i, b, c], [x, ZERO, cut], l)?;
                self.split([i, c, j], [cut, z, y], l)?;
            } else {
                let k = self.mid(b, c, arcs[1]);
                self.split([i, b, k], [x, y, z], l)?;
                self.split([j, k, c], [x, y, z], l)?;
                self.split([k, j, i], [x, y, z], l)?;
            }
        }
        Some(())
    }
}

thread_local! { static WORK: RefCell<Mesh> = RefCell::new(Mesh::default()); }

// One synchronous call per static source geometry. JS copies the result
// before releasing the scratch space or invoking another engine routine.
#[no_mangle]
pub extern "C" fn studio_buffer(field: u32, len: usize) -> *mut u8 {
    WORK.with_borrow_mut(|m| {
        if field == 3 || field == 4 {
            let values = if field == 3 {
                &mut m.indices
            } else {
                &mut m.offsets
            };
            if len != 0 {
                values.resize(len, 0)
            }
            values.as_mut_ptr().cast()
        } else {
            let values = match field {
                0 => &mut m.positions,
                1 => &mut m.normals,
                _ => &mut m.colors,
            };
            if len != 0 {
                values.resize(len, [0.; 3])
            }
            values.as_mut_ptr().cast()
        }
    })
}
#[no_mangle]
pub extern "C" fn studio_refine(
    tolerance: f64,
    max_faces: usize,
    spindle_x: f64,
    arm_length: f64,
    robot_part: bool,
) -> usize {
    WORK.with_borrow_mut(|m| {
        if m.indices.is_empty() {
            m.indices.extend(0..m.positions.len() as u32)
        }
        if m.indices.len() % 3 != 0
            || m.indices.len() / 3 > max_faces
            || [&m.colors, &m.normals]
                .iter()
                .any(|a| !a.is_empty() && a.len() != m.positions.len())
        {
            return 0;
        }
        let cover = if arm_length > 0. {
            (arm_length * 0.052).clamp(10., 24.)
        } else {
            0.
        };
        let Some(result) = reconstruct(m, tolerance, max_faces, spindle_x, cover, robot_part)
        else {
            return 0;
        };
        *m = result;
        m.positions.len()
    })
}
#[no_mangle]
pub extern "C" fn studio_release() {
    WORK.with_borrow_mut(|m| *m = Mesh::default());
}
