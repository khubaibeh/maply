mod common;

use std::cmp::Ordering;
use std::sync::Arc;

use common::{
    Pick, add_shapes, content, id, loaded_engine, make_elements, move_by, remove_ids, rename,
    set_locked, test_engine, text_shape, to_front,
};
use kurbo::{Point, Size};
use mappd_engine::document::RemotePatch;
use mappd_engine::engine::{Engine, Ran, SceneChange};
use mappd_engine::prepare::{Keep, Source};
use mappd_engine::shape::size_of;
use mappd_model::doc::{Element, ElementId};
use mappd_model::engine::{
    Changes, EditError, Engine as _, EngineMode as Mode, InvalidReason, RowFilter, SelectIntent,
    Slice,
};

fn search(text: &str) -> RowFilter {
    RowFilter {
        search: text.to_owned(),
        ..RowFilter::default()
    }
}

fn listed(engine: &mut Engine, text: &str) -> Vec<ElementId> {
    let filter = search(text);
    let mut ids = Vec::new();
    for page in 0.. {
        let rows = engine.rows(&filter, page);
        if rows.rows.is_empty() {
            break;
        }
        ids.extend(rows.rows.into_iter().map(|row| row.id));
    }
    ids
}

#[test]
fn follows_the_mode_table() {
    let mut engine = test_engine();
    assert_eq!(engine.mode(), Mode::Loading);
    assert_eq!(
        engine.run(move_by(1.0, 1.0, None)).err(),
        Some(EditError::Loading)
    );
    assert_eq!(engine.select(SelectIntent::All), Err(EditError::Loading));
    engine.set_mode(Mode::ReadOnly);
    assert_eq!(engine.select(SelectIntent::All), Ok(()));
    assert_eq!(
        engine.run(move_by(1.0, 1.0, None)).err(),
        Some(EditError::ReadOnly)
    );
    engine.set_mode(Mode::Ready);
    let generation = engine.document().generation();
    assert_eq!(
        engine.apply_remote(generation, RemotePatch::default()),
        Err(EditError::ReadOnly)
    );
    engine.close();
    engine.set_mode(Mode::Ready);
    assert_eq!(engine.mode(), Mode::Closed);
    assert!(engine.take_changes().is_empty());
}

#[test]
fn rejects_edits_to_missing_ids() {
    let mut engine = loaded_engine(make_elements(20, 2));
    assert_eq!(
        engine.run(rename("nope", "x")).err(),
        Some(EditError::Invalid(InvalidReason::Missing(id("nope"))))
    );
    assert_eq!(engine.document().revision(), 0);
}

#[test]
fn rejects_a_stale_plan_and_a_duplicate_add() {
    let mut engine = loaded_engine(make_elements(20, 2));
    let old = Arc::clone(engine.document().get(&id("e1")).expect("e1"));
    engine.run(rename("e1", "fresh")).expect("rename");
    let stale = engine.run(move |_| {
        let mut set = mappd_engine::change::ChangeSet::new("Late");
        set.elements
            .push(mappd_engine::change::ElementChange::Remove(old));
        common::plan(set)
    });
    assert_eq!(stale.err(), Some(EditError::Stale));
    let twin = Arc::clone(engine.document().get(&id("e2")).expect("e2"));
    let duplicate = engine.run(move |_| {
        let mut set = mappd_engine::change::ChangeSet::new("Twin");
        set.elements
            .push(mappd_engine::change::ElementChange::Add(twin));
        common::plan(set)
    });
    assert_eq!(
        duplicate.err(),
        Some(EditError::Invalid(InvalidReason::Duplicate(id("e2"))))
    );
    assert_eq!(engine.history().undo_entries().len(), 1);
}

#[test]
fn selects_all_unlocked_shown_elements_in_arrival_order_around_an_undone_delete() {
    let elements: Vec<Element> = make_elements(9000, 4)
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            if i % 13 == 2 {
                e.shape.base_mut().locked = true;
            } else if i % 17 == 5 {
                e.shape.base_mut().visible = false;
            }
            e
        })
        .collect();
    let mut engine = loaded_engine(elements.clone());
    let check = |engine: &mut Engine| {
        engine.select(SelectIntent::All).expect("select");
        let want: Vec<ElementId> = engine
            .document()
            .arrival()
            .into_iter()
            .filter(|e| !e.shape.base().locked && e.shape.base().visible)
            .map(|e| e.id.clone())
            .collect();
        let selection = engine.selected();
        assert_eq!(selection.ids(), want.as_slice());
        assert_eq!(selection.primary(), want.last());
        assert!(selection.contains(engine.document(), &selection.ids()[0]));
        assert!(!selection.contains(engine.document(), &elements[2].id));
    };
    check(&mut engine);
    engine
        .run(set_locked(vec![elements[40].id.clone()], true))
        .expect("lock");
    engine
        .run(add_shapes(vec![text_shape(
            "late",
            "x",
            Point::new(1.0, 2.0),
        )]))
        .expect("add");
    check(&mut engine);
    engine
        .select(SelectIntent::Set(vec![
            elements[100].id.clone(),
            elements[3].id.clone(),
        ]))
        .expect("select");
    engine.run(remove_ids(None)).expect("remove");
    check(&mut engine);
    engine.undo().expect("undo");
    check(&mut engine);
    let arrived: Vec<ElementId> = engine
        .document()
        .arrival()
        .iter()
        .map(|e| e.id.clone())
        .collect();
    assert_eq!(
        arrived[arrived.len() - 2..],
        [elements[3].id.clone(), elements[100].id.clone()]
    );
    engine
        .select(SelectIntent::Set(vec![elements[7].id.clone()]))
        .expect("select");
    engine.run(remove_ids(None)).expect("remove");
    check(&mut engine);
}

#[test]
fn narrows_a_longer_search_from_the_last_list_in_the_fresh_order() {
    let elements: Vec<Element> = make_elements(400, 5)
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            if i % 7 == 0 {
                e.shape.base_mut().name = Some("Rect_1".to_owned());
            }
            e
        })
        .collect();
    let mut typed = loaded_engine(elements.clone());
    for text in ["e", "e_"] {
        listed(&mut typed, text);
    }
    assert_eq!(
        listed(&mut typed, "e_1"),
        listed(&mut loaded_engine(elements.clone()), "e_1")
    );
    typed.run(rename("e3", "rect_12")).expect("rename");
    let mut fresh = loaded_engine(elements);
    fresh.run(rename("e3", "rect_12")).expect("rename");
    listed(&mut typed, "e_1");
    assert_eq!(listed(&mut typed, "e_12"), listed(&mut fresh, "e_12"));
}

fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn ranked(engine: &Engine, text: &str) -> Vec<ElementId> {
    let lower = text.to_lowercase();
    let document = engine.document();
    let mut rows: Vec<(u8, usize, String, usize, ElementId)> = document
        .ids()
        .rev()
        .enumerate()
        .filter_map(|(at, id)| {
            let name = document
                .get(id)?
                .shape
                .base()
                .name
                .clone()
                .unwrap_or_default()
                .to_lowercase();
            if !name.contains(lower.as_str()) {
                return None;
            }
            let score = if name == lower {
                0
            } else if name.starts_with(lower.as_str()) {
                1
            } else {
                2
            };
            Some((score, name.encode_utf16().count(), name, at, id.clone()))
        })
        .collect();
    rows.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then(a.1.cmp(&b.1))
            .then_with(|| utf16_cmp(&a.2, &b.2))
            .then(a.3.cmp(&b.3))
    });
    rows.into_iter().map(|r| r.4).collect()
}

#[test]
fn ranks_a_search_by_match_length_name_and_stack_however_its_rows_are_read() {
    let names = [
        "Wall", "wall", "wall_2", "Wall_10", "door", "a_wall", "wall", "WALL_2", "x", "wall_b",
        "big_wall", "İwall", "wallİ", "WALLİ_2", "Straße",
    ];
    let elements: Vec<Element> = make_elements(300, 9)
        .into_iter()
        .enumerate()
        .map(|(i, mut e)| {
            e.shape.base_mut().name = Some(names[i % names.len()].to_owned());
            e
        })
        .collect();
    let mut engine = loaded_engine(elements);
    for text in ["WALL", "wall_", "a", "wall_1", "İ", "wallİ", "ß"] {
        let want = ranked(&engine, text);
        let list = engine.row_order(&search(text));
        assert_eq!(list.len(), want.len(), "{text}");
        for i in (0..want.len()).rev().step_by(7) {
            assert_eq!(list.index_of(&want[i]), Some(i));
        }
        assert_eq!(
            list.iter().skip(3).take(37).cloned().collect::<Vec<_>>(),
            want[3.min(want.len())..40.min(want.len())]
        );
        assert_eq!(list.iter().cloned().collect::<Vec<_>>(), want);
        for (i, wanted) in want.iter().enumerate() {
            assert_eq!(list.index_of(wanted), Some(i));
        }
        assert_eq!(list.index_of(&id("missing")), None);
    }
    let fifth = engine.document().ids().nth(5).cloned().expect("fifth");
    engine.run(rename(&fifth.0, "wall_0")).expect("rename");
    let want = ranked(&engine, "wall_");
    assert_eq!(
        engine
            .row_order(&search("wall_"))
            .iter()
            .cloned()
            .collect::<Vec<_>>(),
        want
    );
    let order: Vec<ElementId> = engine.document().ids().cloned().collect();
    engine
        .select(SelectIntent::Set(vec![
            order[20].clone(),
            order[42].clone(),
        ]))
        .expect("select");
    let front = engine.selected().ids().to_vec();
    assert!(matches!(engine.run(to_front(front)), Ok(Ran::Applied(_))));
    let want = ranked(&engine, "wall");
    assert_eq!(
        engine
            .row_order(&search("Wall"))
            .iter()
            .cloned()
            .collect::<Vec<_>>(),
        want
    );
}

#[test]
fn applies_remote_patches_only_when_read_only_and_reconciles_selection() {
    let mut engine = loaded_engine(make_elements(50, 7));
    engine.set_mode(Mode::ReadOnly);
    engine
        .select(SelectIntent::Set(vec![id("e1"), id("e2")]))
        .expect("select");
    engine.hover(Some(id("e1")));
    engine.take_scene();
    let generation = engine.document().generation();
    let patch = RemotePatch {
        removed: vec![id("e1")],
        ..RemotePatch::default()
    };
    assert_eq!(engine.apply_remote(generation, patch), Ok(()));
    assert!(!engine.document().contains(&id("e1")));
    assert_eq!(engine.selected().ids(), [id("e2")]);
    assert_eq!(engine.hovered(), None);
    let scenes = engine.take_scene();
    assert!(matches!(scenes.as_slice(), [SceneChange::Remote { .. }]));
    assert_eq!(engine.history().undo_entries().len(), 0);
    assert!(
        engine
            .take_changes()
            .touches(&[Slice::Hover, Slice::Selection])
    );
    assert_eq!(
        engine.apply_remote(generation - 1, RemotePatch::default()),
        Err(EditError::Stale)
    );
}

#[test]
fn prepares_off_the_engine_and_installs_with_the_surviving_selection() {
    let mut engine = loaded_engine(make_elements(500, 8));
    engine.set_mode(Mode::ReadOnly);
    engine
        .select(SelectIntent::Set(vec![id("e1"), id("e2")]))
        .expect("select");
    let mut next: Vec<Element> = make_elements(500, 9)
        .into_iter()
        .filter(|e| e.id != id("e2"))
        .collect();
    next.reverse();
    let prepare = engine.prepare(Source::Load(content(next)), Keep::Session);
    let prepared = std::thread::spawn(move || prepare.run())
        .join()
        .expect("thread");
    let generation = engine.document().generation();
    let installed = engine.install(prepared).expect("install");
    assert!(installed > generation);
    assert_eq!(engine.selected().ids(), [id("e1")]);
    assert_eq!(engine.history().undo_entries().len(), 0);
    let document = engine.document();
    let keys: Vec<&String> = document.elements().map(|e| &e.order_key).collect();
    assert!(keys.is_sorted());
    assert!(matches!(
        engine.take_scene().last(),
        Some(SceneChange::Load { .. })
    ));
    assert_eq!(engine.take_changes(), Changes::ALL);
}

#[test]
fn refuses_a_prepare_made_before_the_selection_changed() {
    let mut engine = loaded_engine(make_elements(50, 8));
    let prepared = engine
        .prepare(Source::Load(content(make_elements(10, 1))), Keep::Session)
        .run();
    engine
        .select(SelectIntent::Set(vec![id("e1")]))
        .expect("select");
    assert_eq!(engine.install(prepared), Err(EditError::Stale));
}

#[test]
fn lists_each_id_once_when_a_patch_prepares() {
    let mut engine = loaded_engine(make_elements(5000, 8));
    engine.set_mode(Mode::ReadOnly);
    let mut changed = Element::clone(engine.document().get(&id("e1")).expect("e1"));
    changed.shape.base_mut().name = Some("changed".to_owned());
    let patch = RemotePatch {
        elements: vec![Arc::new(changed)],
        removed: vec![id("e3")],
        ..RemotePatch::default()
    };
    let prepared = engine.prepare(Source::Patch(patch), Keep::Session).run();
    engine.install(prepared).expect("install");
    let order: Vec<&ElementId> = engine.document().ids().collect();
    let unique: std::collections::HashSet<&ElementId> = order.iter().copied().collect();
    assert_eq!(unique.len(), order.len());
    assert_eq!(order.len(), 4999);
    assert_eq!(
        engine
            .document()
            .get(&id("e1"))
            .and_then(|e| e.shape.base().name.clone())
            .as_deref(),
        Some("changed")
    );
}

#[test]
fn refuses_a_patch_prepared_on_an_older_revision() {
    let mut engine = loaded_engine(make_elements(50, 8));
    let prepared = engine
        .prepare(Source::Patch(RemotePatch::default()), Keep::Fresh)
        .run();
    engine.run(rename("e1", "moved_on")).expect("rename");
    assert_eq!(engine.install(prepared), Err(EditError::Stale));
}

#[test]
fn keeps_the_largest_element_size_after_load_and_after_edits() {
    let mut engine = loaded_engine(make_elements(3000, 4));
    let check = |engine: &mut Engine| {
        let (width, height) = engine
            .document()
            .elements()
            .fold((0.0f64, 0.0f64), |(w, h), e| {
                let size = size_of(&e.shape);
                (w.max(size.width), h.max(size.height))
            });
        assert_eq!(engine.doc().min_size, Size::new(width, height));
    };
    check(&mut engine);
    let widest = engine
        .document()
        .elements()
        .max_by(|a, b| size_of(&a.shape).width.total_cmp(&size_of(&b.shape).width))
        .map(|e| e.id.clone())
        .expect("widest");
    engine.run(remove_ids(Some(vec![widest]))).expect("remove");
    check(&mut engine);
    engine.undo().expect("undo");
    check(&mut engine);
}

#[test]
fn commits_mark_topics_and_reach_the_scene_once() {
    let mut engine = loaded_engine(make_elements(20, 3));
    engine.take_changes();
    engine.take_scene();
    let before = engine.doc();
    engine.run(rename("e1", "renamed")).expect("rename");
    let topics = engine.take_changes();
    assert!(topics.contains(Slice::Doc) && topics.contains(Slice::Rows));
    assert!(!topics.contains(Slice::Camera));
    let after = engine.doc();
    assert_eq!(before.undo, None);
    assert_eq!(after.undo.as_deref(), Some("Rename"));
    assert_eq!(after, engine.doc());
    assert_eq!(engine.document().revision(), 1);
    assert!(matches!(engine.take_scene().as_slice(), [SceneChange::Commit(c)] if c.revision == 1));
    engine.move_camera(mappd_model::doc::Camera {
        pan: Point::new(4.0, 5.0),
        zoom: 2.0,
    });
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Camera));
    engine.hover(Some(id("e2")));
    engine.hover(Some(id("e2")));
    assert_eq!(engine.take_changes(), Changes::NONE.with(Slice::Hover));
}
