mod support;

use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_model::engine::PointSnap;
use mappd_steps::guide::{Axis, Guide, extend_guides};
use mappd_steps::snap::{SnapTargets, Snapped, frame_lines, snap_axis, snap_point};
use support::{close, snapping};

#[test]
fn snaps_an_edge_to_the_nearest_target_in_reach() {
    assert_eq!(
        snap_axis(&[10.0, 50.0, 90.0], &[], &[47.0], 6.0),
        Some(Snapped {
            delta: 3.0,
            at: 50.0
        })
    );
    assert_eq!(
        snap_axis(&[53.0], &[], &[47.0], 6.0),
        Some(Snapped {
            delta: 6.0,
            at: 53.0
        })
    );
    assert_eq!(snap_axis(&[60.0], &[], &[47.0], 6.0), None);
    assert_eq!(snap_axis(&[], &[], &[47.0], 6.0), None);
}

#[test]
fn ties_keep_the_lower_target_and_then_the_canvas_line() {
    assert_eq!(
        snap_axis(&[44.0, 50.0], &[], &[47.0], 6.0),
        Some(Snapped {
            delta: -3.0,
            at: 44.0
        })
    );
    assert_eq!(
        snap_axis(&[50.0], &[44.0], &[47.0], 6.0),
        Some(Snapped {
            delta: -3.0,
            at: 44.0
        })
    );
}

#[test]
fn picks_the_closest_of_several_edges() {
    assert_eq!(
        snap_axis(&[103.0], &[], &[0.0, 50.0, 100.0], 6.0),
        Some(Snapped {
            delta: 3.0,
            at: 103.0
        })
    );
    assert_eq!(
        snap_axis(&[52.0, 101.0], &[], &[0.0, 50.0, 100.0], 6.0),
        Some(Snapped {
            delta: 1.0,
            at: 101.0
        })
    );
}

#[test]
fn lists_the_canvas_lines_per_axis() {
    let canvas = Frame::new(10.0, 20.0, 100.0, 60.0);
    assert_eq!(frame_lines(canvas, Axis::X), [10.0, 60.0, 110.0]);
    assert_eq!(frame_lines(canvas, Axis::Y), [20.0, 50.0, 80.0]);
}

#[test]
fn context_snaps_one_edge_with_a_reach_that_shrinks_with_zoom() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let mut context = snapping(canvas, &[200.0], &[]);
    assert_eq!(context.reach(), 6.0);
    assert_eq!(
        context.snap_edge(Axis::X, 204.0),
        Some(Snapped {
            delta: -4.0,
            at: 200.0
        })
    );
    assert_eq!(
        context.snap_edge(Axis::Y, 397.0),
        Some(Snapped {
            delta: 3.0,
            at: 400.0
        })
    );
    context.zoom = 2.0;
    assert_eq!(context.snap_edge(Axis::X, 204.0), None);
}

#[test]
fn snaps_a_point_on_each_axis_alone() {
    let targets = SnapTargets {
        xs: &[100.0],
        ys: &[],
    };
    let canvas = Some(Frame::new(0.0, 0.0, 1000.0, 800.0));
    assert_eq!(
        snap_point(targets, canvas, Point::new(98.0, 403.0), 1.0),
        PointSnap {
            at: Point::new(100.0, 400.0),
            x: Some(100.0),
            y: Some(400.0)
        }
    );
    assert_eq!(
        snap_point(targets, canvas, Point::new(98.0, 403.5), 2.0),
        PointSnap {
            at: Point::new(100.0, 403.5),
            x: Some(100.0),
            y: None
        }
    );
    assert_eq!(
        snap_point(targets, None, Point::new(98.0, 403.0), 1.0),
        PointSnap {
            at: Point::new(100.0, 403.0),
            x: Some(100.0),
            y: None
        }
    );
}

fn guide(at: f64) -> Guide {
    Guide {
        axis: Axis::X,
        at,
        from: 100.0,
        to: 200.0,
    }
}

#[test]
fn guides_on_a_canvas_line_span_the_canvas() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let out = extend_guides(&[guide(500.0)], canvas, 1.0, |_| Vec::new());
    assert_eq!(
        out,
        vec![Guide {
            axis: Axis::X,
            at: 500.0,
            from: 0.0,
            to: 800.0
        }]
    );
}

#[test]
fn guides_reach_to_the_nearest_shape_on_their_line() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let found = vec![
        Some(Frame::new(250.0, 400.0, 100.0, 50.0)),
        None,
        Some(Frame::new(0.0, 0.0, 10.0, 10.0)),
        Some(Frame::new(280.0, 260.0, 40.0, 20.0)),
    ];
    let out = extend_guides(&[guide(300.0)], canvas, 1.0, |_| found.clone());
    assert_eq!(
        out,
        vec![Guide {
            axis: Axis::X,
            at: 300.0,
            from: 100.0,
            to: 280.0
        }]
    );
}

#[test]
fn guides_search_a_thin_strip_that_widens_as_zoom_drops() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let mut seen = Vec::new();
    extend_guides(&[guide(300.0)], canvas, 2.0, |strip| {
        seen.push(strip);
        Vec::new()
    });
    let [strip] = seen[..] else {
        panic!("one search")
    };
    close(strip.x, 299.99, 9);
    close(strip.width, 0.02, 9);
    assert_eq!((strip.y, strip.height), (-1900.0, 4100.0));
}

#[test]
fn guides_look_at_no_more_than_the_cap() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let mut found = vec![None; 400];
    found.push(Some(Frame::new(250.0, 400.0, 100.0, 50.0)));
    let out = extend_guides(&[guide(300.0)], canvas, 1.0, |_| found.clone());
    assert_eq!(out, vec![guide(300.0)]);
}
