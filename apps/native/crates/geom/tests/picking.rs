mod support;

use kurbo::{BezPath, Point};
use mappd_geom::frame::Frame;
use mappd_geom::hit::{Marquee, PICK_BUDGET, PathPick, hit_shape, marquee_hit, pick_path};
use mappd_geom::path::Ends;
use mappd_geom::shape::{Body, Fill, Paint, Shape};
use support::{filled, rect_shape, stroked};

fn square_outline() -> BezPath {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.line_to((10.0, 0.0));
    path.line_to((10.0, 10.0));
    path.line_to((0.0, 10.0));
    path
}

fn bulge() -> BezPath {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.curve_to((0.0, 40.0), (40.0, 40.0), (40.0, 0.0));
    path.close_path();
    path
}

#[test]
fn filled_rect_hits_inside_and_within_tolerance() {
    let r = rect_shape(Frame::new(0.0, 0.0, 10.0, 10.0), None);
    assert!(hit_shape(&r, Point::new(5.0, 5.0), 0.0));
    assert!(!hit_shape(&r, Point::new(11.0, 5.0), 0.5));
    assert!(hit_shape(&r, Point::new(11.0, 5.0), 1.0));
}

#[test]
fn unfilled_rect_hits_only_its_ring() {
    let r = Shape::Rect {
        body: Body {
            frame: Frame::new(0.0, 0.0, 10.0, 10.0),
            rotation: None,
        },
        paint: stroked(2.0),
    };
    assert!(!hit_shape(&r, Point::new(5.0, 5.0), 0.0));
    assert!(hit_shape(&r, Point::new(0.5, 5.0), 0.0));
}

#[test]
fn turned_rect_hits_in_local_space() {
    let r = rect_shape(Frame::new(0.0, 0.0, 20.0, 10.0), Some(90.0));
    assert!(hit_shape(&r, Point::new(10.0, -4.0), 0.0));
    assert!(!hit_shape(&r, Point::new(1.0, 5.0), 0.0));
}

#[test]
fn unfilled_circle_hits_only_its_ring() {
    let c = Shape::Circle {
        centre: Point::ZERO,
        r: 10.0,
        paint: stroked(2.0),
    };
    assert!(!hit_shape(&c, Point::ZERO, 0.0));
    assert!(hit_shape(&c, Point::new(10.0, 0.0), 0.0));
    assert!(!hit_shape(&c, Point::new(12.0, 0.0), 0.0));
    let solid = Shape::Circle {
        centre: Point::ZERO,
        r: 10.0,
        paint: filled(),
    };
    assert!(hit_shape(&solid, Point::ZERO, 0.0));
}

#[test]
fn text_and_image_hit_their_box_with_tolerance() {
    let body = Body {
        frame: Frame::new(0.0, 0.0, 10.0, 10.0),
        rotation: None,
    };
    let words = Shape::Text {
        body,
        font_size: 12.0,
    };
    assert!(hit_shape(&words, Point::new(11.0, 5.0), 1.0));
    assert!(!hit_shape(&words, Point::new(11.0, 5.0), 0.5));
    assert!(hit_shape(&Shape::Image { body }, Point::new(5.0, 5.0), 0.0));
}

#[test]
fn filled_path_hits_by_even_odd_crossings() {
    let fill = Paint {
        fill: Fill::Filled,
        stroke: None,
    };
    let shape = Shape::Path {
        origin: Point::new(100.0, 0.0),
        path: square_outline(),
        ends: Ends::AsWritten,
        paint: fill,
    };
    assert!(hit_shape(&shape, Point::new(105.0, 5.0), 0.0));
    assert!(!hit_shape(&shape, Point::new(115.0, 5.0), 0.0));
    assert!(hit_shape(&shape, Point::new(100.5, 5.0), 1.0));
}

#[test]
fn closed_ends_add_the_closing_stroke() {
    let line = Paint {
        fill: Fill::Empty,
        stroke: Some(1.0),
    };
    let near_closing = Point::new(0.0, 5.0);
    assert_eq!(
        pick_path(
            square_outline().iter(),
            Ends::AsWritten,
            line,
            near_closing,
            0.5,
            PICK_BUDGET
        ),
        PathPick::Miss
    );
    assert_eq!(
        pick_path(
            square_outline().iter(),
            Ends::Closed,
            line,
            near_closing,
            0.5,
            PICK_BUDGET
        ),
        PathPick::Hit
    );
}

#[test]
fn path_pick_reports_an_exhausted_budget() {
    let fill = Paint {
        fill: Fill::Filled,
        stroke: None,
    };
    let inside = Point::new(20.0, 15.0);
    assert_eq!(
        pick_path(bulge().iter(), Ends::AsWritten, fill, inside, 0.5, 0),
        PathPick::Unresolved
    );
    assert_eq!(
        pick_path(
            bulge().iter(),
            Ends::AsWritten,
            fill,
            inside,
            0.5,
            PICK_BUDGET
        ),
        PathPick::Hit
    );
    assert_eq!(
        pick_path(
            bulge().iter(),
            Ends::AsWritten,
            fill,
            Point::new(20.0, 40.0),
            0.5,
            PICK_BUDGET
        ),
        PathPick::Miss
    );
}

#[test]
fn path_without_paint_never_hits() {
    let none = Paint {
        fill: Fill::Empty,
        stroke: None,
    };
    assert_eq!(
        pick_path(
            bulge().iter(),
            Ends::AsWritten,
            none,
            Point::new(20.0, 15.0),
            5.0,
            PICK_BUDGET
        ),
        PathPick::Miss
    );
    let zero = Paint {
        fill: Fill::Empty,
        stroke: Some(0.0),
    };
    assert_eq!(
        pick_path(
            bulge().iter(),
            Ends::AsWritten,
            zero,
            Point::ZERO,
            5.0,
            PICK_BUDGET
        ),
        PathPick::Miss
    );
}

#[test]
fn stroked_quad_hits_on_the_curve() {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.quad_to((10.0, 20.0), (20.0, 0.0));
    let line = Paint {
        fill: Fill::Empty,
        stroke: Some(1.0),
    };
    assert_eq!(
        pick_path(
            path.iter(),
            Ends::AsWritten,
            line,
            Point::new(10.0, 10.0),
            0.5,
            PICK_BUDGET
        ),
        PathPick::Hit
    );
    assert_eq!(
        pick_path(
            path.iter(),
            Ends::AsWritten,
            line,
            Point::new(10.0, 3.0),
            0.5,
            PICK_BUDGET
        ),
        PathPick::Miss
    );
}

#[test]
fn marquee_inside_needs_full_containment() {
    let r = rect_shape(Frame::new(0.0, 0.0, 10.0, 10.0), None);
    assert!(marquee_hit(
        &r,
        Frame::new(-1.0, -1.0, 12.0, 12.0),
        Marquee::Inside
    ));
    assert!(!marquee_hit(
        &r,
        Frame::new(1.0, -1.0, 12.0, 12.0),
        Marquee::Inside
    ));
}

#[test]
fn marquee_touch_tests_turned_boxes_by_polygon() {
    let upright = rect_shape(Frame::new(0.0, 0.0, 10.0, 10.0), None);
    assert!(marquee_hit(
        &upright,
        Frame::new(50.0, 50.0, 1.0, 1.0),
        Marquee::Touch
    ));
    let diamond = rect_shape(Frame::new(0.0, 0.0, 10.0, 10.0), Some(45.0));
    assert!(!marquee_hit(
        &diamond,
        Frame::new(11.0, 0.0, 5.0, 1.0),
        Marquee::Touch
    ));
    assert!(marquee_hit(
        &diamond,
        Frame::new(4.0, 4.0, 1.0, 1.0),
        Marquee::Touch
    ));
}
