mod support;

use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_geom::rotation::turn_point;
use mappd_steps::resize::TurnFrame;
use mappd_steps::snap::Snapping;
use mappd_steps::turn::{TurnStart, TurnStep, turn_frame, turn_initial, turn_step};
use support::{Keys, close, keyed};

const AT: Point = Point::new(10.0, 0.0);

fn start(base: f64) -> TurnStart {
    TurnStart {
        pivot: Point::ZERO,
        base,
        frame: TurnFrame {
            frame: Frame::new(-5.0, -5.0, 10.0, 10.0),
            angle: base,
        },
    }
}

fn drag(base: f64, degrees: f64, snapping: Snapping, keys: Keys) -> TurnStep {
    let to = turn_point(degrees, Point::ZERO, AT);
    turn_step(&start(base), AT, snapping, &keyed(to.x, to.y, keys))
}

#[test]
fn shift_turns_in_fifteen_degree_steps() {
    let step = drag(
        0.0,
        20.0,
        Snapping::On,
        Keys {
            shift: true,
            ..Keys::default()
        },
    );
    assert_eq!((step.by, step.to), (15.0, 15.0));
    let step = drag(
        0.0,
        23.0,
        Snapping::Off,
        Keys {
            shift: true,
            ..Keys::default()
        },
    );
    assert_eq!((step.by, step.to), (30.0, 30.0));
}

#[test]
fn quarter_turns_pull_within_three_degrees() {
    assert_eq!(drag(0.0, 87.0, Snapping::On, Keys::default()).by, 90.0);
    assert_eq!(drag(0.0, 86.9, Snapping::On, Keys::default()).by, 86.9);
    assert_eq!(drag(30.0, 58.0, Snapping::On, Keys::default()).by, 60.0);
}

#[test]
fn mods_or_snapping_off_turn_freely() {
    assert_eq!(
        drag(
            0.0,
            88.0,
            Snapping::On,
            Keys {
                mods: true,
                ..Keys::default()
            }
        )
        .by,
        88.0
    );
    assert_eq!(drag(0.0, 88.0, Snapping::Off, Keys::default()).by, 88.0);
    let step = drag(30.0, 50.0, Snapping::Off, Keys::default());
    assert_eq!((step.by, step.to), (50.0, 80.0));
}

#[test]
fn angles_wrap_into_the_half_turn_range() {
    let step = drag(170.0, 20.0, Snapping::Off, Keys::default());
    assert_eq!((step.by, step.to), (20.0, -170.0));
    let initial = turn_initial(&start(370.0));
    assert_eq!((initial.by, initial.to), (0.0, 10.0));
}

#[test]
fn turned_frames_move_their_centre_about_the_pivot() {
    let frame = TurnFrame {
        frame: Frame::new(0.0, 0.0, 100.0, 50.0),
        angle: 0.0,
    };
    assert_eq!(turn_frame(frame, 0.0, Point::ZERO), frame);
    let out = turn_frame(frame, 90.0, Point::ZERO);
    close(out.frame.x, -75.0, 9);
    close(out.frame.y, 25.0, 9);
    assert_eq!(
        (out.frame.width, out.frame.height, out.angle),
        (100.0, 50.0, 90.0)
    );
}

#[test]
fn turn_steps_carry_the_turned_frame_and_matrix() {
    let step = drag(0.0, 90.0, Snapping::On, Keys::default());
    assert_eq!(step.frame, turn_frame(start(0.0).frame, 90.0, Point::ZERO));
    let p = step.matrix(Point::ZERO) * Point::new(1.0, 0.0);
    close(p.x, 0.0, 12);
    close(p.y, 1.0, 12);
}
