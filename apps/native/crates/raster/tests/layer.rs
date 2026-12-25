use mappd_raster::{Bounds, Camera, LayerExtent, LayerWindow, Offset, layer_covers, layer_window};

const WIDTH: f64 = 1000.0;
const HEIGHT: f64 = 800.0;

fn window_at(camera: Camera, drag: Option<Offset>) -> LayerWindow {
    layer_window(
        Bounds::new(0.0, 0.0, 10_000.0, 10_000.0),
        camera,
        WIDTH,
        HEIGHT,
        1.0,
        drag,
    )
    .expect("window")
}

fn layer_of(window: LayerWindow) -> LayerExtent {
    LayerExtent {
        x: window.area.x0,
        y: window.area.y0,
        scale: window.scale,
        width: (window.area.width() * window.scale).ceil() as u32,
        height: (window.area.height() * window.scale).ceil() as u32,
    }
}

const START: Camera = Camera {
    x: 0.0,
    y: 0.0,
    zoom: 1.0,
};

#[test]
fn keeps_the_layer_while_the_view_stays_inside_it() {
    let layer = layer_of(window_at(START, None));
    let view = Camera {
        x: 300.0,
        y: 200.0,
        zoom: 1.0,
    };
    let area = window_at(view, None);
    assert_ne!(area.key(), window_at(START, None).key());
    assert!(layer_covers(layer, area, view, WIDTH, HEIGHT, None));
}

#[test]
fn asks_again_when_the_view_leaves_or_the_scale_changes() {
    let layer = layer_of(window_at(START, None));
    let far = Camera {
        x: 1200.0,
        y: 0.0,
        zoom: 1.0,
    };
    assert!(!layer_covers(
        layer,
        window_at(far, None),
        far,
        WIDTH,
        HEIGHT,
        None
    ));
    let finer = LayerExtent {
        scale: 2.0,
        ..layer
    };
    assert!(!layer_covers(
        finer,
        window_at(START, None),
        START,
        WIDTH,
        HEIGHT,
        None
    ));
}

#[test]
fn follows_the_drag_offset() {
    let layer = layer_of(window_at(START, None));
    let near = Offset { dx: 500.0, dy: 0.0 };
    assert!(layer_covers(
        layer,
        window_at(START, Some(near)),
        START,
        WIDTH,
        HEIGHT,
        Some(near)
    ));
    let away = Offset {
        dx: -1500.0,
        dy: 0.0,
    };
    assert!(!layer_covers(
        layer,
        window_at(START, Some(away)),
        START,
        WIDTH,
        HEIGHT,
        Some(away)
    ));
}

#[test]
fn checks_a_copy_drag_at_the_offset_the_layer_draws_at() {
    let layer = layer_of(window_at(START, None));
    let view = Camera {
        x: 300.0,
        y: 0.0,
        zoom: 1.0,
    };
    assert!(layer_covers(
        layer,
        window_at(view, None),
        view,
        WIDTH,
        HEIGHT,
        None
    ));
    let copy = Offset {
        dx: -900.0,
        dy: 0.0,
    };
    assert!(!layer_covers(
        layer,
        window_at(view, None),
        view,
        WIDTH,
        HEIGHT,
        Some(copy)
    ));
}

#[test]
fn halves_the_scale_until_the_layer_fits_its_side_limit() {
    let window = layer_window(
        Bounds::new(0.0, 0.0, 10_000.0, 10_000.0),
        Camera {
            x: 0.0,
            y: 0.0,
            zoom: 0.25,
        },
        WIDTH,
        HEIGHT,
        4.0,
        None,
    )
    .expect("window");
    assert!(window.area.width() * window.scale <= 4096.0);
    assert!(window.area.height() * window.scale <= 4096.0);
}
