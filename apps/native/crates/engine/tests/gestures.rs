mod common;

use std::collections::HashMap;
use std::sync::Arc;

use common::{Pick, base, id, loaded_engine, make_elements};
use kurbo::{Point, Rect, Size, Vec2};
use mappd_engine::document::{Content, default_canvas, empty_grid};
use mappd_engine::edits::translated;
use mappd_engine::engine::Engine;
use mappd_engine::prepare::{Keep, Source};
use mappd_engine::shape::shape_rect;
use mappd_geom::rotation::turn_point;
use mappd_model::doc::{CircleShape, Element, ElementId, Frame, Paint, RectShape, Shape};
use mappd_model::engine::{
    Action, EditError, Engine as _, EngineMode, GestureIntent, GestureKind, GestureSample,
    GuideAxis, Handle, InvalidReason, Outcome, SampleValue, SelectIntent, StyleField,
};

fn sample(x: f64, y: f64) -> GestureSample {
    GestureSample {
        at: Point::new(x, y),
        shift: false,
        alt: false,
        mods: false,
        value: None,
    }
}

fn free(x: f64, y: f64) -> GestureSample {
    GestureSample {
        mods: true,
        ..sample(x, y)
    }
}

fn rect(name: &str, x: f64, y: f64, width: f64, height: f64) -> Element {
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape: Shape::Rect(RectShape {
            base: base(name),
            origin: Point::new(x, y),
            size: Size::new(width, height),
            fill: "#888888".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

fn circle(name: &str, x: f64, y: f64, r: f64) -> Element {
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape: Shape::Circle(CircleShape {
            base: base(name),
            center: Point::new(x, y),
            r,
            fill: "#336699".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
        }),
    }
}

fn engine_on(elements: Vec<Element>, width: f64, height: f64) -> Engine {
    let mut engine = common::test_engine();
    let mut canvas = default_canvas();
    canvas.frame = Frame::new(0.0, 0.0, width, height);
    let content = Content {
        name: "Test".to_owned(),
        canvas,
        grid: empty_grid(),
        elements: elements.into_iter().map(Arc::new).collect(),
    };
    let prepared = engine.prepare(Source::Load(content), Keep::Fresh).run();
    engine.install(prepared).expect("install");
    engine.set_mode(EngineMode::Ready);
    engine
}

fn select(engine: &mut Engine, names: &[&str]) {
    engine
        .select(SelectIntent::Set(names.iter().map(|n| id(n)).collect()))
        .expect("select");
}

fn snap(engine: &mut Engine, on: bool) {
    engine.dispatch(Action::Snap(on)).expect("snap");
}

fn get(engine: &Engine, name: &str) -> Element {
    Element::clone(engine.document().get(&id(name)).expect("element"))
}

fn frame_of(engine: &Engine, name: &str) -> (Point, Size, Option<f64>) {
    match get(engine, name).shape {
        Shape::Rect(r) => (r.origin, r.size, r.rotation),
        _ => panic!("rect"),
    }
}

fn near(found: Option<Rect>, want: Rect) -> bool {
    found.is_some_and(|b| {
        [
            (b.x0, want.x0),
            (b.y0, want.y0),
            (b.x1, want.x1),
            (b.y1, want.y1),
        ]
        .iter()
        .all(|(a, b)| (a - b).abs() < 1e-6)
    })
}

fn applied(outcome: &Outcome) -> bool {
    matches!(outcome, Outcome::Applied { .. })
}

#[test]
fn keeps_a_gesture_in_the_preview_until_commit_and_cancel_writes_nothing() {
    let mut engine = loaded_engine(make_elements(200, 1));
    select(&mut engine, &["e1", "e2"]);
    let before = Arc::clone(engine.document().get(&id("e1")).expect("e1"));
    let started = engine
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("start");
    assert_eq!(engine.move_gesture(started, free(10.0, 10.0)), Ok(()));
    assert!(Arc::ptr_eq(
        engine.document().get(&id("e1")).expect("e1"),
        &before
    ));
    assert_eq!(engine.select(SelectIntent::None), Err(EditError::Busy));
    assert_eq!(
        engine.dispatch(Action::MoveBy {
            delta: Vec2::new(1.0, 1.0),
            coalesce: None
        }),
        Err(EditError::Busy)
    );
    assert_eq!(engine.dispatch(Action::Undo), Err(EditError::Busy));
    engine.cancel_gesture(started);
    assert!(Arc::ptr_eq(
        engine.document().get(&id("e1")).expect("e1"),
        &before
    ));
    assert_eq!(engine.document().revision(), 0);
    assert_eq!(
        engine.move_gesture(started, free(1.0, 1.0)),
        Err(EditError::Stale)
    );
    snap(&mut engine, false);
    let again = engine
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("start");
    assert_ne!(again, started);
    engine.move_gesture(again, free(5.0, 5.0)).expect("move");
    let outcome = engine
        .commit_gesture(again, Some(free(20.0, 30.0)))
        .expect("commit");
    assert!(applied(&outcome));
    let (was, now) = (
        shape_rect(&before.shape),
        shape_rect(&get(&engine, "e1").shape),
    );
    assert!((now.x0 - was.x0 - 20.0).abs() < 1.0);
    assert!((now.y0 - was.y0 - 30.0).abs() < 1.0);
    assert_eq!(engine.history().undo_entries().len(), 1);
    assert_eq!(engine.commit_gesture(again, None), Err(EditError::Stale));
    engine.undo().expect("undo");
    assert!(Arc::ptr_eq(
        engine.document().get(&id("e1")).expect("e1"),
        &before
    ));
}

#[test]
fn ignores_a_drag_below_the_threshold() {
    let mut engine = loaded_engine(vec![rect("r0", 0.0, 0.0, 50.0, 50.0)]);
    select(&mut engine, &["r0"]);
    let started = engine
        .start_gesture(GestureIntent::Move {
            at: Point::new(10.0, 10.0),
        })
        .expect("start");
    let outcome = engine
        .commit_gesture(started, Some(sample(11.0, 11.0)))
        .expect("commit");
    assert_eq!(outcome, Outcome::Unchanged);
    assert_eq!(frame_of(&engine, "r0").0, Point::ZERO);
}

#[test]
fn checks_the_selection_before_a_gesture_starts() {
    let mut locked = rect("r1", 100.0, 0.0, 50.0, 50.0);
    locked.shape.base_mut().locked = true;
    let mut engine = loaded_engine(vec![
        rect("r0", 0.0, 0.0, 50.0, 50.0),
        locked,
        circle("c0", 300.0, 300.0, 10.0),
    ]);
    let at = Point::ZERO;
    assert_eq!(
        engine.start_gesture(GestureIntent::Move { at }),
        Err(EditError::Invalid(InvalidReason::EmptySelection))
    );
    select(&mut engine, &["c0"]);
    assert_eq!(
        engine.start_gesture(GestureIntent::Rotate { at }),
        Err(EditError::Invalid(InvalidReason::NoTurn))
    );
    select(&mut engine, &["r0", "r1"]);
    assert_eq!(
        engine.start_gesture(GestureIntent::Resize {
            at,
            handle: Handle::Se
        }),
        Err(EditError::Locked(vec![id("r1")]))
    );
    assert!(
        engine
            .start_gesture(GestureIntent::Style(StyleField::Fill))
            .is_ok()
    );
    assert_eq!(
        engine.start_gesture(GestureIntent::Marquee { at }),
        Err(EditError::Busy)
    );
    engine.set_mode(EngineMode::ReadOnly);
    assert!(!engine.gesture().active());
    assert!(engine.start_gesture(GestureIntent::Marquee { at }).is_ok());
}

fn around(pivot: Point, at: Point, degrees: f64) -> Point {
    turn_point(degrees, pivot, at)
}

fn turn_drag(engine: &mut Engine, at: Point, to: Point) -> (Outcome, Option<f64>) {
    let started = engine
        .start_gesture(GestureIntent::Rotate { at })
        .expect("start");
    engine
        .move_gesture(started, sample(to.x, to.y))
        .expect("move");
    let angle = engine.gesture().angle;
    let outcome = engine
        .commit_gesture(started, Some(sample(to.x, to.y)))
        .expect("commit");
    (outcome, angle)
}

#[test]
fn turns_one_shape_about_its_centre_in_one_undo_step() {
    let mut engine = loaded_engine(vec![rect("1", 100.0, 100.0, 200.0, 100.0)]);
    select(&mut engine, &["1"]);
    let at = Point::new(310.0, 210.0);
    let (outcome, angle) = turn_drag(&mut engine, at, around(Point::new(200.0, 150.0), at, 88.0));
    assert!(applied(&outcome));
    assert_eq!(angle, Some(90.0));
    assert_eq!(
        frame_of(&engine, "1"),
        (
            Point::new(100.0, 100.0),
            Size::new(200.0, 100.0),
            Some(90.0)
        )
    );
    assert_eq!(engine.history().undo_entries().len(), 1);
    engine.undo().expect("undo");
    assert_eq!(frame_of(&engine, "1").2, None);
}

#[test]
fn turns_circles_with_other_shapes() {
    let mut engine = loaded_engine(vec![
        circle("1", 100.0, 100.0, 20.0),
        rect("2", 200.0, 80.0, 40.0, 40.0),
    ]);
    engine.select(SelectIntent::All).expect("select");
    let b = engine.selection().bounds.expect("bounds");
    let pivot = b.center();
    let at = Point::new(b.x1 + 5.0, b.y1 + 5.0);
    let (outcome, angle) = turn_drag(&mut engine, at, around(pivot, at, 90.0));
    assert!(applied(&outcome));
    assert_eq!(angle, Some(90.0));
    let Shape::Circle(c) = get(&engine, "1").shape else {
        panic!("circle");
    };
    assert_eq!((c.center, c.r), (Point::new(160.0, 40.0), 20.0));
    assert_eq!(frame_of(&engine, "2").2, Some(90.0));
}

#[test]
fn keeps_the_pivot_and_sum_across_turns_of_a_group() {
    let mut engine = loaded_engine(vec![
        rect("1", 1000.0, 1000.0, 100.0, 40.0),
        rect("2", 1200.0, 1000.0, 40.0, 40.0),
    ]);
    engine.select(SelectIntent::All).expect("select");
    let pivot = engine.selection().bounds.expect("bounds").center();
    let at = Point::new(pivot.x + 200.0, pivot.y);
    let (_, first) = turn_drag(&mut engine, at, around(pivot, at, 30.0));
    assert_eq!(first, Some(30.0));
    let (_, second) = turn_drag(&mut engine, at, around(pivot, at, 30.0));
    assert_eq!(second, Some(60.0));
}

#[test]
fn returns_a_corner_dragged_far_out_and_back_to_the_exact_start() {
    let mut engine = engine_on(vec![rect("r0", 100.0, 100.0, 200.0, 120.0)], 1000.0, 800.0);
    snap(&mut engine, false);
    select(&mut engine, &["r0"]);
    let started = engine
        .start_gesture(GestureIntent::Resize {
            at: Point::new(300.0, 220.0),
            handle: Handle::Se,
        })
        .expect("start");
    for (x, y) in [
        (400.0, 300.0),
        (5000.0, 4000.0),
        (-3000.0, -2000.0),
        (710.3, 333.7),
        (300.0, 220.0),
    ] {
        engine.move_gesture(started, sample(x, y)).expect("move");
    }
    engine
        .commit_gesture(started, Some(sample(300.0, 220.0)))
        .expect("commit");
    assert_eq!(
        frame_of(&engine, "r0"),
        (Point::new(100.0, 100.0), Size::new(200.0, 120.0), None)
    );
}

#[test]
fn resizes_from_a_corner_and_shows_the_box() {
    let mut engine = engine_on(vec![rect("r0", 100.0, 100.0, 200.0, 120.0)], 1000.0, 800.0);
    snap(&mut engine, false);
    select(&mut engine, &["r0"]);
    let started = engine
        .start_gesture(GestureIntent::Resize {
            at: Point::new(300.0, 220.0),
            handle: Handle::Se,
        })
        .expect("start");
    engine
        .move_gesture(started, sample(400.0, 300.0))
        .expect("move");
    let info = engine.gesture();
    assert_eq!(info.kind, Some(GestureKind::Resize));
    assert!(near(info.bounds, Rect::new(100.0, 100.0, 400.0, 300.0)));
    let outcome = engine.commit_gesture(started, None).expect("commit");
    assert_eq!(
        outcome,
        Outcome::Applied {
            label: "Resize".to_owned()
        }
    );
    assert_eq!(
        frame_of(&engine, "r0"),
        (Point::new(100.0, 100.0), Size::new(300.0, 200.0), None)
    );
    assert!(!engine.gesture().active());
}

const SIZE: usize = 2048 + 500;

#[test]
fn drags_a_large_selection_by_a_whole_shift_through_undo_and_redo() {
    let elements: Vec<Element> = make_elements(SIZE, 21)
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            if let Shape::Rect(s) = &mut e.shape
                && i % 3 == 0
            {
                s.origin = Point::new(0.1 + i as f64, 0.7 + i as f64);
            }
            e
        })
        .collect();
    let mut engine = loaded_engine(elements);
    let start: HashMap<ElementId, Arc<Element>> = engine
        .document()
        .elements()
        .map(|e| (e.id.clone(), Arc::clone(e)))
        .collect();
    engine.select(SelectIntent::All).expect("select");
    snap(&mut engine, false);
    let b = engine.selection().bounds.expect("bounds");
    let started = engine
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("start");
    engine
        .move_gesture(started, sample(40.3, 25.6))
        .expect("move");
    let outcome = engine
        .commit_gesture(started, Some(sample(40.3, 25.6)))
        .expect("commit");
    assert_eq!(
        outcome,
        Outcome::Applied {
            label: "Move".to_owned()
        }
    );
    let d = Vec2::new((b.x0 + 40.3).round() - b.x0, (b.y0 + 25.6).round() - b.y0);
    let moved: HashMap<ElementId, Element> = start
        .iter()
        .map(|(id, e)| (id.clone(), translated(e, d)))
        .collect();
    let now = |engine: &Engine| -> HashMap<ElementId, Element> {
        engine
            .document()
            .elements()
            .map(|e| (e.id.clone(), Element::clone(e)))
            .collect()
    };
    assert_eq!(now(&engine), moved);
    engine.undo().expect("undo");
    for e in engine.document().elements() {
        assert!(Arc::ptr_eq(e, &start[&e.id]));
    }
    engine.redo().expect("redo");
    assert_eq!(now(&engine), moved);
}

#[test]
fn copies_on_an_alt_drag_and_selects_the_copies() {
    let mut engine = loaded_engine(vec![rect("r0", 0.0, 0.0, 50.0, 50.0)]);
    snap(&mut engine, false);
    select(&mut engine, &["r0"]);
    let started = engine
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("start");
    let copy = GestureSample {
        alt: true,
        ..sample(30.0, 0.0)
    };
    engine.move_gesture(started, copy.clone()).expect("move");
    let outcome = engine.commit_gesture(started, Some(copy)).expect("commit");
    assert_eq!(
        outcome,
        Outcome::Applied {
            label: "Duplicate".to_owned()
        }
    );
    assert_eq!(frame_of(&engine, "r0").0, Point::ZERO);
    let made = engine.selected().ids()[0].clone();
    assert_ne!(made, id("r0"));
    assert_eq!(
        shape_rect(&engine.document().get(&made).expect("copy").shape).origin(),
        Point::new(30.0, 0.0)
    );
}

#[test]
fn selects_with_a_marquee_on_commit() {
    let mut engine = loaded_engine(vec![
        rect("r0", 0.0, 0.0, 50.0, 50.0),
        rect("r1", 100.0, 0.0, 50.0, 50.0),
    ]);
    let started = engine
        .start_gesture(GestureIntent::Marquee {
            at: Point::new(-10.0, -10.0),
        })
        .expect("start");
    engine
        .move_gesture(started, sample(80.0, 80.0))
        .expect("move");
    assert_eq!(
        engine.gesture().bounds,
        Some(Rect::new(-10.0, -10.0, 80.0, 80.0))
    );
    assert!(engine.selected().is_empty());
    engine.commit_gesture(started, None).expect("commit");
    assert_eq!(engine.selected().ids(), [id("r0")]);
    assert_eq!(engine.history().undo_entries().len(), 0);
}

#[test]
fn styles_the_selection_in_one_step() {
    let mut engine = loaded_engine(vec![
        rect("r0", 0.0, 0.0, 50.0, 50.0),
        rect("r1", 100.0, 0.0, 50.0, 50.0),
    ]);
    engine.select(SelectIntent::All).expect("select");
    let started = engine
        .start_gesture(GestureIntent::Style(StyleField::Fill))
        .expect("start");
    let value = |text: &str| GestureSample {
        value: Some(SampleValue::Text(text.to_owned())),
        ..sample(0.0, 0.0)
    };
    engine
        .move_gesture(started, value("#ff0000"))
        .expect("move");
    engine
        .move_gesture(started, value("#00ff00"))
        .expect("move");
    let outcome = engine.commit_gesture(started, None).expect("commit");
    assert_eq!(
        outcome,
        Outcome::Applied {
            label: "Style".to_owned()
        }
    );
    let Shape::Rect(r) = get(&engine, "r1").shape else {
        panic!("rect");
    };
    assert_eq!(r.fill, "#00ff00".parse().expect("paint"));
    assert_eq!(engine.history().undo_entries().len(), 1);
}

#[test]
fn snaps_a_move_to_a_neighbour_and_extends_the_guide() {
    let mut engine = loaded_engine(vec![
        rect("r0", 0.0, 500.0, 50.0, 50.0),
        rect("r1", 103.0, 1000.0, 50.0, 50.0),
    ]);
    select(&mut engine, &["r0"]);
    let started = engine
        .start_gesture(GestureIntent::Move {
            at: Point::new(10.0, 510.0),
        })
        .expect("start");
    engine
        .move_gesture(started, sample(110.0, 510.0))
        .expect("move");
    let info = engine.gesture();
    assert!(near(info.bounds, Rect::new(103.0, 500.0, 153.0, 550.0)));
    let guide = info
        .guides
        .iter()
        .find(|g| g.axis == GuideAxis::X && g.at == 153.0)
        .expect("guide");
    assert_eq!((guide.from, guide.to), (500.0, 1050.0));
    engine.commit_gesture(started, None).expect("commit");
    assert_eq!(frame_of(&engine, "r0").0, Point::new(103.0, 500.0));
}
