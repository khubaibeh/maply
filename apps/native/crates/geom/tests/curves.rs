mod support;

use kurbo::{CubicBez, Point, QuadBez, Rect, Vec2};
use mappd_geom::bezier::{
    Budget, allowance, auto_tangent, bend_cubic, bend_quad, cubic_derivative, elevate, empty_box,
    include, inverse_cubic, inverse_quad, line_cubic, nearest_on_cubic, quad_at, quad_box,
    segment_nearest, snap_angle, split_quad, wang_steps,
};
use support::close;

fn quad() -> QuadBez {
    QuadBez::new((0.0, 0.0), (10.0, 20.0), (20.0, 0.0))
}

fn arch() -> CubicBez {
    CubicBez::new((0.0, 0.0), (30.0, -60.0), (90.0, -60.0), (120.0, 0.0))
}

#[test]
fn quad_at_and_split_quad_follow_de_casteljau() {
    assert_eq!(quad_at(&quad(), 0.5), Point::new(10.0, 10.0));
    let (left, right) = split_quad(&quad(), 0.5);
    assert_eq!(left, QuadBez::new((0.0, 0.0), (5.0, 10.0), (10.0, 10.0)));
    assert_eq!(right, QuadBez::new((10.0, 10.0), (15.0, 10.0), (20.0, 0.0)));
}

#[test]
fn line_cubic_has_a_constant_derivative() {
    let c = line_cubic(Point::new(0.0, 0.0), Point::new(30.0, 60.0));
    assert_eq!(c.p1, Point::new(10.0, 20.0));
    assert_eq!(c.p2, Point::new(20.0, 40.0));
    for t in [0.0, 0.25, 0.5, 1.0] {
        let d = cubic_derivative(&c, t);
        close(d.x, 30.0, 12);
        close(d.y, 60.0, 12);
    }
}

#[test]
fn elevate_keeps_the_quad_shape() {
    let c = elevate(&quad());
    close(c.p1.x, 20.0 / 3.0, 12);
    close(c.p1.y, 40.0 / 3.0, 12);
    close(c.p2.x, 40.0 / 3.0, 12);
    close(c.p2.y, 40.0 / 3.0, 12);
    assert_eq!((c.p0, c.p3), (quad().p0, quad().p2));
}

#[test]
fn quad_box_reaches_the_extremum() {
    assert_eq!(
        quad_box(&quad(), empty_box()),
        Rect::new(0.0, 0.0, 20.0, 10.0)
    );
    assert_eq!(
        include(empty_box(), Point::new(3.0, 4.0)),
        Rect::new(3.0, 4.0, 3.0, 4.0)
    );
}

#[test]
fn wang_steps_counts_flattening_steps() {
    assert_eq!(wang_steps(&arch(), 0.25), 15);
    assert_eq!(wang_steps(&arch(), 0.0), 1);
    assert_eq!(
        wang_steps(&line_cubic(Point::ZERO, Point::new(5.0, 5.0)), 0.25),
        1
    );
}

#[test]
fn segment_nearest_clamps_to_the_ends() {
    let a = Point::new(0.0, 0.0);
    let b = Point::new(10.0, 0.0);
    let mid = segment_nearest(Point::new(5.0, 5.0), a, b);
    assert_eq!((mid.t, mid.distance), (0.5, 5.0));
    let past = segment_nearest(Point::new(20.0, 0.0), a, b);
    assert_eq!((past.t, past.distance), (1.0, 10.0));
    let dot = segment_nearest(Point::new(3.0, 4.0), a, a);
    assert_eq!((dot.t, dot.distance), (0.0, 5.0));
}

#[test]
fn nearest_on_cubic_reports_an_exhausted_budget() {
    let near = nearest_on_cubic(
        &arch(),
        Point::new(60.0, -10.0),
        f64::INFINITY,
        0.01,
        &mut Budget::new(1),
    );
    assert!(!near.resolved);
    let mut empty = Budget::new(0);
    assert!(!empty.spend());
    let mut one = Budget::new(1);
    assert!(one.spend());
    assert!(!one.spend());
}

#[test]
fn inverse_quad_rejoins_split_halves() {
    let (left, right) = split_quad(&quad(), 0.25);
    let (back, t) = inverse_quad(&left, &right).expect("halves rejoin");
    close(t, 0.25, 9);
    close(back.p1.x, 10.0, 9);
    close(back.p1.y, 20.0, 9);
    assert_eq!(back.p2, quad().p2);
}

#[test]
fn inverse_split_refuses_halves_that_do_not_meet() {
    let other = CubicBez::new((1.0, 0.0), (2.0, 0.0), (3.0, 0.0), (4.0, 0.0));
    assert_eq!(inverse_cubic(&arch(), &other), None);
    let q = QuadBez::new((1.0, 1.0), (2.0, 2.0), (3.0, 1.0));
    assert_eq!(inverse_quad(&quad(), &q), None);
}

#[test]
fn bend_solves_spread_a_drag_over_the_handles() {
    let cubic = bend_cubic(0.5, Vec2::new(8.0, 0.0));
    close(cubic.d1.x, 32.0 / 3.0, 12);
    close(cubic.d2.x, 32.0 / 3.0, 12);
    close(cubic.gain, 4.0 / 3.0, 12);
    assert_eq!(bend_cubic(0.0, Vec2::new(1.0, 1.0)).gain, f64::INFINITY);
    let q = bend_quad(0.5, Vec2::new(1.0, 2.0));
    assert_eq!(q.d, Vec2::new(2.0, 4.0));
    close(q.gain, 4.0 / 3.0, 12);
    assert_eq!(bend_quad(1.0, Vec2::new(1.0, 1.0)).gain, f64::INFINITY);
}

#[test]
fn auto_tangent_picks_the_neighbour_chord() {
    let at = Point::new(5.0, 5.0);
    assert_eq!(
        auto_tangent(Some(Point::ZERO), at, Some(Point::new(10.0, 0.0))),
        Some(Vec2::new(10.0, 0.0))
    );
    assert_eq!(
        auto_tangent(Some(Point::ZERO), Point::new(5.0, 0.0), Some(Point::ZERO)),
        Some(Vec2::new(0.0, 5.0))
    );
    assert_eq!(
        auto_tangent(None, at, Some(Point::new(6.0, 5.0))),
        Some(Vec2::new(1.0, 0.0))
    );
    assert_eq!(auto_tangent(Some(at), at, None), None);
    assert_eq!(auto_tangent(None, at, None), None);
}

#[test]
fn snap_angle_rounds_to_45_degree_steps() {
    let from = Point::ZERO;
    let flat = snap_angle(from, Point::new(10.0, 1.0));
    close(flat.x, 101f64.sqrt(), 12);
    assert_eq!(flat.y, 0.0);
    assert_eq!(
        snap_angle(from, Point::new(0.0, -5.0)),
        Point::new(0.0, -5.0)
    );
    let diagonal = snap_angle(from, Point::new(1.0, 1.1));
    close(diagonal.x, diagonal.y, 12);
    assert_eq!(snap_angle(from, from), from);
}

#[test]
fn allowance_scales_with_the_largest_value() {
    assert_eq!(allowance([0.5]), 64.0 * 1e-9);
    assert_eq!(allowance([-1000.0, 3.0]), 1000.0 * 1e-9 * 64.0);
}
