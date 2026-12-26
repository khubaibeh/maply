use kurbo::{Point, Rect};
use mappd_stage::camera::{
    Direction, FIT_PAD, FIT_SELECTION_MAX_ZOOM, FIT_SELECTION_PAD, KEEP_VISIBLE, View,
    WHEEL_STEP_LIMIT, WheelMode, ZOOM_MAX, ZOOM_MIN, clamp_view, clamp_zoom, edge_pan, fit_rect,
    next_zoom, same_view, wheel_pixels, wheel_zoom_factor, zoom_at, zoom_label,
};

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

#[test]
fn ladder_steps_in_and_out() {
    assert_eq!(next_zoom(1.0, Direction::In), 1.5);
    assert_eq!(next_zoom(1.0, Direction::Out), 0.75);
    assert_eq!(next_zoom(1.0005, Direction::In), 1.5);
    assert_eq!(next_zoom(0.9995, Direction::Out), 0.75);
    assert_eq!(next_zoom(1.2, Direction::In), 1.5);
    assert_eq!(next_zoom(1.2, Direction::Out), 1.0);
    assert_eq!(next_zoom(ZOOM_MAX, Direction::In), ZOOM_MAX);
    assert_eq!(next_zoom(ZOOM_MIN, Direction::Out), ZOOM_MIN);
}

#[test]
fn zoom_clamps_to_limits() {
    assert_eq!(clamp_zoom(0.001), ZOOM_MIN);
    assert_eq!(clamp_zoom(1000.0), ZOOM_MAX);
    assert_eq!(clamp_zoom(3.0), 3.0);
}

#[test]
fn wheel_speeds_match_the_web() {
    assert_eq!(wheel_pixels(3.0, WheelMode::Lines), 60.0);
    assert_eq!(wheel_pixels(1.0, WheelMode::Pages(800.0)), 800.0);
    assert_eq!(wheel_pixels(7.0, WheelMode::Pixels), 7.0);
    assert!(close(wheel_zoom_factor(-10.0), (0.1f64).exp()));
    assert_eq!(wheel_zoom_factor(-1000.0), WHEEL_STEP_LIMIT);
    assert_eq!(wheel_zoom_factor(1000.0), 1.0 / WHEEL_STEP_LIMIT);
}

#[test]
fn zoom_keeps_the_anchor_still() {
    let view = View {
        x: 10.0,
        y: -20.0,
        zoom: 1.0,
    };
    let anchor = view.to_world(Point::new(300.0, 200.0));
    let next = zoom_at(view, 2.0, 300.0, 200.0);
    assert_eq!(next.zoom, 2.0);
    let after = next.to_world(Point::new(300.0, 200.0));
    assert!(close(anchor.x, after.x) && close(anchor.y, after.y));
    assert_eq!(zoom_at(view, 500.0, 0.0, 0.0).zoom, ZOOM_MAX);
}

#[test]
fn screen_and_world_round_trip() {
    let view = View {
        x: 5.0,
        y: 7.0,
        zoom: 4.0,
    };
    let world = Point::new(12.5, -3.0);
    let back = view.to_world(view.to_screen(world));
    assert!(close(world.x, back.x) && close(world.y, back.y));
    let panned = view.panned(8.0, -4.0);
    assert!(close(panned.x, 3.0) && close(panned.y, 8.0));
}

#[test]
fn clamp_keeps_part_of_the_world_visible() {
    let world = Rect::new(0.0, 0.0, 1000.0, 1000.0);
    let far = View {
        x: 5000.0,
        y: -5000.0,
        zoom: 1.0,
    };
    let held = clamp_view(far, 800.0, 600.0, world);
    assert_eq!(held.x, 1000.0 - KEEP_VISIBLE);
    assert_eq!(held.y, KEEP_VISIBLE - 600.0);
    let inside = View {
        x: 100.0,
        y: 100.0,
        zoom: 1.0,
    };
    assert_eq!(clamp_view(inside, 800.0, 600.0, world), inside);
}

#[test]
fn fit_centers_with_padding() {
    let rect = Rect::new(0.0, 0.0, 1000.0, 500.0);
    let view = fit_rect(rect, 1100.0, 1100.0, FIT_PAD, 64.0);
    assert!(close(view.zoom, 1.0));
    assert!(close(view.x, -50.0));
    assert!(close(view.y, -300.0));
    let tiny = fit_rect(
        Rect::new(0.0, 0.0, 1.0, 1.0),
        800.0,
        600.0,
        FIT_SELECTION_PAD,
        FIT_SELECTION_MAX_ZOOM,
    );
    assert_eq!(tiny.zoom, FIT_SELECTION_MAX_ZOOM);
}

#[test]
fn same_view_ignores_subpixel_moves() {
    let a = View {
        x: 0.0,
        y: 0.0,
        zoom: 2.0,
    };
    assert!(same_view(
        a,
        View {
            x: 0.2,
            y: 0.2,
            zoom: 2.0
        }
    ));
    assert!(!same_view(
        a,
        View {
            x: 0.3,
            y: 0.0,
            zoom: 2.0
        }
    ));
    assert!(!same_view(
        a,
        View {
            x: 0.0,
            y: 0.0,
            zoom: 2.01
        }
    ));
}

#[test]
fn edge_pan_speeds_up_near_the_edge() {
    assert_eq!(edge_pan(400.0, 300.0, 800.0, 600.0), (0.0, 0.0));
    assert_eq!(edge_pan(0.0, 300.0, 800.0, 600.0), (-18.0, 0.0));
    assert_eq!(edge_pan(-100.0, 300.0, 800.0, 600.0), (-36.0, 0.0));
    assert_eq!(edge_pan(400.0, 600.0, 800.0, 600.0), (0.0, 18.0));
}

#[test]
fn zoom_labels_round_like_the_web() {
    assert_eq!(zoom_label(1.0), "100%");
    assert_eq!(zoom_label(0.055), "5.5%");
    assert_eq!(zoom_label(0.02), "2%");
    assert_eq!(zoom_label(1.234), "123%");
}
