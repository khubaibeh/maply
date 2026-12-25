use kurbo::{Point, Vec2};

use crate::affine::scaling;
use crate::frame::{
    Aspect, Frame, SLACK, clamp_shift, fit_scale, limits_for, scale_into, union_of,
};
use crate::num::{max, min, round};
use crate::rotation::quarter_turn;
use crate::shape::{Body, Shape};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Change<'a> {
    Add(&'a Shape),
    Update { before: &'a Shape, after: &'a Shape },
    Remove,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConfineMode {
    Turn,
    Edit,
}

pub fn slanted(shape: &Shape) -> bool {
    !quarter_turn(shape.angle())
}

fn snap(value: f64) -> f64 {
    let whole = round(value);
    if (value - whole).abs() < 1e-7 {
        whole
    } else {
        value
    }
}

pub fn tidy(shape: &Shape) -> Shape {
    match shape {
        Shape::Path { .. } => shape.clone(),
        Shape::Circle { centre, r, paint } => Shape::Circle {
            centre: Point::new(snap(centre.x), snap(centre.y)),
            r: snap(*r),
            paint: *paint,
        },
        Shape::Rect { body, .. } | Shape::Text { body, .. } | Shape::Image { body } => {
            let f = body.frame;
            let frame = Frame::new(snap(f.x), snap(f.y), snap(f.width), snap(f.height));
            shape.with_body(Body {
                frame,
                rotation: body.rotation,
            })
        }
    }
}

fn scaled(shape: &Shape, sx: f64, sy: f64, origin: Point) -> Shape {
    shape
        .transformed(scaling(sx, sy, origin))
        .expect("an axis scale of an upright or quarter-turned shape never skews")
}

fn shrink(shape: &Shape, s: f64, origin: Point) -> Shape {
    match shape {
        Shape::Text { body, font_size } => {
            let f = body.frame;
            let frame = Frame::new(
                origin.x + (f.x - origin.x) * s,
                origin.y + (f.y - origin.y) * s,
                max(1.0, f.width * s),
                max(1.0, f.height * s),
            );
            Shape::Text {
                body: Body {
                    frame,
                    rotation: body.rotation,
                },
                font_size: max(1.0, font_size * s),
            }
        }
        _ => scaled(shape, s, s, origin),
    }
}

fn origin_of(frame: Frame) -> Point {
    Point::new(frame.x, frame.y)
}

fn shifted(shape: Shape, d: Vec2) -> Shape {
    if d.x == 0.0 && d.y == 0.0 {
        shape
    } else {
        shape.translated(d)
    }
}

pub fn fit_inside(shape: &Shape, limits: Frame) -> Option<Shape> {
    let mut r = shape.shape_rect();
    if limits.holds(r) {
        return None;
    }
    let mut out = shape.clone();
    let s = fit_scale(r.size(), limits.size());
    if s < 1.0 {
        out = shrink(&out, s, origin_of(r));
        r = out.shape_rect();
    }
    let shift = clamp_shift(r, limits, Vec2::ZERO);
    Some(tidy(&shifted(out, shift)))
}

fn clamp(value: f64, lo: f64, hi: f64) -> f64 {
    if hi < lo { lo } else { min(hi, max(lo, value)) }
}

fn anchor_on(after: f64, size: f64, before: f64, before_size: f64, lo: f64, hi: f64) -> f64 {
    if (after - before).abs() <= SLACK {
        return after;
    }
    if (after + size - before - before_size).abs() <= SLACK {
        return after + size;
    }
    clamp(before + before_size / 2.0, lo, hi)
}

pub fn fit_change(before: &Shape, after: &Shape, limits: Frame) -> Option<Shape> {
    let r = after.shape_rect();
    if limits.holds(r) {
        return None;
    }
    let b = before.shape_rect();
    let mut out = after.clone();
    let mut held = r;
    if (r.width - b.width).abs() > SLACK || (r.height - b.height).abs() > SLACK {
        let anchor = Point::new(
            anchor_on(
                r.x,
                r.width,
                b.x,
                b.width,
                limits.x,
                limits.x + limits.width,
            ),
            anchor_on(
                r.y,
                r.height,
                b.y,
                b.height,
                limits.y,
                limits.y + limits.height,
            ),
        );
        let aspect = if matches!(after, Shape::Image { .. }) || slanted(after) {
            Aspect::Uniform
        } else {
            Aspect::Free
        };
        let edges = scale_into(r.edges(), limits, anchor, aspect);
        let sx = if r.width > 0.0 {
            (edges.x1 - edges.x0) / r.width
        } else {
            1.0
        };
        let sy = if r.height > 0.0 {
            (edges.y1 - edges.y0) / r.height
        } else {
            1.0
        };
        if sx != 1.0 || sy != 1.0 {
            out = scaled(after, sx, sy, origin_of(r))
                .translated(Vec2::new(edges.x0 - r.x, edges.y0 - r.y));
            held = out.shape_rect();
        }
    }
    if !limits.holds(held) {
        out = out.translated(clamp_shift(held, limits, Vec2::ZERO));
        held = out.shape_rect();
    }
    Some(if limits.holds(held) {
        tidy(&out)
    } else {
        fit_inside(&out, limits).unwrap_or(out)
    })
}

pub fn turn_shift<'a>(
    befores: impl IntoIterator<Item = &'a Shape>,
    afters: impl IntoIterator<Item = &'a Shape>,
    canvas: Frame,
) -> Option<Vec2> {
    let before = union_of(befores.into_iter().map(Shape::shape_rect));
    let after = union_of(afters.into_iter().map(Shape::shape_rect));
    let (Some(before), Some(after)) = (before, after) else {
        return Some(Vec2::ZERO);
    };
    let limits = limits_for(canvas, before);
    if limits.holds(after) {
        return Some(Vec2::ZERO);
    }
    let shift = clamp_shift(after, limits, Vec2::ZERO);
    limits.holds(after.translate(shift)).then_some(shift)
}

pub fn confine(changes: &[Change<'_>], frame: Frame, mode: ConfineMode) -> Vec<(usize, Shape)> {
    match mode {
        ConfineMode::Turn => confine_turn(changes, frame),
        ConfineMode::Edit => changes
            .iter()
            .enumerate()
            .filter_map(|(i, change)| match change {
                Change::Remove => None,
                Change::Add(after) => fit_inside(after, frame).map(|out| (i, out)),
                Change::Update { before, after } => {
                    let held = before.shape_rect();
                    if held == after.shape_rect() {
                        return None;
                    }
                    fit_change(before, after, limits_for(frame, held)).map(|out| (i, out))
                }
            })
            .collect(),
    }
}

fn confine_turn(changes: &[Change<'_>], frame: Frame) -> Vec<(usize, Shape)> {
    let updates = || {
        changes
            .iter()
            .enumerate()
            .filter_map(|(i, change)| match change {
                Change::Update { before, after } => Some((i, *before, *after)),
                Change::Add(_) | Change::Remove => None,
            })
    };
    match turn_shift(updates().map(|u| u.1), updates().map(|u| u.2), frame) {
        Some(shift) if shift.x != 0.0 || shift.y != 0.0 => updates()
            .map(|(i, _, after)| (i, after.translated(shift)))
            .collect(),
        _ => Vec::new(),
    }
}

pub fn fit_group(shapes: &[Shape], limits: Frame) -> Option<Vec<Shape>> {
    let held = union_of(shapes.iter().map(Shape::shape_rect))?;
    if limits.holds(held) {
        return None;
    }
    let s = fit_scale(held.size(), limits.size());
    let (out, after) = if s < 1.0 {
        let out = shapes
            .iter()
            .map(|shape| tidy(&shrink(shape, s, origin_of(held))))
            .collect();
        (
            out,
            Frame::new(held.x, held.y, held.width * s, held.height * s),
        )
    } else {
        (shapes.to_vec(), held)
    };
    let shift = clamp_shift(after, limits, Vec2::ZERO);
    Some(out.into_iter().map(|shape| shifted(shape, shift)).collect())
}
