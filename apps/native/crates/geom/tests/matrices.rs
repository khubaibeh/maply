mod support;

use kurbo::{Affine, Point, Rect, Vec2};
use mappd_geom::affine::{
    Reflection, ScaleProblem, apply, compose, condition_number, determinant, invert, is_identity,
    is_singular, is_translation, map_box, scale_problem, scaling, translation,
};
use mappd_geom::frame::Frame;
use mappd_geom::rotation::{
    centre_of, corners_of, cos_sin, outer_box, polygons_meet, quarter_turn, stored_rotation,
    to_local, to_world, turn_about, turn_point, turned_box,
};
use support::close;

#[test]
fn compose_applies_the_right_matrix_first() {
    let m = compose(
        translation(Vec2::new(1.0, 2.0)),
        scaling(2.0, 3.0, Point::ZERO),
    );
    assert_eq!(apply(m, Point::new(1.0, 1.0)), Point::new(3.0, 5.0));
    assert_eq!(
        apply(
            scaling(2.0, 2.0, Point::new(10.0, 10.0)),
            Point::new(10.0, 10.0)
        ),
        Point::new(10.0, 10.0)
    );
}

#[test]
fn invert_divides_by_the_determinant() {
    let m = Affine::new([2.0, 0.0, 0.0, 4.0, 6.0, 8.0]);
    assert_eq!(determinant(m), 8.0);
    assert_eq!(invert(m).as_coeffs(), [0.5, 0.0, 0.0, 0.25, -3.0, -2.0]);
}

#[test]
fn identity_and_translation_checks_are_exact() {
    assert!(is_identity(Affine::IDENTITY));
    assert!(!is_identity(translation(Vec2::new(1.0, 0.0))));
    assert!(is_translation(translation(Vec2::new(1.0, 0.0))));
    assert!(!is_translation(scaling(2.0, 1.0, Point::ZERO)));
}

#[test]
fn condition_number_and_singularity() {
    assert_eq!(condition_number(scaling(2.0, 1.0, Point::ZERO)), 2.0);
    assert_eq!(
        condition_number(scaling(0.0, 1.0, Point::ZERO)),
        f64::INFINITY
    );
    assert!(is_singular(scaling(1e-10, 1.0, Point::ZERO)));
    assert!(is_singular(scaling(1e7, 1.0, Point::ZERO)));
    assert!(!is_singular(scaling(2.0, 2.0, Point::ZERO)));
}

#[test]
fn map_box_widens_by_an_ulp_allowance() {
    let b = map_box(
        translation(Vec2::new(10.0, 0.0)),
        Rect::new(0.0, 0.0, 1.0, 1.0),
    );
    assert_eq!(b.x0, 10.0 - (10.0 * 1e-12 + 1e-9));
    assert_eq!(b.x1, 11.0 + (11.0 * 1e-12 + 1e-9));
    assert_eq!(b.y0, -1e-9);
    let flipped = map_box(
        scaling(-1.0, 1.0, Point::ZERO),
        Rect::new(0.0, 0.0, 2.0, 1.0),
    );
    close(flipped.x0, -2.0, 8);
    close(flipped.x1, 0.0, 8);
}

#[test]
fn scale_problem_accepts_a_plain_scale_and_flags_non_finite() {
    assert_eq!(
        scale_problem(scaling(2.0, 3.0, Point::ZERO), Reflection::Refuse, 0.0),
        None
    );
    let bad = Affine::new([f64::NAN, 0.0, 0.0, 1.0, 0.0, 0.0]);
    assert_eq!(
        scale_problem(bad, Reflection::Allow, 0.0),
        Some(ScaleProblem::NonFinite)
    );
    assert_eq!(
        scale_problem(scaling(-1.0, 1.0, Point::ZERO), Reflection::Allow, 0.0),
        None
    );
    assert_eq!(
        scale_problem(scaling(2.0, 1.0, Point::ZERO), Reflection::Allow, 30.0),
        Some(ScaleProblem::Shear)
    );
}

#[test]
fn quarter_turns_and_exact_cos_sin() {
    assert!(quarter_turn(-270.0));
    assert!(quarter_turn(0.0));
    assert!(!quarter_turn(45.0));
    assert_eq!(cos_sin(90.0), (0.0, 1.0));
    assert_eq!(cos_sin(-90.0), (0.0, -1.0));
    assert_eq!(cos_sin(540.0), (-1.0, 0.0));
    let (c, s) = cos_sin(30.0);
    close(c, 3f64.sqrt() / 2.0, 15);
    close(s, 0.5, 15);
}

#[test]
fn stored_rotation_drops_a_zero_angle() {
    assert_eq!(stored_rotation(360.0), None);
    assert_eq!(stored_rotation(-90.0), Some(-90.0));
    assert_eq!(stored_rotation(190.0), Some(-170.0));
}

#[test]
fn turn_point_and_turn_about_agree() {
    let pivot = Point::new(10.0, 5.0);
    let p = Point::new(20.0, 5.0);
    assert_eq!(turn_point(90.0, pivot, p), Point::new(10.0, 15.0));
    let m = turn_about(90.0, pivot);
    assert_eq!(apply(m, p), Point::new(10.0, 15.0));
    let q = turn_point(33.0, pivot, p);
    let via = apply(turn_about(33.0, pivot), p);
    close(q.x, via.x, 12);
    close(q.y, via.y, 12);
}

#[test]
fn local_and_world_turn_about_the_box_centre() {
    let frame = Frame::new(0.0, 0.0, 20.0, 10.0);
    assert_eq!(centre_of(frame), Point::new(10.0, 5.0));
    let world = to_world(frame, Some(90.0), Point::new(20.0, 5.0));
    assert_eq!(world, Point::new(10.0, 15.0));
    assert_eq!(to_local(frame, Some(90.0), world), Point::new(20.0, 5.0));
    assert_eq!(to_local(frame, None, world), world);
    assert_eq!(to_world(frame, Some(0.0), world), world);
}

#[test]
fn corners_and_boxes_of_a_turned_frame() {
    let frame = Frame::new(0.0, 0.0, 20.0, 10.0);
    assert_eq!(
        corners_of(frame, 90.0),
        [
            Point::new(15.0, -5.0),
            Point::new(15.0, 15.0),
            Point::new(5.0, 15.0),
            Point::new(5.0, -5.0)
        ]
    );
    assert_eq!(turned_box(frame, 90.0), Rect::new(5.0, -5.0, 15.0, 15.0));
    assert_eq!(turned_box(frame, 0.0), Rect::new(0.0, 0.0, 20.0, 10.0));
    assert_eq!(outer_box(frame, 90.0), Frame::new(5.0, -5.0, 10.0, 20.0));
    assert_eq!(outer_box(frame, 0.0), frame);
}

#[test]
fn polygons_meet_uses_separating_axes() {
    let diamond = corners_of(Frame::new(0.0, 0.0, 10.0, 10.0), 45.0);
    assert!(!polygons_meet(
        &diamond,
        &corners_of(Frame::new(11.0, 0.0, 5.0, 1.0), 0.0)
    ));
    assert!(polygons_meet(
        &diamond,
        &corners_of(Frame::new(4.0, 4.0, 1.0, 1.0), 0.0)
    ));
    assert!(polygons_meet(
        &diamond,
        &corners_of(Frame::new(11.0, 4.0, 5.0, 2.0), 0.0)
    ));
}
