mod common;

use common::{Pick, id, loaded_engine, make_elements, random};
use kurbo::{Point, Rect, Size, Vec2};
use mappd_engine::engine::Engine;
use mappd_engine::shape::geom_of;
use mappd_geom::hit::hit_shape;
use mappd_model::doc::{Camera, Element, ElementId, Paint, RectShape, Shape};
use mappd_model::engine::{Action, Engine as _, EngineMode, Handle, Patch, SelectIntent};

fn brute_search(engine: &Engine, rect: Rect) -> Vec<ElementId> {
    let mut out: Vec<ElementId> = engine
        .document()
        .elements()
        .filter(|e| {
            let b = geom_of(&e.shape).paint_bounds();
            !(b.x0 > rect.x1 || b.x1 < rect.x0 || b.y0 > rect.y1 || b.y1 < rect.y0)
        })
        .map(|e| e.id.clone())
        .collect();
    out.sort();
    out
}

fn brute_pick(engine: &Engine, at: Point, tolerance: f64) -> Option<ElementId> {
    engine
        .document()
        .elements()
        .rev()
        .find(|e| hit_shape(&geom_of(&e.shape), at, tolerance))
        .map(|e| e.id.clone())
}

fn check(engine: &Engine, rand: &mut impl FnMut() -> f64, rounds: usize) {
    for _ in 0..rounds {
        let (x, y) = (rand() * 10_000.0 - 500.0, rand() * 10_000.0 - 500.0);
        let rect = Rect::from_origin_size((x, y), (rand() * 1500.0, rand() * 1500.0));
        let mut found = engine.query_rect(rect, usize::MAX);
        found.sort();
        assert_eq!(found, brute_search(engine, rect));
    }
    for _ in 0..rounds {
        let at = Point::new(rand() * 10_000.0, rand() * 10_000.0);
        assert_eq!(engine.pick_at(at, 2.0), brute_pick(engine, at, 2.0));
    }
}

fn pick_some(engine: &Engine, rand: &mut impl FnMut() -> f64, max: usize) -> Vec<ElementId> {
    let ids: Vec<&ElementId> = engine.document().ids().collect();
    let n = 1 + (rand() * max as f64).floor() as usize;
    let mut out: Vec<ElementId> = (0..n)
        .map(|_| ids[(rand() * ids.len() as f64).floor() as usize].clone())
        .collect();
    out.sort();
    out.dedup();
    out
}

fn run(engine: &mut Engine, action: Action) {
    let _ = engine.dispatch(action);
}

fn shift(rand: &mut impl FnMut() -> f64) -> Vec2 {
    Vec2::new(rand() * 400.0 - 200.0, rand() * 400.0 - 200.0)
}

fn square(rand: &mut impl FnMut() -> f64) -> Shape {
    Shape::Rect(RectShape {
        base: common::base("added"),
        origin: Point::new(rand() * 10_000.0, rand() * 10_000.0),
        size: Size::new(40.0, 40.0),
        fill: "#000000".parse().expect("paint"),
        stroke: Paint::None,
        stroke_width: 1.0,
        bindable: true,
        rotation: None,
    })
}

#[test]
fn matches_a_brute_force_scan_through_moves_adds_removes_and_undo() {
    let mut rand = random(7);
    let mut engine = loaded_engine(make_elements(3000, 3));
    check(&engine, &mut rand, 12);
    for _ in 0..300 {
        let roll = rand();
        if roll < 0.3 {
            let max = if rand() < 0.2 { 2000 } else { 50 };
            let ids = pick_some(&engine, &mut rand, max);
            engine.select(SelectIntent::Set(ids)).expect("select");
            let delta = shift(&mut rand);
            run(
                &mut engine,
                Action::MoveBy {
                    delta,
                    coalesce: None,
                },
            );
        } else if roll < 0.4 {
            let ids = pick_some(&engine, &mut rand, 30);
            engine.select(SelectIntent::Set(ids)).expect("select");
            let width = Some(1.0 + (rand() * 5.0).floor());
            run(
                &mut engine,
                Action::Patch {
                    ids: None,
                    patch: Patch {
                        stroke_width: width,
                        ..Patch::default()
                    },
                    label: "Edit".to_owned(),
                    coalesce: None,
                },
            );
        } else if roll < 0.47 {
            let shapes = vec![square(&mut rand)];
            run(
                &mut engine,
                Action::Add {
                    shapes,
                    label: "Add".to_owned(),
                },
            );
        } else if roll < 0.52 {
            let ids = pick_some(&engine, &mut rand, 20);
            engine.select(SelectIntent::Set(ids)).expect("select");
            run(&mut engine, Action::Remove);
        } else if roll < 0.75 {
            run(&mut engine, Action::Undo);
        } else {
            run(&mut engine, Action::Redo);
        }
        check(&engine, &mut rand, 4);
    }
}

#[test]
fn matches_a_brute_force_scan_with_turned_shapes_through_turns() {
    let mut rand = random(17);
    let elements: Vec<Element> = make_elements(3000, 3)
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            let turn = Some((i % 170) as f64 + 5.0);
            match &mut e.shape {
                Shape::Rect(s) if i % 2 == 0 => s.rotation = turn,
                Shape::Text(s) if i % 2 == 0 => s.rotation = turn,
                _ => {}
            }
            e
        })
        .collect();
    let mut engine = loaded_engine(elements);
    check(&engine, &mut rand, 12);
    for _ in 0..200 {
        let roll = rand();
        let max = if rand() < 0.1 { 2500 } else { 30 };
        let ids = pick_some(&engine, &mut rand, max);
        engine.select(SelectIntent::Set(ids)).expect("select");
        let action = if roll < 0.3 {
            Action::Rotate {
                by: Some(rand() * 360.0 - 180.0),
                to: None,
                coalesce: None,
            }
        } else if roll < 0.45 {
            let to = if rand() < 0.3 {
                0.0
            } else {
                rand() * 360.0 - 180.0
            };
            Action::Rotate {
                by: None,
                to: Some(to),
                coalesce: None,
            }
        } else if roll < 0.6 {
            Action::MoveBy {
                delta: shift(&mut rand),
                coalesce: None,
            }
        } else if roll < 0.7 {
            Action::Resize {
                width: Some(10.0 + rand() * 50.0),
                height: None,
                coalesce: None,
            }
        } else if roll < 0.85 {
            Action::Undo
        } else {
            Action::Redo
        };
        run(&mut engine, action);
        check(&engine, &mut rand, 4);
    }
}

fn bar() -> Element {
    Element {
        id: id("1"),
        order_key: "a1".to_owned(),
        shape: Shape::Rect(RectShape {
            base: common::base("1"),
            origin: Point::new(100.0, 100.0),
            size: Size::new(400.0, 20.0),
            fill: "#336699".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: Some(45.0),
        }),
    }
}

#[test]
fn picks_inside_a_turned_shape_and_not_in_its_outer_corners() {
    let engine = loaded_engine(vec![bar()]);
    assert_eq!(engine.pick_at(Point::new(300.0, 110.0), 1.0), Some(id("1")));
    assert_eq!(engine.pick_at(Point::new(170.0, 20.0), 1.0), None);
    assert_eq!(engine.pick_at(Point::new(430.0, 200.0), 1.0), None);
}

#[test]
fn skips_locked_and_hidden_shapes_and_needs_point_access() {
    let mut engine = loaded_engine(vec![bar()]);
    let at = Point::new(300.0, 110.0);
    engine.set_mode(EngineMode::Loading);
    assert_eq!(engine.pick_at(at, 1.0), None);
    engine.set_mode(EngineMode::Ready);
    let lock = |locked| Action::Patch {
        ids: Some(vec![id("1")]),
        patch: Patch {
            locked: Some(locked),
            ..Patch::default()
        },
        label: "Lock".to_owned(),
        coalesce: None,
    };
    engine.dispatch(lock(true)).expect("lock");
    assert_eq!(engine.pick_at(at, 1.0), None);
    engine.dispatch(lock(false)).expect("unlock");
    assert_eq!(engine.pick_at(at, 1.0), Some(id("1")));
}

fn plain(name: &str, x: f64, y: f64, width: f64, height: f64) -> Element {
    let mut e = bar();
    e.id = id(name);
    e.order_key = format!("a{name}");
    if let Shape::Rect(s) = &mut e.shape {
        s.origin = Point::new(x, y);
        s.size = Size::new(width, height);
        s.rotation = None;
    }
    e
}

#[test]
fn finds_handles_on_the_selection_box_and_its_turned_frame() {
    let mut engine = loaded_engine(vec![plain("1", 100.0, 100.0, 200.0, 100.0), bar()]);
    engine
        .select(SelectIntent::Set(vec![id("1")]))
        .expect("select");
    assert_eq!(
        engine.pick_handle(Point::new(300.0, 200.0)),
        Some(Handle::Se)
    );
    assert_eq!(
        engine.pick_handle(Point::new(200.0, 100.0)),
        Some(Handle::N)
    );
    assert_eq!(engine.pick_handle(Point::new(200.0, 150.0)), None);
    assert_eq!(engine.pick_turn(Point::new(310.0, 210.0)), Some(Handle::Se));
    assert_eq!(engine.pick_turn(Point::new(200.0, 150.0)), None);
    engine.move_camera(Camera {
        pan: Point::ZERO,
        zoom: 4.0,
    });
    assert_eq!(engine.pick_turn(Point::new(310.0, 210.0)), None);
    engine
        .select(SelectIntent::Set(vec![id("1")]))
        .expect("select");
    engine
        .dispatch(Action::Patch {
            ids: None,
            patch: Patch {
                locked: Some(true),
                ..Patch::default()
            },
            label: "Lock".to_owned(),
            coalesce: None,
        })
        .expect("lock");
    assert_eq!(engine.pick_handle(Point::new(300.0, 200.0)), None);
    let mut engine = loaded_engine(vec![bar()]);
    engine
        .select(SelectIntent::Set(vec![id("1")]))
        .expect("select");
    let centre = Point::new(300.0, 110.0);
    let corner = mappd_geom::rotation::turn_point(45.0, centre, Point::new(500.0, 120.0));
    assert_eq!(engine.pick_handle(corner), Some(Handle::Se));
}
