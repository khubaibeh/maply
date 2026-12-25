mod support;

use kurbo::{Affine, Point, Vec2};
use mappd_geom::frame::Frame;
use mappd_geom::hit::hit_shape;
use mappd_geom::num::round;
use mappd_geom::rotation::{centre_of, turn_point};
use mappd_geom::shape::{Body, Fill, Paint, Shape};
use mappd_model::engine::Handle;
use mappd_steps::moving::{move_step, nudge, shift_fits};
use mappd_steps::resize::{Ratio, ResizeStart, TurnFrame, resize_step};
use mappd_steps::snap::Snapping;
use mappd_steps::turn::{TurnStart, turn_step};
use support::{free, sample};

fn rect(x: f64, y: f64, width: f64, height: f64, rotation: Option<f64>) -> Shape {
    Shape::Rect {
        body: Body {
            frame: Frame::new(x, y, width, height),
            rotation,
        },
        paint: Paint {
            fill: Fill::Filled,
            stroke: None,
        },
    }
}

#[test]
fn bounds_returns_a_corner_dragged_far_out_and_back_to_the_exact_start() {
    let context = free(Frame::new(0.0, 0.0, 1000.0, 800.0));
    let bounds = Frame::new(100.0, 100.0, 200.0, 120.0);
    let start = ResizeStart::new(
        Point::new(300.0, 220.0),
        Handle::Se,
        Some(bounds),
        None,
        Ratio::Free,
    );
    let frames: Vec<Frame> = [
        (400.0, 300.0),
        (5000.0, 4000.0),
        (-3000.0, -2000.0),
        (710.3, 333.7),
        (300.0, 220.0),
    ]
    .into_iter()
    .map(|(x, y)| {
        let step = resize_step(&start, &context, &sample(x, y)).expect("bounds");
        let edges = bounds.edges();
        let [a, _, _, d, e, f] = step.matrix.as_coeffs();
        Frame::from_corners(
            Point::new(a * edges.x0 + e, d * edges.y0 + f),
            Point::new(a * edges.x1 + e, d * edges.y1 + f),
        )
    })
    .collect();
    assert_eq!(frames[1], Frame::new(100.0, 100.0, 900.0, 700.0));
    assert!(frames.iter().all(|f| context.canvas.holds(*f)));
    let last = resize_step(&start, &context, &sample(300.0, 220.0)).expect("bounds");
    assert_eq!(last.matrix, Affine::IDENTITY);
}

#[test]
fn bounds_clamps_nudges() {
    let canvas = Frame::new(0.0, 0.0, 1000.0, 800.0);
    let shift = nudge(
        Some(Frame::new(900.0, 700.0, 80.0, 80.0)),
        canvas,
        Vec2::new(100.0, 100.0),
    );
    assert_eq!(shift, Vec2::new(20.0, 20.0));
}

#[test]
fn moves_a_large_drag_shifts_to_whole_pixels_without_snapping() {
    let bounds = Frame::new(0.1, 0.7, 500.0, 400.0);
    let context = free(Frame::new(0.0, 0.0, 4000.0, 4000.0));
    let step = move_step(Point::ZERO, Some(bounds), &context, &sample(40.3, 25.6));
    let dx = round(bounds.x + 40.3) - bounds.x;
    let dy = round(bounds.y + 25.6) - bounds.y;
    assert_eq!(step.shift, Vec2::new(dx, dy));
    assert!(step.guides.is_empty());
    let members = [rect(0.1, 0.7, 500.0, 400.0, None)];
    assert!(shift_fits(bounds, context.canvas, &members, step.shift));
}

#[test]
fn interaction_moves_a_dragged_shape_by_the_pointer_delta() {
    let context = free(Frame::new(0.0, 0.0, 1000.0, 1000.0));
    let step = move_step(
        Point::new(10.0, 10.0),
        Some(Frame::new(0.0, 0.0, 50.0, 50.0)),
        &context,
        &sample(30.0, 10.0),
    );
    assert_eq!(step.shift, Vec2::new(20.0, 0.0));
}

#[test]
fn rotation_turned_picks_hit_the_shape_not_its_outer_box() {
    let bar = rect(100.0, 100.0, 400.0, 20.0, Some(45.0));
    assert!(hit_shape(&bar, Point::new(300.0, 110.0), 1.0));
    assert!(!hit_shape(&bar, Point::new(170.0, 20.0), 1.0));
    assert!(!hit_shape(&bar, Point::new(430.0, 200.0), 1.0));
}

#[test]
fn rotation_turns_one_shape_about_its_centre() {
    let frame = Frame::new(100.0, 100.0, 200.0, 100.0);
    let pivot = centre_of(frame);
    let start = TurnStart {
        pivot,
        base: 0.0,
        frame: TurnFrame { frame, angle: 0.0 },
    };
    let at = Point::new(310.0, 210.0);
    let to = turn_point(88.0, pivot, at);
    let step = turn_step(&start, at, Snapping::On, &sample(to.x, to.y));
    assert_eq!((step.by, step.to), (90.0, 90.0));
    let turned = rect(100.0, 100.0, 200.0, 100.0, None).turned(step.by, pivot);
    assert_eq!(turned, rect(100.0, 100.0, 200.0, 100.0, Some(90.0)));
}

#[test]
fn rotation_turns_circles_with_other_shapes() {
    let circle = Shape::Circle {
        centre: Point::new(100.0, 100.0),
        r: 20.0,
        paint: Paint {
            fill: Fill::Filled,
            stroke: None,
        },
    };
    let square = rect(200.0, 80.0, 40.0, 40.0, None);
    let frame = circle.shape_rect().union(square.shape_rect());
    let pivot = centre_of(frame);
    let at = Point::new(frame.x + frame.width + 5.0, frame.y + frame.height + 5.0);
    let start = TurnStart {
        pivot,
        base: 0.0,
        frame: TurnFrame { frame, angle: 0.0 },
    };
    let to = turn_point(90.0, pivot, at);
    let step = turn_step(&start, at, Snapping::On, &sample(to.x, to.y));
    assert_eq!(step.to, 90.0);
    assert_eq!(
        circle.turned(step.by, pivot).anchor(),
        Point::new(160.0, 40.0)
    );
    assert_eq!(square.turned(step.by, pivot).angle(), 90.0);
}
