use kurbo::{Point, Vec2};
use mappd_fake_engine::{Call, FakeEngine};
use mappd_model::doc::{ElementId, ShapeKind};
use mappd_model::engine::{
    Action, Changes, EditError, Engine, EngineMode, Flag, GestureIntent, GestureSample, Outcome,
    ROWS_PAGE, RowFilter, SelectIntent, Slice,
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
    assert_eq!(doc.mode, EngineMode::Ready);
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
