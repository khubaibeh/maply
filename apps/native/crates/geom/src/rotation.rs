use kurbo::{Affine, Point, Rect};

use crate::frame::Frame;
use crate::num::{cos, round, sin};

const EXACT_ANGLES: [f64; 5] = [0.0, 90.0, -90.0, 180.0, -180.0];

pub fn normalize_angle(degrees: f64) -> f64 {
    if !degrees.is_finite() {
        return 0.0;
    }
    let mut a = degrees % 360.0;
    if a <= -180.0 {
        a += 360.0;
    } else if a > 180.0 {
        a -= 360.0;
    }
    for exact in EXACT_ANGLES {
        if (a - exact).abs() <= 0.005 {
            a = exact;
        }
    }
    a = round(a * 100.0) / 100.0;
    if a <= -180.0 {
        a += 360.0;
    }
    if a == 0.0 { 0.0 } else { a }
}

pub fn stored_rotation(degrees: f64) -> Option<f64> {
    let angle = normalize_angle(degrees);
    (angle != 0.0).then_some(angle)
}

pub fn quarter_turn(degrees: f64) -> bool {
    ((degrees % 90.0) + 90.0) % 90.0 == 0.0
}

pub fn cos_sin(degrees: f64) -> (f64, f64) {
    let a = ((degrees % 360.0) + 360.0) % 360.0;
    if a == 0.0 {
        (1.0, 0.0)
    } else if a == 90.0 {
        (0.0, 1.0)
    } else if a == 180.0 {
        (-1.0, 0.0)
    } else if a == 270.0 {
        (0.0, -1.0)
    } else {
        let r = (degrees * std::f64::consts::PI) / 180.0;
        (cos(r), sin(r))
    }
}

pub fn turn_about(degrees: f64, pivot: Point) -> Affine {
    let (c, s) = cos_sin(degrees);
    let Point { x: px, y: py } = pivot;
    Affine::new([c, s, -s, c, px - c * px + s * py, py - s * px - c * py])
}

pub fn turn_point(degrees: f64, pivot: Point, p: Point) -> Point {
    let (c, s) = cos_sin(degrees);
    let dx = p.x - pivot.x;
    let dy = p.y - pivot.y;
    Point::new(pivot.x + c * dx - s * dy, pivot.y + s * dx + c * dy)
}

pub fn centre_of(frame: Frame) -> Point {
    Point::new(frame.x + frame.width / 2.0, frame.y + frame.height / 2.0)
}

pub fn to_local(frame: Frame, rotation: Option<f64>, p: Point) -> Point {
    match rotation {
        Some(angle) if angle != 0.0 => turn_point(-angle, centre_of(frame), p),
        _ => p,
    }
}

pub fn to_world(frame: Frame, rotation: Option<f64>, p: Point) -> Point {
    match rotation {
        Some(angle) if angle != 0.0 => turn_point(angle, centre_of(frame), p),
        _ => p,
    }
}

pub fn corners_of(frame: Frame, degrees: f64) -> [Point; 4] {
    let centre = centre_of(frame);
    let Frame {
        x,
        y,
        width,
        height,
    } = frame;
    [
        Point::new(x, y),
        Point::new(x + width, y),
        Point::new(x + width, y + height),
        Point::new(x, y + height),
    ]
    .map(|p| turn_point(degrees, centre, p))
}

pub fn turned_box(frame: Frame, degrees: f64) -> Rect {
    let Frame {
        x,
        y,
        width,
        height,
    } = frame;
    if degrees == 0.0 {
        return Rect::new(x, y, x + width, y + height);
    }
    let (c, s) = cos_sin(degrees);
    let hx = (c.abs() * width + s.abs() * height) / 2.0;
    let hy = (s.abs() * width + c.abs() * height) / 2.0;
    let cx = x + width / 2.0;
    let cy = y + height / 2.0;
    Rect::new(cx - hx, cy - hy, cx + hx, cy + hy)
}

pub fn outer_box(frame: Frame, degrees: f64) -> Frame {
    if degrees == 0.0 {
        return frame;
    }
    let b = turned_box(frame, degrees);
    Frame::new(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
}

fn projection(poly: &[Point], nx: f64, ny: f64) -> (f64, f64) {
    poly.iter()
        .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
            let d = nx * v.x + ny * v.y;
            (if d < lo { d } else { lo }, if d > hi { d } else { hi })
        })
}

pub fn polygons_meet(a: &[Point], b: &[Point]) -> bool {
    [a, b].into_iter().all(|poly| {
        (0..poly.len()).all(|i| {
            let p = poly[i];
            let q = poly[(i + 1) % poly.len()];
            let nx = q.y - p.y;
            let ny = p.x - q.x;
            let (min_a, max_a) = projection(a, nx, ny);
            let (min_b, max_b) = projection(b, nx, ny);
            !(max_a < min_b || max_b < min_a)
        })
    })
}
