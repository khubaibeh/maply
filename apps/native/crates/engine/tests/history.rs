mod common;

use std::collections::HashMap;
use std::sync::Arc;

use common::{
    Pick, add_shapes, loaded_engine, make_elements, move_by, random, remove_ids, rename, set_fill,
    set_text, text_shape,
};
use kurbo::Point;
use mappd_engine::change::{ChangeSet, ElementChange};
use mappd_engine::engine::Engine;
use mappd_engine::history::{ENTRY_COST, Entry};
use mappd_engine::session::Selection;
use mappd_model::doc::{Element, ElementId, Node, PathData, Shape};
use mappd_model::engine::{EditError, HISTORY_BYTES, HISTORY_ENTRIES, InvalidReason, SelectIntent};
use serde_json::Value;

const CHUNK: usize = 16_384 / 50;

fn text_bytes(s: &str) -> usize {
    16 + s.encode_utf16().count() * 2
}

fn path_bytes(path: &PathData) -> usize {
    64 + path.nodes.len() * 50 + path.nodes.len().div_ceil(CHUNK) * 64
}

fn path_delta(from: &PathData, to: &PathData) -> usize {
    let theirs: Vec<&[Node]> = to.nodes.chunks(CHUNK).collect();
    from.nodes
        .chunks(CHUNK)
        .filter(|chunk| !theirs.contains(chunk))
        .map(|chunk| 64 + chunk.len() * 50)
        .sum::<usize>()
        + 64
}

fn value_bytes(value: &Value) -> usize {
    match value {
        Value::Null | Value::Bool(_) | Value::Number(_) => 8,
        Value::String(s) => text_bytes(s),
        Value::Array(items) => items.iter().fold(64, |n, v| n + 8 + value_bytes(v)),
        Value::Object(map) => map.values().fold(64, |n, v| n + 8 + value_bytes(v)),
    }
}

fn path_of(element: &Element) -> Option<&PathData> {
    match &element.shape {
        Shape::Path(s) => Some(&s.path),
        _ => None,
    }
}

fn record(element: &Element) -> Vec<(String, Value)> {
    let Value::Object(map) = serde_json::to_value(&element.shape).expect("shape json") else {
        panic!("shape is an object");
    };
    let mut keys = vec![
        ("id".to_owned(), Value::String(element.id.0.clone())),
        (
            "orderKey".to_owned(),
            Value::String(element.order_key.clone()),
        ),
    ];
    keys.extend(map);
    keys
}

fn key_bytes(element: &Element, key: &str, value: &Value) -> usize {
    match (key, path_of(element)) {
        ("path", Some(path)) => path_bytes(path),
        _ => value_bytes(value),
    }
}

fn whole(element: &Element) -> usize {
    record(element)
        .iter()
        .fold(64, |n, (key, value)| n + 8 + key_bytes(element, key, value))
}

fn changed(mine: &Element, other: &Element) -> usize {
    let theirs = record(other);
    record(mine)
        .iter()
        .filter_map(|(key, value)| {
            let twin = theirs.iter().find(|(k, _)| k == key).map(|(_, v)| v);
            if twin == Some(value) {
                return None;
            }
            Some(match (key.as_str(), path_of(mine), path_of(other), twin) {
                ("path", Some(a), Some(b), Some(_)) => 8 + path_delta(a, b),
                _ => 8 + key_bytes(mine, key, value),
            })
        })
        .sum()
}

fn side_bytes(change_set: &ChangeSet, before: bool) -> usize {
    let elements: usize = change_set
        .elements
        .iter()
        .map(|change| match (change, before) {
            (ElementChange::Add(after), false) => whole(after),
            (ElementChange::Remove(gone), true) => whole(gone),
            (ElementChange::Add(_), true) | (ElementChange::Remove(_), false) => 0,
            (
                ElementChange::Update {
                    before: b,
                    after: a,
                },
                true,
            ) => changed(b, a),
            (
                ElementChange::Update {
                    before: b,
                    after: a,
                },
                false,
            ) => changed(a, b),
        })
        .sum();
    let name = change_set.name.as_ref().map_or(0, |swap| {
        text_bytes(if before { &swap.before } else { &swap.after })
    });
    elements + name
}

fn structure(change_set: &ChangeSet) -> usize {
    64 + text_bytes(&change_set.label) + change_set.elements.len() * 48
}

fn selection(selection: &Selection) -> usize {
    128 + selection.len() * 44
}

fn brute(entry: &Entry, undo: bool) -> usize {
    side_bytes(&entry.record.change_set, undo) + structure(&entry.record.change_set) + ENTRY_COST
}

#[derive(Default)]
struct Counted(HashMap<(usize, bool), (Arc<ChangeSet>, usize)>);

impl Counted {
    fn entry(&mut self, entry: &Entry, undo: bool) -> usize {
        let key = (Arc::as_ptr(&entry.record.change_set) as usize, undo);
        let selections = selection(&entry.record.selection_before)
            + if Arc::ptr_eq(
                &entry.record.selection_after,
                &entry.record.selection_before,
            ) {
                0
            } else {
                selection(&entry.record.selection_after)
            };
        let (_, sides) = self
            .0
            .entry(key)
            .or_insert_with(|| (Arc::clone(&entry.record.change_set), brute(entry, undo)));
        *sides + selections
    }

    fn total(&mut self, engine: &Engine) -> usize {
        let history = engine.history();
        history
            .undo_entries()
            .map(|e| self.entry(e, true))
            .sum::<usize>()
            + history
                .redo_entries()
                .map(|e| self.entry(e, false))
                .sum::<usize>()
    }
}

fn brute_total(engine: &Engine) -> usize {
    Counted::default().total(engine)
}

fn point_edit(engine: &mut Engine, x: f64, y: f64) {
    let Some(path) = engine
        .document()
        .elements()
        .find(|e| path_of(e).is_some())
        .cloned()
    else {
        return;
    };
    let mut after = Element::clone(&path);
    if let Shape::Path(s) = &mut after.shape {
        s.path.nodes[0].points[0] = Point::new(x, y);
    }
    let _ = engine.run(move |_| {
        let mut set = ChangeSet::new("Point");
        set.elements.push(ElementChange::Update {
            before: path,
            after: Arc::new(after),
        });
        common::plan(set)
    });
}

#[test]
fn bytes_match_a_brute_force_count_over_random_undo_redo_and_eviction() {
    let mut engine = loaded_engine(make_elements(400, 21));
    let mut rand = random(4);
    let mut counted = Counted::default();
    let some_ids = |engine: &Engine, rand: &mut dyn FnMut() -> f64, n: usize| -> Vec<ElementId> {
        let order: Vec<&ElementId> = engine.document().ids().collect();
        (0..n)
            .map(|_| order[(rand() * order.len() as f64) as usize].clone())
            .collect()
    };
    for _ in 0..1500 {
        let roll = rand();
        if roll < 0.12 {
            let count = 1 + (rand() * 30.0) as usize;
            let ids = some_ids(&engine, &mut rand, count);
            engine.select(SelectIntent::Set(ids)).expect("select");
            let (dx, dy) = (rand() * 10.0, rand() * 10.0);
            let _ = engine.run(move_by(dx, dy, None));
        } else if roll < 0.25 {
            if rand() < 0.2 {
                let count = 1 + (rand() * 30.0) as usize;
                let ids = some_ids(&engine, &mut rand, count);
                engine.select(SelectIntent::Set(ids)).expect("select");
            }
            let (dx, dy) = (rand() * 4.0 - 2.0, rand() * 4.0 - 2.0);
            let _ = engine.run(move_by(dx, dy, Some("nudge")));
        } else if roll < 0.4 {
            let count = 1 + (rand() * 5.0) as usize;
            let ids = some_ids(&engine, &mut rand, count);
            engine.select(SelectIntent::Set(ids)).expect("select");
            let fill = format!("#{:06x}", (rand() * 999.0) as u32)
                .parse()
                .expect("paint");
            let coalesce = (rand() < 0.5).then_some("fill");
            let _ = engine.run(set_fill(fill, coalesce));
        } else if roll < 0.5 {
            let target = some_ids(&engine, &mut rand, 1).remove(0);
            let name = format!("n{}", (rand() * 50.0) as u32);
            let _ = engine.run(rename(&target.0, &name));
        } else if roll < 0.55 {
            let text = "x".repeat((rand() * 200.0) as usize);
            engine
                .run(add_shapes(vec![text_shape("t", &text, Point::ZERO)]))
                .expect("add");
        } else if roll < 0.6 {
            let count = 1 + (rand() * 4.0) as usize;
            let ids = some_ids(&engine, &mut rand, count);
            engine.select(SelectIntent::Set(ids)).expect("select");
            let _ = engine.run(remove_ids(None));
        } else if roll < 0.65 {
            let (x, y) = (rand(), rand());
            point_edit(&mut engine, x, y);
        } else if roll < 0.82 {
            engine.undo().expect("undo");
        } else {
            engine.redo().expect("redo");
        }
        assert_eq!(engine.history().retained_bytes(), counted.total(&engine));
        assert!(
            engine.history().undo_entries().len() + engine.history().redo_entries().len()
                <= HISTORY_ENTRIES
        );
    }
    assert!(engine.history().evicted() > 0);
}

#[test]
fn rejects_a_payload_over_32_mb_before_any_write() {
    let mut engine = loaded_engine(make_elements(10, 2));
    let revision = engine.document().revision();
    let big = "x".repeat(17_000_000);
    let outcome = engine.run(add_shapes(vec![text_shape("big", &big, Point::ZERO)]));
    assert!(matches!(
        outcome,
        Err(EditError::Invalid(InvalidReason::Payload { .. }))
    ));
    assert_eq!(engine.document().revision(), revision);
    assert_eq!(engine.history().undo_entries().len(), 0);
}

#[test]
fn evicts_by_bytes_over_64_mib() {
    let mut engine = loaded_engine(make_elements(10, 2));
    engine
        .run(add_shapes(vec![text_shape("big", "", Point::ZERO)]))
        .expect("add");
    let target = engine.selected().ids()[0].clone();
    for i in 0..6 {
        engine
            .run(set_text(target.clone(), i.to_string().repeat(8_000_000)))
            .expect("text");
    }
    assert!(engine.history().retained_bytes() <= HISTORY_BYTES);
    assert!(engine.history().evicted() > 0);
    assert_eq!(engine.history().retained_bytes(), brute_total(&engine));
}
