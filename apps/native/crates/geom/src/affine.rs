use kurbo::{Affine, Point, Rect, Vec2};

use crate::num::{MIN_VALUE, hypot, max, min};
use crate::rotation::cos_sin;

pub fn translation(d: Vec2) -> Affine {
    Affine::new([1.0, 0.0, 0.0, 1.0, d.x, d.y])
}

pub fn scaling(sx: f64, sy: f64, origin: Point) -> Affine {
    Affine::new([
        sx,
        0.0,
        0.0,
        sy,
        origin.x - origin.x * sx,
        origin.y - origin.y * sy,
    ])
}

pub fn compose(m: Affine, n: Affine) -> Affine {
    let [ma, mb, mc, md, me, mf] = m.as_coeffs();
    let [na, nb, nc, nd, ne, nf] = n.as_coeffs();
    Affine::new([
        ma * na + mc * nb,
        mb * na + md * nb,
        ma * nc + mc * nd,
        mb * nc + md * nd,
        ma * ne + mc * nf + me,
        mb * ne + md * nf + mf,
    ])
}

pub fn apply(m: Affine, p: Point) -> Point {
    let [a, b, c, d, e, f] = m.as_coeffs();
    Point::new(a * p.x + c * p.y + e, b * p.x + d * p.y + f)
}

pub fn determinant(m: Affine) -> f64 {
    let [a, b, c, d, _, _] = m.as_coeffs();
    a * d - b * c
}

pub fn invert(m: Affine) -> Affine {
    let [a, b, c, d, e, f] = m.as_coeffs();
    let det = determinant(m);
    Affine::new([
        d / det,
        -b / det,
        -c / det,
        a / det,
        (c * f - d * e) / det,
        (b * e - a * f) / det,
    ])
}

pub fn is_identity(m: Affine) -> bool {
    m.as_coeffs() == [1.0, 0.0, 0.0, 1.0, 0.0, 0.0]
}

pub fn is_translation(m: Affine) -> bool {
    let [a, b, c, d, _, _] = m.as_coeffs();
    a == 1.0 && b == 0.0 && c == 0.0 && d == 1.0
}

fn stretch_terms(m: Affine) -> (f64, f64, f64) {
    let [a, b, c, d, _, _] = m.as_coeffs();
    let p = a * a + b * b + c * c + d * d;
    let det = determinant(m).abs();
    let q = max(0.0, p * p - 4.0 * det * det).sqrt();
    (p, det, q)
}

pub fn condition_number(m: Affine) -> f64 {
    let (p, det, q) = stretch_terms(m);
    if det == 0.0 {
        return f64::INFINITY;
    }
    ((p + q) / max(p - q, MIN_VALUE)).sqrt()
}

pub(crate) fn min_stretch(m: Affine) -> f64 {
    let (p, _, q) = stretch_terms(m);
    max(0.0, (p - q) / 2.0).sqrt()
}

pub fn is_singular(m: Affine) -> bool {
    determinant(m).abs() < 1e-9 || condition_number(m) > 1e6
}

pub(crate) fn rigid(m: Affine) -> bool {
    let [a, b, c, d, _, _] = m.as_coeffs();
    (a - d).abs() <= 1e-12 && (b + c).abs() <= 1e-12 && (a * d - b * c - 1.0).abs() <= 1e-12
}

pub(crate) fn square(u: Vec2, v: Vec2) -> bool {
    (u.x * v.x + u.y * v.y).abs() <= 1e-9 * hypot(u.x, u.y) * hypot(v.x, v.y)
}

pub(crate) fn local_axes(m: Affine, degrees: f64) -> (Vec2, Vec2) {
    let [a, b, c, d, _, _] = m.as_coeffs();
    let (cs, sn) = cos_sin(degrees);
    (
        Vec2::new(a * cs + c * sn, b * cs + d * sn),
        Vec2::new(-a * sn + c * cs, -b * sn + d * cs),
    )
}

fn ulp(value: f64) -> f64 {
    value.abs() * 1e-12 + 1e-9
}

pub fn map_box(m: Affine, b: Rect) -> Rect {
    let [a, bb, c, d, e, f] = m.as_coeffs();
    let (ax0, ax1) = (a * b.x0, a * b.x1);
    let (cy0, cy1) = (c * b.y0, c * b.y1);
    let (bx0, bx1) = (bb * b.x0, bb * b.x1);
    let (dy0, dy1) = (d * b.y0, d * b.y1);
    let min_x = min(ax0, ax1) + min(cy0, cy1) + e;
    let max_x = max(ax0, ax1) + max(cy0, cy1) + e;
    let min_y = min(bx0, bx1) + min(dy0, dy1) + f;
    let max_y = max(bx0, bx1) + max(dy0, dy1) + f;
    Rect::new(
        min_x - ulp(min_x),
        min_y - ulp(min_y),
        max_x + ulp(max_x),
        max_y + ulp(max_y),
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScaleProblem {
    NonFinite,
    Shear,
    ZeroAxis,
    Reflection,
    Singular,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Reflection {
    Allow,
    Refuse,
}

pub fn scale_problem(
    m: Affine,
    reflection: Reflection,
    frame_degrees: f64,
) -> Option<ScaleProblem> {
    if !m.as_coeffs().iter().all(|v| v.is_finite()) {
        return Some(ScaleProblem::NonFinite);
    }
    let (u, v) = local_axes(m, frame_degrees);
    if (u.x == 0.0 && u.y == 0.0) || (v.x == 0.0 && v.y == 0.0) {
        return Some(ScaleProblem::ZeroAxis);
    }
    if !square(u, v) {
        return Some(ScaleProblem::Shear);
    }
    if reflection == Reflection::Refuse && determinant(m) < 0.0 {
        return Some(ScaleProblem::Reflection);
    }
    is_singular(m).then_some(ScaleProblem::Singular)
}
