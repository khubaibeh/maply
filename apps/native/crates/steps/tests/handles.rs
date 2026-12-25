use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_geom::rotation::turn_point;
use mappd_model::doc::ShapeKind;
use mappd_model::engine::Handle;
use mappd_steps::handles::{SelectionBox, handle_at, turn_at, turn_handle, turns_nothing};

const BOX: SelectionBox = SelectionBox {
    frame: Frame::new(100.0, 100.0, 200.0, 100.0),
    angle: None,
    locked: false,
};

fn at(x: f64, y: f64) -> Point {
    Point::new(x, y)
}

#[test]
fn finds_corner_and_side_handles() {
    let cases = [
        ((100.0, 100.0), Some(Handle::Nw)),
        ((300.0, 100.0), Some(Handle::Ne)),
        ((300.0, 200.0), Some(Handle::Se)),
        ((100.0, 200.0), Some(Handle::Sw)),
        ((200.0, 100.0), Some(Handle::N)),
        ((300.0, 150.0), Some(Handle::E)),
        ((200.0, 200.0), Some(Handle::S)),
        ((100.0, 150.0), Some(Handle::W)),
        ((106.0, 100.0), Some(Handle::Nw)),
        ((107.0, 100.0), Some(Handle::N)),
        ((200.0, 150.0), None),
        ((200.0, 93.0), None),
    ];
    for ((x, y), want) in cases {
        assert_eq!(handle_at(BOX, 1.0, at(x, y)), want, "at {x},{y}");
    }
}

#[test]
fn handle_reach_shrinks_with_zoom() {
    assert_eq!(handle_at(BOX, 1.0, at(104.0, 100.0)), Some(Handle::Nw));
    assert_eq!(handle_at(BOX, 2.0, at(104.0, 100.0)), Some(Handle::N));
}

#[test]
fn small_boxes_drop_sides_and_inner_corners() {
    let small = SelectionBox {
        frame: Frame::new(100.0, 100.0, 8.0, 8.0),
        angle: None,
        locked: false,
    };
    assert_eq!(handle_at(small, 1.0, at(101.0, 101.0)), None);
    assert_eq!(handle_at(small, 1.0, at(99.0, 99.0)), Some(Handle::Nw));
    let narrow = SelectionBox {
        frame: Frame::new(100.0, 100.0, 20.0, 20.0),
        angle: None,
        locked: false,
    };
    assert_eq!(handle_at(narrow, 1.0, at(110.0, 100.0)), None);
    assert_eq!(handle_at(narrow, 1.0, at(101.0, 101.0)), Some(Handle::Nw));
}

#[test]
fn turned_boxes_find_handles_in_their_own_frame() {
    let turned = SelectionBox {
        angle: Some(90.0),
        ..BOX
    };
    let nw = turn_point(90.0, Point::new(200.0, 150.0), at(100.0, 100.0));
    assert_eq!(handle_at(turned, 1.0, nw), Some(Handle::Nw));
}

#[test]
fn turns_handles_by_the_nearest_eighth() {
    let cases = [
        (Handle::E, 90.0, Handle::S),
        (Handle::Nw, -45.0, Handle::W),
        (Handle::N, 22.5, Handle::Ne),
        (Handle::N, -22.5, Handle::N),
        (Handle::Se, 720.0, Handle::Se),
        (Handle::Ne, 180.0, Handle::Sw),
        (Handle::W, -270.0, Handle::N),
    ];
    for (handle, degrees, want) in cases {
        assert_eq!(
            turn_handle(handle, degrees),
            want,
            "{handle:?} by {degrees}"
        );
    }
}

#[test]
fn finds_turn_zones_just_outside_the_corners() {
    let kinds = [ShapeKind::Rect];
    assert_eq!(turn_at(BOX, &kinds, 1.0, at(90.0, 90.0)), Some(Handle::Nw));
    assert_eq!(
        turn_at(BOX, &kinds, 1.0, at(310.0, 210.0)),
        Some(Handle::Se)
    );
    assert_eq!(turn_at(BOX, &kinds, 1.0, at(310.0, 215.0)), None);
    assert_eq!(turn_at(BOX, &kinds, 1.0, at(150.0, 150.0)), None);
    assert_eq!(turn_at(BOX, &kinds, 2.0, at(90.0, 90.0)), None);
}

#[test]
fn lone_circles_have_no_turn_zone() {
    assert!(turns_nothing(&[]));
    assert!(turns_nothing(&[ShapeKind::Circle]));
    assert!(!turns_nothing(&[ShapeKind::Circle, ShapeKind::Rect]));
    assert_eq!(
        turn_at(BOX, &[ShapeKind::Circle], 1.0, at(90.0, 90.0)),
        None
    );
    assert_eq!(
        turn_at(
            BOX,
            &[ShapeKind::Circle, ShapeKind::Rect],
            1.0,
            at(90.0, 90.0)
        ),
        Some(Handle::Nw)
    );
}

#[test]
fn locked_boxes_have_no_handles_or_turn_zones() {
    let locked = SelectionBox {
        locked: true,
        ..BOX
    };
    let kinds = [ShapeKind::Rect];
    assert_eq!(handle_at(BOX, 1.0, at(100.0, 100.0)), Some(Handle::Nw));
    assert_eq!(handle_at(locked, 1.0, at(100.0, 100.0)), None);
    assert_eq!(turn_at(BOX, &kinds, 1.0, at(90.0, 90.0)), Some(Handle::Nw));
    assert_eq!(turn_at(locked, &kinds, 1.0, at(90.0, 90.0)), None);
}
