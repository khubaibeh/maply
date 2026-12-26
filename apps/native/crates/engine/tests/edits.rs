mod common;

use std::collections::HashMap;
use std::sync::Arc;

use common::{Pick, base, id, loaded_engine, make_elements, order_key, polyline, text_shape};
use kurbo::{Point, Rect, Size, Vec2};
use mappd_engine::edits::translated;
use mappd_engine::engine::Engine;
use mappd_engine::shape::shape_rect;
use mappd_model::doc::{
    CircleShape, Element, ElementId, Frame, Node, Paint, PathData, PathShape, RectShape, Segment,
    Shape,
};
use mappd_model::engine::{
    Action, AlignTo, Coalesce, EditError, Engine as _, InvalidReason, Outcome, Patch, PointSnap,
    Reorder, SelectIntent, Side,
};

const SIZE: usize = 2048 + 500;

fn snapshot(engine: &Engine) -> HashMap<ElementId, Arc<Element>> {
    engine
        .document()
        .elements()
        .map(|e| (e.id.clone(), Arc::clone(e)))
        .collect()
}

fn values(engine: &Engine) -> HashMap<ElementId, Element> {
    engine
        .document()
        .elements()
        .map(|e| (e.id.clone(), Element::clone(e)))
        .collect()
}

fn shifted(
    from: &HashMap<ElementId, Arc<Element>>,
    step: impl Fn(&ElementId) -> Vec<Vec2>,
) -> HashMap<ElementId, Element> {
    from.iter()
        .map(|(id, e)| {
            let moved = step(id)
                .into_iter()
                .fold(Element::clone(e), |e, d| translated(&e, d));
            (id.clone(), moved)
        })
        .collect()
}

fn union_box(engine: &Engine) -> Rect {
    engine
        .document()
        .elements()
        .map(|e| shape_rect(&e.shape))
        .reduce(|a, b| a.union(b))
        .expect("elements")
}

fn select_all(engine: &mut Engine) {
    engine.select(SelectIntent::All).expect("select");
    assert_eq!(engine.selected().len(), engine.document().len());
}

fn move_by(engine: &mut Engine, dx: f64, dy: f64, coalesce: Option<&str>) -> Outcome {
    engine
        .dispatch(Action::MoveBy {
            delta: Vec2::new(dx, dy),
            coalesce: coalesce.map(|c| Coalesce(c.to_owned())),
        })
        .expect("move")
}

fn applied(outcome: Outcome) -> bool {
    matches!(outcome, Outcome::Applied { .. })
}

fn rect(name: &str, x: f64, y: f64, width: f64, height: f64, rotation: Option<f64>) -> Element {
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape: Shape::Rect(RectShape {
            base: base(name),
            origin: Point::new(x, y),
            size: Size::new(width, height),
            fill: "#336699".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation,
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
    common::engine_with(common::document_on(elements, width, height))
}

fn get(engine: &Engine, name: &str) -> Element {
    Element::clone(engine.document().get(&id(name)).expect("element"))
}

fn rect_of(engine: &Engine, name: &str) -> Rect {
    shape_rect(&get(engine, name).shape)
}

fn select(engine: &mut Engine, names: &[&str]) {
    engine
        .select(SelectIntent::Set(names.iter().map(|n| id(n)).collect()))
        .expect("select");
}

fn rotation(engine: &Engine, name: &str) -> Option<f64> {
    get(engine, name).shape.rotation()
}

fn turn_some(elements: Vec<Element>, angle: f64) -> Vec<Element> {
    elements
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            if let Shape::Rect(s) = &mut e.shape
                && i % 3 == 0
            {
                s.rotation = Some(angle + (i % 7) as f64);
            }
            e
        })
        .collect()
}

#[test]
fn moves_every_element_by_the_exact_stepwise_amount() {
    let mut engine = loaded_engine(make_elements(SIZE, 11));
    let start = snapshot(&engine);
    select_all(&mut engine);
    let steps = [Vec2::new(0.1, -0.3), Vec2::new(-0.7, 0.2)];
    for d in steps {
        assert!(applied(move_by(&mut engine, d.x, d.y, None)));
    }
    assert_eq!(values(&engine), shifted(&start, |_| steps.to_vec()));
    assert_eq!(engine.selection().bounds, Some(union_box(&engine)));
}

#[test]
fn undoes_a_large_move_to_the_same_elements_and_redoes_to_equal_values() {
    let mut engine = loaded_engine(make_elements(SIZE, 12));
    let start = snapshot(&engine);
    select_all(&mut engine);
    move_by(&mut engine, 3.0, -2.0, None);
    let moved = shifted(&start, |_| vec![Vec2::new(3.0, -2.0)]);
    engine.undo().expect("undo");
    for (id, e) in engine.document().elements().map(|e| (&e.id, e)) {
        assert!(Arc::ptr_eq(e, &start[id]));
    }
    engine.redo().expect("redo");
    assert_eq!(values(&engine), moved);
}

#[test]
fn merges_a_small_nudge_with_a_large_one_in_both_orders() {
    for large_first in [true, false] {
        let elements: Vec<Element> = make_elements(SIZE, 25)
            .into_iter()
            .enumerate()
            .map(|(i, e)| {
                let at = Point::new(100.0 + i as f64, 100.0 + i as f64 * 2.0);
                let shape = &e.shape;
                let anchor = shape_rect(shape).origin();
                translated(&e, at - anchor)
            })
            .collect();
        let mut engine = loaded_engine(elements);
        let start = snapshot(&engine);
        let few: Vec<ElementId> = engine.document().ids().take(40).cloned().collect();
        let nudge_all = |engine: &mut Engine| {
            select_all(engine);
            assert!(applied(move_by(engine, -3.0, 2.0, Some("nudge"))));
        };
        let nudge_few = |engine: &mut Engine| {
            engine
                .select(SelectIntent::Set(few.clone()))
                .expect("select");
            assert!(applied(move_by(engine, 5.0, -1.0, Some("nudge"))));
        };
        if large_first {
            nudge_all(&mut engine);
            nudge_few(&mut engine);
        } else {
            nudge_few(&mut engine);
            nudge_all(&mut engine);
        }
        assert_eq!(engine.history().undo_entries().len(), 1);
        let after = shifted(&start, |id| {
            if few.contains(id) {
                vec![Vec2::new(2.0, 1.0)]
            } else {
                vec![Vec2::new(-3.0, 2.0)]
            }
        });
        let near = |a: &HashMap<ElementId, Element>| {
            a.iter().all(|(id, e)| {
                let (x, y) = (shape_rect(&e.shape), shape_rect(&after[id].shape));
                (x.x0 - y.x0).abs() < 1e-9 && (x.y0 - y.y0).abs() < 1e-9
            })
        };
        assert!(near(&values(&engine)));
        engine.undo().expect("undo");
        assert_eq!(values(&engine), shifted(&start, |_| Vec::new()));
        engine.redo().expect("redo");
        assert!(near(&values(&engine)));
    }
}

#[test]
fn keeps_every_angle_through_a_move() {
    for count in [200, 2048 + 300] {
        let mut engine = loaded_engine(turn_some(make_elements(count, 5), 30.0));
        let angles = |engine: &Engine| -> HashMap<ElementId, Option<f64>> {
            engine
                .document()
                .elements()
                .map(|e| (e.id.clone(), e.shape.rotation()))
                .collect()
        };
        let before = angles(&engine);
        select_all(&mut engine);
        assert!(applied(move_by(&mut engine, 4.0, -3.0, None)));
        assert_eq!(angles(&engine), before);
        let bounds = engine.selection().bounds.expect("bounds");
        let want = union_box(&engine);
        for (a, b) in [
            (bounds.x0, want.x0),
            (bounds.y0, want.y0),
            (bounds.x1, want.x1),
            (bounds.y1, want.y1),
        ] {
            assert!((a - b).abs() < 1e-9);
        }
        engine.undo().expect("undo");
        assert_eq!(angles(&engine), before);
    }
}

#[test]
fn rejects_moves_and_turns_of_locked_members() {
    let mut a = rect("1", 10.0, 10.0, 20.0, 20.0, None);
    a.shape.base_mut().locked = true;
    let mut engine = engine_on(
        vec![a, rect("2", 50.0, 50.0, 20.0, 20.0, None)],
        1000.0,
        800.0,
    );
    select(&mut engine, &["1", "2"]);
    let locked = Err(EditError::Locked(vec![id("1")]));
    assert_eq!(
        engine.dispatch(Action::MoveBy {
            delta: Vec2::new(1.0, 1.0),
            coalesce: None
        }),
        locked
    );
    assert_eq!(
        engine.dispatch(Action::Rotate {
            by: Some(10.0),
            to: None,
            coalesce: None
        }),
        locked
    );
    assert_eq!(engine.dispatch(Action::Align(AlignTo::Left)), locked);
}

#[test]
fn clamps_nudges_sizes_duplicates_and_align() {
    let mut engine = engine_on(
        vec![
            rect("r0", 900.0, 700.0, 80.0, 80.0, None),
            rect("r1", 10.0, 10.0, 50.0, 50.0, None),
        ],
        1000.0,
        800.0,
    );
    let inside = |engine: &Engine, name: &str| {
        let r = rect_of(engine, name);
        r.x0 >= 0.0 && r.y0 >= 0.0 && r.x1 <= 1000.0 && r.y1 <= 800.0
    };
    select(&mut engine, &["r0"]);
    move_by(&mut engine, 100.0, 100.0, None);
    assert_eq!(
        rect_of(&engine, "r0"),
        Rect::new(920.0, 720.0, 1000.0, 800.0)
    );
    engine
        .dispatch(Action::Resize {
            width: Some(4000.0),
            height: None,
            coalesce: None,
        })
        .expect("resize");
    assert!(inside(&engine, "r0"));
    engine.dispatch(Action::Duplicate).expect("duplicate");
    let copy = engine.selected().ids()[0].clone();
    assert_ne!(copy, id("r0"));
    assert!(inside(&engine, &copy.0));
    select(&mut engine, &["r1"]);
    engine
        .dispatch(Action::Align(AlignTo::Right))
        .expect("align");
    assert_eq!(rect_of(&engine, "r1").x0, 950.0);
}

#[test]
fn leaves_old_elements_outside_the_canvas_as_they_are() {
    let mut engine = engine_on(
        vec![rect("r0", 1500.0, 900.0, 100.0, 100.0, None)],
        1000.0,
        800.0,
    );
    engine
        .dispatch(Action::Patch {
            ids: Some(vec![id("r0")]),
            patch: Patch {
                fill: Some("#ff0000".parse().expect("paint")),
                ..Patch::default()
            },
            label: "Fill".to_owned(),
            coalesce: None,
        })
        .expect("patch");
    assert_eq!(
        rect_of(&engine, "r0"),
        Rect::new(1500.0, 900.0, 1600.0, 1000.0)
    );
}

#[test]
fn turns_one_shape_about_its_centre_in_one_step() {
    let mut engine = loaded_engine(vec![rect("1", 100.0, 100.0, 200.0, 100.0, None)]);
    select(&mut engine, &["1"]);
    let steps = engine.history().undo_entries().len();
    engine
        .dispatch(Action::Rotate {
            by: Some(90.0),
            to: None,
            coalesce: None,
        })
        .expect("rotate");
    let Shape::Rect(r) = get(&engine, "1").shape else {
        panic!("rect");
    };
    assert_eq!(
        (r.origin, r.size),
        (Point::new(100.0, 100.0), Size::new(200.0, 100.0))
    );
    assert_eq!(r.rotation, Some(90.0));
    assert_eq!(engine.history().undo_entries().len(), steps + 1);
    engine.undo().expect("undo");
    assert_eq!(rotation(&engine, "1"), None);
}

#[test]
fn turns_circles_with_other_shapes() {
    let mut engine = loaded_engine(vec![
        circle("1", 100.0, 100.0, 20.0),
        rect("2", 200.0, 80.0, 40.0, 40.0, None),
    ]);
    select_all(&mut engine);
    engine
        .dispatch(Action::Rotate {
            by: Some(90.0),
            to: None,
            coalesce: None,
        })
        .expect("rotate");
    let Shape::Circle(c) = get(&engine, "1").shape else {
        panic!("circle");
    };
    assert_eq!((c.center, c.r), (Point::new(160.0, 40.0), 20.0));
    assert_eq!(rotation(&engine, "2"), Some(90.0));
}

#[test]
fn does_not_turn_circles_alone_and_sets_rotation_on_turnable_shapes() {
    let mut engine = loaded_engine(vec![
        circle("1", 100.0, 100.0, 20.0),
        rect("2", 200.0, 80.0, 40.0, 40.0, None),
    ]);
    select(&mut engine, &["1"]);
    let turn = |engine: &mut Engine, by: Option<f64>, to: Option<f64>| {
        engine
            .dispatch(Action::Rotate {
                by,
                to,
                coalesce: None,
            })
            .expect("rotate")
    };
    assert_eq!(turn(&mut engine, Some(45.0), None), Outcome::Unchanged);
    select_all(&mut engine);
    assert!(applied(turn(&mut engine, None, Some(400.0))));
    assert_eq!(rotation(&engine, "2"), Some(40.0));
    assert_eq!(turn(&mut engine, None, Some(40.0)), Outcome::Unchanged);
    assert!(applied(turn(&mut engine, None, Some(0.0))));
    assert_eq!(rotation(&engine, "2"), None);
}

#[test]
fn resizes_one_turned_shape_from_its_corner() {
    let mut engine = loaded_engine(vec![rect("1", 100.0, 100.0, 200.0, 100.0, Some(90.0))]);
    select(&mut engine, &["1"]);
    engine
        .dispatch(Action::Resize {
            width: Some(100.0),
            height: None,
            coalesce: None,
        })
        .expect("resize");
    let Shape::Rect(r) = get(&engine, "1").shape else {
        panic!("rect");
    };
    assert_eq!(r.size, Size::new(100.0, 100.0));
    assert_eq!(r.rotation, Some(90.0));
    assert_eq!(r.origin, Point::new(150.0, 50.0));
}

#[test]
fn places_the_selection_box_at_a_point() {
    let mut engine = loaded_engine(vec![
        rect("1", 100.0, 100.0, 20.0, 20.0, None),
        rect("2", 150.0, 130.0, 20.0, 20.0, None),
    ]);
    select_all(&mut engine);
    engine
        .dispatch(Action::Place {
            x: Some(300.0),
            y: None,
            coalesce: None,
        })
        .expect("place");
    assert_eq!(rect_of(&engine, "1").origin(), Point::new(300.0, 100.0));
    assert_eq!(rect_of(&engine, "2").origin(), Point::new(350.0, 130.0));
}

fn order(engine: &Engine) -> Vec<String> {
    engine.document().ids().map(|id| id.0.clone()).collect()
}

fn ladder(count: usize) -> Engine {
    let elements = (0..count)
        .map(|i| {
            let mut e = rect(&format!("e{i}"), 10.0 * i as f64, 0.0, 5.0, 5.0, None);
            e.order_key = order_key(i);
            e
        })
        .collect();
    loaded_engine(elements)
}

#[test]
fn reorders_the_selection_one_step_and_to_the_ends() {
    let mut engine = ladder(5);
    select(&mut engine, &["e1", "e2"]);
    engine
        .dispatch(Action::Reorder(Reorder::Forward))
        .expect("forward");
    assert_eq!(order(&engine), ["e0", "e3", "e1", "e2", "e4"]);
    engine
        .dispatch(Action::Reorder(Reorder::Front))
        .expect("front");
    assert_eq!(order(&engine), ["e0", "e3", "e4", "e1", "e2"]);
    assert_eq!(
        engine.dispatch(Action::Reorder(Reorder::Forward)),
        Ok(Outcome::Unchanged)
    );
    engine
        .dispatch(Action::Reorder(Reorder::Back))
        .expect("back");
    assert_eq!(order(&engine), ["e1", "e2", "e0", "e3", "e4"]);
    engine
        .dispatch(Action::Reorder(Reorder::Backward))
        .expect("backward");
    assert_eq!(order(&engine), ["e1", "e2", "e0", "e3", "e4"]);
}

#[test]
fn restacks_the_selection_next_to_a_target() {
    let mut engine = ladder(5);
    select(&mut engine, &["e0", "e1"]);
    engine
        .dispatch(Action::Restack {
            id: id("e1"),
            target: id("e3"),
            side: Side::Above,
        })
        .expect("restack");
    assert_eq!(order(&engine), ["e2", "e3", "e0", "e1", "e4"]);
    assert_eq!(engine.selected().ids(), [id("e0"), id("e1")]);
    assert_eq!(
        engine.dispatch(Action::Restack {
            id: id("e0"),
            target: id("e3"),
            side: Side::Above,
        }),
        Ok(Outcome::Unchanged)
    );
    engine
        .dispatch(Action::Restack {
            id: id("e4"),
            target: id("e2"),
            side: Side::Below,
        })
        .expect("restack");
    assert_eq!(order(&engine), ["e4", "e2", "e3", "e0", "e1"]);
}

#[test]
fn duplicates_above_the_top_with_fresh_names() {
    let mut engine = ladder(3);
    select(&mut engine, &["e2", "e0"]);
    engine.dispatch(Action::Duplicate).expect("duplicate");
    let copies = engine.selected().ids().to_vec();
    assert_eq!(copies.len(), 2);
    let ids = order(&engine);
    assert_eq!(&ids[..3], ["e0", "e1", "e2"]);
    assert_eq!(ids[3..], [copies[0].0.clone(), copies[1].0.clone()]);
    let names: Vec<_> = copies
        .iter()
        .map(|c| {
            engine
                .document()
                .get(c)
                .expect("copy")
                .shape
                .base()
                .name
                .clone()
        })
        .collect();
    assert_eq!(names, ["e0_1", "e2_1"]);
    assert_eq!(
        rect_of(&engine, &copies[0].0).origin(),
        Point::new(10.0, 10.0)
    );
}

#[test]
fn grows_the_canvas_around_held_elements() {
    let mut engine = engine_on(
        vec![rect("1", 100.0, 100.0, 300.5, 50.0, None)],
        1000.0,
        800.0,
    );
    engine
        .dispatch(Action::Canvas {
            width: Some(50.0),
            height: Some(-5.0),
            color: None,
        })
        .expect("canvas");
    let frame = engine.document().canvas().frame;
    assert_eq!(frame, Frame::new(0.0, 0.0, 401.0, 150.0));
    assert_eq!(engine.history().undo_label(), Some("Canvas"));
}

#[test]
fn adds_shapes_above_the_top_and_selects_them() {
    let mut engine = ladder(2);
    let shape = rect("x", 1.0, 2.0, 3.0, 4.0, None).shape;
    engine
        .dispatch(Action::Add {
            shapes: vec![shape.clone(), shape],
            label: "Add".to_owned(),
        })
        .expect("add");
    assert_eq!(engine.selected().len(), 2);
    let ids = order(&engine);
    assert_eq!(
        &ids[2..],
        [
            engine.selected().ids()[0].0.clone(),
            engine.selected().ids()[1].0.clone()
        ]
    );
}

fn text(name: &str, rotation: Option<f64>) -> Element {
    let mut shape = text_shape(name, "label", Point::new(100.0, 100.0));
    if let Shape::Text(s) = &mut shape {
        s.rotation = rotation;
    }
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape,
    }
}

fn edit_text(name: &str, text: &str, top: f64, size: Size) -> Action {
    Action::EditText {
        id: id(name),
        text: text.to_owned(),
        top,
        size,
        label: "Edit text".to_owned(),
    }
}

fn text_of(engine: &Engine, name: &str) -> (String, Point, Size) {
    match &engine.document().get(&id(name)).expect("text").shape {
        Shape::Text(s) => (s.text.clone(), s.origin, s.size),
        _ => panic!("not text"),
    }
}

#[test]
fn editing_text_sets_the_text_box_and_top_in_one_undo_step() {
    let mut engine = loaded_engine(vec![text("t", None)]);
    assert_eq!(
        engine.dispatch(edit_text("t", "hello", 90.0, Size::new(120.0, 10.0))),
        Ok(Outcome::Applied {
            label: "Edit text".to_owned()
        })
    );
    assert_eq!(
        text_of(&engine, "t"),
        (
            "hello".to_owned(),
            Point::new(100.0, 90.0),
            Size::new(120.0, 14.0)
        )
    );
    assert_eq!(
        engine.dispatch(Action::Undo),
        Ok(Outcome::Applied {
            label: "Edit text".to_owned()
        })
    );
    assert_eq!(
        text_of(&engine, "t"),
        (
            "label".to_owned(),
            Point::new(100.0, 100.0),
            Size::new(80.0, 20.0)
        )
    );
}

#[test]
fn turned_text_keeps_its_turned_top_left_corner() {
    let mut engine = loaded_engine(vec![text("t", Some(90.0))]);
    engine
        .dispatch(edit_text("t", "hi", 0.0, Size::new(40.0, 30.0)))
        .expect("edit");
    assert_eq!(
        text_of(&engine, "t"),
        (
            "hi".to_owned(),
            Point::new(115.0, 75.0),
            Size::new(40.0, 30.0)
        )
    );
}

#[test]
fn empty_text_deletes_the_shape_and_clears_the_selection() {
    let mut engine = loaded_engine(vec![text("t", None), rect("r", 0.0, 0.0, 10.0, 10.0, None)]);
    engine
        .select(SelectIntent::Set(vec![id("t"), id("r")]))
        .expect("select");
    assert_eq!(
        engine.dispatch(edit_text("t", "", 100.0, Size::new(10.0, 10.0))),
        Ok(Outcome::Applied {
            label: "Delete".to_owned()
        })
    );
    assert!(engine.document().get(&id("t")).is_none());
    assert!(engine.document().get(&id("r")).is_some());
    assert!(engine.selected().ids().is_empty());
}

#[test]
fn editing_missing_text_is_invalid() {
    let mut engine = loaded_engine(vec![text("t", None)]);
    assert_eq!(
        engine.dispatch(edit_text("gone", "x", 0.0, Size::new(10.0, 10.0))),
        Err(EditError::Invalid(InvalidReason::Missing(id("gone"))))
    );
}

#[test]
fn a_point_snaps_to_every_shape_even_the_selected_one() {
    let mut engine = loaded_engine(vec![rect("r", 100.0, 100.0, 50.0, 50.0, None)]);
    let want = PointSnap {
        at: Point::new(100.0, 300.0),
        x: Some(100.0),
        y: None,
    };
    assert_eq!(engine.snap_point(Point::new(102.0, 300.0), 1.0), want);
    engine
        .select(SelectIntent::Set(vec![id("r")]))
        .expect("select");
    assert_eq!(engine.snap_point(Point::new(102.0, 300.0), 1.0), want);
    assert_eq!(engine.snap_point(Point::new(110.0, 300.0), 1.0).x, None);
    assert_eq!(
        engine.snap_point(Point::new(110.0, 300.0), 0.5).x,
        Some(100.0)
    );
}

#[test]
fn a_point_stays_put_when_snap_is_off() {
    let mut engine = loaded_engine(vec![rect("r", 100.0, 100.0, 50.0, 50.0, None)]);
    engine.dispatch(Action::Snap(false)).expect("snap");
    assert_eq!(
        engine.snap_point(Point::new(102.0, 300.0), 1.0),
        PointSnap {
            at: Point::new(102.0, 300.0),
            x: None,
            y: None,
        }
    );
}

#[test]
fn a_point_snap_sees_a_new_shape() {
    let mut engine = loaded_engine(vec![rect("r", 100.0, 100.0, 50.0, 50.0, None)]);
    assert_eq!(engine.snap_point(Point::new(402.0, 300.0), 1.0).x, None);
    engine
        .dispatch(Action::Add {
            shapes: vec![rect("s", 400.0, 400.0, 10.0, 10.0, None).shape],
            label: "Add".to_owned(),
        })
        .expect("add");
    assert_eq!(
        engine.snap_point(Point::new(402.0, 300.0), 1.0).x,
        Some(400.0)
    );
}

fn path(name: &str) -> Element {
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape: Shape::Path(PathShape {
            base: base(name),
            origin: Point::new(10.0, 10.0),
            path: polyline(&[Point::ZERO, Point::new(40.0, 0.0)]),
            closed: false,
            fill: Paint::None,
            stroke: Paint::None,
            stroke_width: 2.0,
            bindable: true,
        }),
    }
}

fn closed_path() -> PathData {
    let mut data = polyline(&[Point::ZERO, Point::new(40.0, 0.0), Point::new(40.0, 30.0)]);
    data.nodes.push(Node {
        segment: Segment::Close,
        points: [Point::ZERO; 3],
        meta: 0,
    });
    data
}

fn replace_path(before: &Element, data: PathData) -> Action {
    Action::ReplacePath {
        id: before.id.clone(),
        before: Box::new(before.clone()),
        path: data,
        label: "Close path".to_owned(),
    }
}

fn path_of(engine: &Engine, name: &str) -> (PathData, bool) {
    match &get(engine, name).shape {
        Shape::Path(s) => (s.path.clone(), s.closed),
        _ => panic!("not a path"),
    }
}

#[test]
fn replacing_a_path_sets_the_path_and_closed_and_selects_it() {
    let before = path("p");
    let mut engine = loaded_engine(vec![before.clone(), rect("r", 0.0, 0.0, 10.0, 10.0, None)]);
    engine
        .select(SelectIntent::Set(vec![id("r")]))
        .expect("select");
    assert_eq!(
        engine.dispatch(replace_path(&before, closed_path())),
        Ok(Outcome::Applied {
            label: "Close path".to_owned()
        })
    );
    assert_eq!(path_of(&engine, "p"), (closed_path(), true));
    assert_eq!(engine.selected().ids(), [id("p")]);
    engine.undo().expect("undo");
    assert_eq!(**engine.document().get(&id("p")).expect("path"), before);
}

#[test]
fn an_open_path_stays_open() {
    let before = path("p");
    let mut engine = loaded_engine(vec![before.clone()]);
    let longer = polyline(&[Point::ZERO, Point::new(40.0, 0.0), Point::new(80.0, 5.0)]);
    engine
        .dispatch(replace_path(&before, longer.clone()))
        .expect("replace");
    assert_eq!(path_of(&engine, "p"), (longer, false));
}

#[test]
fn replacing_a_changed_missing_or_other_shape_is_stale() {
    let before = path("p");
    let other = rect("r", 0.0, 0.0, 10.0, 10.0, None);
    let mut engine = loaded_engine(vec![before.clone(), other.clone()]);
    let mut changed = before.clone();
    changed.shape.base_mut().name = "q".to_owned();
    assert_eq!(
        engine.dispatch(replace_path(&changed, closed_path())),
        Err(EditError::Stale)
    );
    let mut gone = before.clone();
    gone.id = id("gone");
    assert_eq!(
        engine.dispatch(replace_path(&gone, closed_path())),
        Err(EditError::Stale)
    );
    assert_eq!(
        engine.dispatch(replace_path(&other, closed_path())),
        Err(EditError::Stale)
    );
    assert_eq!(**engine.document().get(&id("p")).expect("path"), before);
}

#[test]
fn replacing_a_locked_or_hidden_path_is_rejected() {
    let mut locked = path("l");
    locked.shape.base_mut().locked = true;
    let mut hidden = path("h");
    hidden.shape.base_mut().visible = false;
    let mut engine = loaded_engine(vec![locked.clone(), hidden.clone()]);
    assert_eq!(
        engine.dispatch(replace_path(&locked, closed_path())),
        Err(EditError::Locked(vec![id("l")]))
    );
    assert_eq!(
        engine.dispatch(replace_path(&hidden, closed_path())),
        Err(EditError::Locked(vec![id("h")]))
    );
}
