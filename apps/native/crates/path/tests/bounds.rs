mod support;

use kurbo::{Point, Rect};
use mappd_model::doc::{PathData, Segment};
use mappd_path::bounds::{BoundsCache, CHUNK_SEGMENTS, Entry, chunk_summary, path_bounds};
use mappd_path::build::PathBuilder;
use mappd_path::meta::Mode;
use support::{close_to, line};

fn seam_path() -> PathData {
    let mut builder = PathBuilder::new().move_to((0.0, 0.0), Mode::Corner);
    for i in 1..CHUNK_SEGMENTS {
        builder = builder.line_to((i as f64 * 0.001, 0.0), Mode::Corner);
    }
    builder
        .cubic_to((1.0, -100.0), (2.0, -100.0), (3.0, 0.0), Mode::Corner)
        .build()
}

fn long_line(count: usize) -> PathData {
    let points: Vec<(f64, f64)> = (0..count).map(|i| (i as f64, (i % 7) as f64)).collect();
    line(&points)
}

#[test]
fn uses_the_curve_extrema_and_not_the_control_hull() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((0.0, -100.0), (100.0, -100.0), (100.0, 0.0), Mode::Corner)
        .build();
    let rect = BoundsCache::new().bounds(&path);
    close_to(rect.y0, -75.0, 9);
    close_to(rect.height(), 75.0, 9);
}

#[test]
fn keeps_tight_bounds_when_a_contour_crosses_a_chunk_seam() {
    let path = seam_path();
    let mut cache = BoundsCache::new();
    assert_eq!(cache.summaries(&path).len(), 2);
    let rect = cache.bounds(&path);
    close_to(rect.y0, -75.0, 6);
    assert_eq!(rect, path_bounds(&path));
}

#[test]
fn chunks_match_the_web_size() {
    assert_eq!(CHUNK_SEGMENTS, 327);
    let mut cache = BoundsCache::new();
    assert_eq!(cache.summaries(&long_line(327)).len(), 1);
    assert_eq!(cache.summaries(&long_line(328)).len(), 2);
    assert!(cache.summaries(&PathData::default()).is_empty());
}

#[test]
fn reuses_chunks_that_did_not_change() {
    let mut path = long_line(CHUNK_SEGMENTS * 3);
    let mut cache = BoundsCache::new();
    let first = cache.bounds(&path);
    assert_eq!(cache.walked(), 3);
    assert_eq!(cache.bounds(&path), first);
    assert_eq!(cache.walked(), 3);
    path.nodes[CHUNK_SEGMENTS * 2 + 5].points[0] = Point::new(5.0, 900.0);
    assert_eq!(cache.bounds(&path).y1, 900.0);
    assert_eq!(cache.walked(), 4);
    path.nodes[5].points[0] = Point::new(5.0, -900.0);
    assert_eq!(cache.bounds(&path).y0, -900.0);
    assert_eq!(cache.walked(), 5);
    path.nodes[CHUNK_SEGMENTS - 1].points[0] = Point::new(0.5, 3.0);
    cache.bounds(&path);
    assert_eq!(cache.walked(), 7);
    path.nodes.truncate(CHUNK_SEGMENTS + 1);
    assert_eq!(cache.bounds(&path), path_bounds(&path));
    assert_eq!(cache.walked(), 8);
}

#[test]
fn passes_the_walk_state_across_chunks() {
    let path = seam_path();
    let mut cache = BoundsCache::new();
    let summaries = cache.summaries(&path).to_vec();
    assert_eq!(summaries[0].entry, Entry::START);
    assert_eq!(summaries[1].entry, summaries[0].exit);
    assert_eq!(summaries[0].exit.at, Point::new(326.0 * 0.001, 0.0));
    assert!(summaries[0].exit.current);
    assert_eq!(summaries[0].spans + summaries[1].spans, CHUNK_SEGMENTS);
    assert_eq!(cache.span_count(&path), CHUNK_SEGMENTS);
}

#[test]
fn falls_back_to_anchors_and_then_to_zero() {
    assert_eq!(path_bounds(&PathData::default()), Rect::ZERO);
    let dots = PathBuilder::new()
        .move_to((3.0, 4.0), Mode::Corner)
        .move_to((-1.0, 9.0), Mode::Corner)
        .build();
    assert_eq!(path_bounds(&dots), Rect::new(-1.0, 4.0, 3.0, 9.0));
    let mut cache = BoundsCache::new();
    assert_eq!(cache.span_count(&dots), 0);
}

#[test]
fn walks_records_like_the_web() {
    let headless = PathData {
        nodes: vec![
            support::row(Segment::Line, &[Point::new(2.0, 2.0)]),
            support::row(Segment::Line, &[Point::new(4.0, 0.0)]),
            support::row(Segment::Close, &[]),
            support::row(Segment::Quad, &[Point::new(3.0, 8.0), Point::new(4.0, 0.0)]),
        ],
    };
    let summary = chunk_summary(&headless.nodes, Entry::START);
    assert_eq!(summary.spans, 2);
    assert_eq!(summary.exit.at, Point::new(4.0, 0.0));
    assert_eq!(summary.exit.start, Point::new(2.0, 2.0));
    close_to(summary.bounds.y1, 32.0 / 7.0, 12);
    assert_eq!(summary.bounds.x0, 2.0);
    let stray = chunk_summary(&[support::row(Segment::Close, &[])], Entry::START);
    assert_eq!(stray.exit, Entry::START);
    assert_eq!(stray.spans, 0);
}
