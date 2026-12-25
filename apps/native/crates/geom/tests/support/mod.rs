#![allow(dead_code)]

use kurbo::{BezPath, Point};
use mappd_geom::frame::Frame;
use mappd_geom::path::Ends;
use mappd_geom::shape::{Body, Fill, Paint, Shape};

#[track_caller]
pub fn close(actual: f64, expected: f64, digits: i32) {
    let limit = 10f64.powi(-digits) / 2.0;
    assert!(
        (actual - expected).abs() < limit,
        "expected {expected} within {limit}, got {actual}"
    );
}

pub fn random(seed: u32) -> impl FnMut() -> f64 {
    let mut state = if seed == 0 { 1 } else { seed };
    move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        f64::from(state) / 4_294_967_296.0
    }
}

pub fn filled() -> Paint {
    Paint {
        fill: Fill::Filled,
        stroke: None,
    }
}

pub fn stroked(width: f64) -> Paint {
    Paint {
        fill: Fill::Empty,
        stroke: Some(width),
    }
}

pub fn rect_shape(frame: Frame, rotation: Option<f64>) -> Shape {
    Shape::Rect {
        body: Body { frame, rotation },
        paint: filled(),
    }
}

pub fn path_shape(path: BezPath) -> Shape {
    Shape::Path {
        origin: Point::ZERO,
        path,
        ends: Ends::AsWritten,
        paint: stroked(2.0),
    }
}
