use kurbo::{Affine, Point};
use mappd_geom::frame::Frame;
use mappd_geom::num::{atan2, round};
use mappd_geom::rotation::{centre_of, normalize_angle, turn_about, turn_point};
use mappd_model::engine::GestureSample;

use crate::resize::TurnFrame;
use crate::snap::Snapping;

pub const TURN_STEP: f64 = 15.0;

pub const TURN_PULL: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TurnStart {
    pub pivot: Point,
    pub base: f64,
    pub frame: TurnFrame,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TurnStep {
    pub by: f64,
    pub to: f64,
    pub frame: TurnFrame,
}

impl TurnStep {
    pub fn matrix(&self, pivot: Point) -> Affine {
        turn_about(self.by, pivot)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Pull {
    Step,
    Quarter,
    Free,
}

fn turn_total(base: f64, delta: f64, pull: Pull) -> f64 {
    let mut total = base + delta;
    match pull {
        Pull::Step => total = round(total / TURN_STEP) * TURN_STEP,
        Pull::Quarter => {
            let quarter = round(total / 90.0) * 90.0;
            if (total - quarter).abs() <= TURN_PULL {
                total = quarter;
            }
        }
        Pull::Free => {}
    }
    round(total * 100.0) / 100.0
}

pub fn turn_frame(frame: TurnFrame, by: f64, pivot: Point) -> TurnFrame {
    if by == 0.0 {
        return frame;
    }
    let c = centre_of(frame.frame);
    let n = turn_point(by, pivot, c);
    let f = frame.frame;
    TurnFrame {
        frame: Frame::new(f.x + n.x - c.x, f.y + n.y - c.y, f.width, f.height),
        angle: frame.angle + by,
    }
}

pub fn turn_initial(start: &TurnStart) -> TurnStep {
    TurnStep {
        by: 0.0,
        to: normalize_angle(start.base),
        frame: start.frame,
    }
}

pub fn turn_step(
    start: &TurnStart,
    at: Point,
    snapping: Snapping,
    sample: &GestureSample,
) -> TurnStep {
    let p = start.pivot;
    let from = atan2(at.y - p.y, at.x - p.x);
    let to = atan2(sample.at.y - p.y, sample.at.x - p.x);
    let pull = if sample.shift {
        Pull::Step
    } else if !sample.mods && snapping == Snapping::On {
        Pull::Quarter
    } else {
        Pull::Free
    };
    let total = turn_total(
        start.base,
        ((to - from) * 180.0) / std::f64::consts::PI,
        pull,
    );
    let by = round((total - start.base) * 100.0) / 100.0;
    TurnStep {
        by,
        to: normalize_angle(total),
        frame: turn_frame(start.frame, by, p),
    }
}
