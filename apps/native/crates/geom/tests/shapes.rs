mod support;

use kurbo::{Affine, BezPath, Point, Rect, Size, Vec2};
use kurbo::{CubicBez, Line, PathEl};
use mappd_geom::affine::{scaling, translation};
use mappd_geom::frame::Frame;
use mappd_geom::path::{Ends, Span, path_bounds, spans};
use mappd_geom::shape::{Body, Fill, Membership, Paint, Shape, text_overhang};
use support::{close, filled, rect_shape, stroked};

fn body(x: f64, y: f64, width: f64, height: f64, rotation: Option<f64>) -> Body {
    Body {
        frame: Frame::new(x, y, width, height),
        rotation,
    }
}

fn stroked_rect(rotation: Option<f64>) -> Shape {
    Shape::Rect {
        body: body(10.0, 10.0, 30.0, 20.0, rotation),
        paint: Paint {
            fill: Fill::Filled,
            stroke: Some(2.0),
        },
    }
}

fn circle(x: f64, y: f64, r: f64) -> Shape {
    Shape::Circle {
        centre: Point::new(x, y),
        r,
        paint: stroked(2.0),
    }
}

fn line_path(origin: Point) -> Shape {
    let mut path = BezPath::new();
    path.move_to((0.0, 0.0));
    path.line_to((10.0, 0.0));
    Shape::Path {
        origin,
        path,
        ends: Ends::AsWritten,
        paint: stroked(2.0),
    }
}

fn text(frame: Frame, font_size: f64) -> Shape {
    Shape::Text {
        body: Body {
            frame,
            rotation: None,
        },
        font_size,
    }
}

fn frame_of(shape: &Shape) -> Body {
    shape.body().expect("boxed shape")
}

#[test]
fn paint_pad_per_kind() {
    assert_eq!(stroked_rect(None).paint_pad(), 1.0);
    close(stroked_rect(Some(45.0)).paint_pad(), 2f64.sqrt(), 12);
    assert_eq!(
        rect_shape(Frame::new(0.0, 0.0, 1.0, 1.0), Some(45.0)).paint_pad(),
        0.0
    );
    assert_eq!(circle(0.0, 0.0, 5.0).paint_pad(), 1.0);
    assert_eq!(line_path(Point::ZERO).paint_pad(), 2.0);
    assert_eq!(
        text(Frame::new(0.0, 0.0, 10.0, 10.0), 20.0).paint_pad(),
        6.0
    );
    assert_eq!(text_overhang(4.0), 2.0);
    assert_eq!(
        Shape::Image {
            body: body(0.0, 0.0, 5.0, 5.0, None)
        }
        .paint_pad(),
        0.0
    );
}

#[test]
fn paint_bounds_per_kind() {
    assert_eq!(
        stroked_rect(None).paint_bounds(),
        Rect::new(9.0, 9.0, 41.0, 31.0)
    );
    assert_eq!(
        stroked_rect(None).paint_bounds_at(Point::ZERO),
        Rect::new(-1.0, -1.0, 31.0, 21.0)
    );
    assert_eq!(
        circle(0.0, 0.0, 5.0).paint_bounds(),
        Rect::new(-6.0, -6.0, 6.0, 6.0)
    );
    assert_eq!(
        line_path(Point::new(5.0, 5.0)).paint_bounds(),
        Rect::new(3.0, 3.0, 17.0, 7.0)
    );
    assert_eq!(
        text(Frame::new(0.0, 0.0, 10.0, 10.0), 10.0).paint_bounds(),
        Rect::new(-3.0, -3.0, 13.0, 13.0)
    );
    let image = Shape::Image {
        body: body(0.0, 0.0, 20.0, 10.0, Some(90.0)),
    };
    assert_eq!(image.paint_bounds(), Rect::new(5.0, -5.0, 15.0, 15.0));
}

#[test]
fn shape_rect_own_rect_and_size() {
    let turned = rect_shape(Frame::new(0.0, 0.0, 20.0, 10.0), Some(90.0));
    assert_eq!(turned.shape_rect(), Frame::new(5.0, -5.0, 10.0, 20.0));
    assert_eq!(turned.own_rect(), Frame::new(0.0, 0.0, 20.0, 10.0));
    assert_eq!(turned.size(), Size::new(10.0, 20.0));
    assert_eq!(
        circle(1.0, 2.0, 3.0).shape_rect(),
        Frame::new(-2.0, -1.0, 6.0, 6.0)
    );
    assert_eq!(
        circle(1.0, 2.0, 3.0).own_rect(),
        Frame::new(-2.0, -1.0, 6.0, 6.0)
    );
    assert_eq!(circle(1.0, 2.0, 3.0).size(), Size::new(6.0, 6.0));
    assert_eq!(
        line_path(Point::new(1.0, 1.0)).shape_rect(),
        Frame::new(1.0, 1.0, 10.0, 0.0)
    );
    assert_eq!(line_path(Point::ZERO).size(), Size::new(10.0, 0.0));
}

#[test]
fn path_bounds_fall_back_to_anchors_then_zero() {
    let mut lone = BezPath::new();
    lone.move_to((3.0, 4.0));
    assert_eq!(path_bounds(lone.iter()), Rect::new(3.0, 4.0, 3.0, 4.0));
    assert_eq!(path_bounds(BezPath::new().iter()), Rect::ZERO);
    let mut quad = BezPath::new();
    quad.move_to((0.0, 0.0));
    quad.quad_to((10.0, 20.0), (20.0, 0.0));
    assert_eq!(path_bounds(quad.iter()), Rect::new(0.0, 0.0, 20.0, 10.0));
}

#[test]
fn placed_and_translated_move_the_anchor() {
    assert_eq!(
        circle(1.0, 2.0, 3.0)
            .translated(Vec2::new(1.0, 1.0))
            .anchor(),
        Point::new(2.0, 3.0)
    );
    let turned =
        rect_shape(Frame::new(0.0, 0.0, 20.0, 10.0), Some(30.0)).placed(Point::new(5.0, 6.0));
    assert_eq!(frame_of(&turned), body(5.0, 6.0, 20.0, 10.0, Some(30.0)));
    assert_eq!(
        line_path(Point::ZERO)
            .translated(Vec2::new(-1.0, 2.0))
            .anchor(),
        Point::new(-1.0, 2.0)
    );
}

#[test]
fn turned_moves_centres_and_adds_rotation() {
    assert_eq!(
        circle(10.0, 0.0, 1.0).turned(90.0, Point::ZERO).anchor(),
        Point::new(0.0, 10.0)
    );
    let r = rect_shape(Frame::new(0.0, 0.0, 20.0, 10.0), None);
    assert_eq!(
        frame_of(&r.turned(90.0, Point::new(10.0, 5.0))),
        body(0.0, 0.0, 20.0, 10.0, Some(90.0))
    );
    assert_eq!(r.turned(0.0, Point::ZERO), r);
    let back = rect_shape(Frame::new(0.0, 0.0, 20.0, 10.0), Some(90.0))
        .turned(-90.0, Point::new(10.0, 5.0));
    assert_eq!(frame_of(&back).rotation, None);
}

#[test]
fn transformed_circles_and_flipped_boxes() {
    let scaled = circle(1.0, 1.0, 10.0)
        .transformed(scaling(2.0, 3.0, Point::ZERO))
        .unwrap();
    assert_eq!(
        scaled,
        Shape::Circle {
            centre: Point::new(2.0, 3.0),
            r: 20.0,
            paint: stroked(2.0)
        }
    );
    let Shape::Circle { r, .. } = circle(0.0, 0.0, 10.0)
        .transformed(Affine::new([1.0, 1.0, 0.0, 1.0, 0.0, 0.0]))
        .unwrap()
    else {
        panic!("not a circle")
    };
    close(r, 10.0 * ((3.0 - 5f64.sqrt()) / 2.0).sqrt(), 12);
    let Shape::Circle { r, .. } = circle(0.0, 0.0, 10.0)
        .transformed(mappd_geom::rotation::turn_about(30.0, Point::ZERO))
        .unwrap()
    else {
        panic!("not a circle")
    };
    assert_eq!(r, 10.0);
    let flipped = rect_shape(Frame::new(10.0, 0.0, 20.0, 10.0), None)
        .transformed(scaling(-1.0, 1.0, Point::ZERO))
        .unwrap();
    assert_eq!(frame_of(&flipped), body(-30.0, 0.0, 20.0, 10.0, None));
    let words = text(Frame::new(0.0, 0.0, 10.0, 10.0), 12.0)
        .transformed(translation(Vec2::new(1.0, 0.0)))
        .unwrap();
    assert_eq!(words, text(Frame::new(1.0, 0.0, 10.0, 10.0), 12.0));
}

#[test]
fn resized_member_rounds_to_whole_pixels() {
    let r = rect_shape(Frame::new(0.4, 0.6, 10.2, 9.7), None);
    assert_eq!(
        frame_of(
            &r.resized_member(Affine::IDENTITY, Membership::Alone)
                .unwrap()
        ),
        body(0.0, 1.0, 11.0, 9.0, None)
    );
    let c = Shape::Circle {
        centre: Point::new(1.4, 2.6),
        r: 0.3,
        paint: filled(),
    };
    assert_eq!(
        c.resized_member(Affine::IDENTITY, Membership::Alone)
            .unwrap(),
        Shape::Circle {
            centre: Point::new(1.0, 3.0),
            r: 1.0,
            paint: filled()
        }
    );
    let quarter = rect_shape(Frame::new(0.3, 0.3, 10.4, 4.6), Some(90.0));
    assert_eq!(
        frame_of(
            &quarter
                .resized_member(Affine::IDENTITY, Membership::Alone)
                .unwrap()
        ),
        body(0.5, 0.5, 10.0, 5.0, Some(90.0))
    );
}

#[test]
fn grouped_text_only_moves_its_centre() {
    let words = text(Frame::new(0.0, 0.0, 10.0, 10.0), 12.0);
    let moved = words
        .resized_member(scaling(2.0, 2.0, Point::ZERO), Membership::Grouped)
        .unwrap();
    assert_eq!(moved, text(Frame::new(5.0, 5.0, 10.0, 10.0), 12.0));
    let alone = words
        .resized_member(scaling(2.0, 2.0, Point::ZERO), Membership::Alone)
        .unwrap();
    assert_eq!(alone, text(Frame::new(0.0, 0.0, 20.0, 20.0), 12.0));
    let turned = words
        .resized_member(
            mappd_geom::rotation::turn_about(90.0, Point::ZERO),
            Membership::Grouped,
        )
        .unwrap();
    assert_eq!(frame_of(&turned), body(-10.0, 0.0, 10.0, 10.0, Some(90.0)));
}

#[test]
fn spans_start_a_contour_at_a_leading_curve_and_close_legacy_ends() {
    let a = Point::new(1.0, 1.0);
    let end = Point::new(4.0, 0.0);
    let els = vec![
        PathEl::CurveTo(a, Point::new(2.0, 2.0), end),
        PathEl::LineTo(Point::new(5.0, 5.0)),
    ];
    let walked: Vec<Span> = spans(els, Ends::Closed).collect();
    assert_eq!(
        walked,
        vec![
            Span::Move(a),
            Span::Cubic(CubicBez::new(a, a, Point::new(2.0, 2.0), end)),
            Span::Line(Line::new(end, Point::new(5.0, 5.0))),
            Span::Close(Line::new(Point::new(5.0, 5.0), a)),
        ]
    );
    let closed = vec![PathEl::MoveTo(a), PathEl::LineTo(end), PathEl::ClosePath];
    assert_eq!(spans(closed, Ends::Closed).count(), 3);
}
