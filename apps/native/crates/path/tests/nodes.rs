mod support;

use kurbo::{Point, Vec2};
use mappd_model::doc::Segment;
use mappd_model::engine::HandleSide;
use mappd_path::build::PathBuilder;
use mappd_path::edit::{Coupling, EditProblem, EditResult, Remap};
use mappd_path::meta::{ALIAS_BIT, Mode};
use mappd_path::nodes::{
    HandleRef, bend_allowed, bend_reach, bend_segment, convert_nodes, curve_segments, handle_at,
    handle_segment, insert_point, move_handle, move_nodes, pull_handle, pull_pair, retract_handles,
    set_handle, straighten, transform_nodes,
};
use mappd_path::topology::{PathQuery, Topology};
use support::{K, changed, circle, close, line, tags, valid};

fn p(x: f64, y: f64) -> Point {
    Point::new(x, y)
}

fn triangle() -> mappd_model::doc::PathData {
    PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .line_to((10.0, 0.0), Mode::Corner)
        .line_to((10.0, 10.0), Mode::Corner)
        .close()
        .build()
}

fn arch() -> mappd_model::doc::PathData {
    PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((10.0, 10.0), (20.0, 10.0), (30.0, 0.0), Mode::Corner)
        .build()
}

fn handle(node: usize, side: HandleSide) -> HandleRef {
    HandleRef { node, side }
}

#[test]
fn move_nodes_carries_the_node_handles() {
    let path = arch();
    let topo = Topology::new(&path);
    let out = changed(move_nodes(&topo, &[1], Vec2::new(5.0, 5.0)));
    let next = Topology::new(&out.path);
    assert_eq!(next.point(1), p(35.0, 5.0));
    assert_eq!(next.control(1, 1), p(25.0, 15.0));
    assert_eq!(next.control(1, 0), p(10.0, 10.0));
    assert_eq!(out.nodes, [1]);
    assert_eq!(out.remap, Remap::Same);
}

#[test]
fn move_nodes_skips_zero_moves_and_missing_nodes() {
    let path = arch();
    let topo = Topology::new(&path);
    assert_eq!(move_nodes(&topo, &[1], Vec2::ZERO), EditResult::Unchanged);
    assert_eq!(
        move_nodes(&topo, &[9], Vec2::new(1.0, 0.0)),
        EditResult::Unchanged
    );
}

#[test]
fn move_nodes_moves_the_alias_with_the_start() {
    let path = circle(100.0, Mode::Symmetric);
    let topo = Topology::new(&path);
    let out = changed(move_nodes(&topo, &[0], Vec2::new(1.0, 0.0)));
    let next = Topology::new(&out.path);
    assert_eq!(next.point(0), p(101.0, 0.0));
    assert_eq!(next.point(4), p(101.0, 0.0));
    assert_eq!(next.control(1, 0), p(101.0, K * 100.0));
    assert_eq!(next.control(4, 1), p(101.0, -K * 100.0));
    valid(&out.path);
}

#[test]
fn move_nodes_keeps_a_quad_between_moved_nodes_and_elevates_others() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .quad_to((10.0, 10.0), (20.0, 0.0), Mode::Corner)
        .build();
    let topo = Topology::new(&path);
    let both = changed(move_nodes(&topo, &[0, 1], Vec2::new(1.0, 1.0)));
    assert_eq!(tags(&both.path)[1], Segment::Quad);
    assert_eq!(Topology::new(&both.path).control(1, 0), p(11.0, 11.0));
    let one = changed(move_nodes(&topo, &[1], Vec2::new(1.0, 1.0)));
    assert_eq!(tags(&one.path)[1], Segment::Cubic);
    assert_eq!(Topology::new(&one.path).point(1), p(21.0, 1.0));
}

#[test]
fn transform_nodes_scales_then_offsets() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(transform_nodes(
        &topo,
        &[0, 1],
        Vec2::new(2.0, 1.0),
        Vec2::new(1.0, 0.0),
    ));
    let next = Topology::new(&out.path);
    assert_eq!(next.point(0), p(1.0, 0.0));
    assert_eq!(next.point(1), p(21.0, 0.0));
    assert_eq!(
        transform_nodes(&topo, &[7], Vec2::new(2.0, 1.0), Vec2::ZERO),
        EditResult::Unchanged
    );
}

#[test]
fn handles_of_a_quad_sit_two_thirds_toward_the_control() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .quad_to((30.0, 30.0), (60.0, 0.0), Mode::Corner)
        .build();
    let topo = Topology::new(&path);
    assert_eq!(handle_segment(&topo, handle(0, HandleSide::Out)), Some(1));
    assert_eq!(handle_segment(&topo, handle(0, HandleSide::In)), None);
    assert_eq!(
        handle_at(&topo, handle(0, HandleSide::Out)),
        Some(p(20.0, 20.0))
    );
    assert_eq!(
        handle_at(&topo, handle(1, HandleSide::In)),
        Some(p(40.0, 20.0))
    );
    let straight = line(&[(0.0, 0.0), (10.0, 0.0)]);
    assert_eq!(
        handle_at(&Topology::new(&straight), handle(0, HandleSide::Out)),
        None
    );
}

fn joint(mode: Mode, far: f64) -> mappd_model::doc::PathData {
    PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .cubic_to((2.0, 0.0), (5.0, 0.0), (10.0, 0.0), mode)
        .cubic_to((10.0 + far, 0.0), (25.0, 0.0), (30.0, 0.0), Mode::Corner)
        .build()
}

#[test]
fn set_handle_rejects_missing_points_and_handles() {
    let path = joint(Mode::Symmetric, 5.0);
    let topo = Topology::new(&path);
    assert_eq!(
        set_handle(
            &topo,
            handle(9, HandleSide::In),
            p(0.0, 0.0),
            Coupling::Linked
        ),
        EditResult::Rejected(EditProblem::PointGone)
    );
    assert_eq!(
        set_handle(
            &topo,
            handle(0, HandleSide::In),
            p(0.0, 0.0),
            Coupling::Linked
        ),
        EditResult::Rejected(EditProblem::NoHandle)
    );
    let straight = line(&[(0.0, 0.0), (10.0, 0.0)]);
    assert_eq!(
        set_handle(
            &Topology::new(&straight),
            handle(0, HandleSide::Out),
            p(1.0, 1.0),
            Coupling::Linked
        ),
        EditResult::Rejected(EditProblem::NoHandle)
    );
    assert_eq!(
        set_handle(
            &topo,
            handle(1, HandleSide::In),
            p(5.0, 0.0),
            Coupling::Linked
        ),
        EditResult::Unchanged
    );
}

#[test]
fn set_handle_mirrors_a_symmetric_node() {
    let path = joint(Mode::Symmetric, 5.0);
    let topo = Topology::new(&path);
    let out = changed(set_handle(
        &topo,
        handle(1, HandleSide::In),
        p(7.0, 4.0),
        Coupling::Linked,
    ));
    let next = Topology::new(&out.path);
    assert_eq!(next.control(1, 1), p(7.0, 4.0));
    close(next.control(2, 0), p(13.0, -4.0), 9);
    assert_eq!(next.mode(1), Mode::Symmetric);
    assert_eq!(out.focus, Some(1));
}

#[test]
fn set_handle_keeps_the_far_length_on_a_smooth_node() {
    let path = joint(Mode::Smooth, 10.0);
    let topo = Topology::new(&path);
    let out = changed(set_handle(
        &topo,
        handle(1, HandleSide::In),
        p(7.0, 4.0),
        Coupling::Linked,
    ));
    close(Topology::new(&out.path).control(2, 0), p(16.0, -8.0), 9);
}

#[test]
fn set_handle_breaks_the_node_when_independent() {
    let path = joint(Mode::Symmetric, 5.0);
    let topo = Topology::new(&path);
    let out = changed(set_handle(
        &topo,
        handle(1, HandleSide::In),
        p(7.0, 4.0),
        Coupling::Independent,
    ));
    let next = Topology::new(&out.path);
    assert_eq!(next.mode(1), Mode::Corner);
    assert_eq!(next.control(2, 0), p(15.0, 0.0));
}

#[test]
fn move_handle_offsets_the_current_handle() {
    let path = joint(Mode::Corner, 5.0);
    let topo = Topology::new(&path);
    let out = changed(move_handle(
        &topo,
        handle(1, HandleSide::Out),
        Vec2::new(0.0, 3.0),
        Coupling::Linked,
    ));
    assert_eq!(Topology::new(&out.path).control(2, 0), p(15.0, 3.0));
    let straight = line(&[(0.0, 0.0), (10.0, 0.0)]);
    assert_eq!(
        move_handle(
            &Topology::new(&straight),
            handle(1, HandleSide::In),
            Vec2::new(1.0, 0.0),
            Coupling::Linked
        ),
        EditResult::Rejected(EditProblem::NoHandle)
    );
}

#[test]
fn pull_handle_grows_a_third_of_the_chord() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(pull_handle(&topo, 1, HandleSide::In));
    let next = Topology::new(&out.path);
    assert_eq!(next.tag(1), Segment::Cubic);
    close(next.control(1, 1), p(20.0 / 3.0, 0.0), 9);
    assert_eq!(next.tag(2), Segment::Line);
    assert_eq!(out.focus, Some(1));
}

#[test]
fn pull_handle_rejects_ends_and_flat_spots() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    let topo = Topology::new(&path);
    assert_eq!(
        pull_handle(&topo, 0, HandleSide::In),
        EditResult::Rejected(EditProblem::NoSegment)
    );
    assert_eq!(
        pull_handle(&topo, 5, HandleSide::In),
        EditResult::Rejected(EditProblem::PointGone)
    );
    let closed = triangle();
    assert_eq!(
        pull_handle(&Topology::new(&closed), 0, HandleSide::In),
        EditResult::Rejected(EditProblem::NoSegment)
    );
    let flat = line(&[(0.0, 0.0), (0.0, 0.0)]);
    assert_eq!(
        pull_handle(&Topology::new(&flat), 0, HandleSide::Out),
        EditResult::Rejected(EditProblem::NoDirection)
    );
}

#[test]
fn retract_handles_pulls_handles_onto_the_node() {
    let path = arch();
    let topo = Topology::new(&path);
    let out = changed(retract_handles(&topo, &[1]));
    let next = Topology::new(&out.path);
    assert_eq!(next.control(1, 1), p(30.0, 0.0));
    assert_eq!(next.control(1, 0), p(10.0, 10.0));
    let both = changed(retract_handles(&topo, &[0, 1]));
    assert_eq!(Topology::new(&both.path).control(1, 0), p(0.0, 0.0));
    assert_eq!(
        retract_handles(&Topology::new(&both.path), &[0, 1]),
        EditResult::Unchanged
    );
}

#[test]
fn convert_to_corner_only_sets_the_mode() {
    let path = circle(100.0, Mode::Symmetric);
    let topo = Topology::new(&path);
    let out = changed(convert_nodes(&topo, &[1], Mode::Corner, None));
    let next = Topology::new(&out.path);
    assert_eq!(next.mode(1), Mode::Corner);
    assert_eq!(next.control(1, 1), topo.control(1, 1));
    assert_eq!(
        convert_nodes(&next, &[1], Mode::Corner, None),
        EditResult::Unchanged
    );
}

#[test]
fn convert_bare_node_grows_handles_along_the_tangent() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(convert_nodes(&topo, &[1], Mode::Smooth, None));
    let next = Topology::new(&out.path);
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Cubic, Segment::Cubic]
    );
    close(next.in_handle(1).expect("in"), p(20.0 / 3.0, 0.0), 9);
    close(next.out_handle(1).expect("out"), p(40.0 / 3.0, 0.0), 9);
    assert_eq!(next.mode(1), Mode::Smooth);
}

#[test]
fn convert_same_mode_is_unchanged() {
    let path = circle(100.0, Mode::Symmetric);
    let topo = Topology::new(&path);
    assert_eq!(
        convert_nodes(&topo, &[1, 2], Mode::Symmetric, None),
        EditResult::Unchanged
    );
}

#[test]
fn convert_curves_a_closing_segment_first() {
    let path = triangle();
    let topo = Topology::new(&path);
    let out = changed(convert_nodes(&topo, &[0], Mode::Smooth, None));
    assert_eq!(
        tags(&out.path),
        [
            Segment::Move,
            Segment::Cubic,
            Segment::Line,
            Segment::Cubic,
            Segment::Close
        ]
    );
    assert_eq!(out.path.nodes[3].meta & ALIAS_BIT, ALIAS_BIT);
    assert_eq!(Topology::new(&out.path).mode(0), Mode::Smooth);
    assert_eq!(out.remap.apply(3), Some(3));
    valid(&out.path);
}

#[test]
fn straighten_drops_handles() {
    let path = arch();
    let topo = Topology::new(&path);
    let out = changed(straighten(&topo, &[1]));
    assert_eq!(tags(&out.path), [Segment::Move, Segment::Line]);
    assert_eq!(
        out.path.nodes[1].points,
        [p(30.0, 0.0), Point::ZERO, Point::ZERO]
    );
    assert_eq!(out.segments, [1]);
    let straight = line(&[(0.0, 0.0), (10.0, 0.0)]);
    assert_eq!(
        straighten(&Topology::new(&straight), &[1]),
        EditResult::Unchanged
    );
}

#[test]
fn curve_segments_turns_lines_into_thirds() {
    let path = line(&[(0.0, 0.0), (30.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(curve_segments(&topo, &[1]));
    assert_eq!(
        out.path.nodes[1].points,
        [p(10.0, 0.0), p(20.0, 0.0), p(30.0, 0.0)]
    );
    assert_eq!(out.remap, Remap::Same);
    assert_eq!(
        curve_segments(&Topology::new(&out.path), &[1]),
        EditResult::Unchanged
    );
}

#[test]
fn curve_segments_splits_a_close_into_an_alias_curve() {
    let path = triangle();
    let topo = Topology::new(&path);
    let out = changed(curve_segments(&topo, &[3]));
    assert_eq!(
        tags(&out.path),
        [
            Segment::Move,
            Segment::Line,
            Segment::Line,
            Segment::Cubic,
            Segment::Close
        ]
    );
    assert_eq!(out.path.nodes[3].meta, ALIAS_BIT);
    close(out.path.nodes[3].points[0], p(20.0 / 3.0, 20.0 / 3.0), 12);
    close(out.path.nodes[3].points[1], p(10.0 / 3.0, 10.0 / 3.0), 12);
    assert_eq!(out.path.nodes[3].points[2], p(0.0, 0.0));
    assert_eq!(out.remap, Remap::Shift { after: vec![3] });
    assert_eq!(out.segments, [3]);
    valid(&out.path);
}

#[test]
fn bend_allowed_refuses_the_ends() {
    let path = line(&[(0.0, 0.0), (30.0, 0.0)]);
    let topo = Topology::new(&path);
    assert!(bend_allowed(&topo, 1, 0.5));
    assert!(!bend_allowed(&topo, 1, 0.01));
    assert!(!bend_allowed(&topo, 0, 0.5));
}

#[test]
fn bend_segment_moves_the_grabbed_spot() {
    let path = line(&[(0.0, 0.0), (30.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(bend_segment(
        &topo,
        1,
        0.5,
        Vec2::new(0.0, 6.0),
        Coupling::Linked,
    ));
    let next = Topology::new(&out.path);
    assert_eq!(next.tag(1), Segment::Cubic);
    close(next.evaluate(1, 0.5).expect("spot"), p(15.0, 6.0), 9);
    assert_eq!(out.segments, [1]);
    assert_eq!(
        bend_segment(&topo, 1, 0.5, Vec2::ZERO, Coupling::Linked),
        EditResult::Unchanged
    );
    assert_eq!(
        bend_segment(&topo, 1, 0.01, Vec2::new(0.0, 1.0), Coupling::Linked),
        EditResult::Rejected(EditProblem::NearEnd)
    );
    assert_eq!(
        bend_segment(&topo, 0, 0.5, Vec2::new(0.0, 1.0), Coupling::Linked),
        EditResult::Rejected(EditProblem::SegmentGone)
    );
}

#[test]
fn bend_segment_bends_a_quad_in_place() {
    let path = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .quad_to((10.0, 0.0), (20.0, 0.0), Mode::Corner)
        .build();
    let topo = Topology::new(&path);
    let out = changed(bend_segment(
        &topo,
        1,
        0.5,
        Vec2::new(0.0, 4.0),
        Coupling::Linked,
    ));
    let next = Topology::new(&out.path);
    assert_eq!(next.tag(1), Segment::Quad);
    close(next.evaluate(1, 0.5).expect("spot"), p(10.0, 4.0), 9);
}

#[test]
fn bend_segment_curves_a_close_and_keeps_its_remap() {
    let path = triangle();
    let topo = Topology::new(&path);
    let out = changed(bend_segment(
        &topo,
        3,
        0.5,
        Vec2::new(-2.0, 2.0),
        Coupling::Linked,
    ));
    assert_eq!(out.remap, Remap::Shift { after: vec![3] });
    let next = Topology::new(&out.path);
    close(next.evaluate(3, 0.5).expect("spot"), p(3.0, 7.0), 9);
    valid(&out.path);
}

#[test]
fn bend_segment_drags_the_linked_neighbour() {
    let path = joint(Mode::Smooth, 5.0);
    let topo = Topology::new(&path);
    let linked = changed(bend_segment(
        &topo,
        1,
        0.5,
        Vec2::new(0.0, 4.0),
        Coupling::Linked,
    ));
    let free = changed(bend_segment(
        &topo,
        1,
        0.5,
        Vec2::new(0.0, 4.0),
        Coupling::Independent,
    ));
    assert_ne!(Topology::new(&linked.path).control(2, 0), p(15.0, 0.0));
    assert_eq!(Topology::new(&free.path).control(2, 0), p(15.0, 0.0));
    assert_eq!(bend_reach(&topo, 1, Coupling::Linked), [1, 2]);
    assert_eq!(bend_reach(&topo, 1, Coupling::Independent), [1]);
    assert_eq!(bend_reach(&topo, 0, Coupling::Linked), [0]);
}

#[test]
fn insert_point_splits_a_line() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(insert_point(&topo, 1, 0.25));
    let next = Topology::new(&out.path);
    assert_eq!(
        tags(&out.path),
        [Segment::Move, Segment::Line, Segment::Line]
    );
    assert_eq!(next.point(1), p(2.5, 0.0));
    assert_eq!(next.mode(1), Mode::Corner);
    assert_eq!(out.nodes, [1]);
    assert_eq!(out.focus, Some(1));
    assert_eq!(out.remap.apply(1), Some(2));
    assert_eq!(out.remap.apply(0), Some(0));
}

#[test]
fn insert_point_rejects_spots_off_the_segment() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    let topo = Topology::new(&path);
    for t in [0.0, 1.0, -0.5, f64::NAN] {
        assert_eq!(
            insert_point(&topo, 1, t),
            EditResult::Rejected(EditProblem::OutsideSegment)
        );
    }
    assert_eq!(
        insert_point(&topo, 0, 0.5),
        EditResult::Rejected(EditProblem::SegmentGone)
    );
}

#[test]
fn insert_point_splits_a_close_and_a_quad() {
    let path = triangle();
    let out = changed(insert_point(&Topology::new(&path), 3, 0.5));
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
    assert_eq!(Topology::new(&out.path).point(3), p(5.0, 5.0));
    valid(&out.path);
    let quad = PathBuilder::new()
        .move_to((0.0, 0.0), Mode::Corner)
        .quad_to((10.0, 10.0), (20.0, 0.0), Mode::Symmetric)
        .build();
    let split = changed(insert_point(&Topology::new(&quad), 1, 0.5));
    let next = Topology::new(&split.path);
    assert_eq!(
        tags(&split.path),
        [Segment::Move, Segment::Quad, Segment::Quad]
    );
    assert_eq!(next.point(1), p(10.0, 5.0));
    assert_eq!(next.mode(1), Mode::Smooth);
    assert_eq!(split.path.nodes[2].meta, Mode::Symmetric.bits());
}

#[test]
fn pull_pair_makes_a_symmetric_node() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0), (20.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(pull_pair(&topo, 1, p(13.0, 2.0)));
    let next = Topology::new(&out.path);
    assert_eq!(next.control(2, 0), p(13.0, 2.0));
    assert_eq!(next.control(1, 1), p(7.0, -2.0));
    assert_eq!(next.mode(1), Mode::Symmetric);
    assert_eq!(out.focus, Some(1));
    assert_eq!(pull_pair(&topo, 1, p(10.0, 0.0)), EditResult::Unchanged);
    assert_eq!(
        pull_pair(&topo, 7, p(1.0, 0.0)),
        EditResult::Rejected(EditProblem::PointGone)
    );
    let dot = PathBuilder::new().move_to((0.0, 0.0), Mode::Corner).build();
    assert_eq!(
        pull_pair(&Topology::new(&dot), 0, p(1.0, 0.0)),
        EditResult::Rejected(EditProblem::PointNoSegment)
    );
}

#[test]
fn pull_pair_on_an_end_uses_the_target_directly() {
    let path = line(&[(0.0, 0.0), (10.0, 0.0)]);
    let topo = Topology::new(&path);
    let out = changed(pull_pair(&topo, 1, p(12.0, 3.0)));
    assert_eq!(Topology::new(&out.path).control(1, 1), p(12.0, 3.0));
}

#[test]
fn pull_pair_curves_the_closing_segment() {
    let path = triangle();
    let topo = Topology::new(&path);
    let out = changed(pull_pair(&topo, 0, p(2.0, -3.0)));
    let next = Topology::new(&out.path);
    assert_eq!(tags(&out.path)[3], Segment::Cubic);
    assert_eq!(next.control(1, 0), p(2.0, -3.0));
    assert_eq!(next.control(3, 1), p(-2.0, 3.0));
    assert_eq!(out.focus, Some(0));
    valid(&out.path);
}
