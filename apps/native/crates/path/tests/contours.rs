mod support;

use kurbo::Point;
use mappd_model::doc::{PathData, Segment};
use mappd_path::build::PathBuilder;
use mappd_path::contours::{
    Curve, DraftKnot, DraftShape, Rejoin, can_open, close_contour, continue_base, continue_handle,
    delete_points, delete_segments, draft_records, join_ends, open_at, replace_contour,
};
use mappd_path::edit::{EditProblem, EditResult};
use mappd_path::meta::{ALIAS_BIT, Mode};
use mappd_path::topology::{PathQuery, Topology};
use support::{changed, line, tags, valid};

fn p(x: f64, y: f64) -> Point {
    Point::new(x, y)
}

fn triangle() -> PathData {
    PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((10.0, 0.0), Mode::Corner)
        .line_to((10.0, 10.0), Mode::Corner)
        .close()
        .build()
}

fn points(path: &PathData) -> Vec<Point> {
    let topo = Topology::new(path);
    topo.all_nodes()
        .into_iter()
        .map(|node| topo.point(node))
        .collect()
}

fn knot(x: f64, y: f64, mode: Mode) -> DraftKnot {
    DraftKnot {
        point: p(x, y),
        mode,
    }
}

#[test]
fn delete_a_middle_point_joins_its_neighbours() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let out = changed(delete_points(&Topology::new(&path), &[1], Rejoin::Plain));
    assert_eq!(tags(&out.path), [Segment::Move, Segment::Line]);
    assert_eq!(points(&out.path), [p(0.0, 0.0), p(20.0, 0.0)]);
    assert_eq!(out.focus, Some(1));
    assert!(!out.fallback);
    valid(&out.path);
}

#[test]
fn delete_the_last_point_focuses_backwards() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let out = changed(delete_points(&Topology::new(&path), &[2], Rejoin::Plain));
    assert_eq!(points(&out.path), [p(0.0, 0.0), p(10.0, 0.0)]);
    assert_eq!(out.focus, Some(1));
}

#[test]
fn delete_every_point_drops_the_contour() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((10.0, 0.0), Mode::Corner)
        .move_to((50.0, 0.0), Mode::Corner)
        .line_to((60.0, 0.0), Mode::Corner)
        .build();
    let out = changed(delete_points(&Topology::new(&path), &[0, 1], Rejoin::Plain));
    assert_eq!(points(&out.path), [p(50.0, 0.0), p(60.0, 0.0)]);
    assert_eq!(out.focus, Some(0));
    assert_eq!(out.remap.apply(2), Some(0));
    assert_eq!(out.remap.apply(0), None);
}

#[test]
fn delete_ignores_missing_points() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    assert_eq!(
        delete_points(&Topology::new(&path), &[9], Rejoin::Plain),
        EditResult::Unchanged
    );
}

#[test]
fn delete_with_plain_rejoin_keeps_the_outer_handles() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((0.0, 10.0), (10.0, 10.0), (10.0, 0.0), Mode::Corner)
        .cubic_to((10.0, -10.0), (20.0, -10.0), (20.0, 0.0), Mode::Corner)
        .build();
    let topo = Topology::new(&path);
    let plain = changed(delete_points(&topo, &[1], Rejoin::Plain));
    assert_eq!(
        plain.path.nodes[1].points,
        [p(0.0, 10.0), p(20.0, -10.0), p(20.0, 0.0)]
    );
    let fit = changed(delete_points(&topo, &[1], Rejoin::Fit));
    assert_eq!(tags(&fit.path), [Segment::Move, Segment::Cubic]);
    assert_eq!(Topology::new(&fit.path).point(1), p(20.0, 0.0));
    valid(&fit.path);
}

#[test]
fn delete_on_a_closed_contour_keeps_it_closed() {
    let path = triangle();
    let out = changed(delete_points(&Topology::new(&path), &[1], Rejoin::Plain));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Close]
    );
    assert_eq!(points(&out.path), [p(0.0, 0.0), p(10.0, 10.0)]);
    valid(&out.path);
}

#[test]
fn delete_down_to_one_flat_point_drops_a_closed_contour() {
    let path = triangle();
    let out = changed(delete_points(&Topology::new(&path), &[1, 2], Rejoin::Plain));
    assert!(out.path.nodes.is_empty());
    assert_eq!(out.focus, None);
}

#[test]
fn delete_segments_splits_an_open_contour() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0), (30.0, 0.0)]);
    let out = changed(delete_segments(&Topology::new(&path), &[2]));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Move, Segment::Line]
    );
    assert_eq!(
        points(&out.path),
        [p(0.0, 0.0), p(10.0, 0.0), p(20.0, 0.0), p(30.0, 0.0)]
    );
    assert_eq!(
        delete_segments(&Topology::new(&path), &[0]),
        EditResult::Unchanged
    );
}

#[test]
fn delete_the_closing_segment_opens_the_contour() {
    let path = triangle();
    let out = changed(delete_segments(&Topology::new(&path), &[3]));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Line]
    );
    assert_eq!(
        points(&out.path),
        [p(0.0, 0.0), p(10.0, 0.0), p(10.0, 10.0)]
    );
}

#[test]
fn can_open_needs_a_segment_on_each_side() {
    let open = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&open);
    assert!(!can_open(&topo, 0));
    assert!(can_open(&topo, 1));
    assert!(!can_open(&topo, 2));
    let closed = triangle();
    assert!(can_open(&Topology::new(&closed), 0));
}

#[test]
fn open_at_splits_an_open_contour_in_two() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(open_at(&topo, 1));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Move, Segment::Line]
    );
    assert_eq!(out.nodes, [1, 2]);
    assert_eq!(out.focus, Some(1));
    assert_eq!(
        open_at(&topo, 0),
        EditResult::Rejected(EditProblem::NeedsTwoSides)
    );
}

#[test]
fn join_ends_rejects_anything_but_two_open_ends() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    assert_eq!(
        join_ends(&topo, 0, 0),
        EditResult::Rejected(EditProblem::TwoEnds)
    );
    assert_eq!(
        join_ends(&topo, 0, 1),
        EditResult::Rejected(EditProblem::TwoEnds)
    );
    let closed = triangle();
    assert_eq!(
        join_ends(&Topology::new(&closed), 0, 2),
        EditResult::Rejected(EditProblem::TwoEnds)
    );
}

#[test]
fn join_ends_of_one_contour_closes_it() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (10.0, 10.0)]);
    let out = changed(join_ends(&Topology::new(&path), 0, 2));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Line, Segment::Close]
    );
    assert_eq!(out.nodes, [0, 2]);
    assert_eq!(out.focus, Some(0));
}

#[test]
fn join_coincident_ends_of_one_contour_writes_an_alias() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (10.0, 10.0), (0.0, 0.0)]);
    let out = changed(join_ends(&Topology::new(&path), 0, 3));
    assert_eq!(
        tags(&out.path),
        [
            Segment::Move,
            Segment::Line,
            Segment::Line,
            Segment::Line,
            Segment::Close
        ]
    );
    assert_eq!(out.path.nodes[3].meta, ALIAS_BIT);
    assert_eq!(out.nodes, [0]);
    valid(&out.path);
}

#[test]
fn join_ends_turns_contours_to_meet() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((10.0, 0.0), Mode::Corner)
        .move_to((20.0, 0.0), Mode::Corner)
        .line_to((30.0, 0.0), Mode::Corner)
        .build();
    let out = changed(join_ends(&Topology::new(&path), 0, 3));
    assert_eq!(
        points(&out.path),
        [p(10.0, 0.0), p(0.0, 0.0), p(30.0, 0.0), p(20.0, 0.0)]
    );
    assert_eq!(out.nodes, [1, 2]);
}

#[test]
fn close_contour_checks_the_contour() {
    let open = line(&[(0.0, 0.0), (10.0, 0.0), (10.0, 10.0)]);
    let out = changed(close_contour(&Topology::new(&open), 0));
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Line, Segment::Close]
    );
    let closed = triangle();
    assert_eq!(
        close_contour(&Topology::new(&closed), 0),
        EditResult::Rejected(EditProblem::ContourClosed)
    );
    assert_eq!(
        close_contour(&Topology::new(&closed), 4),
        EditResult::Rejected(EditProblem::ContourClosed)
    );
    let dot = PathBuilder::new().move_to((0.0, 0.0), Mode::Corner).build();
    assert_eq!(
        close_contour(&Topology::new(&dot), 0),
        EditResult::Rejected(EditProblem::ContourEmpty)
    );
}

#[test]
fn continue_base_reads_the_contour_toward_the_end() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    let forward = continue_base(&topo, 2).expect("end");
    assert!(!forward.reversed);
    assert_eq!(forward.contour, 0);
    assert_eq!(forward.knots.len(), 3);
    assert_eq!(forward.spans, [Curve::Line, Curve::Line]);
    assert_eq!(forward.in_handle, None);
    let backward = continue_base(&topo, 0).expect("end");
    assert!(backward.reversed);
    assert_eq!(backward.knots[0].point, p(20.0, 0.0));
    assert_eq!(continue_base(&topo, 1), None);
}

#[test]
fn continue_base_finds_the_incoming_handle() {
    let cubic = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((1.0, 1.0), (8.0, 2.0), (10.0, 0.0), Mode::Corner)
        .build();
    assert_eq!(
        continue_base(&Topology::new(&cubic), 1)
            .expect("end")
            .in_handle,
        Some(p(8.0, 2.0))
    );
    let reversed = continue_base(&Topology::new(&cubic), 0).expect("end");
    assert_eq!(reversed.in_handle, Some(p(1.0, 1.0)));
    assert_eq!(reversed.spans, [Curve::Cubic(p(8.0, 2.0), p(1.0, 1.0))]);
    let quad = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .quad_to((6.0, 6.0), (12.0, 0.0), Mode::Corner)
        .build();
    assert_eq!(
        continue_base(&Topology::new(&quad), 1)
            .expect("end")
            .in_handle,
        Some(p(8.0, 4.0))
    );
}

#[test]
fn continue_handle_follows_the_mode() {
    let base = p(10.0, 0.0);
    let next = p(10.0, 9.0);
    assert_eq!(continue_handle(base, Mode::Symmetric, None, next), base);
    assert_eq!(
        continue_handle(base, Mode::Symmetric, Some(p(8.0, 0.0)), next),
        p(12.0, 0.0)
    );
    assert_eq!(
        continue_handle(base, Mode::Smooth, Some(p(8.0, 0.0)), next),
        p(13.0, 0.0)
    );
    assert_eq!(continue_handle(base, Mode::Smooth, Some(base), next), base);
    assert_eq!(
        continue_handle(base, Mode::Corner, Some(p(8.0, 0.0)), next),
        base
    );
}

#[test]
fn replace_contour_writes_the_draft() {
    let path = triangle();
    let topo = Topology::new(&path);
    let square = DraftShape {
        knots: vec![
            knot(0.0, 0.0, Mode::Corner),
            knot(10.0, 0.0, Mode::Corner),
            knot(10.0, 10.0, Mode::Corner),
            knot(0.0, 10.0, Mode::Corner),
        ],
        spans: vec![Curve::Line, Curve::Line, Curve::Line, Curve::Close],
        closed: true,
    };
    let out = changed(replace_contour(&topo, 0, &square));
    assert_eq!(
        tags(&out.path),
        [
            Segment::Move,
            Segment::Line,
            Segment::Line,
            Segment::Line,
            Segment::Close
        ]
    );
    assert_eq!(out.remap.apply(3), None);
    let same = DraftShape {
        knots: square.knots[..3].to_vec(),
        spans: vec![Curve::Line, Curve::Line, Curve::Close],
        closed: true,
    };
    assert_eq!(replace_contour(&topo, 0, &same), EditResult::Unchanged);
}

#[test]
fn draft_records_writes_open_and_closed_drafts() {
    let open = DraftShape {
        knots: vec![knot(0.0, 0.0, Mode::Smooth), knot(10.0, 0.0, Mode::Corner)],
        spans: vec![Curve::Cubic(p(1.0, 1.0), p(9.0, 1.0))],
        closed: false,
    };
    let rows = draft_records(&open);
    assert_eq!(
        rows.iter().map(|row| row.segment).collect::<Vec<_>>(),
        [Segment::Move, Segment::Cubic]
    );
    assert_eq!(rows[0].meta, Mode::Smooth.bits());
    assert_eq!(rows[1].meta, Mode::Corner.bits());
    assert_eq!(rows[1].points, [p(1.0, 1.0), p(9.0, 1.0), p(10.0, 0.0)]);
    let closed = DraftShape {
        knots: vec![knot(0.0, 0.0, Mode::Corner), knot(10.0, 0.0, Mode::Corner)],
        spans: vec![Curve::Line, Curve::Cubic(p(10.0, 5.0), p(0.0, 5.0))],
        closed: true,
    };
    let rows = draft_records(&closed);
    assert_eq!(
        rows.iter().map(|row| row.segment).collect::<Vec<_>>(),
        [Segment::Move, Segment::Line, Segment::Cubic, Segment::Close]
    );
    assert_eq!(rows[2].meta, ALIAS_BIT);
    assert_eq!(rows[2].points[2], p(0.0, 0.0));
    valid(&PathData { nodes: rows });
    assert!(
        draft_records(&DraftShape {
            knots: Vec::new(),
            spans: Vec::new(),
            closed: false
        })
        .is_empty()
    );
}
