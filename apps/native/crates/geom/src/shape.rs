use std::fmt;

use kurbo::{Affine, BezPath, Point, Rect, Size, Vec2};

use crate::affine::{apply, determinant, is_translation, local_axes, min_stretch, rigid, square};
use crate::frame::Frame;
use crate::num::{atan2, hypot, max, min, round};
use crate::path::{Ends, map_points, path_bounds};
use crate::rotation::{
    centre_of, cos_sin, normalize_angle, outer_box, quarter_turn, stored_rotation, turn_point,
    turned_box,
};

pub const RASTER_PAD: f64 = 1.0;

pub fn text_overhang(font_size: f64) -> f64 {
    max(2.0, font_size * 0.3)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fill {
    Empty,
    Filled,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Paint {
    pub fill: Fill,
    pub stroke: Option<f64>,
}

impl Paint {
    pub fn half_stroke(self) -> f64 {
        self.stroke.map_or(0.0, |width| width / 2.0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Body {
    pub frame: Frame,
    pub rotation: Option<f64>,
}

impl Body {
    pub fn angle(self) -> f64 {
        self.rotation.unwrap_or(0.0)
    }

    pub fn centre(self) -> Point {
        centre_of(self.frame)
    }

    fn turned_to(self, degrees: f64) -> Body {
        Body {
            frame: self.frame,
            rotation: stored_rotation(degrees),
        }
    }

    fn centred_at(self, centre: Point, size: Size) -> Body {
        let frame = Frame::new(
            centre.x - size.width / 2.0,
            centre.y - size.height / 2.0,
            size.width,
            size.height,
        );
        Body {
            frame,
            rotation: self.rotation,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Shape {
    Rect {
        body: Body,
        paint: Paint,
    },
    Circle {
        centre: Point,
        r: f64,
        paint: Paint,
    },
    Path {
        origin: Point,
        path: BezPath,
        ends: Ends,
        paint: Paint,
    },
    Text {
        body: Body,
        font_size: f64,
    },
    Image {
        body: Body,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Skew;

impl fmt::Display for Skew {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("skew is not supported")
    }
}

impl std::error::Error for Skew {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Membership {
    Alone,
    Grouped,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Facing {
    Free,
    Upright,
}

fn turned_pad(pad: f64, rotation: Option<f64>) -> f64 {
    match rotation {
        Some(degrees) if pad != 0.0 => {
            let (c, s) = cos_sin(degrees);
            pad * (c.abs() + s.abs())
        }
        _ => pad,
    }
}

fn padded_box(frame: Frame, pad: f64, rotation: Option<f64>) -> Rect {
    let grown = Frame::new(
        frame.x - pad,
        frame.y - pad,
        frame.width + 2.0 * pad,
        frame.height + 2.0 * pad,
    );
    match rotation {
        Some(degrees) => turned_box(grown, degrees),
        None => Rect::new(
            frame.x - pad,
            frame.y - pad,
            frame.x + frame.width + pad,
            frame.y + frame.height + pad,
        ),
    }
}

fn degrees_of(y: f64, x: f64) -> f64 {
    (atan2(y, x) * 180.0) / std::f64::consts::PI
}

fn nearer(angle: f64, from: f64) -> f64 {
    let flip = normalize_angle(angle + 180.0);
    let plain = normalize_angle(angle);
    if normalize_angle(plain - from).abs() <= normalize_angle(flip - from).abs() {
        plain
    } else {
        flip
    }
}

fn map_body(body: Body, m: Affine, facing: Facing) -> Result<Body, Skew> {
    let angle = body.angle();
    let size = body.frame.size();
    let centre = apply(m, body.centre());
    let [a, b, ..] = m.as_coeffs();
    if rigid(m) {
        let next = body
            .centred_at(centre, size)
            .turned_to(angle + degrees_of(b, a));
        return Ok(match facing {
            Facing::Upright => next.turned_to(nearer(next.angle(), angle)),
            Facing::Free => next,
        });
    }
    let (u, v) = local_axes(m, angle);
    if !square(u, v) {
        return Err(Skew);
    }
    let base = degrees_of(u.y, u.x);
    let next = if facing == Facing::Upright || determinant(m) < 0.0 {
        nearer(base, angle)
    } else {
        normalize_angle(base)
    };
    let size = Size::new(size.width * hypot(u.x, u.y), size.height * hypot(v.x, v.y));
    Ok(body.centred_at(centre, size).turned_to(next))
}

fn round_body(body: Body) -> Body {
    let f = body.frame;
    if let Some(angle) = body.rotation {
        let width = max(1.0, round(f.width));
        let height = max(1.0, round(f.height));
        let mut centre = body.centre();
        if quarter_turn(angle) {
            let swap = angle.abs() == 90.0;
            let hx = (if swap { height } else { width }) / 2.0;
            let hy = (if swap { width } else { height }) / 2.0;
            centre = Point::new(round(centre.x - hx) + hx, round(centre.y - hy) + hy);
        }
        return body.centred_at(centre, Size::new(width, height));
    }
    let x0 = round(f.x);
    let y0 = round(f.y);
    let x1 = round(f.x + f.width);
    let y1 = round(f.y + f.height);
    Body {
        frame: Frame::new(x0, y0, max(1.0, x1 - x0), max(1.0, y1 - y0)),
        rotation: None,
    }
}

impl Shape {
    pub fn body(&self) -> Option<Body> {
        match self {
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                Some(*body)
            }
            Shape::Circle { .. } | Shape::Path { .. } => None,
        }
    }

    pub fn angle(&self) -> f64 {
        self.body().map_or(0.0, Body::angle)
    }

    pub(crate) fn with_body(&self, body: Body) -> Shape {
        match self {
            Shape::Rect { paint, .. } => Shape::Rect {
                body,
                paint: *paint,
            },
            Shape::Text { font_size, .. } => Shape::Text {
                body,
                font_size: *font_size,
            },
            Shape::Image { .. } => Shape::Image { body },
            Shape::Circle { .. } | Shape::Path { .. } => self.clone(),
        }
    }

    pub fn anchor(&self) -> Point {
        match self {
            Shape::Circle { centre, .. } => *centre,
            Shape::Path { origin, .. } => *origin,
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                Point::new(body.frame.x, body.frame.y)
            }
        }
    }

    pub fn paint_pad(&self) -> f64 {
        match self {
            Shape::Rect { body, paint } => turned_pad(paint.half_stroke(), body.rotation),
            Shape::Circle { paint, .. } => paint.half_stroke(),
            Shape::Path { paint, .. } => paint.half_stroke() + RASTER_PAD,
            Shape::Text { body, font_size } => turned_pad(text_overhang(*font_size), body.rotation),
            Shape::Image { .. } => 0.0,
        }
    }

    pub fn paint_bounds(&self) -> Rect {
        self.paint_bounds_at(self.anchor())
    }

    pub fn paint_bounds_at(&self, at: Point) -> Rect {
        let moved = |body: &Body| Frame::new(at.x, at.y, body.frame.width, body.frame.height);
        match self {
            Shape::Rect { body, paint } => {
                padded_box(moved(body), paint.half_stroke(), body.rotation)
            }
            Shape::Circle { r, paint, .. } => {
                let r = r + paint.half_stroke();
                Rect::new(at.x - r, at.y - r, at.x + r, at.y + r)
            }
            Shape::Path { path, paint, .. } => {
                let s = paint.half_stroke() + RASTER_PAD;
                let b = path_bounds(path.iter());
                Rect::new(
                    at.x + b.x0 - s,
                    at.y + b.y0 - s,
                    at.x + b.x1 + s,
                    at.y + b.y1 + s,
                )
            }
            Shape::Text { body, font_size } => {
                padded_box(moved(body), text_overhang(*font_size), body.rotation)
            }
            Shape::Image { body } => match body.rotation {
                Some(degrees) => turned_box(moved(body), degrees),
                None => moved(body).edges(),
            },
        }
    }

    pub fn shape_rect(&self) -> Frame {
        match self {
            Shape::Circle { centre, r, .. } => {
                Frame::new(centre.x - r, centre.y - r, r * 2.0, r * 2.0)
            }
            Shape::Path { origin, path, .. } => {
                let b = path_bounds(path.iter());
                Frame::new(origin.x + b.x0, origin.y + b.y0, b.x1 - b.x0, b.y1 - b.y0)
            }
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                match body.rotation {
                    Some(degrees) => outer_box(body.frame, degrees),
                    None => body.frame,
                }
            }
        }
    }

    pub fn own_rect(&self) -> Frame {
        self.body()
            .map_or_else(|| self.shape_rect(), |body| body.frame)
    }

    pub fn size(&self) -> Size {
        match self {
            Shape::Circle { r, .. } => Size::new(r * 2.0, r * 2.0),
            Shape::Path { path, .. } => {
                let b = path_bounds(path.iter());
                Size::new(b.x1 - b.x0, b.y1 - b.y0)
            }
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                match body.rotation {
                    Some(degrees) => outer_box(
                        Frame::new(0.0, 0.0, body.frame.width, body.frame.height),
                        degrees,
                    )
                    .size(),
                    None => body.frame.size(),
                }
            }
        }
    }

    pub fn placed(&self, at: Point) -> Shape {
        match self {
            Shape::Circle { r, paint, .. } => Shape::Circle {
                centre: at,
                r: *r,
                paint: *paint,
            },
            Shape::Path {
                path, ends, paint, ..
            } => Shape::Path {
                origin: at,
                path: path.clone(),
                ends: *ends,
                paint: *paint,
            },
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                let frame = Frame::new(at.x, at.y, body.frame.width, body.frame.height);
                self.with_body(Body {
                    frame,
                    rotation: body.rotation,
                })
            }
        }
    }

    pub fn translated(&self, d: Vec2) -> Shape {
        let a = self.anchor();
        self.placed(Point::new(a.x + d.x, a.y + d.y))
    }

    pub fn skews(&self, m: Affine) -> bool {
        let Some(body) = self.body() else {
            return false;
        };
        let angle = body.angle();
        let [_, b, c, ..] = m.as_coeffs();
        if angle == 0.0 && b == 0.0 && c == 0.0 {
            return false;
        }
        let (u, v) = local_axes(m, angle);
        !square(u, v)
    }

    pub fn transformed(&self, m: Affine) -> Result<Shape, Skew> {
        self.mapped(m, Facing::Free)
    }

    fn mapped(&self, m: Affine, facing: Facing) -> Result<Shape, Skew> {
        let [a, b, c, d, e, f] = m.as_coeffs();
        if is_translation(m) {
            return Ok(self.translated(Vec2::new(e, f)));
        }
        let axis = b == 0.0 && c == 0.0;
        Ok(match self {
            Shape::Circle { centre, r, paint } if axis => Shape::Circle {
                centre: Point::new(a * centre.x + e, d * centre.y + f),
                r: r * min(a.abs(), d.abs()),
                paint: *paint,
            },
            Shape::Circle { centre, r, paint } => Shape::Circle {
                centre: apply(m, *centre),
                r: if rigid(m) { *r } else { r * min_stretch(m) },
                paint: *paint,
            },
            Shape::Path {
                origin,
                path,
                ends,
                paint,
            } if axis => Shape::Path {
                origin: Point::new(a * origin.x + e, d * origin.y + f),
                path: map_points(path, |p| Point::new(0.0 + p.x * a, 0.0 + p.y * d)),
                ends: *ends,
                paint: *paint,
            },
            Shape::Path {
                origin,
                path,
                ends,
                paint,
            } => Shape::Path {
                origin: apply(m, *origin),
                path: map_points(path, |p| Point::new(a * p.x + c * p.y, b * p.x + d * p.y)),
                ends: *ends,
                paint: *paint,
            },
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                if !axis || body.rotation.is_some() {
                    return Ok(self.with_body(map_body(*body, m, facing)?));
                }
                let fr = body.frame;
                let x0 = a * fr.x + e;
                let y0 = d * fr.y + f;
                let x1 = a * (fr.x + fr.width) + e;
                let y1 = d * (fr.y + fr.height) + f;
                let frame = Frame::new(min(x0, x1), min(y0, y1), (x1 - x0).abs(), (y1 - y0).abs());
                self.with_body(Body {
                    frame,
                    rotation: body.rotation,
                })
            }
        })
    }

    pub fn turned(&self, degrees: f64, pivot: Point) -> Shape {
        if degrees == 0.0 {
            return self.clone();
        }
        match self {
            Shape::Circle { centre, r, paint } => Shape::Circle {
                centre: turn_point(degrees, pivot, *centre),
                r: *r,
                paint: *paint,
            },
            Shape::Path {
                origin,
                path,
                ends,
                paint,
            } => {
                let (c, s) = cos_sin(degrees);
                Shape::Path {
                    origin: turn_point(degrees, pivot, *origin),
                    path: map_points(path, |p| Point::new(c * p.x + -s * p.y, s * p.x + c * p.y)),
                    ends: *ends,
                    paint: *paint,
                }
            }
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                let centre = turn_point(degrees, pivot, body.centre());
                let next = body
                    .centred_at(centre, body.frame.size())
                    .turned_to(body.angle() + degrees);
                self.with_body(next)
            }
        }
    }

    fn rounded(&self) -> Shape {
        match self {
            Shape::Circle { centre, r, paint } => Shape::Circle {
                centre: Point::new(round(centre.x), round(centre.y)),
                r: max(1.0, round(*r)),
                paint: *paint,
            },
            Shape::Path { .. } => self.clone(),
            Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
                self.with_body(round_body(*body))
            }
        }
    }

    pub fn resized_member(&self, m: Affine, membership: Membership) -> Result<Shape, Skew> {
        if let (Shape::Text { body, .. }, Membership::Grouped) = (self, membership) {
            let [a, b, c, d, e, f] = m.as_coeffs();
            let fr = body.frame;
            let centre = body.centre();
            if b == 0.0 && c == 0.0 && body.rotation.is_none() {
                let frame = Frame::new(
                    round(a * centre.x + e - fr.width / 2.0),
                    round(d * centre.y + f - fr.height / 2.0),
                    fr.width,
                    fr.height,
                );
                return Ok(self.with_body(Body {
                    frame,
                    rotation: None,
                }));
            }
            let turned = map_body(*body, m, Facing::Upright)?;
            let next = Body {
                frame: fr,
                rotation: turned.rotation,
            }
            .centred_at(turned.centre(), fr.size());
            return Ok(self.with_body(next));
        }
        Ok(self.mapped(m, Facing::Upright)?.rounded())
    }
}
