use kurbo::{Affine, Point, Vec2};
use mappd_geom::affine::translation;
use mappd_geom::frame::{Frame, clamp_shift, limits_for};
use mappd_geom::num::{hypot, round};
use mappd_geom::shape::Shape;
use mappd_model::engine::GestureSample;

use crate::guide::{Axis, Guide, drop_axis};
use crate::snap::{Snapping, StepContext, frame_lines, snap_axis};

pub const DRAG_THRESHOLD: f64 = 3.0;

pub const SHIFT_FLOOR: usize = 2048;

pub const NUDGE: f64 = 1.0;

pub const NUDGE_FAR: f64 = 10.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Carry {
    Move,
    Copy,
}

#[derive(Debug, Clone, PartialEq)]
pub struct MoveStep {
    pub shift: Vec2,
    pub carry: Carry,
    pub guides: Vec<Guide>,
}

impl MoveStep {
    pub fn matrix(&self) -> Affine {
        translation(self.shift)
    }
}

pub fn drag_started(at: Point, now: Point, zoom: f64) -> bool {
    hypot(now.x - at.x, now.y - at.y) * zoom >= DRAG_THRESHOLD
}

fn whole_shift(base: f64, shift: f64) -> f64 {
    if shift == 0.0 {
        shift
    } else {
        round(base + shift) - base
    }
}

fn snap_lines(start: f64, size: f64) -> [f64; 3] {
    [start, start + size / 2.0, start + size]
}

pub fn move_step(
    at: Point,
    bounds: Option<Frame>,
    context: &StepContext<'_>,
    sample: &GestureSample,
) -> MoveStep {
    let mut dx = sample.at.x - at.x;
    let mut dy = sample.at.y - at.y;
    if sample.shift {
        if dx.abs() > dy.abs() {
            dy = 0.0;
        } else {
            dx = 0.0;
        }
    }
    let carry = if sample.alt { Carry::Copy } else { Carry::Move };
    let Some(b) = bounds else {
        return MoveStep {
            shift: Vec2::new(dx, dy),
            carry,
            guides: Vec::new(),
        };
    };
    let mut guides = Vec::new();
    if !sample.mods && context.snapping == Snapping::On {
        let reach = context.reach();
        let frame_x = frame_lines(context.canvas, Axis::X);
        let frame_y = frame_lines(context.canvas, Axis::Y);
        let sx = (!(sample.shift && dx == 0.0))
            .then(|| {
                snap_axis(
                    context.targets(Axis::X),
                    &frame_x,
                    &snap_lines(b.x + dx, b.width),
                    reach,
                )
            })
            .flatten();
        let sy = (!(sample.shift && dy == 0.0))
            .then(|| {
                snap_axis(
                    context.targets(Axis::Y),
                    &frame_y,
                    &snap_lines(b.y + dy, b.height),
                    reach,
                )
            })
            .flatten();
        match sx {
            Some(s) => dx += s.delta,
            None => dx = whole_shift(b.x, dx),
        }
        match sy {
            Some(s) => dy += s.delta,
            None => dy = whole_shift(b.y, dy),
        }
        if let Some(s) = sx {
            guides.push(Guide {
                axis: Axis::X,
                at: s.at,
                from: b.y + dy,
                to: b.y + dy + b.height,
            });
        }
        if let Some(s) = sy {
            guides.push(Guide {
                axis: Axis::Y,
                at: s.at,
                from: b.x + dx,
                to: b.x + dx + b.width,
            });
        }
    } else {
        dx = whole_shift(b.x, dx);
        dy = whole_shift(b.y, dy);
    }
    let kept = clamp_shift(b, limits_for(context.canvas, b), Vec2::new(dx, dy));
    if kept.x != dx {
        dx = kept.x;
        drop_axis(&mut guides, Axis::X);
    }
    if kept.y != dy {
        dy = kept.y;
        drop_axis(&mut guides, Axis::Y);
    }
    MoveStep {
        shift: Vec2::new(dx, dy),
        carry,
        guides,
    }
}

pub fn nudge(bounds: Option<Frame>, canvas: Frame, want: Vec2) -> Vec2 {
    match bounds {
        Some(b) => clamp_shift(b, limits_for(canvas, b), want),
        None => want,
    }
}

pub fn shift_fits<'a>(
    bounds: Frame,
    canvas: Frame,
    members: impl IntoIterator<Item = &'a Shape>,
    d: Vec2,
) -> bool {
    let x0 = bounds.x + d.x;
    let y0 = bounds.y + d.y;
    if x0 >= canvas.x
        && y0 >= canvas.y
        && x0 + bounds.width <= canvas.x + canvas.width
        && y0 + bounds.height <= canvas.y + canvas.height
    {
        return true;
    }
    members.into_iter().all(|before| {
        limits_for(canvas, before.shape_rect()).holds(before.translated(d).shape_rect())
    })
}
