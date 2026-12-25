mod support;

use std::borrow::Cow;

use kurbo::{Point, Vec2};
use mappd_geom::path::Ends;
use mappd_model::doc::{Node, PathData, Segment};
use mappd_path::build::PathBuilder;
use mappd_path::edit::{EditProblem, Remap};
use mappd_path::meta::{ALIAS_BIT, Mode, end_slot, is_span, point_count};
use mappd_path::records::{MetaSource, PathFault, closed_of, editable_path, path_fault};
use mappd_path::repair::repair_modes;
use mappd_path::topology::{PathQuery, Topology, mode_for, unit};
use support::{circle, tags};

fn p(x: f64, y: f64) -> Point {
    Point::new(x, y)
}

fn row(segment: Segment, points: &[Point], meta: u8) -> Node {
    let mut slots = [Point::ZERO; 3];
    slots[..points.len()].copy_from_slice(points);
    Node {
        segment,
        points: slots,
        meta,
    }
}

fn path(rows: Vec<Node>) -> PathData {
    PathData { nodes: rows }
}

#[test]
fn path_fault_accepts_built_paths() {
    assert_eq!(
        path_fault(&circle(10.0, Mode::Smooth), MetaSource::Stored),
        None
    );
    assert_eq!(path_fault(&PathData::default(), MetaSource::Stored), None);
}

#[test]
fn path_fault_finds_each_fault() {
    let start = row(Segment::Move, &[p(0.0, 0.0)], 0);
    let bad_number = path(vec![start, row(Segment::Line, &[p(f64::NAN, 0.0)], 0)]);
    assert_eq!(
        path_fault(&bad_number, MetaSource::Stored),
        Some(PathFault::Number)
    );
    let reserved = path(vec![row(Segment::Move, &[p(0.0, 0.0)], 0x08)]);
    assert_eq!(
        path_fault(&reserved, MetaSource::Stored),
        Some(PathFault::Meta)
    );
    assert_eq!(path_fault(&reserved, MetaSource::Missing), None);
    let close_meta = path(vec![
        start,
        row(Segment::Line, &[p(1.0, 0.0)], 0),
        row(Segment::Close, &[], 1),
    ]);
    assert_eq!(
        path_fault(&close_meta, MetaSource::Stored),
        Some(PathFault::Meta)
    );
    let alias_move = path(vec![row(Segment::Move, &[p(0.0, 0.0)], ALIAS_BIT)]);
    assert_eq!(
        path_fault(&alias_move, MetaSource::Stored),
        Some(PathFault::Alias)
    );
    let alias_off = path(vec![
        start,
        row(Segment::Line, &[p(1.0, 0.0)], ALIAS_BIT),
        row(Segment::Close, &[], 0),
    ]);
    assert_eq!(
        path_fault(&alias_off, MetaSource::Stored),
        Some(PathFault::Alias)
    );
    let alias_mode = path(vec![
        start,
        row(Segment::Line, &[p(0.0, 0.0)], ALIAS_BIT | 1),
        row(Segment::Close, &[], 0),
    ]);
    assert_eq!(
        path_fault(&alias_mode, MetaSource::Stored),
        Some(PathFault::Alias)
    );
    let alias_open = path(vec![start, row(Segment::Line, &[p(0.0, 0.0)], ALIAS_BIT)]);
    assert_eq!(
        path_fault(&alias_open, MetaSource::Stored),
        Some(PathFault::Alias)
    );
    let alias_good = path(vec![
        start,
        row(Segment::Line, &[p(0.0, 0.0)], ALIAS_BIT),
        row(Segment::Close, &[], 0),
    ]);
    assert_eq!(path_fault(&alias_good, MetaSource::Stored), None);
    let headless = path(vec![row(Segment::Line, &[p(1.0, 0.0)], 0)]);
    assert_eq!(
        path_fault(&headless, MetaSource::Stored),
        Some(PathFault::Grammar)
    );
    assert_eq!(path_fault(&headless, MetaSource::Missing), None);
}

#[test]
fn editable_path_starts_headless_records() {
    let headless = path(vec![
        row(Segment::Line, &[p(0.0, 0.0)], 0),
        row(Segment::Line, &[p(5.0, 5.0)], 1),
    ]);
    let fixed = editable_path(&headless, Ends::AsWritten);
    assert_eq!(tags(&fixed), [Segment::Move, Segment::Line]);
    assert_eq!(fixed.nodes[0].points[0], p(0.0, 0.0));
    assert_eq!(fixed.nodes[0].meta, 0);
}

#[test]
fn editable_path_drops_stray_closes_and_reopens_after_a_close() {
    let rows = vec![
        row(Segment::Move, &[p(0.0, 0.0)], 1),
        row(Segment::Line, &[p(5.0, 0.0)], 1),
        row(Segment::Close, &[], 0),
        row(Segment::Close, &[], 0),
        row(Segment::Line, &[p(5.0, 5.0)], 1),
    ];
    let messy = path(rows);
    let fixed = editable_path(&messy, Ends::AsWritten);
    assert_eq!(
        tags(&fixed),
        [
            Segment::Move,
            Segment::Line,
            Segment::Close,
            Segment::Move,
            Segment::Line
        ]
    );
    assert_eq!(fixed.nodes[3].points[0], p(0.0, 0.0));
}

#[test]
fn editable_path_borrows_a_closed_path_it_need_not_change() {
    let closed = circle(10.0, Mode::Corner);
    assert!(matches!(
        editable_path(&closed, Ends::Closed),
        Cow::Borrowed(_)
    ));
}

#[test]
fn repair_modes_borrows_when_nothing_is_linked() {
    let corner = circle(10.0, Mode::Corner);
    let out = repair_modes(&corner);
    assert_eq!(out.repaired, 0);
    assert!(matches!(out.path, Cow::Borrowed(_)));
    let fine = circle(10.0, Mode::Symmetric);
    assert!(matches!(repair_modes(&fine).path, Cow::Borrowed(_)));
}

#[test]
fn repair_modes_fits_modes_to_handles() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((0.0, 5.0), (5.0, 5.0), (10.0, 0.0), Mode::Smooth)
        .cubic_to((15.0, 5.0), (20.0, 5.0), (20.0, 0.0), Mode::Corner)
        .cubic_to((20.0, -1.0), (25.0, 0.0), (30.0, 0.0), Mode::Symmetric)
        .cubic_to((40.0, 0.0), (45.0, 5.0), (50.0, 0.0), Mode::Corner)
        .build();
    let out = repair_modes(&path);
    assert_eq!(out.repaired, 2);
    let topo = Topology::new(&out.path);
    assert_eq!(topo.mode(1), Mode::Corner);
    assert_eq!(topo.mode(3), Mode::Smooth);
}

#[test]
fn mode_for_checks_alignment_and_length() {
    let at = p(10.0, 0.0);
    assert_eq!(
        mode_for(Mode::Corner, at, p(0.0, 5.0), p(5.0, 5.0)),
        Mode::Corner
    );
    assert_eq!(
        mode_for(Mode::Unspecified, at, p(0.0, 5.0), p(5.0, 5.0)),
        Mode::Unspecified
    );
    assert_eq!(
        mode_for(Mode::Smooth, at, p(5.0, 5.0), p(15.0, 5.0)),
        Mode::Corner
    );
    assert_eq!(
        mode_for(Mode::Smooth, at, p(5.0, 0.0), p(20.0, 0.0)),
        Mode::Smooth
    );
    assert_eq!(
        mode_for(Mode::Symmetric, at, p(5.0, 0.0), p(20.0, 0.0)),
        Mode::Smooth
    );
    assert_eq!(
        mode_for(Mode::Symmetric, at, p(5.0, 0.0), p(15.0, 0.0)),
        Mode::Symmetric
    );
    assert_eq!(
        mode_for(Mode::Symmetric, at, at, p(15.0, 3.0)),
        Mode::Smooth
    );
}

#[test]
fn unit_needs_a_finite_nonzero_length() {
    assert_eq!(unit(Vec2::new(3.0, 4.0)), Some(Vec2::new(0.6, 0.8)));
    assert_eq!(unit(Vec2::ZERO), None);
    assert_eq!(unit(Vec2::new(f64::INFINITY, 0.0)), None);
    assert_eq!(unit(Vec2::new(f64::NAN, 0.0)), None);
}

#[test]
fn modes_map_to_meta_bits() {
    for (bits, mode) in [
        (0, Mode::Unspecified),
        (1, Mode::Corner),
        (2, Mode::Smooth),
        (3, Mode::Symmetric),
    ] {
        assert_eq!(Mode::of(bits), mode);
        assert_eq!(Mode::of(bits | ALIAS_BIT), mode);
        assert_eq!(mode.bits(), bits);
    }
    assert!(Mode::Smooth.linked() && Mode::Symmetric.linked());
    assert!(!Mode::Corner.linked() && !Mode::Unspecified.linked());
    assert_eq!(Mode::Unspecified.effective(), Mode::Corner);
    assert_eq!(Mode::Smooth.effective(), Mode::Smooth);
}

#[test]
fn segment_slots_match_the_record_layout() {
    let all = [
        Segment::Move,
        Segment::Line,
        Segment::Cubic,
        Segment::Quad,
        Segment::Close,
    ];
    assert_eq!(all.map(end_slot), [0, 0, 2, 1, 0]);
    assert_eq!(all.map(point_count), [1, 1, 3, 2, 0]);
    assert_eq!(all.map(is_span), [false, true, true, true, false]);
}

#[test]
fn problems_carry_web_keys_and_text() {
    assert_eq!(EditProblem::PointGone.key(), "point-gone");
    assert_eq!(EditProblem::PointGone.text(), "That point is gone");
    assert_eq!(EditProblem::NeedsTwoSides.key(), "needs-two-sides");
    assert_eq!(EditProblem::Locked.text(), "Unlock the path to edit points");
    assert_eq!(
        EditProblem::AlreadyCurve.text(),
        "Already a curve. Drag it to bend."
    );
    assert_eq!(EditProblem::NotPath.key(), "not-path");
}

#[test]
fn remaps_follow_the_edit() {
    assert_eq!(Remap::Same.apply(4), Some(4));
    let insert = Remap::Insert { at: 2 };
    assert_eq!((insert.apply(1), insert.apply(2)), (Some(1), Some(3)));
    let shift = Remap::Shift { after: vec![1, 3] };
    assert_eq!(
        [0, 1, 2, 3, 4].map(|key| shift.apply(key)),
        [Some(0), Some(1), Some(3), Some(4), Some(6)]
    );
    let range = Remap::Range {
        from: 2,
        to: 5,
        delta: -2,
        keys: [(3, 2)].into_iter().collect(),
    };
    assert_eq!(
        [1, 2, 3, 5].map(|key| range.apply(key)),
        [Some(1), None, Some(2), Some(3)]
    );
    let chain = Remap::Chain(Box::new(insert), Box::new(shift));
    assert_eq!(chain.apply(2), Some(4));
}

#[test]
fn closed_of_reads_the_last_record() {
    assert!(closed_of(&circle(10.0, Mode::Corner)));
    assert!(!closed_of(&support::line(&[(0.0, 0.0), (1.0, 0.0)])));
    assert!(!closed_of(&PathData::default()));
}
