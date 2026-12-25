mod support;

use kurbo::Point;
use mappd_geom::frame::Frame;
use mappd_geom::hit::Marquee;
use mappd_model::doc::ShapeKind;
use mappd_model::engine::{GestureIntent, Handle};
use mappd_steps::rules::{
    Member, Need, Pick, keeps_ratio, keeps_ratio_of_kinds, marquee_initial, marquee_step, need_of,
    snaps_for,
};
use support::{Keys, keyed, sample};

const AT: Point = Point::new(1.0, 2.0);

#[test]
fn marquees_only_need_a_selectable_document() {
    assert_eq!(need_of(&GestureIntent::Marquee { at: AT }), Need::Select);
    assert_eq!(
        need_of(&GestureIntent::PointMarquee {
            at: AT,
            add: false,
            leave: false
        }),
        Need::Select
    );
    assert_eq!(need_of(&GestureIntent::Move { at: AT }), Need::Edit);
    assert_eq!(need_of(&GestureIntent::Rotate { at: AT }), Need::Edit);
}

#[test]
fn moves_resizes_anchors_and_point_boxes_snap() {
    assert!(snaps_for(&GestureIntent::Move { at: AT }));
    assert!(snaps_for(&GestureIntent::Resize {
        at: AT,
        handle: Handle::N
    }));
    assert!(snaps_for(&GestureIntent::Anchors {
        at: AT,
        node: 0,
        pull: false
    }));
    assert!(snaps_for(&GestureIntent::PointBox {
        at: AT,
        handle: None
    }));
    assert!(!snaps_for(&GestureIntent::Rotate { at: AT }));
    assert!(!snaps_for(&GestureIntent::Marquee { at: AT }));
}

#[test]
fn marquees_span_both_points_and_read_the_keys() {
    let at = Point::new(100.0, 100.0);
    assert_eq!(marquee_initial(at).rect, Frame::new(100.0, 100.0, 0.0, 0.0));
    let plain = marquee_step(at, &sample(50.0, 150.0));
    assert_eq!(plain.rect, Frame::new(50.0, 100.0, 50.0, 50.0));
    assert_eq!((plain.mode, plain.pick), (Marquee::Inside, Pick::Replace));
    let keyed = marquee_step(
        at,
        &keyed(
            50.0,
            150.0,
            Keys {
                shift: true,
                alt: true,
                mods: false,
            },
        ),
    );
    assert_eq!((keyed.mode, keyed.pick), (Marquee::Touch, Pick::Add));
}

fn member(kind: ShapeKind, angle: f64) -> Member {
    Member { kind, angle }
}

#[test]
fn keeps_the_ratio_for_circles_images_and_slanted_shapes() {
    assert!(!keeps_ratio(&[]));
    assert!(keeps_ratio(&[member(ShapeKind::Circle, 0.0)]));
    assert!(!keeps_ratio(&[
        member(ShapeKind::Rect, 0.0),
        member(ShapeKind::Rect, 90.0)
    ]));
    assert!(keeps_ratio(&[member(ShapeKind::Rect, 30.0)]));
    assert!(keeps_ratio(&[
        member(ShapeKind::Image, 0.0),
        member(ShapeKind::Rect, 0.0)
    ]));
    assert!(!keeps_ratio(&[
        member(ShapeKind::Circle, 0.0),
        member(ShapeKind::Rect, 0.0)
    ]));
    assert!(keeps_ratio(&vec![member(ShapeKind::Circle, 0.0); 2000]));
    assert!(!keeps_ratio(&vec![member(ShapeKind::Circle, 0.0); 2001]));
}

#[test]
fn keeps_the_ratio_from_the_kind_set_alone() {
    assert!(!keeps_ratio_of_kinds(0, &[]));
    assert!(keeps_ratio_of_kinds(3, &[ShapeKind::Circle]));
    assert!(!keeps_ratio_of_kinds(2001, &[ShapeKind::Circle]));
    assert!(keeps_ratio_of_kinds(
        5,
        &[ShapeKind::Rect, ShapeKind::Image]
    ));
    assert!(!keeps_ratio_of_kinds(2, &[ShapeKind::Rect]));
}
