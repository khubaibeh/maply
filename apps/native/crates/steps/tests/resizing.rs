mod support;

use kurbo::{Affine, Point};
use mappd_geom::frame::Frame;
use mappd_geom::rotation::{centre_of, outer_box, turn_point};
use mappd_model::engine::Handle;
use mappd_steps::guide::{Axis, Guide};
use mappd_steps::resize::{
    OwnStart, Ratio, Resize, ResizeStart, Rounding, TurnFrame, own_matrix, own_resize,
    quarter_frame, resize_box, resize_step,
};
use mappd_steps::snap::Snapped;
use support::{Keys, close, free, keyed, sample, snapping};

const BOX: Frame = Frame::new(100.0, 100.0, 200.0, 100.0);

fn plain(handle: Handle, at: Point) -> Resize<'static> {
    Resize {
        frame: BOX,
        handle,
        at,
        ratio: Ratio::Free,
        snap: None,
        rounding: Rounding::Whole,
        limits: None,
    }
}

#[test]
fn drags_a_corner_freely() {
    let out = resize_box(
        &plain(Handle::Se, Point::new(300.0, 200.0)),
        &sample(350.0, 230.0),
    );
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 250.0, 130.0));
    assert_eq!(out.matrix, Affine::new([1.25, 0.0, 0.0, 1.3, -25.0, -30.0]));
    assert!(out.guides.is_empty());
}

#[test]
fn alt_resizes_about_the_centre() {
    let keys = Keys {
        alt: true,
        ..Keys::default()
    };
    let out = resize_box(
        &plain(Handle::E, Point::new(300.0, 150.0)),
        &keyed(320.0, 150.0, keys),
    );
    assert_eq!(out.frame, Frame::new(80.0, 100.0, 240.0, 100.0));
}

#[test]
fn shift_keeps_the_ratio_with_the_larger_scale() {
    let keys = Keys {
        shift: true,
        ..Keys::default()
    };
    let out = resize_box(
        &plain(Handle::Se, Point::new(300.0, 200.0)),
        &keyed(400.0, 210.0, keys),
    );
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 300.0, 150.0));
}

#[test]
fn a_kept_ratio_side_drag_grows_about_the_cross_centre() {
    let resize = Resize {
        ratio: Ratio::Keep,
        ..plain(Handle::E, Point::new(300.0, 150.0))
    };
    let out = resize_box(&resize, &sample(400.0, 150.0));
    assert_eq!(out.frame, Frame::new(100.0, 75.0, 300.0, 150.0));
}

#[test]
fn drags_past_the_far_edge_flip_the_box() {
    let out = resize_box(
        &plain(Handle::Se, Point::new(300.0, 200.0)),
        &sample(50.0, 50.0),
    );
    assert_eq!(out.frame, Frame::new(50.0, 50.0, 50.0, 50.0));
    assert_eq!(out.matrix.as_coeffs()[..4], [-0.25, 0.0, 0.0, -0.5]);
}

#[test]
fn whole_rounding_keeps_one_pixel() {
    let out = resize_box(
        &plain(Handle::Se, Point::new(300.0, 200.0)),
        &sample(100.2, 200.0),
    );
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 1.0, 100.0));
}

#[test]
fn exact_rounding_gives_up_on_a_flat_box() {
    let resize = Resize {
        rounding: Rounding::Exact,
        ..plain(Handle::Se, Point::new(300.0, 200.0))
    };
    let out = resize_box(&resize, &sample(100.0, 250.0));
    assert_eq!((out.matrix, out.frame), (Affine::IDENTITY, BOX));
}

fn snap_352(axis: Axis, value: f64) -> Option<Snapped> {
    (axis == Axis::X && (value - 352.0).abs() <= 6.0).then_some(Snapped {
        delta: 352.0 - value,
        at: 352.0,
    })
}

#[test]
fn snapped_edges_leave_a_guide_along_the_start_box() {
    let resize = Resize {
        snap: Some(&snap_352),
        ..plain(Handle::Se, Point::new(300.0, 200.0))
    };
    let out = resize_box(&resize, &sample(350.0, 230.0));
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 252.0, 130.0));
    assert_eq!(
        out.guides,
        vec![Guide {
            axis: Axis::X,
            at: 352.0,
            from: 100.0,
            to: 200.0
        }]
    );
}

#[test]
fn a_kept_ratio_drops_the_guide_of_the_losing_axis() {
    let resize = Resize {
        snap: Some(&snap_352),
        ..plain(Handle::Se, Point::new(300.0, 200.0))
    };
    let keys = Keys {
        shift: true,
        ..Keys::default()
    };
    let out = resize_box(&resize, &keyed(350.0, 260.0, keys));
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 320.0, 160.0));
    assert!(out.guides.is_empty());
}

#[test]
fn limits_scale_the_box_back_inside() {
    let resize = Resize {
        limits: Some(Frame::new(0.0, 0.0, 1000.0, 800.0)),
        ..plain(Handle::Se, Point::new(300.0, 200.0))
    };
    let out = resize_box(&resize, &sample(1300.0, 200.0));
    assert_eq!(out.frame, Frame::new(100.0, 100.0, 900.0, 100.0));
}

#[test]
fn resize_steps_snap_to_the_canvas_unless_mods_are_held() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let start = ResizeStart::new(
        Point::new(300.0, 200.0),
        Handle::Se,
        Some(BOX),
        None,
        Ratio::Free,
    );
    assert!(start.snaps());
    let context = snapping(canvas, &[], &[]);
    let step = resize_step(&start, &context, &sample(497.0, 200.0)).expect("bounds");
    assert_eq!(step.matrix.as_coeffs()[0], 2.0);
    assert_eq!(
        step.guides,
        vec![Guide {
            axis: Axis::X,
            at: 500.0,
            from: 100.0,
            to: 200.0
        }]
    );
    let keys = Keys {
        mods: true,
        ..Keys::default()
    };
    let step = resize_step(&start, &context, &keyed(497.0, 200.0, keys)).expect("bounds");
    assert_eq!(step.matrix.as_coeffs()[0], 1.985);
    assert!(step.guides.is_empty());
    let empty = ResizeStart::new(Point::ZERO, Handle::Se, None, None, Ratio::Free);
    assert_eq!(resize_step(&empty, &free(canvas), &sample(1.0, 1.0)), None);
}

#[test]
fn quarter_turned_boxes_resize_by_the_turned_handle() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let turned = TurnFrame {
        frame: Frame::new(0.0, 0.0, 100.0, 50.0),
        angle: 90.0,
    };
    let own = OwnStart::new(turned, outer_box(turned.frame, 90.0), canvas);
    let start = ResizeStart::new(
        Point::ZERO,
        Handle::E,
        Some(outer_box(turned.frame, 90.0)),
        Some(own),
        Ratio::Free,
    );
    assert_eq!(start.handle, Handle::S);
    assert!(start.snaps());
    let step = resize_step(&start, &free(canvas), &sample(0.0, 0.0)).expect("bounds");
    assert_eq!(step.own, Some(turned));
}

#[test]
fn quarter_frames_swap_the_scales_when_turned_a_quarter() {
    let own = OwnStart {
        frame: Frame::new(0.0, 0.0, 100.0, 50.0),
        angle: 90.0,
        limits: Frame::new(0.0, 0.0, 1e4, 1e4),
    };
    let out = quarter_frame(&own, Affine::new([2.0, 0.0, 0.0, 1.0, 0.0, 0.0]));
    assert_eq!(
        out,
        TurnFrame {
            frame: Frame::new(50.0, -25.0, 100.0, 100.0),
            angle: 90.0
        }
    );
    let flat = OwnStart {
        angle: 180.0,
        ..own
    };
    let out = quarter_frame(&flat, Affine::new([2.0, 0.0, 0.0, 1.0, 0.0, 0.0]));
    assert_eq!(out.frame, Frame::new(0.0, 0.0, 200.0, 50.0));
}

#[test]
fn own_matrices_stretch_along_the_shape_axes() {
    let own = OwnStart {
        frame: Frame::new(0.0, 0.0, 100.0, 50.0),
        angle: 0.0,
        limits: Frame::new(0.0, 0.0, 1e4, 1e4),
    };
    let to = TurnFrame {
        frame: Frame::new(0.0, 0.0, 200.0, 50.0),
        angle: 0.0,
    };
    assert_eq!(
        own_matrix(&own, &to),
        Affine::new([2.0, 0.0, 0.0, 1.0, 0.0, 0.0])
    );
    let turned = OwnStart { angle: 30.0, ..own };
    let moved = TurnFrame {
        frame: Frame::new(7.0, -3.0, 100.0, 50.0),
        angle: 30.0,
    };
    let [a, b, c, d, e, f] = own_matrix(&turned, &moved).as_coeffs();
    for (got, want) in [(a, 1.0), (b, 0.0), (c, 0.0), (d, 1.0), (e, 7.0), (f, -3.0)] {
        close(got, want, 12);
    }
}

#[test]
fn own_resizes_follow_the_turned_handle() {
    let own = OwnStart {
        frame: BOX,
        angle: 30.0,
        limits: Frame::new(0.0, 0.0, 1e4, 1e4),
    };
    let centre = centre_of(BOX);
    let at = turn_point(30.0, centre, Point::new(300.0, 150.0));
    let to = turn_point(30.0, centre, Point::new(350.0, 150.0));
    let out = own_resize(&own, Handle::E, at, &sample(to.x, to.y), Ratio::Free);
    let mid = turn_point(30.0, centre, Point::new(225.0, 150.0));
    assert_eq!(
        (out.frame.width, out.frame.height, out.angle),
        (250.0, 100.0, 30.0)
    );
    close(out.frame.x, mid.x - 125.0, 9);
    close(out.frame.y, mid.y - 50.0, 9);
}

#[test]
fn own_resizes_stop_at_the_canvas() {
    let canvas = Frame::new(0.0, 0.0, 400.0, 400.0);
    let turned = TurnFrame {
        frame: BOX,
        angle: 30.0,
    };
    let own = OwnStart::new(turned, outer_box(BOX, 30.0), canvas);
    let centre = centre_of(BOX);
    let at = turn_point(30.0, centre, Point::new(300.0, 150.0));
    let start = ResizeStart::new(
        at,
        Handle::E,
        Some(outer_box(BOX, 30.0)),
        Some(own),
        Ratio::Free,
    );
    assert!(!start.snaps());
    let step = resize_step(&start, &free(canvas), &sample(5000.0, 3000.0)).expect("own");
    let out = step.own.expect("own frame");
    assert!(out.frame.width > BOX.width);
    assert!(canvas.holds(outer_box(out.frame, 30.0)));
    assert!(step.guides.is_empty());
    assert_eq!(step.matrix, own_matrix(&own, &out));
}
