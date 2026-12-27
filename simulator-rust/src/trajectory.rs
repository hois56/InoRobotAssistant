use crate::{with_buffer, BUFFER};

type Point = [f64; 3];

fn distance(a: Point, b: Point) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1]).hypot(a[2] - b[2])
}

fn length(points: &[Point]) -> f64 {
    points.windows(2).map(|p| distance(p[0], p[1])).sum()
}

fn mix(a: Point, b: Point, fraction: f64) -> Point {
    if fraction <= 1e-12 {
        a
    } else if fraction >= 1. - 1e-12 {
        b
    } else {
        std::array::from_fn(|i| a[i] + (b[i] - a[i]) * fraction)
    }
}

fn clean(curve: &[f64], closed: bool) -> Result<Vec<Point>, i32> {
    let mut points = Vec::new();
    for xyz in curve.chunks_exact(3) {
        let point = [xyz[0], xyz[1], xyz[2]];
        if points.last().is_none_or(|&p| distance(p, point) > 1e-7) {
            points.push(point);
        }
    }
    if points.len() < 2 {
        return Err(-1);
    }
    if closed {
        if distance(points[0], *points.last().unwrap()) > 1e-7 {
            points.push(points[0]);
        } else {
            *points.last_mut().unwrap() = points[0];
        }
    }
    Ok(points)
}

fn simplify(points: &[Point], tolerance: f64) -> Vec<Point> {
    let last = points.len() - 1;
    let mut keep = vec![false; points.len()];
    keep[0] = true;
    keep[last] = true;
    let mut stack = vec![(0, last)];
    while let Some((first, last)) = stack.pop() {
        let (a, b) = (points[first], points[last]);
        let segment2 = distance(a, b).powi(2);
        let mut furthest = None;
        let mut maximum = tolerance;
        for (index, &p) in points.iter().enumerate().take(last).skip(first + 1) {
            let dot: f64 = (0..3).map(|i| (p[i] - a[i]) * (b[i] - a[i])).sum();
            let t = if segment2 == 0. {
                0.
            } else {
                (dot / segment2).clamp(0., 1.)
            };
            let deviation = distance(p, mix(a, b, t));
            if deviation > maximum {
                maximum = deviation;
                furthest = Some(index);
            }
        }
        if let Some(i) = furthest {
            keep[i] = true;
            stack.extend([(first, i), (i, last)]);
        }
    }
    points
        .iter()
        .zip(keep)
        .filter_map(|(&p, keep)| keep.then_some(p))
        .collect()
}

struct Options {
    step: f64,
    tolerance: f64,
    chord: bool,
    join: f64,
    reverse: bool,
    start: f64,
    end: f64,
    max_points: usize,
}

fn sub(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn dot(a: Point, b: Point) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
fn cross(a: Point, b: Point) -> Point {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: Point) -> Point {
    let norm = dot(a, a).sqrt();
    a.map(|v| v / norm)
}

struct Arc {
    center: Point,
    x: Point,
    y: Point,
    radius: f64,
    sweep: f64,
}

impl Arc {
    // Only accept a planar chain travelling around one circle in a single direction.
    // A non-uniform transform (ellipse) must fall back to the original segments.
    fn from_chain(points: &[Point], tolerance: f64, mesh: bool) -> Option<Self> {
        let n = points.len() - 1;
        let a = points[0];
        let closed = distance(a, points[n]) < 1e-7;
        if n < (if mesh { 4 } else { 2 }) || (closed && n < 4) {
            return None;
        }
        let u = sub(points[if closed { n / 3 } else { n / 2 }], a);
        let v = sub(points[if closed { 2 * n / 3 } else { n }], a);
        let w = cross(u, v);
        let d = 2. * dot(w, w);
        if d < 1e-18 {
            return None;
        }
        let s = cross(v, w);
        let t = cross(w, u);
        let center = std::array::from_fn(|i| a[i] + (dot(u, u) * s[i] + dot(v, v) * t[i]) / d);
        let radius = distance(center, a);
        let x = unit(sub(a, center));
        let z = unit(w);
        let y = cross(z, x);
        let mut sweep = 0.;
        let mut previous = x;
        let epsilon = (radius * 2e-6).clamp(1e-7, (tolerance * 0.1).clamp(1e-7, 0.001));
        for p in &points[1..] {
            let r = sub(*p, center);
            if dot(r, z).abs() > epsilon || (distance(*p, center) - radius).abs() > epsilon {
                return None;
            }
            let delta = dot(cross(previous, r), z).atan2(dot(previous, r));
            if delta <= 0. || (mesh && delta > 0.5) {
                return None;
            }
            sweep += delta;
            previous = r;
        }
        if !sweep.is_finite() || sweep > std::f64::consts::TAU + 1e-6 {
            return None;
        }
        Some(Self {
            center,
            x,
            y,
            radius,
            sweep,
        })
    }
    fn at(&self, angle: f64) -> Point {
        let (s, c) = angle.sin_cos();
        std::array::from_fn(|i| self.center[i] + self.radius * (self.x[i] * c + self.y[i] * s))
    }
}

fn append_span(
    out: &mut Vec<Point>,
    points: &[Point],
    arc: Option<Arc>,
    size: f64,
    travelled: &mut f64,
    source_end: f64,
    options: &Options,
) -> Result<(), i32> {
    let start = (options.start - *travelled).max(0.);
    let end = (source_end - *travelled).min(size);
    *travelled += size;
    if end - start <= 1e-9 {
        return Ok(());
    }
    if let Some(a) = arc {
        let angle = (end - start) / a.radius;
        // sagitta = 2 R sin²(theta/4). Limit even coarse settings to a quarter turn.
        let mut limit = (options.step / a.radius).min(std::f64::consts::FRAC_PI_2);
        if options.chord {
            limit = limit.min(4. * (options.tolerance / (2. * a.radius)).min(1.).sqrt().asin());
        }
        // A short arc still needs a via point to retain its shape in MOVC.
        let count = (angle / limit).ceil().max(2.) as usize;
        if out.is_empty() {
            out.push(if start == 0. {
                points[0]
            } else {
                a.at(start / a.radius)
            });
        }
        if count > options.max_points - out.len() {
            return Err(-4);
        }
        for i in 1..=count {
            out.push(if i == count && size - end <= 1e-9 {
                *points.last().unwrap()
            } else {
                a.at(start / a.radius + angle * i as f64 / count as f64)
            });
        }
        return Ok(());
    }
    let mut trimmed = Vec::new();
    let mut offset = 0.;
    for pair in points.windows(2) {
        let segment = distance(pair[0], pair[1]);
        let from = start.max(offset);
        let to = end.min(offset + segment);
        if to > from + 1e-9 {
            if trimmed.is_empty() {
                trimmed.push(mix(pair[0], pair[1], (from - offset) / segment));
            }
            trimmed.push(mix(pair[0], pair[1], (to - offset) / segment));
        }
        offset += segment;
    }
    if trimmed.len() < 2 {
        return Ok(());
    }
    if out.is_empty() {
        out.push(trimmed[0]);
    }
    // Keep actual corners and curve boundaries, even on very short steps.
    let mut first = 0;
    for last in 1..trimmed.len() {
        if last + 1 < trimmed.len() {
            let u = unit(sub(trimmed[last], trimmed[last - 1]));
            let v = unit(sub(trimmed[last + 1], trimmed[last]));
            if dot(u, v) > 0.8829475929 {
                continue;
            } // same 28° corner rule as CAD picking
        }
        let span = &trimmed[first..=last];
        let reduced = if options.chord {
            simplify(span, options.tolerance)
        } else {
            // Linear pass for dense display meshes. Only discard collinear samples.
            let mut vertices = vec![span[0]];
            for triple in span.windows(3) {
                let a = *vertices.last().unwrap();
                let b = triple[1];
                let c = triple[2];
                let ab = sub(b, a);
                let ac = sub(c, a);
                let area = cross(ab, ac);
                if dot(area, area) > 1e-16 * dot(ac, ac) || dot(ab, sub(c, b)) <= 0. {
                    vertices.push(b);
                }
            }
            vertices.push(*span.last().unwrap());
            vertices
        };
        for pair in reduced.windows(2) {
            let count = (distance(pair[0], pair[1]) / options.step).ceil().max(1.) as usize;
            if count > options.max_points - out.len() {
                return Err(-4);
            }
            for i in 1..=count {
                out.push(mix(pair[0], pair[1], i as f64 / count as f64));
            }
        }
        first = last;
    }
    Ok(())
}

struct Trajectory {
    points: Vec<Point>,
    source: f64,
    // Incoming segment per sample. Zero denotes a line, including join gaps.
    arc_ids: Vec<usize>,
}

fn generate(encoded: &[f64], options: Options) -> Result<Trajectory, i32> {
    let mut curves = Vec::new();
    let mut pos = 0;
    while pos < encoded.len() {
        let count = encoded[pos] as usize;
        let flags = encoded[pos + 1] as u8;
        let end = pos + 2 + count * 3;
        curves.push((clean(&encoded[pos + 2..end], flags & 1 != 0)?, flags));
        pos = end;
    }
    let mut curves = curves.into_iter().peekable();
    let (mut path, flags) = curves.next().ok_or(-1)?;
    if let Some((next, _)) = curves.peek() {
        let gap = |p| distance(p, next[0]).min(distance(p, *next.last().unwrap()));
        if flags & 1 == 0 && gap(path[0]) < gap(*path.last().unwrap()) {
            path.reverse();
        }
    }
    let mut spans = vec![(path, flags)];
    for (mut next, flags) in curves {
        let tail = *spans.last().unwrap().0.last().unwrap();
        if distance(tail, *next.last().unwrap()) < distance(tail, next[0]) {
            next.reverse();
        }
        let gap = distance(tail, next[0]);
        if gap > options.join {
            return Err(-2);
        }
        if gap > 1e-7 {
            spans.push((vec![tail, next[0]], 0));
        }
        spans.push((next, flags));
    }
    if options.reverse {
        spans.reverse();
        for (points, _) in &mut spans {
            points.reverse();
        }
    }
    let mut source = 0.;
    let spans = spans
        .into_iter()
        .map(|(points, flags)| {
            let arc = if flags & 2 != 0 {
                Arc::from_chain(&points, options.tolerance, flags & 4 != 0)
            } else {
                None
            };
            let size = arc
                .as_ref()
                .map_or_else(|| length(&points), |a| a.radius * a.sweep);
            source += size;
            (points, arc, size)
        })
        .collect::<Vec<_>>();
    if options.start + options.end >= source - 1e-7 {
        return Err(-3);
    }
    let mut result = Vec::new();
    let mut travelled = 0.;
    let mut arc_ids = Vec::new();
    for (index, (points, arc, size)) in spans.into_iter().enumerate() {
        let id = if arc.is_some() { index + 1 } else { 0 };
        append_span(
            &mut result,
            &points,
            arc,
            size,
            &mut travelled,
            source - options.end,
            &options,
        )?;
        arc_ids.resize(result.len(), id);
    }
    if result.len() < 2 {
        return Err(-3);
    }
    arc_ids[0] = 0;
    Ok(Trajectory {
        points: result,
        source,
        arc_ids,
    })
}

#[no_mangle]
pub extern "C" fn curve_trajectory(
    step: f64,
    tolerance: f64,
    chord: bool,
    join: f64,
    reverse: bool,
    start: f64,
    end: f64,
    max_points: usize,
) -> i32 {
    let options = Options {
        step,
        tolerance,
        chord,
        join,
        reverse,
        start,
        end,
        max_points,
    };
    let Trajectory {
        points,
        source,
        arc_ids,
    } = match with_buffer(|b| generate(b, options)) {
        Ok(result) => result,
        Err(code) => return code,
    };
    let count = points.len();
    BUFFER.with_borrow_mut(|out| {
        out.clear();
        out.extend([length(&points), source]);
        out.extend(points.into_iter().flatten());
        out.extend(arc_ids.into_iter().map(|id| id as f64));
    });
    count as i32
}
