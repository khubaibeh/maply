use kurbo::{CubicBez, Point, QuadBez, Rect, Vec2};

use crate::num::{atan2, cos, hypot, max, min, round, sin};

pub const REL_EPS: f64 = 1e-9;

pub const NEAREST_BUDGET: u32 = 4096;

pub fn allowance(values: impl IntoIterator<Item = f64>) -> f64 {
    let scale = values
        .into_iter()
        .map(f64::abs)
        .fold(1.0, |scale, a| if a > scale { a } else { scale });
    scale * REL_EPS * 64.0
}

fn cubic_coords(c: &CubicBez) -> [f64; 8] {
    [
        c.p0.x, c.p0.y, c.p1.x, c.p1.y, c.p2.x, c.p2.y, c.p3.x, c.p3.y,
    ]
}

fn quad_coords(q: &QuadBez) -> [f64; 6] {
    [q.p0.x, q.p0.y, q.p1.x, q.p1.y, q.p2.x, q.p2.y]
}

pub fn cubic_at(c: &CubicBez, t: f64) -> Point {
    let u = 1.0 - t;
    let a = u * u * u;
    let b = 3.0 * u * u * t;
    let d = 3.0 * u * t * t;
    let e = t * t * t;
    Point::new(
        a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x,
        a * c.p0.y + b * c.p1.y + d * c.p2.y + e * c.p3.y,
    )
}

pub fn quad_at(q: &QuadBez, t: f64) -> Point {
    let u = 1.0 - t;
    Point::new(
        u * u * q.p0.x + 2.0 * u * t * q.p1.x + t * t * q.p2.x,
        u * u * q.p0.y + 2.0 * u * t * q.p1.y + t * t * q.p2.y,
    )
}

pub fn cubic_derivative(c: &CubicBez, t: f64) -> Vec2 {
    let u = 1.0 - t;
    Vec2::new(
        3.0 * u * u * (c.p1.x - c.p0.x)
            + 6.0 * u * t * (c.p2.x - c.p1.x)
            + 3.0 * t * t * (c.p3.x - c.p2.x),
        3.0 * u * u * (c.p1.y - c.p0.y)
            + 6.0 * u * t * (c.p2.y - c.p1.y)
            + 3.0 * t * t * (c.p3.y - c.p2.y),
    )
}

fn lerp(a: Point, b: Point, t: f64) -> Point {
    Point::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
}

pub fn split_cubic(c: &CubicBez, t: f64) -> (CubicBez, CubicBez) {
    let p01 = lerp(c.p0, c.p1, t);
    let p12 = lerp(c.p1, c.p2, t);
    let p23 = lerp(c.p2, c.p3, t);
    let a = lerp(p01, p12, t);
    let b = lerp(p12, p23, t);
    let m = lerp(a, b, t);
    (
        CubicBez::new(c.p0, p01, a, m),
        CubicBez::new(m, b, p23, c.p3),
    )
}

pub fn split_quad(q: &QuadBez, t: f64) -> (QuadBez, QuadBez) {
    let p01 = lerp(q.p0, q.p1, t);
    let p12 = lerp(q.p1, q.p2, t);
    let m = lerp(p01, p12, t);
    (QuadBez::new(q.p0, p01, m), QuadBez::new(m, p12, q.p2))
}

pub fn elevate(q: &QuadBez) -> CubicBez {
    let k = 2.0 / 3.0;
    CubicBez::new(
        q.p0,
        Point::new(
            q.p0.x + k * (q.p1.x - q.p0.x),
            q.p0.y + k * (q.p1.y - q.p0.y),
        ),
        Point::new(
            q.p2.x + k * (q.p1.x - q.p2.x),
            q.p2.y + k * (q.p1.y - q.p2.y),
        ),
        q.p2,
    )
}

pub fn line_cubic(from: Point, to: Point) -> CubicBez {
    let (dx, dy) = (to.x - from.x, to.y - from.y);
    CubicBez::new(
        from,
        Point::new(from.x + dx / 3.0, from.y + dy / 3.0),
        Point::new(from.x + (dx * 2.0) / 3.0, from.y + (dy * 2.0) / 3.0),
        to,
    )
}

fn quad_roots(a: f64, b: f64, c: f64) -> ([f64; 2], usize) {
    let scale = max(max(a.abs(), b.abs()), c.abs());
    if scale == 0.0 {
        return ([0.0; 2], 0);
    }
    let (na, nb, nc) = (a / scale, b / scale, c / scale);
    if na.abs() < 1e-12 {
        return if nb.abs() < 1e-12 {
            ([0.0; 2], 0)
        } else {
            ([-nc / nb, 0.0], 1)
        };
    }
    let disc = nb * nb - 4.0 * na * nc;
    if disc < 0.0 {
        return if disc > -1e-14 {
            ([-nb / (2.0 * na), 0.0], 1)
        } else {
            ([0.0; 2], 0)
        };
    }
    let root = disc.sqrt();
    let q = -0.5 * (nb + if nb < 0.0 { -root } else { root });
    if q == 0.0 {
        ([q / na, 0.0], 1)
    } else {
        ([q / na, nc / q], 2)
    }
}

pub fn empty_box() -> Rect {
    Rect::new(
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    )
}

pub fn include(b: Rect, p: Point) -> Rect {
    Rect::new(
        if p.x < b.x0 { p.x } else { b.x0 },
        if p.y < b.y0 { p.y } else { b.y0 },
        if p.x > b.x1 { p.x } else { b.x1 },
        if p.y > b.y1 { p.y } else { b.y1 },
    )
}

fn widen_axis(lo: &mut f64, hi: &mut f64, v: f64) {
    if v < *lo {
        *lo = v;
    }
    if v > *hi {
        *hi = v;
    }
}

pub fn cubic_box(c: &CubicBez, into: Rect) -> Rect {
    let mut b = include(include(into, c.p0), c.p3);
    let k = cubic_coords(c);
    for axis in 0..2 {
        let (p0, p1, p2, p3) = (k[axis], k[axis + 2], k[axis + 4], k[axis + 6]);
        let lo = min(p0, p3);
        let hi = max(p0, p3);
        if p1 >= lo && p1 <= hi && p2 >= lo && p2 <= hi {
            continue;
        }
        let a = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
        let bb = 2.0 * (p0 - 2.0 * p1 + p2);
        let cc = p1 - p0;
        let (roots, count) = quad_roots(a, bb, cc);
        for t in roots.into_iter().take(count) {
            if !(t > 0.0 && t < 1.0) {
                continue;
            }
            let u = 1.0 - t;
            let v = u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3;
            if axis == 0 {
                widen_axis(&mut b.x0, &mut b.x1, v);
            } else {
                widen_axis(&mut b.y0, &mut b.y1, v);
            }
        }
    }
    b
}

pub fn quad_box(q: &QuadBez, into: Rect) -> Rect {
    let mut b = include(include(into, q.p0), q.p2);
    let k = quad_coords(q);
    for axis in 0..2 {
        let (p0, p1, p2) = (k[axis], k[axis + 2], k[axis + 4]);
        let lo = min(p0, p2);
        let hi = max(p0, p2);
        if p1 >= lo && p1 <= hi {
            continue;
        }
        let d = p0 - 2.0 * p1 + p2;
        if d == 0.0 {
            continue;
        }
        let t = (p0 - p1) / d;
        if !(t > 0.0 && t < 1.0) {
            continue;
        }
        let u = 1.0 - t;
        let v = u * u * p0 + 2.0 * u * t * p1 + t * t * p2;
        if axis == 0 {
            widen_axis(&mut b.x0, &mut b.x1, v);
        } else {
            widen_axis(&mut b.y0, &mut b.y1, v);
        }
    }
    b
}

pub fn wang_steps(c: &CubicBez, tolerance: f64) -> u32 {
    let ddx = max(
        (c.p0.x - 2.0 * c.p1.x + c.p2.x).abs(),
        (c.p1.x - 2.0 * c.p2.x + c.p3.x).abs(),
    );
    let ddy = max(
        (c.p0.y - 2.0 * c.p1.y + c.p2.y).abs(),
        (c.p1.y - 2.0 * c.p2.y + c.p3.y).abs(),
    );
    let d = hypot(ddx, ddy);
    if tolerance.is_nan() || tolerance <= 0.0 || d == 0.0 {
        return 1;
    }
    let steps = ((3.0 * 2.0 * d) / (8.0 * tolerance)).sqrt().ceil();
    if steps >= u32::MAX as f64 {
        u32::MAX
    } else {
        (steps as u32).max(1)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Budget(u32);

impl Budget {
    pub fn new(steps: u32) -> Self {
        Self(steps)
    }

    pub fn spend(&mut self) -> bool {
        match self.0.checked_sub(1) {
            Some(left) => {
                self.0 = left;
                true
            }
            None => false,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Nearest {
    pub t: f64,
    pub distance: f64,
    pub point: Point,
    pub resolved: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SegmentHit {
    pub t: f64,
    pub distance: f64,
}

pub(crate) fn hull_box(c: &CubicBez) -> Rect {
    let k = cubic_coords(c);
    let (mut x0, mut y0, mut x1, mut y1) = (k[0], k[1], k[0], k[1]);
    for i in [2, 4, 6] {
        if k[i] < x0 {
            x0 = k[i];
        }
        if k[i] > x1 {
            x1 = k[i];
        }
        if k[i + 1] < y0 {
            y0 = k[i + 1];
        }
        if k[i + 1] > y1 {
            y1 = k[i + 1];
        }
    }
    Rect::new(x0, y0, x1, y1)
}

fn hull_distance(c: &CubicBez, p: Point) -> f64 {
    let h = hull_box(c);
    let dx = if p.x < h.x0 {
        h.x0 - p.x
    } else if p.x > h.x1 {
        p.x - h.x1
    } else {
        0.0
    };
    let dy = if p.y < h.y0 {
        h.y0 - p.y
    } else if p.y > h.y1 {
        p.y - h.y1
    } else {
        0.0
    };
    hypot(dx, dy)
}

pub(crate) fn flatness(c: &CubicBez) -> f64 {
    let ux = 3.0 * c.p1.x - 2.0 * c.p0.x - c.p3.x;
    let uy = 3.0 * c.p1.y - 2.0 * c.p0.y - c.p3.y;
    let vx = 3.0 * c.p2.x - c.p0.x - 2.0 * c.p3.x;
    let vy = 3.0 * c.p2.y - c.p0.y - 2.0 * c.p3.y;
    (max(ux * ux, vx * vx) + max(uy * uy, vy * vy)).sqrt() / 4.0
}

pub fn segment_nearest(p: Point, a: Point, b: Point) -> SegmentHit {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = dx * dx + dy * dy;
    let t = if len == 0.0 {
        0.0
    } else {
        max(0.0, min(1.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
    };
    SegmentHit {
        t,
        distance: hypot(a.x + t * dx - p.x, a.y + t * dy - p.y),
    }
}

pub fn nearest_on_cubic(
    c: &CubicBez,
    p: Point,
    reach: f64,
    tolerance: f64,
    budget: &mut Budget,
) -> Nearest {
    let mut best = Nearest {
        t: 0.0,
        distance: f64::INFINITY,
        point: c.p0,
        resolved: true,
    };
    let mut stack = vec![(*c, 0.0, 1.0)];
    let limit = max(tolerance / 4.0, 1e-12);
    while let Some((item, t0, t1)) = stack.pop() {
        if !budget.spend() {
            best.resolved = false;
            break;
        }
        let cut = min(reach, best.distance);
        if hull_distance(&item, p) > cut {
            continue;
        }
        if flatness(&item) <= limit || t1 - t0 < 1e-9 {
            let hit = segment_nearest(p, item.p0, item.p3);
            if hit.distance < best.distance {
                let t = t0 + (t1 - t0) * hit.t;
                let at = cubic_at(c, t);
                best.t = t;
                best.distance = hypot(at.x - p.x, at.y - p.y);
                best.point = at;
            }
            continue;
        }
        let (left, right) = split_cubic(&item, 0.5);
        let mid = (t0 + t1) / 2.0;
        let left = (left, t0, mid);
        let right = (right, mid, t1);
        if hull_distance(&left.0, p) <= hull_distance(&right.0, p) {
            stack.extend([right, left]);
        } else {
            stack.extend([left, right]);
        }
    }
    best
}

fn same(a: &[f64], b: &[f64], tol: f64) -> bool {
    a.iter().zip(b).all(|(x, y)| (x - y).abs() <= tol)
}

fn candidate_ts(ratio: f64, extra: f64) -> Vec<f64> {
    let mut out = Vec::with_capacity(2);
    if ratio.is_finite() && ratio > 0.0 && ratio < 1.0 {
        out.push(ratio);
    }
    if extra.is_finite() && extra > 1e-6 && extra < 1.0 - 1e-6 {
        out.push(extra);
    }
    out
}

fn polygon_length(points: &[Point]) -> f64 {
    points.windows(2).fold(0.0, |total, w| {
        total + hypot(w[1].x - w[0].x, w[1].y - w[0].y)
    })
}

fn polygon_ratio(left: &[Point], right: &[Point]) -> f64 {
    let a = polygon_length(left);
    let b = polygon_length(right);
    if a + b == 0.0 { f64::NAN } else { a / (a + b) }
}

pub fn inverse_cubic(left: &CubicBez, right: &CubicBez) -> Option<(CubicBez, f64)> {
    if left.p3 != right.p0 {
        return None;
    }
    let (lk, rk) = (cubic_coords(left), cubic_coords(right));
    let tol = allowance(lk.into_iter().chain(rk));
    let l1 = hypot(left.p3.x - left.p2.x, left.p3.y - left.p2.y);
    let r1 = hypot(right.p1.x - right.p0.x, right.p1.y - right.p0.y);
    let ratio = if l1 + r1 == 0.0 {
        f64::NAN
    } else {
        l1 / (l1 + r1)
    };
    let extra = polygon_ratio(
        &[left.p0, left.p1, left.p2, left.p3],
        &[right.p0, right.p1, right.p2, right.p3],
    );
    candidate_ts(ratio, extra).into_iter().find_map(|t| {
        if !(t > 1e-6 && t < 1.0 - 1e-6) {
            return None;
        }
        let u = 1.0 - t;
        let cubic = CubicBez::new(
            left.p0,
            Point::new(
                left.p0.x + (left.p1.x - left.p0.x) / t,
                left.p0.y + (left.p1.y - left.p0.y) / t,
            ),
            Point::new(
                right.p3.x + (right.p2.x - right.p3.x) / u,
                right.p3.y + (right.p2.y - right.p3.y) / u,
            ),
            right.p3,
        );
        let k = cubic_coords(&cubic);
        if !k.iter().all(|v| v.is_finite()) {
            return None;
        }
        let (a, b) = split_cubic(&cubic, t);
        let local = max(tol, allowance(k) * max(1.0, 1.0 / min(t, u)));
        (same(&cubic_coords(&a), &lk, local) && same(&cubic_coords(&b), &rk, local))
            .then_some((cubic, t))
    })
}

pub fn inverse_quad(left: &QuadBez, right: &QuadBez) -> Option<(QuadBez, f64)> {
    if left.p2 != right.p0 {
        return None;
    }
    let (lk, rk) = (quad_coords(left), quad_coords(right));
    let tol = allowance(lk.into_iter().chain(rk));
    let l1 = hypot(left.p2.x - left.p1.x, left.p2.y - left.p1.y);
    let r1 = hypot(right.p1.x - right.p0.x, right.p1.y - right.p0.y);
    let ratio = if l1 + r1 == 0.0 {
        f64::NAN
    } else {
        l1 / (l1 + r1)
    };
    let extra = polygon_ratio(
        &[left.p0, left.p1, left.p2],
        &[right.p0, right.p1, right.p2],
    );
    candidate_ts(ratio, extra).into_iter().find_map(|t| {
        let u = 1.0 - t;
        let quad = QuadBez::new(
            left.p0,
            Point::new(
                left.p0.x + (left.p1.x - left.p0.x) / t,
                left.p0.y + (left.p1.y - left.p0.y) / t,
            ),
            right.p2,
        );
        let k = quad_coords(&quad);
        if !k.iter().all(|v| v.is_finite()) {
            return None;
        }
        let (a, b) = split_quad(&quad, t);
        let local = max(tol, allowance(k) * max(1.0, 1.0 / min(t, u)));
        (same(&quad_coords(&a), &lk, local) && same(&quad_coords(&b), &rk, local))
            .then_some((quad, t))
    })
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Sample {
    pub t: f64,
    pub point: Point,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FitInput<'a> {
    pub samples: &'a [Sample],
    pub start: Point,
    pub end: Point,
    pub start_tangent: Option<Vec2>,
    pub end_tangent: Option<Vec2>,
    pub bound: f64,
}

fn unit(v: Option<Vec2>) -> Option<Vec2> {
    let v = v?;
    let len = hypot(v.x, v.y);
    (len > 0.0 && len.is_finite()).then(|| Vec2::new(v.x / len, v.y / len))
}

pub fn fit_fixed_tangents(input: &FitInput<'_>) -> Option<CubicBez> {
    let t1 = unit(input.start_tangent);
    let t2 = unit(input.end_tangent);
    let (p0, p3, bound) = (input.start, input.end, input.bound);
    let chord = hypot(p3.x - p0.x, p3.y - p0.y);
    let (t1, t2) = (t1?, t2?);
    let fallback = if chord > 0.0 {
        min(bound, chord / 3.0)
    } else {
        bound / 3.0
    };
    let (mut c00, mut c01, mut c11, mut x0, mut x1) = (0.0, 0.0, 0.0, 0.0, 0.0);
    for sample in input.samples {
        let t = sample.t;
        let u = 1.0 - t;
        let b0 = u * u * u;
        let b1 = 3.0 * u * u * t;
        let b2 = 3.0 * u * t * t;
        let b3 = t * t * t;
        let (a1x, a1y) = (t1.x * b1, t1.y * b1);
        let (a2x, a2y) = (t2.x * b2, t2.y * b2);
        c00 += a1x * a1x + a1y * a1y;
        c01 += a1x * a2x + a1y * a2y;
        c11 += a2x * a2x + a2y * a2y;
        let s = sample.point;
        let rx = s.x - (b0 + b1) * p0.x - (b2 + b3) * p3.x;
        let ry = s.y - (b0 + b1) * p0.y - (b2 + b3) * p3.y;
        x0 += a1x * rx + a1y * ry;
        x1 += a2x * rx + a2y * ry;
    }
    let det = c00 * c11 - c01 * c01;
    let scale = max(c00 * c11, 1e-300);
    let (alpha, beta) = if det.abs() <= 1e-12 * scale || !det.is_finite() {
        (fallback, fallback)
    } else {
        let alpha = (x0 * c11 - c01 * x1) / det;
        let beta = (c00 * x1 - c01 * x0) / det;
        if alpha.is_finite() && beta.is_finite() {
            (alpha, beta)
        } else {
            (fallback, fallback)
        }
    };
    let alpha = max(0.0, min(bound, alpha));
    let beta = max(0.0, min(bound, beta));
    let cubic = CubicBez::new(
        p0,
        Point::new(p0.x + t1.x * alpha, p0.y + t1.y * alpha),
        Point::new(p3.x + t2.x * beta, p3.y + t2.y * beta),
        p3,
    );
    cubic_coords(&cubic)
        .iter()
        .all(|v| v.is_finite())
        .then_some(cubic)
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CubicBend {
    pub d1: Vec2,
    pub d2: Vec2,
    pub gain: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct QuadBend {
    pub d: Vec2,
    pub gain: f64,
}

pub fn bend_cubic(t: f64, d: Vec2) -> CubicBend {
    let u = 1.0 - t;
    let w1 = 3.0 * u * u * t;
    let w2 = 3.0 * u * t * t;
    let norm = w1 * w1 + w2 * w2;
    if norm.is_nan() || norm <= 0.0 {
        return CubicBend {
            d1: Vec2::ZERO,
            d2: Vec2::ZERO,
            gain: f64::INFINITY,
        };
    }
    let k1 = w1 / norm;
    let k2 = w2 / norm;
    CubicBend {
        d1: Vec2::new(d.x * k1, d.y * k1),
        d2: Vec2::new(d.x * k2, d.y * k2),
        gain: max(k1, k2),
    }
}

pub fn bend_quad(t: f64, d: Vec2) -> QuadBend {
    let w = 2.0 * t * (1.0 - t);
    if w.is_nan() || w <= 0.0 {
        return QuadBend {
            d: Vec2::ZERO,
            gain: f64::INFINITY,
        };
    }
    QuadBend {
        d: Vec2::new(d.x / w, d.y / w),
        gain: (2.0 / 3.0) / w,
    }
}

fn nonzero(v: Vec2) -> Option<Vec2> {
    (v.x != 0.0 || v.y != 0.0).then_some(v)
}

pub fn auto_tangent(prev: Option<Point>, at: Point, next: Option<Point>) -> Option<Vec2> {
    match (prev, next) {
        (Some(prev), Some(next)) => {
            nonzero(Vec2::new(next.x - prev.x, next.y - prev.y)).or_else(|| {
                nonzero(Vec2::new(at.x - prev.x, at.y - prev.y)).map(|c| Vec2::new(-c.y, c.x))
            })
        }
        (None, Some(next)) => nonzero(Vec2::new(next.x - at.x, next.y - at.y)),
        (Some(prev), None) => nonzero(Vec2::new(at.x - prev.x, at.y - prev.y)),
        (None, None) => None,
    }
}

pub fn snap_angle(from: Point, to: Point) -> Point {
    let dx = to.x - from.x;
    let dy = to.y - from.y;
    let length = hypot(dx, dy);
    if length == 0.0 {
        return to;
    }
    let step = std::f64::consts::PI / 4.0;
    let angle = round(atan2(dy, dx) / step) * step;
    let c = if cos(angle).abs() < 1e-12 {
        0.0
    } else {
        cos(angle)
    };
    let s = if sin(angle).abs() < 1e-12 {
        0.0
    } else {
        sin(angle)
    };
    Point::new(from.x + c * length, from.y + s * length)
}
