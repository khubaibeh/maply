#![allow(dead_code)]

use kurbo::Point;
use mappd_model::doc::{PathData, Segment};
use mappd_path::build::PathBuilder;
use mappd_path::edit::{Changed, EditResult};
use mappd_path::meta::Mode;
use mappd_path::records::{MetaSource, path_fault};

pub const K: f64 = 0.5522847498307936;

#[track_caller]
pub fn close_to(actual: f64, expected: f64, digits: i32) {
    let limit = 10f64.powi(-digits) / 2.0;
    assert!(
        (actual - expected).abs() < limit,
        "expected {expected} within {limit}, got {actual}"
    );
}

#[track_caller]
pub fn close(a: Point, b: Point, digits: i32) {
    close_to(a.x, b.x, digits);
    close_to(a.y, b.y, digits);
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

pub fn pick(rand: &mut impl FnMut() -> f64, len: usize) -> usize {
    (rand() * len as f64).floor() as usize
}

#[track_caller]
pub fn changed(result: EditResult) -> Changed {
    match result {
        EditResult::Changed(changed) => changed,
        EditResult::Rejected(problem) => panic!("rejected: {}", problem.key()),
        EditResult::Unchanged => panic!("unchanged"),
    }
}

pub fn circle(r: f64, mode: Mode) -> PathData {
    PathBuilder::new()
        .move_to((r, 0.0), mode)
        .cubic_to((r, K * r), (K * r, r), (0.0, r), mode)
        .cubic_to((-K * r, r), (-r, K * r), (-r, 0.0), mode)
        .cubic_to((-r, -K * r), (-K * r, -r), (0.0, -r), mode)
        .cubic_home((K * r, -r), (r, -K * r), (r, 0.0))
        .close()
        .build()
}

#[track_caller]
pub fn valid(path: &PathData) {
    assert_eq!(path_fault(path, MetaSource::Stored), None);
}

pub fn tags(path: &PathData) -> Vec<Segment> {
    path.nodes.iter().map(|node| node.segment).collect()
}

pub fn line(points: &[(f64, f64)]) -> PathData {
    let mut builder = PathBuilder::new().move_to(points[0], Mode::Corner);
    for p in &points[1..] {
        builder = builder.line_to(*p, Mode::Corner);
    }
    builder.build()
}

pub fn row(segment: Segment, points: &[Point]) -> mappd_model::doc::Node {
    let mut slots = [Point::ZERO; 3];
    slots[..points.len()].copy_from_slice(points);
    mappd_model::doc::Node {
        segment,
        points: slots,
        meta: 0,
    }
}
