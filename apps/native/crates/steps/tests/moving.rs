mod support;

use kurbo::{Affine, Point, Vec2};
use mappd_geom::frame::Frame;
use mappd_geom::shape::{Body, Fill, Paint, Shape};
use mappd_steps::guide::{Axis, Guide};
use mappd_steps::moving::{Carry, drag_started, move_step, nudge, shift_fits};
use support::{Keys, free, keyed, sample, snapping};

fn canvas() -> Frame {
    Frame::new(0.0, 0.0, 1000.0, 800.0)
}

fn square(x: f64, y: f64, size: f64) -> Shape {
    Shape::Rect {
        body: Body {
            frame: Frame::new(x, y, size, size),
            rotation: None,
        },
        paint: Paint {
            fill: Fill::Filled,
            stroke: None,
        },
    }
}

#[test]
fn starts_a_drag_after_three_screen_pixels() {
    assert!(!drag_started(Point::ZERO, Point::new(2.0, 2.0), 1.0));
    assert!(drag_started(Point::ZERO, Point::new(2.0, 2.0), 2.0));
    assert!(drag_started(Point::ZERO, Point::new(3.0, 0.0), 1.0));
}

#[test]
fn snaps_a_moved_edge_and_rounds_the_other_axis() {
    let context = snapping(canvas(), &[200.0], &[]);
    let bounds = Some(Frame::new(100.0, 100.0, 50.0, 50.0));
    let step = move_step(Point::ZERO, bounds, &context, &sample(47.5, 10.4));
    assert_eq!(step.shift, Vec2::new(50.0, 10.0));
    assert_eq!(
        step.guides,
        vec![Guide {
            axis: Axis::X,
            at: 200.0,
            from: 110.0,
            to: 160.0
        }]
    );
    assert_eq!(step.carry, Carry::Move);
    assert_eq!(step.matrix(), Affine::translate((50.0, 10.0)));
}

#[test]
fn shift_locks_the_move_to_the_longer_axis() {
    let context = snapping(canvas(), &[200.0], &[]);
    let bounds = Some(Frame::new(100.0, 100.0, 50.0, 50.0));
    let keys = Keys {
        shift: true,
        ..Keys::default()
    };
    let step = move_step(Point::ZERO, bounds, &context, &keyed(47.5, 10.4, keys));
    assert_eq!(step.shift, Vec2::new(50.0, 0.0));
    let step = move_step(Point::ZERO, bounds, &context, &keyed(4.0, -30.2, keys));
    assert_eq!(step.shift, Vec2::new(0.0, -30.0));
}

#[test]
fn mods_turn_snapping_off_for_the_sample() {
    let context = snapping(canvas(), &[200.0], &[]);
    let bounds = Some(Frame::new(100.0, 100.0, 50.0, 50.0));
    let keys = Keys {
        mods: true,
        ..Keys::default()
    };
    let step = move_step(Point::ZERO, bounds, &context, &keyed(47.5, 10.4, keys));
    assert_eq!(step.shift, Vec2::new(48.0, 10.0));
    assert!(step.guides.is_empty());
}

#[test]
fn alt_copies_the_selection() {
    let keys = Keys {
        alt: true,
        ..Keys::default()
    };
    let step = move_step(
        Point::ZERO,
        Some(Frame::new(0.0, 0.0, 10.0, 10.0)),
        &free(canvas()),
        &keyed(5.0, 5.0, keys),
    );
    assert_eq!(step.carry, Carry::Copy);
}

#[test]
fn the_canvas_clamp_drops_the_guide_it_breaks() {
    let context = snapping(canvas(), &[1010.0], &[]);
    let step = move_step(
        Point::ZERO,
        Some(Frame::new(940.0, 100.0, 50.0, 50.0)),
        &context,
        &sample(17.0, 0.0),
    );
    assert_eq!(step.shift, Vec2::new(10.0, 0.0));
    assert!(step.guides.is_empty());
}

#[test]
fn moves_without_bounds_keep_the_raw_delta() {
    let step = move_step(
        Point::new(1.0, 1.0),
        None,
        &free(canvas()),
        &sample(41.3, 26.6),
    );
    assert_eq!(step.shift, Vec2::new(41.3 - 1.0, 26.6 - 1.0));
}

#[test]
fn nudges_pass_through_without_bounds() {
    assert_eq!(
        nudge(None, canvas(), Vec2::new(-10.0, 1.0)),
        Vec2::new(-10.0, 1.0)
    );
    assert_eq!(
        nudge(
            Some(Frame::new(5.0, 5.0, 10.0, 10.0)),
            canvas(),
            Vec2::new(-10.0, 1.0)
        ),
        Vec2::new(-5.0, 1.0)
    );
}

#[test]
fn shifts_fit_inside_the_canvas_or_the_room_old_shapes_already_take() {
    let inside = square(900.0, 700.0, 80.0);
    let bounds = inside.shape_rect();
    assert!(shift_fits(
        bounds,
        canvas(),
        [&inside],
        Vec2::new(20.0, 20.0)
    ));
    assert!(!shift_fits(
        bounds,
        canvas(),
        [&inside],
        Vec2::new(100.0, 100.0)
    ));
    let outside = square(1500.0, 900.0, 100.0);
    let bounds = outside.shape_rect();
    assert!(shift_fits(
        bounds,
        canvas(),
        [&outside],
        Vec2::new(-10.0, 0.0)
    ));
    assert!(!shift_fits(
        bounds,
        canvas(),
        [&outside],
        Vec2::new(10.0, 0.0)
    ));
}
