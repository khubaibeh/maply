mod support;

use kurbo::{Point, Rect, Size, Vec2};
use mappd_geom::fit::{
    Change, ConfineMode, confine, fit_change, fit_group, fit_inside, slanted, tidy, turn_shift,
};
use mappd_geom::frame::{
    Aspect, Frame, clamp_edges, clamp_shift, fit_scale, frame_around, limits_for, reach,
    scale_into, union_of,
};
use mappd_geom::shape::{Body, Shape};
use support::{close, filled, rect_shape};

const LIMITS: Frame = Frame::new(0.0, 0.0, 100.0, 100.0);

fn rect(x: f64, y: f64, width: f64, height: f64) -> Shape {
    rect_shape(Frame::new(x, y, width, height), None)
}

fn frame_of(shape: &Shape) -> Frame {
    shape.body().expect("boxed shape").frame
}

#[test]
fn frame_union_and_holds_with_slack() {
    let a = Frame::new(0.0, 0.0, 10.0, 10.0);
    assert_eq!(
        a.union(Frame::new(5.0, 5.0, 10.0, 10.0)),
        Frame::new(0.0, 0.0, 15.0, 15.0)
    );
    assert_eq!(union_of([]), None);
    assert_eq!(
        limits_for(a, Frame::new(-5.0, 0.0, 1.0, 1.0)),
        Frame::new(-5.0, 0.0, 15.0, 10.0)
    );
    assert!(a.holds(Frame::new(-5e-7, 0.0, 10.0, 10.0)));
    assert!(!a.holds(Frame::new(-2e-6, 0.0, 10.0, 10.0)));
    assert!(!a.contains_edges(Rect::new(-5e-7, 0.0, 10.0, 10.0)));
    assert!(a.meets_edges(Rect::new(10.0, 0.0, 20.0, 10.0)));
    assert!(!a.meets_edges(Rect::new(10.1, 0.0, 20.0, 10.0)));
    assert_eq!(
        Frame::from_corners(Point::new(10.0, 5.0), Point::new(2.0, 8.0)),
        Frame::new(2.0, 5.0, 8.0, 3.0)
    );
}

#[test]
fn clamp_shift_keeps_a_box_inside() {
    assert_eq!(
        clamp_shift(Frame::new(90.0, 0.0, 20.0, 10.0), LIMITS, Vec2::ZERO),
        Vec2::new(-10.0, 0.0)
    );
    assert_eq!(
        clamp_shift(
            Frame::new(10.0, 10.0, 10.0, 10.0),
            LIMITS,
            Vec2::new(500.0, -50.0)
        ),
        Vec2::new(80.0, -10.0)
    );
    assert_eq!(
        clamp_shift(Frame::new(10.0, 0.0, 200.0, 10.0), LIMITS, Vec2::ZERO),
        Vec2::new(-10.0, 0.0)
    );
}

#[test]
fn reach_and_scale_into_cap_a_resize() {
    close(reach(0.0, 150.0, 0.0, 0.0, 100.0), 2.0 / 3.0, 15);
    assert_eq!(reach(0.0, 50.0, 0.0, 0.0, 100.0), 1.0);
    let edges = Rect::new(0.0, 0.0, 200.0, 50.0);
    assert_eq!(
        scale_into(edges, LIMITS, Point::ZERO, Aspect::Free),
        Rect::new(0.0, 0.0, 100.0, 50.0)
    );
    assert_eq!(
        scale_into(edges, LIMITS, Point::ZERO, Aspect::Uniform),
        Rect::new(0.0, 0.0, 100.0, 25.0)
    );
    let inside = Rect::new(1.0, 1.0, 2.0, 2.0);
    assert_eq!(
        scale_into(inside, LIMITS, Point::ZERO, Aspect::Uniform),
        inside
    );
    assert_eq!(
        clamp_edges(Rect::new(-10.0, 5.0, 120.0, 50.0), LIMITS),
        Rect::new(0.0, 5.0, 100.0, 50.0)
    );
}

#[test]
fn fit_scale_never_grows() {
    assert_eq!(
        fit_scale(Size::new(200.0, 50.0), Size::new(100.0, 100.0)),
        0.5
    );
    assert_eq!(fit_scale(Size::new(0.0, 0.0), Size::new(100.0, 100.0)), 1.0);
    assert_eq!(
        fit_scale(Size::new(50.0, 50.0), Size::new(100.0, 100.0)),
        1.0
    );
}

#[test]
fn frame_around_grows_to_whole_held_edges() {
    let frame = Frame::new(0.0, 0.0, 0.5, 10.0);
    assert_eq!(
        frame_around(frame, Some(Frame::new(-1.5, 2.0, 3.2, 1.0)), 1.0),
        Frame::new(-2.0, 0.0, 4.0, 10.0)
    );
    assert_eq!(
        frame_around(frame, None, 1.0),
        Frame::new(0.0, 0.0, 1.0, 10.0)
    );
}

#[test]
fn slanted_means_off_a_quarter_turn() {
    assert!(slanted(&rect_shape(
        Frame::new(0.0, 0.0, 1.0, 1.0),
        Some(30.0)
    )));
    assert!(!slanted(&rect_shape(
        Frame::new(0.0, 0.0, 1.0, 1.0),
        Some(90.0)
    )));
    assert!(!slanted(&rect(0.0, 0.0, 1.0, 1.0)));
    assert!(!slanted(&Shape::Circle {
        centre: Point::ZERO,
        r: 1.0,
        paint: filled()
    }));
}

#[test]
fn tidy_snaps_near_whole_values() {
    assert_eq!(
        frame_of(&tidy(&rect(1.00000001, 2.5, 3.0, 4.0))),
        Frame::new(1.0, 2.5, 3.0, 4.0)
    );
    let c = Shape::Circle {
        centre: Point::new(0.5, 2.00000004),
        r: 4.99999999,
        paint: filled(),
    };
    assert_eq!(
        tidy(&c),
        Shape::Circle {
            centre: Point::new(0.5, 2.0),
            r: 5.0,
            paint: filled()
        }
    );
}

#[test]
fn fit_inside_shrinks_then_shifts() {
    assert_eq!(fit_inside(&rect(0.0, 0.0, 10.0, 10.0), LIMITS), None);
    assert_eq!(
        fit_inside(&rect(95.0, 0.0, 10.0, 10.0), LIMITS),
        Some(rect(90.0, 0.0, 10.0, 10.0))
    );
    assert_eq!(
        fit_inside(&rect(0.0, 0.0, 200.0, 50.0), LIMITS),
        Some(rect(0.0, 0.0, 100.0, 25.0))
    );
    let words = Shape::Text {
        body: Body {
            frame: Frame::new(0.0, 0.0, 200.0, 100.0),
            rotation: None,
        },
        font_size: 20.0,
    };
    let fitted = Shape::Text {
        body: Body {
            frame: Frame::new(0.0, 0.0, 100.0, 50.0),
            rotation: None,
        },
        font_size: 10.0,
    };
    assert_eq!(fit_inside(&words, LIMITS), Some(fitted));
}

#[test]
fn fit_change_caps_a_resize_and_a_move() {
    let before = rect(0.0, 0.0, 50.0, 50.0);
    assert_eq!(
        fit_change(&before, &rect(0.0, 0.0, 60.0, 50.0), LIMITS),
        None
    );
    assert_eq!(
        fit_change(&before, &rect(0.0, 0.0, 150.0, 50.0), LIMITS),
        Some(rect(0.0, 0.0, 100.0, 50.0))
    );
    let small = rect(0.0, 0.0, 10.0, 10.0);
    assert_eq!(
        fit_change(&small, &rect(95.0, 0.0, 10.0, 10.0), LIMITS),
        Some(rect(90.0, 0.0, 10.0, 10.0))
    );
}

#[test]
fn turn_shift_without_shapes_is_zero() {
    assert_eq!(turn_shift([], [], LIMITS), Some(Vec2::ZERO));
}

#[test]
fn fit_group_scales_the_union_then_shifts() {
    let group = [rect(0.0, 0.0, 10.0, 10.0), rect(190.0, 0.0, 10.0, 10.0)];
    let fitted = fit_group(&group, LIMITS).expect("changed");
    assert_eq!(
        fitted,
        vec![rect(0.0, 0.0, 5.0, 5.0), rect(95.0, 0.0, 5.0, 5.0)]
    );
    assert_eq!(fit_group(&[rect(1.0, 1.0, 1.0, 1.0)], LIMITS), None);
    assert_eq!(
        fit_group(&[rect(95.0, 0.0, 10.0, 10.0)], LIMITS),
        Some(vec![rect(90.0, 0.0, 10.0, 10.0)])
    );
    assert_eq!(fit_group(&[], LIMITS), None);
}

#[test]
fn confine_edit_pulls_added_and_moved_shapes_inside() {
    let small = rect(0.0, 0.0, 10.0, 10.0);
    let out = rect(95.0, 0.0, 10.0, 10.0);
    let changes = [
        Change::Add(&out),
        Change::Update {
            before: &small,
            after: &small,
        },
        Change::Remove,
        Change::Update {
            before: &small,
            after: &out,
        },
    ];
    let fixed = confine(&changes, LIMITS, ConfineMode::Edit);
    assert_eq!(
        fixed,
        vec![
            (0, rect(90.0, 0.0, 10.0, 10.0)),
            (3, rect(90.0, 0.0, 10.0, 10.0))
        ]
    );
}

#[test]
fn confine_turn_shifts_all_updates_together() {
    let before = rect(0.0, 0.0, 100.0, 20.0);
    let after = before.turned(90.0, Point::new(0.0, 10.0));
    let fixed = confine(
        &[Change::Update {
            before: &before,
            after: &after,
        }],
        LIMITS,
        ConfineMode::Turn,
    );
    let expected = rect_shape(Frame::new(-40.0, 40.0, 100.0, 20.0), Some(90.0));
    assert_eq!(fixed, vec![(0, expected)]);
    let calm = before.turned(180.0, Point::new(50.0, 10.0));
    assert_eq!(
        confine(
            &[Change::Update {
                before: &before,
                after: &calm
            }],
            LIMITS,
            ConfineMode::Turn
        ),
        vec![]
    );
}
