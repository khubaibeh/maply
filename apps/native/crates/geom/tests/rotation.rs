mod support;

use kurbo::{Affine, BezPath, PathEl, Point, Vec2};
use mappd_geom::fit::turn_shift;
use mappd_geom::frame::Frame;
use mappd_geom::path::Ends;
use mappd_geom::rotation::{normalize_angle, turn_about};
use mappd_geom::shape::{Shape, Skew};
use support::{close, rect_shape, stroked};

fn rect(rotation: Option<f64>) -> Shape {
    rect_shape(Frame::new(100.0, 100.0, 100.0, 40.0), rotation)
}

fn scale(sx: f64, sy: f64) -> Affine {
    Affine::new([sx, 0.0, 0.0, sy, 0.0, 0.0])
}

fn point_at(shape: &Shape, index: usize) -> Point {
    let Shape::Path { path, .. } = shape else {
        panic!("not a path")
    };
    match path.elements()[index] {
        PathEl::MoveTo(p) | PathEl::LineTo(p) | PathEl::QuadTo(_, p) | PathEl::CurveTo(_, _, p) => {
            p
        }
        PathEl::ClosePath => panic!("no point"),
    }
}

#[test]
fn angles_stay_in_range_round_and_snap_near_quarters() {
    assert_eq!(normalize_angle(370.0), 10.0);
    assert_eq!(normalize_angle(-180.0), 180.0);
    assert_eq!(normalize_angle(540.0), 180.0);
    assert_eq!(normalize_angle(-190.0), 170.0);
    assert_eq!(normalize_angle(-0.0), 0.0);
    let tiny = normalize_angle(-0.001);
    assert!(tiny == 0.0 && tiny.is_sign_positive());
    assert_eq!(normalize_angle(89.996), 90.0);
    assert_eq!(normalize_angle(12.3456), 12.35);
    assert_eq!(normalize_angle(f64::NAN), 0.0);
}

#[test]
fn composes_a_turn_a_scale_and_a_move_through_one_matrix() {
    let [a, b, c, d, ..] = turn_about(30.0, Point::ZERO).as_coeffs();
    let scaled = Affine::new([a * 2.0, b * 2.0, c * 2.0, d * 2.0, 7.0, 9.0]);
    let Shape::Rect { body, .. } = rect(Some(15.0)).transformed(scaled).unwrap() else {
        panic!("not a rect")
    };
    assert_eq!(body.rotation, Some(45.0));
    close(body.frame.width, 200.0, 9);
    close(body.frame.height, 80.0, 9);
    let [sa, sb, sc, sd, se, sf] = scaled.as_coeffs();
    let centre = Point::new(sa * 150.0 + sc * 120.0 + se, sb * 150.0 + sd * 120.0 + sf);
    close(body.frame.x + body.frame.width / 2.0, centre.x, 9);
    close(body.frame.y + body.frame.height / 2.0, centre.y, 9);
}

#[test]
fn refuses_a_skew_of_a_turned_shape_and_allows_it_for_a_path() {
    assert!(rect(Some(30.0)).skews(scale(2.0, 1.0)));
    assert!(!rect(Some(90.0)).skews(scale(2.0, 1.0)));
    assert!(!rect(None).skews(scale(2.0, 1.0)));
    assert_eq!(rect(Some(30.0)).transformed(scale(2.0, 1.0)), Err(Skew));
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.line_to((10.0, 0.0));
    let shape = Shape::Path {
        origin: Point::ZERO,
        path,
        ends: Ends::AsWritten,
        paint: stroked(1.0),
    };
    let baked = shape.transformed(turn_about(90.0, Point::ZERO)).unwrap();
    let p = point_at(&baked, 1);
    assert_eq!(p, Point::new(0.0, 10.0));
    assert!(p.x.is_sign_positive());
}

#[test]
fn refuses_a_turn_that_no_shift_can_fit() {
    let canvas = Frame::new(0.0, 0.0, 400.0, 400.0);
    let wide = rect_shape(Frame::new(0.0, 0.0, 400.0, 300.0), None);
    let pivot = Point::new(200.0, 150.0);
    assert_eq!(
        turn_shift([&wide], [&wide.turned(45.0, pivot)], canvas),
        None
    );
    assert_eq!(
        turn_shift([&wide], [&wide.turned(180.0, pivot)], canvas),
        Some(Vec2::ZERO)
    );
}

#[test]
fn baked_path_turns_return_home_after_360_turns_of_1() {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.curve_to((10.0, -10.0), (30.0, -10.0), (40.0, 0.0));
    path.curve_to((50.0, 10.0), (70.0, 10.0), (80.0, 0.0));
    path.curve_to((90.0, -10.0), (110.0, -10.0), (120.0, 0.0));
    let mut shape = Shape::Path {
        origin: Point::new(13.7, -4.1),
        path,
        ends: Ends::AsWritten,
        paint: stroked(1.0),
    };
    for _ in 0..360 {
        shape = shape.turned(1.0, Point::new(73.3, 21.9));
    }
    close(shape.anchor().x, 13.7, 6);
    close(point_at(&shape, 3).x, 120.0, 6);
}
