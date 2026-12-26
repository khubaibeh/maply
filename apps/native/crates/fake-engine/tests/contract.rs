use std::time::Duration;

use kurbo::{Point, Size, Vec2};
use mappd_fake_engine::{Call, FakeEngine, sample_document};
use mappd_model::doc::{
    Base, Document, Element, ElementId, Node, NotBindable, Paint, PathData, PathShape, Segment,
    Shape, ShapeKind, TextShape,
};
use mappd_model::engine::{
    Action, Changes, EditError, Engine, EngineMode, Flag, GestureIntent, GestureKind,
    GestureSample, GridQuery, InvalidReason, Keep, Outcome, PointSnap, Prepared, ROWS_PAGE,
    Resources, RowFilter, SelectIntent, Slice, Stamp,
};

fn engine() -> Box<dyn Engine> {
    Box::new(FakeEngine::sample())
}

#[test]
fn the_fake_satisfies_the_trait_with_sample_data() {
    let engine = engine();
    let doc = engine.doc();
    assert_eq!(doc.name, "Plan B");
    assert_eq!(doc.total, 122);
    assert_eq!(engine.mode(), EngineMode::Ready);
    assert!(engine.snap());
    assert!(doc.kinds.get(ShapeKind::Image) >= 1);
    assert_eq!(engine.camera().zoom, 2.0);
    assert_eq!(engine.grid().headers, ["name", "room"]);
    let mut painted = 0;
    engine.paint_order(&mut |_| painted += 1);
    assert_eq!(painted, 122);
}

#[test]
fn rows_page_and_filter() {
    let engine = engine();
    let first = engine.rows(&RowFilter::default(), 0);
    assert_eq!(first.total, 122);
    assert_eq!(first.rows.len(), ROWS_PAGE);
    let second = engine.rows(&RowFilter::default(), 1);
    assert_eq!(second.start, ROWS_PAGE);
    assert_eq!(second.rows.len(), 122 - ROWS_PAGE);
    let images = engine.rows(
        &RowFilter {
            kinds: vec![ShapeKind::Image],
            ..RowFilter::default()
        },
        0,
    );
    assert!(images.rows.iter().all(|r| r.kind == ShapeKind::Image));
    let named = engine.rows(
        &RowFilter {
            search: "PHOTO".to_owned(),
            ..RowFilter::default()
        },
        0,
    );
    assert_eq!(named.rows[0].name, "photo_1");
}

#[test]
fn actions_are_recorded_and_notify() {
    let mut fake = FakeEngine::sample();
    assert_eq!(fake.take_changes(), Changes::ALL);
    assert!(fake.take_changes().is_empty());
    let pick = vec![ElementId("e0".to_owned()), ElementId("e1".to_owned())];
    let select = Action::Select(SelectIntent::Set(pick.clone()));
    assert_eq!(fake.dispatch(select.clone()), Ok(Outcome::Unchanged));
    let changes = fake.take_changes();
    assert!(changes.contains(Slice::Selection) && !changes.contains(Slice::Camera));
    assert_eq!(fake.selection().size, 2);
    assert_eq!(fake.selection().primary, Some(pick[1].clone()));
    let before = fake.versions().get(Slice::Doc);
    assert!(matches!(
        fake.dispatch(Action::Toggle(Flag::Locked)),
        Ok(Outcome::Applied { .. })
    ));
    assert!(fake.take_changes().contains(Slice::Doc));
    assert_eq!(fake.versions().get(Slice::Doc), before + 1);
    assert!(fake.selection().locked);
    let nudge = Action::MoveBy {
        delta: Vec2::new(1.0, 0.0),
        coalesce: None,
    };
    assert_eq!(fake.dispatch(nudge.clone()), Ok(Outcome::Unchanged));
    assert_eq!(
        fake.calls(),
        [
            Call::Dispatch(select),
            Call::Dispatch(Action::Toggle(Flag::Locked)),
            Call::Dispatch(nudge)
        ]
    );
}

#[test]
fn read_only_refuses_edits() {
    let mut fake = FakeEngine::sample();
    fake.set_mode(EngineMode::ReadOnly);
    assert_eq!(fake.dispatch(Action::Remove), Err(EditError::ReadOnly));
    assert_eq!(
        fake.dispatch(Action::Select(SelectIntent::All)),
        Ok(Outcome::Unchanged)
    );
    assert_eq!(
        fake.start_gesture(GestureIntent::Move { at: Point::ZERO }),
        Err(EditError::ReadOnly)
    );
}

#[test]
fn gestures_and_picks() {
    let mut fake = FakeEngine::sample();
    let id = fake
        .start_gesture(GestureIntent::Marquee { at: Point::ZERO })
        .expect("gesture starts");
    let sample = GestureSample {
        at: Point::new(5.0, 5.0),
        shift: false,
        alt: false,
        mods: false,
        value: None,
    };
    fake.move_gesture(id, sample).expect("gesture moves");
    assert_eq!(fake.commit_gesture(id, None), Ok(Outcome::Unchanged));
    assert!(fake.take_changes().contains(Slice::Gesture));
    let image = fake
        .element(&ElementId("e120".to_owned()))
        .expect("image exists");
    assert_eq!(image.shape.kind(), ShapeKind::Image);
    assert!(
        fake.query_rect(kurbo::Rect::new(-1e6, -1e6, 1e6, 1e6), 10)
            .len()
            == 10
    );
}

struct Stranger;

impl Prepared for Stranger {
    fn base_generation(&self) -> u64 {
        0
    }

    fn base_revision(&self) -> u64 {
        0
    }

    fn keep(&self) -> Keep {
        Keep::Fresh
    }

    fn done(&self) -> bool {
        true
    }

    fn step(&mut self, _budget: Duration) -> bool {
        true
    }

    fn cancel(&mut self) {}
}

#[test]
fn every_slice_carries_generation_and_revision() {
    let mut fake = FakeEngine::sample();
    let start = fake.stamp();
    assert!(
        fake.dispatch(Action::RenameProject("Next".to_owned()))
            .is_ok()
    );
    let stamp = fake.stamp();
    assert_eq!(stamp.generation, start.generation);
    assert_eq!(stamp.revision, start.revision + 1);
    let doc = fake.doc();
    let selection = fake.selection();
    let points = fake.points();
    let rows = fake.rows(&RowFilter::default(), 0);
    let grid = fake.grid();
    let page = fake.grid_rows(&GridQuery::default(), 0);
    let resources = fake.resources();
    let gesture = fake.gesture();
    for (generation, revision) in [
        (doc.generation, doc.revision),
        (selection.generation, selection.revision),
        (points.generation, points.revision),
        (rows.generation, rows.revision),
        (grid.generation, grid.revision),
        (page.generation, page.revision),
        (resources.generation, resources.revision),
        (gesture.generation, gesture.revision),
    ] {
        assert_eq!(
            Stamp {
                generation,
                revision
            },
            stamp
        );
    }
    assert!(selection.summary_ready);
}

#[test]
fn the_gesture_slice_reports_the_running_gesture() {
    let mut fake = FakeEngine::sample();
    assert!(!fake.gesture().active());
    fake.take_changes();
    let id = fake
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("gesture starts");
    assert!(fake.take_changes().contains(Slice::Gesture));
    let running = fake.gesture();
    assert!(running.active());
    assert_eq!(running.kind, Some(GestureKind::Move));
    assert_eq!(
        Stamp {
            generation: running.generation,
            revision: running.revision
        },
        fake.stamp()
    );
    fake.cancel_gesture(id);
    assert!(fake.take_changes().contains(Slice::Gesture));
    assert!(!fake.gesture().active());
}

#[test]
fn resources_read_back_and_notify() {
    let mut fake = FakeEngine::sample();
    fake.take_changes();
    assert_eq!(fake.resources().resources, Resources::default());
    assert!(fake.resources().resources.fonts_ready);
    let next = Resources {
        fonts_ready: false,
        pending_images: 3,
    };
    fake.set_resources(next);
    assert_eq!(fake.resources().resources, next);
    assert!(fake.take_changes().contains(Slice::Resources));
}

#[test]
fn prepare_then_install_swaps_the_document() {
    let mut fake = FakeEngine::sample();
    let before = fake.stamp().generation;
    let mut prepared = fake.prepare(Document::new_untitled(), Keep::Fresh);
    assert!(!prepared.done());
    assert_eq!(prepared.base_generation(), before);
    let early = fake.prepare(Document::new_untitled(), Keep::Fresh);
    assert_eq!(fake.install(early).err(), Some(EditError::Busy));
    assert!(prepared.step(Duration::from_millis(8)));
    let generation = fake.install(prepared).expect("install works");
    assert_eq!(generation, before + 1);
    assert_eq!(fake.doc().name, "Untitled");
    assert_eq!(fake.doc().total, 0);
    assert!(fake.document_assets().is_empty());
    assert_eq!(fake.take_changes(), Changes::ALL);
}

#[test]
fn install_refuses_stale_foreign_and_closed() {
    let mut fake = FakeEngine::sample();
    let mut kept = fake.prepare(Document::new_untitled(), Keep::Session);
    kept.step(Duration::ZERO);
    assert!(fake.dispatch(Action::Select(SelectIntent::All)).is_ok());
    assert_eq!(fake.install(kept).err(), Some(EditError::Stale));
    assert_eq!(
        fake.install(Box::new(Stranger)).err(),
        Some(EditError::Invalid(InvalidReason::ForeignPrepare))
    );
    let mut cancelled = fake.prepare(Document::new_untitled(), Keep::Fresh);
    cancelled.cancel();
    assert!(!cancelled.step(Duration::ZERO));
    assert_eq!(fake.install(cancelled).err(), Some(EditError::Busy));
    fake.close();
    assert_eq!(fake.mode(), EngineMode::Closed);
    let mut late = fake.prepare(Document::new_untitled(), Keep::Fresh);
    late.step(Duration::ZERO);
    assert_eq!(fake.install(late).err(), Some(EditError::Closed));
}

#[test]
fn session_keep_holds_surviving_ids() {
    let mut fake = FakeEngine::sample();
    let pick = vec![ElementId("e0".to_owned())];
    assert!(
        fake.dispatch(Action::Select(SelectIntent::Set(pick.clone())))
            .is_ok()
    );
    let (document, _) = sample_document();
    let mut kept = fake.prepare(document, Keep::Session);
    kept.step(Duration::ZERO);
    fake.install(kept).expect("install works");
    assert_eq!(fake.selection().primary, Some(pick[0].clone()));
}

#[test]
fn mode_change_ends_a_forbidden_gesture() {
    let mut fake = FakeEngine::sample();
    let first = fake
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("gesture starts");
    let mut prepared = fake.prepare(Document::new_untitled(), Keep::Fresh);
    prepared.step(Duration::ZERO);
    assert_eq!(fake.install(prepared).err(), Some(EditError::Busy));
    fake.set_mode(EngineMode::ReadOnly);
    fake.set_mode(EngineMode::Ready);
    let second = fake
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("gesture starts again");
    assert_ne!(first, second);
    fake.end_session();
    assert!(fake.calls().contains(&Call::EndSession));
}

#[test]
fn image_assets_are_listed() {
    let fake = FakeEngine::sample();
    let assets = fake.document_assets();
    assert!(!assets.is_empty());
    assert_eq!(
        fake.live_assets(),
        assets
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>()
    );
}

#[test]
fn mode_change_keeps_a_gesture_the_new_mode_allows() {
    let mut fake = FakeEngine::sample();
    let marquee = fake
        .start_gesture(GestureIntent::Marquee { at: Point::ZERO })
        .expect("marquee starts");
    fake.take_changes();
    fake.set_mode(EngineMode::ReadOnly);
    let changes = fake.take_changes();
    assert!(changes.contains(Slice::Access));
    assert!(!changes.contains(Slice::Gesture));
    assert_eq!(fake.commit_gesture(marquee, None), Ok(Outcome::Unchanged));
    let marquee = fake
        .start_gesture(GestureIntent::Marquee { at: Point::ZERO })
        .expect("marquee starts in read-only");
    fake.set_mode(EngineMode::Loading);
    assert!(fake.take_changes().contains(Slice::Gesture));
    fake.set_mode(EngineMode::Ready);
    assert_ne!(
        fake.start_gesture(GestureIntent::Marquee { at: Point::ZERO }),
        Ok(marquee)
    );
}

#[test]
fn snap_is_an_access_read() {
    let mut fake = FakeEngine::sample();
    fake.take_changes();
    assert_eq!(fake.dispatch(Action::Snap(false)), Ok(Outcome::Unchanged));
    assert!(!fake.snap());
    assert_eq!(fake.take_changes(), Changes::of(&[Slice::Access]));
}

#[test]
fn the_snapshot_is_the_document() {
    let (document, _) = sample_document();
    assert_eq!(FakeEngine::sample().snapshot(), document);
}

fn with_text() -> FakeEngine {
    let (mut document, camera) = sample_document();
    document.elements.push(Element {
        id: ElementId("note".to_owned()),
        order_key: "zz".to_owned(),
        shape: Shape::Text(TextShape {
            base: Base {
                name: "note".to_owned(),
                locked: false,
                visible: true,
            },
            origin: Point::new(10.0, 20.0),
            size: Size::new(80.0, 20.0),
            text: "label".to_owned(),
            font_size: 14.0,
            fill: "#000000".parse().expect("paint"),
            bindable: NotBindable,
            rotation: None,
        }),
    });
    FakeEngine::new(document, camera)
}

fn edit_text(text: &str) -> Action {
    Action::EditText {
        id: ElementId("note".to_owned()),
        text: text.to_owned(),
        top: 15.0,
        size: Size::new(50.0, 10.0),
        label: "Edit text".to_owned(),
    }
}

#[test]
fn editing_text_sets_the_text_box_and_top() {
    let mut fake = with_text();
    assert_eq!(
        fake.dispatch(edit_text("hello")),
        Ok(Outcome::Applied {
            label: "Edit text".to_owned()
        })
    );
    let note = fake.snapshot().elements.pop().expect("note");
    let Shape::Text(shape) = note.shape else {
        panic!("not text");
    };
    assert_eq!(shape.text, "hello");
    assert_eq!(shape.origin, Point::new(10.0, 15.0));
    assert_eq!(shape.size, Size::new(50.0, 14.0));
}

#[test]
fn empty_text_deletes_the_shape() {
    let mut fake = with_text();
    fake.dispatch(Action::Select(SelectIntent::Set(vec![ElementId(
        "note".to_owned(),
    )])))
    .expect("select");
    assert_eq!(
        fake.dispatch(edit_text("")),
        Ok(Outcome::Applied {
            label: "Delete".to_owned()
        })
    );
    assert!(fake.snapshot().elements.iter().all(|e| e.id.0 != "note"));
    assert_eq!(fake.selection().size, 0);
}

#[test]
fn editing_missing_text_is_invalid() {
    let mut fake = FakeEngine::sample();
    assert_eq!(
        fake.dispatch(edit_text("x")),
        Err(EditError::Invalid(InvalidReason::Missing(ElementId(
            "note".to_owned()
        ))))
    );
}

#[test]
fn the_fake_point_snap_leaves_the_point() {
    let at = Point::new(3.0, 4.0);
    assert_eq!(
        FakeEngine::sample().snap_point(at, 1.0),
        PointSnap {
            at,
            x: None,
            y: None,
        }
    );
}

fn node(segment: Segment, x: f64, y: f64) -> Node {
    Node {
        segment,
        points: [Point::new(x, y); 3],
        meta: 0,
    }
}

fn line() -> Element {
    Element {
        id: ElementId("line".to_owned()),
        order_key: "zz".to_owned(),
        shape: Shape::Path(PathShape {
            base: Base {
                name: "line".to_owned(),
                locked: false,
                visible: true,
            },
            origin: Point::new(10.0, 20.0),
            path: PathData {
                nodes: vec![
                    node(Segment::Move, 0.0, 0.0),
                    node(Segment::Line, 40.0, 0.0),
                ],
            },
            closed: false,
            fill: Paint::None,
            stroke: Paint::None,
            stroke_width: 2.0,
            bindable: true,
        }),
    }
}

fn with_line(before: &Element) -> FakeEngine {
    let (mut document, camera) = sample_document();
    document.elements.push(before.clone());
    FakeEngine::new(document, camera)
}

fn closed() -> PathData {
    PathData {
        nodes: vec![
            node(Segment::Move, 0.0, 0.0),
            node(Segment::Line, 40.0, 0.0),
            node(Segment::Line, 40.0, 30.0),
            node(Segment::Close, 0.0, 0.0),
        ],
    }
}

fn replace_path(before: &Element) -> Action {
    Action::ReplacePath {
        id: before.id.clone(),
        before: Box::new(before.clone()),
        path: closed(),
        label: "Close path".to_owned(),
    }
}

#[test]
fn replacing_a_path_closes_it_and_selects_it() {
    let before = line();
    let mut fake = with_line(&before);
    assert_eq!(
        fake.dispatch(replace_path(&before)),
        Ok(Outcome::Applied {
            label: "Close path".to_owned()
        })
    );
    let after = fake.snapshot().elements.pop().expect("line");
    let Shape::Path(shape) = after.shape else {
        panic!("not a path");
    };
    assert_eq!(shape.path, closed());
    assert!(shape.closed);
    assert_eq!(fake.selection().size, 1);
    assert_eq!(fake.selection().primary, Some(before.id));
}

#[test]
fn replacing_a_changed_or_locked_path_is_rejected() {
    let before = line();
    let mut fake = with_line(&before);
    let mut changed = before.clone();
    changed.shape.base_mut().name = "other".to_owned();
    assert_eq!(fake.dispatch(replace_path(&changed)), Err(EditError::Stale));
    let mut locked = before.clone();
    locked.shape.base_mut().locked = true;
    let mut fake = with_line(&locked);
    assert_eq!(
        fake.dispatch(replace_path(&locked)),
        Err(EditError::Locked(vec![locked.id.clone()]))
    );
}
