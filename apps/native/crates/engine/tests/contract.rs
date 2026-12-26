use std::time::Duration;

use kurbo::Point;
use mappd_engine::engine::{Engine, Ids, Options};
use mappd_fake_engine::sample_document;
use mappd_model::doc::{ElementId, Paint, ShapeKind};
use mappd_model::engine::{
    Action, Changes, Coalesce, EditError, Engine as Contract, EngineMode, Field, FieldValue, Flag,
    GestureIntent, Keep, Outcome, Patch, ROWS_PAGE, RowFilter, SameBy, Scalar, SelectIntent, Slice,
};

fn sample() -> Engine {
    let mut engine = Engine::new(Options { ids: Ids::new("n") });
    let (document, camera) = sample_document();
    let mut prepared = engine.prepare(document, Keep::Fresh);
    assert!(prepared.step(Duration::MAX));
    engine.install(prepared).expect("install");
    engine.set_mode(EngineMode::Ready);
    if let Some(camera) = camera {
        engine.move_camera(camera);
    }
    engine
}

fn id(text: &str) -> ElementId {
    ElementId(text.to_owned())
}

fn select(engine: &mut Engine, intent: SelectIntent) {
    assert_eq!(
        engine.dispatch(Action::Select(intent)),
        Ok(Outcome::Unchanged)
    );
}

fn applied(label: &str) -> Result<Outcome, EditError> {
    Ok(Outcome::Applied {
        label: label.to_owned(),
    })
}

fn fill(engine: &Engine) -> Option<FieldValue> {
    engine.selection().fields.get(&Field::Fill).cloned()
}

fn red() -> Paint {
    "#ff0000".parse().expect("paint")
}

#[test]
fn loads_the_sample_through_the_trait() {
    let mut engine = sample();
    let boxed: &mut dyn Contract = &mut engine;
    let doc = boxed.doc();
    assert_eq!(doc.name, "Plan B");
    assert_eq!(doc.total, 122);
    assert_eq!(boxed.mode(), EngineMode::Ready);
    assert!(boxed.snap());
    assert!(doc.kinds.get(ShapeKind::Image) >= 1);
    assert_eq!(boxed.camera().zoom, 2.0);
    assert_eq!(boxed.grid().headers, ["name", "room"]);
    let mut painted = 0;
    boxed.paint_order(&mut |_| painted += 1);
    assert_eq!(painted, 122);
    assert_eq!(boxed.take_changes(), Changes::ALL);
    assert!(boxed.take_changes().is_empty());
    assert_eq!(boxed.versions().get(Slice::Doc), 1);
}

#[test]
fn pages_and_filters_rows() {
    let engine = sample();
    let first = engine.rows(&RowFilter::default(), 0);
    assert_eq!(first.total, 122);
    assert_eq!(first.rows.len(), ROWS_PAGE);
    assert_eq!(
        first.rows[0].id,
        *engine.document().ids().last().expect("top")
    );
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
    assert!(!images.rows.is_empty());
    assert!(images.rows.iter().all(|r| r.kind == ShapeKind::Image));
    let named = engine.rows(
        &RowFilter {
            search: "PHOTO".to_owned(),
            ..RowFilter::default()
        },
        0,
    );
    assert_eq!(named.rows[0].name, "photo_1");
    assert_eq!(engine.rows(&RowFilter::default(), 9).rows.len(), 0);
}

#[test]
fn toggles_flags_with_web_labels_and_undoes_them() {
    let mut engine = sample();
    engine.take_changes();
    let pick = vec![id("e0"), id("e1")];
    select(&mut engine, SelectIntent::Set(pick.clone()));
    let changes = engine.take_changes();
    assert!(changes.contains(Slice::Selection) && !changes.contains(Slice::Camera));
    assert_eq!(engine.selection().size, 2);
    assert_eq!(engine.selection().primary, Some(pick[1].clone()));
    let before = engine.versions().get(Slice::Doc);
    assert_eq!(
        engine.dispatch(Action::Toggle(Flag::Locked)),
        applied("Lock")
    );
    assert!(engine.take_changes().contains(Slice::Doc));
    assert_eq!(engine.versions().get(Slice::Doc), before + 1);
    assert!(engine.selection().locked);
    assert_eq!(engine.doc().undo.as_deref(), Some("Lock"));
    assert_eq!(
        engine.dispatch(Action::Toggle(Flag::Locked)),
        applied("Unlock")
    );
    assert!(!engine.selection().locked);
    assert_eq!(engine.dispatch(Action::Undo), applied("Unlock"));
    assert!(engine.selection().locked);
    assert_eq!(engine.doc().redo.as_deref(), Some("Unlock"));
    assert_eq!(
        engine.dispatch(Action::Toggle(Flag::Visible)),
        applied("Show")
    );
    assert_eq!(
        engine.selection().fields.get(&Field::Visible),
        Some(&FieldValue::Same(Scalar::Bool(false)))
    );
    select(&mut engine, SelectIntent::None);
    assert_eq!(
        engine.dispatch(Action::Toggle(Flag::Locked)),
        Ok(Outcome::Unchanged)
    );
}

#[test]
fn patches_coalesce_into_one_step() {
    let mut engine = sample();
    select(&mut engine, SelectIntent::Set(vec![id("e0"), id("e1")]));
    let shared = fill(&engine);
    let paint = |paint: Paint| Action::Patch {
        ids: None,
        patch: Patch {
            fill: Some(paint),
            ..Patch::default()
        },
        label: "Fill".to_owned(),
        coalesce: Some(Coalesce("fill".to_owned())),
    };
    assert_eq!(engine.dispatch(paint(Paint::None)), applied("Fill"));
    assert_eq!(engine.dispatch(paint(red())), applied("Fill"));
    assert_eq!(engine.dispatch(paint(red())), Ok(Outcome::Unchanged));
    assert_eq!(
        fill(&engine),
        Some(FieldValue::Same(Scalar::Text("#ff0000".to_owned())))
    );
    assert_eq!(engine.history().undo_entries().len(), 1);
    assert_eq!(engine.dispatch(Action::Undo), applied("Fill"));
    assert_eq!(fill(&engine), shared);
    let named = Action::Patch {
        ids: Some(vec![id("e0")]),
        patch: Patch {
            name: Some("ignored".to_owned()),
            ..Patch::default()
        },
        label: "Rename".to_owned(),
        coalesce: None,
    };
    assert_eq!(engine.dispatch(named), Ok(Outcome::Unchanged));
    let missing = Action::Patch {
        ids: Some(vec![id("gone")]),
        patch: Patch {
            locked: Some(true),
            ..Patch::default()
        },
        label: "Edit".to_owned(),
        coalesce: None,
    };
    assert!(matches!(
        engine.dispatch(missing),
        Err(EditError::Invalid(_))
    ));
}

#[test]
fn removes_the_selection_and_restores_it_on_undo() {
    let mut engine = sample();
    select(&mut engine, SelectIntent::Set(vec![id("e3"), id("e4")]));
    assert_eq!(engine.dispatch(Action::Remove), applied("Delete"));
    assert_eq!(engine.doc().total, 120);
    assert_eq!(engine.selection().size, 0);
    assert_eq!(engine.element(&id("e3")), None);
    assert_eq!(engine.dispatch(Action::Undo), applied("Delete"));
    assert_eq!(engine.doc().total, 122);
    assert_eq!(engine.selection().size, 2);
    assert_eq!(engine.dispatch(Action::Redo), applied("Delete"));
    assert_eq!(engine.selection().size, 0);
    assert_eq!(engine.dispatch(Action::Remove), Ok(Outcome::Unchanged));
}

#[test]
fn renames_the_project_and_sets_snap() {
    let mut engine = sample();
    assert_eq!(
        engine.dispatch(Action::RenameProject("Plan C".to_owned())),
        applied("Rename project")
    );
    assert_eq!(engine.doc().name, "Plan C");
    assert_eq!(
        engine.dispatch(Action::RenameProject("Plan C".to_owned())),
        Ok(Outcome::Unchanged)
    );
    engine.take_changes();
    assert_eq!(engine.dispatch(Action::Snap(false)), Ok(Outcome::Unchanged));
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Access));
    assert!(!engine.snap());
}

#[test]
fn selects_ranges_listed_rows_and_same_kinds() {
    let mut engine = sample();
    let filter = RowFilter::default();
    let rows = engine.rows(&filter, 0).rows;
    select(&mut engine, SelectIntent::Set(vec![rows[2].id.clone()]));
    select(
        &mut engine,
        SelectIntent::Range {
            to: rows[6].id.clone(),
            filter: filter.clone(),
        },
    );
    assert_eq!(engine.selection().size, 5);
    assert_eq!(engine.selection().primary, Some(rows[6].id.clone()));
    assert_eq!(engine.anchor(), Some(&rows[2].id));
    select(
        &mut engine,
        SelectIntent::Range {
            to: rows[0].id.clone(),
            filter: filter.clone(),
        },
    );
    assert_eq!(engine.selection().size, 3);
    assert_eq!(engine.selected_row(&filter).index, Some(0));
    let images = RowFilter {
        kinds: vec![ShapeKind::Image],
        ..RowFilter::default()
    };
    assert_eq!(engine.rows(&images, 0).total, 1);
    select(&mut engine, SelectIntent::Listed(images));
    assert_eq!(engine.selection().size, 0);
    let rects = RowFilter {
        kinds: vec![ShapeKind::Rect],
        ..RowFilter::default()
    };
    select(&mut engine, SelectIntent::Listed(rects.clone()));
    assert_eq!(engine.selection().kinds, [ShapeKind::Rect]);
    assert_eq!(engine.selection().size, engine.rows(&rects, 0).total);
    select(&mut engine, SelectIntent::Set(vec![id("e0")]));
    select(&mut engine, SelectIntent::Same(SameBy::Kind));
    assert_eq!(engine.selection().kinds, [ShapeKind::Rect]);
    assert_eq!(engine.selection().size, engine.doc().kinds.rect);
    assert_eq!(engine.selection().primary, Some(id("e0")));
}

#[test]
fn read_only_refuses_edits_but_allows_reads_and_selection() {
    let mut engine = sample();
    engine.set_mode(EngineMode::ReadOnly);
    assert_eq!(engine.dispatch(Action::Remove), Err(EditError::ReadOnly));
    assert_eq!(
        engine.dispatch(Action::Select(SelectIntent::All)),
        Ok(Outcome::Unchanged)
    );
    assert_eq!(engine.dispatch(Action::Copy), Ok(Outcome::Unchanged));
    assert_eq!(
        engine.start_gesture(GestureIntent::Move { at: Point::ZERO }),
        Err(EditError::ReadOnly)
    );
    assert!(
        engine
            .start_gesture(GestureIntent::Marquee { at: Point::ZERO })
            .is_ok()
    );
    assert_eq!(engine.mode(), EngineMode::ReadOnly);
    engine.close();
    assert_eq!(engine.dispatch(Action::Undo), Err(EditError::Closed));
}

#[test]
fn hovers_and_moves_the_camera_once() {
    let mut engine = sample();
    engine.take_changes();
    engine.hover(Some(id("e5")));
    engine.hover(Some(id("e5")));
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Hover));
    assert_eq!(Contract::hovered(&engine), Some(id("e5")));
    let mut camera = engine.camera();
    camera.zoom = 4.0;
    engine.move_camera(camera);
    engine.move_camera(camera);
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Camera));
    assert_eq!(engine.versions().get(Slice::Camera), 2);
}

#[test]
fn a_mode_change_marks_only_access() {
    let mut engine = sample();
    engine.take_changes();
    engine.set_mode(EngineMode::ReadOnly);
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Access));
}

#[test]
fn the_snapshot_holds_the_document_in_paint_order() {
    let engine = sample();
    let (document, _) = sample_document();
    let snapshot = engine.snapshot();
    assert_eq!(snapshot.name, document.name);
    assert_eq!(snapshot.canvas, document.canvas);
    assert_eq!(snapshot.grid, document.grid);
    let mut painted = Vec::new();
    engine.paint_order(&mut |element| painted.push(element.clone()));
    assert_eq!(snapshot.elements, painted);
    assert_eq!(snapshot.elements.len(), document.elements.len());
}
