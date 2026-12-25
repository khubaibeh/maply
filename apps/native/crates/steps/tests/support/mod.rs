#![allow(dead_code)]

use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_model::engine::GestureSample;
use mappd_steps::snap::{SnapTargets, Snapping, StepContext};

#[derive(Default, Clone, Copy)]
pub struct Keys {
    pub shift: bool,
    pub alt: bool,
    pub mods: bool,
}

pub fn sample(x: f64, y: f64) -> GestureSample {
    keyed(x, y, Keys::default())
}

pub fn keyed(x: f64, y: f64, keys: Keys) -> GestureSample {
    GestureSample {
        at: Point::new(x, y),
        shift: keys.shift,
        alt: keys.alt,
        mods: keys.mods,
        value: None,
    }
}

pub fn free(canvas: Frame) -> StepContext<'static> {
    StepContext {
        canvas,
        snap: None,
        snapping: Snapping::Off,
        zoom: 1.0,
    }
}

pub fn snapping<'a>(canvas: Frame, xs: &'a [f64], ys: &'a [f64]) -> StepContext<'a> {
    StepContext {
        canvas,
        snap: Some(SnapTargets { xs, ys }),
        snapping: Snapping::On,
        zoom: 1.0,
    }
}

#[track_caller]
pub fn close(actual: f64, expected: f64, digits: i32) {
    let limit = 10f64.powi(-digits) / 2.0;
    assert!(
        (actual - expected).abs() < limit,
        "expected {expected} within {limit}, got {actual}"
    );
}
