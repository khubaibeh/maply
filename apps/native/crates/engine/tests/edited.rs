mod common;

use std::time::Duration;

use common::{Pick, content, id, loaded_engine, order_key, text_shape};
use kurbo::Point;
use mappd_engine::edited::{EditLog, LOG_LIMIT};
use mappd_model::doc::{Element, ElementId};
use mappd_model::engine::{Action, Edited, Engine as _, Flag, Keep, SelectIntent};

fn texts(count: usize) -> Vec<Element> {
    (0..count)
        .map(|i| Element {
            id: id(&format!("t{i}")),
            order_key: order_key(i),
            shape: text_shape(&format!("t{i}"), "label", Point::new(10.0, 10.0)),
        })
        .collect()
}

fn ids(names: &[&str]) -> Vec<ElementId> {
    names.iter().map(|name| id(name)).collect()
}

fn sorted(edited: Option<Edited>) -> Vec<ElementId> {
    let mut elements = edited.expect("logged").elements;
    elements.sort();
    elements
}

#[test]
fn edits_list_the_changed_elements_since_a_revision() {
    let mut engine = loaded_engine(texts(4));
    assert_eq!(engine.edited_since(0), Some(Edited::default()));
    engine
        .select(SelectIntent::Set(ids(&["t1", "t2"])))
        .expect("select");
    engine.dispatch(Action::Toggle(Flag::Locked)).expect("lock");
    let after_lock = engine.stamp().revision;
    engine
        .select(SelectIntent::Set(ids(&["t0", "t3"])))
        .expect("select");
    engine.dispatch(Action::Remove).expect("remove");
    assert!(!engine.edited_since(0).expect("logged").grid);
    assert_eq!(
        sorted(engine.edited_since(0)),
        ids(&["t0", "t1", "t2", "t3"])
    );
    assert_eq!(sorted(engine.edited_since(after_lock)), ids(&["t0", "t3"]));
    assert_eq!(
        engine.edited_since(engine.stamp().revision),
        Some(Edited::default())
    );
}

#[test]
fn undo_and_redo_are_edits_too() {
    let mut engine = loaded_engine(texts(2));
    engine
        .select(SelectIntent::Set(ids(&["t0"])))
        .expect("select");
    engine.dispatch(Action::Remove).expect("remove");
    let removed = engine.stamp().revision;
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(
        engine.edited_since(removed).expect("logged").elements,
        ids(&["t0"])
    );
}

#[test]
fn a_new_document_starts_a_new_log() {
    let mut engine = loaded_engine(texts(2));
    engine
        .select(SelectIntent::Set(ids(&["t0"])))
        .expect("select");
    engine.dispatch(Action::Remove).expect("remove");
    let mut prepared = engine.prepare(content(texts(3)), Keep::Fresh);
    assert!(prepared.step(Duration::MAX));
    engine.install(prepared).expect("install");
    assert_eq!(engine.stamp().revision, 0);
    assert_eq!(engine.edited_since(0), Some(Edited::default()));
}

#[test]
fn the_log_forgets_old_revisions_past_its_limit() {
    let mut log = EditLog::default();
    log.push(1, ids(&["a"]), false);
    log.push(2, Vec::new(), true);
    assert_eq!(
        log.since(0),
        Some(Edited {
            elements: ids(&["a"]),
            grid: true,
        })
    );
    let many: Vec<ElementId> = (0..LOG_LIMIT).map(|i| id(&format!("e{i}"))).collect();
    log.push(3, many, false);
    assert_eq!(log.since(0), None);
    assert_eq!(
        log.since(1)
            .map(|edited| (edited.elements.len(), edited.grid)),
        Some((LOG_LIMIT, true))
    );
    assert_eq!(log.since(2).expect("kept").elements.len(), LOG_LIMIT);
    log.push(4, ids(&["b"]), false);
    assert_eq!(
        log.since(3),
        Some(Edited {
            elements: ids(&["b"]),
            grid: false
        })
    );
    assert_eq!(log.since(2), None);
}

#[test]
fn one_edit_past_the_limit_clears_the_log() {
    let mut log = EditLog::default();
    log.push(1, ids(&["a"]), false);
    let many: Vec<ElementId> = (0..=LOG_LIMIT).map(|i| id(&format!("e{i}"))).collect();
    log.push(2, many, false);
    assert_eq!(log.since(1), None);
    assert_eq!(log.since(2), Some(Edited::default()));
}
