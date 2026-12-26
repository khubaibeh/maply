mod common;

use std::cmp::Ordering;

use common::{base, content, engine_with, id, text_shape};
use kurbo::{Point, Size};
use mappd_engine::engine::Engine;
use mappd_engine::keys::{grid_order, natural};
use mappd_engine::names::Names;
use mappd_model::doc::{Element, ElementId, NameGrid, Paint, RectShape, Shape};
use mappd_model::engine::{
    Action, EditError, Engine as _, EngineMode, GridFilter, GridQuery, KeyOrder, KeyPair, Outcome,
    RowStatus, SelectIntent, Slice, SortDir,
};

fn rect(name: &str, x: f64, y: f64) -> Element {
    Element {
        id: id(name),
        order_key: format!("a{name}"),
        shape: Shape::Rect(RectShape {
            base: base(name),
            origin: Point::new(x, y),
            size: Size::new(10.0, 10.0),
            fill: "#336699".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

fn grid(rows: &[[&str; 2]]) -> NameGrid {
    NameGrid {
        headers: vec!["key".to_owned(), "room".to_owned()],
        rows: rows
            .iter()
            .map(|row| row.iter().map(|cell| (*cell).to_owned()).collect())
            .collect(),
    }
}

fn sample() -> Engine {
    let mut document = content(vec![
        rect("a", 0.0, 0.0),
        rect("b", 100.0, 0.0),
        rect("c", 0.0, 100.0),
        Element {
            id: id("t"),
            order_key: "at".to_owned(),
            shape: text_shape("t", "label", Point::new(300.0, 300.0)),
        },
    ]);
    document.grid = grid(&[["k1", "x"], ["a", "y"], ["k2", "z"], ["k3", "w"]]);
    let mut engine = engine_with(document);
    engine.take_changes();
    engine
}

fn select(engine: &mut Engine, names: &[&str]) {
    engine
        .dispatch(Action::Select(SelectIntent::Set(
            names.iter().map(|n| id(n)).collect(),
        )))
        .expect("select");
}

fn preview(engine: &mut Engine, order: KeyOrder, start: usize) {
    assert_eq!(
        engine.dispatch(Action::PreviewKeys { order, start }),
        Ok(Outcome::Unchanged)
    );
}

fn pairs(list: &[(&str, &str)]) -> Vec<KeyPair> {
    list.iter()
        .map(|(shape, key)| KeyPair {
            id: id(shape),
            name: (*key).to_owned(),
        })
        .collect()
}

fn name(engine: &Engine, shape: &str) -> String {
    engine
        .document()
        .get(&id(shape))
        .expect("shape")
        .shape
        .base()
        .name
        .clone()
}

#[test]
fn key_options_rank_the_free_keys() {
    let engine = sample();
    assert_eq!(engine.key_options(&id("a"), ""), ["k1", "k2", "k3"]);
    assert_eq!(engine.key_options(&id("a"), "K2"), ["k2"]);
    assert_eq!(engine.key_options(&id("a"), "nope"), Vec::<String>::new());
    assert_eq!(engine.key_options(&id("t"), ""), Vec::<String>::new());
    assert_eq!(engine.key_options(&id("gone"), ""), Vec::<String>::new());
}

#[test]
fn a_grid_preview_pairs_shapes_in_reading_order() {
    let mut engine = sample();
    select(&mut engine, &["c", "b", "a"]);
    engine.take_changes();
    preview(&mut engine, KeyOrder::Grid, 1);
    assert!(engine.take_changes().touches(&[Slice::Keys]));
    assert_eq!(
        engine.key_pairs(),
        pairs(&[("a", "k1"), ("b", "k2"), ("c", "k3")])
    );
    let plan = engine.key_plan();
    assert!(plan.active);
    assert_eq!(
        (
            plan.shapes,
            plan.assigned,
            plan.left,
            plan.skipped,
            plan.keys
        ),
        (3, 3, 0, 0, 3)
    );
    assert_eq!(plan.first.as_deref(), Some("k1"));
    assert_eq!(plan.last.as_deref(), Some("k3"));
}

#[test]
fn a_later_start_leaves_shapes_without_keys() {
    let mut engine = sample();
    select(&mut engine, &["a", "b", "c", "t"]);
    preview(&mut engine, KeyOrder::Grid, 3);
    assert_eq!(engine.key_pairs(), pairs(&[("a", "k2"), ("b", "k3")]));
    let plan = engine.key_plan();
    assert_eq!(
        (
            plan.shapes,
            plan.assigned,
            plan.left,
            plan.skipped,
            plan.keys
        ),
        (3, 2, 1, 1, 2)
    );
}

#[test]
fn a_view_preview_follows_the_last_grid_query() {
    let mut engine = sample();
    select(&mut engine, &["a", "b", "c"]);
    engine.grid_rows(
        &GridQuery {
            search: String::new(),
            filter: GridFilter::Missing,
            sort: Some((1, SortDir::Desc)),
        },
        0,
    );
    preview(&mut engine, KeyOrder::View, 1);
    assert_eq!(
        engine.key_pairs(),
        pairs(&[("a", "k2"), ("b", "k1"), ("c", "k3")])
    );
    let plan = engine.key_plan();
    assert_eq!(plan.view_filter, GridFilter::Missing);
    assert!(plan.view_sorted);
}

#[test]
fn applying_keys_renames_in_one_undo_step_and_ends_the_preview() {
    let mut engine = sample();
    select(&mut engine, &["a", "b", "c"]);
    preview(&mut engine, KeyOrder::Grid, 1);
    assert_eq!(
        engine.dispatch(Action::ApplyKeys),
        Ok(Outcome::Applied {
            label: "Assign keys".to_owned()
        })
    );
    assert_eq!(
        [name(&engine, "a"), name(&engine, "b"), name(&engine, "c")],
        ["k1", "k2", "k3"]
    );
    assert!(!engine.key_plan().active);
    assert_eq!(engine.key_options(&id("a"), ""), ["a"]);
    assert_eq!(engine.document().names().row_status("k1"), RowStatus::Bound);
    assert_eq!(
        engine.dispatch(Action::Undo),
        Ok(Outcome::Applied {
            label: "Assign keys".to_owned()
        })
    );
    assert_eq!(
        [name(&engine, "a"), name(&engine, "b"), name(&engine, "c")],
        ["a", "b", "c"]
    );
    assert_eq!(
        engine.document().names().row_status("k1"),
        RowStatus::Missing
    );
}

#[test]
fn clearing_ends_the_preview_once() {
    let mut engine = sample();
    select(&mut engine, &["a"]);
    preview(&mut engine, KeyOrder::Grid, 1);
    engine.take_changes();
    assert_eq!(engine.dispatch(Action::ClearKeys), Ok(Outcome::Unchanged));
    assert!(engine.take_changes().touches(&[Slice::Keys]));
    assert!(!engine.key_plan().active);
    assert_eq!(engine.key_pairs(), Vec::new());
    assert_eq!(engine.dispatch(Action::ClearKeys), Ok(Outcome::Unchanged));
    assert!(!engine.take_changes().touches(&[Slice::Keys]));
}

#[test]
fn a_selection_change_marks_keys_while_a_preview_is_on() {
    let mut engine = sample();
    select(&mut engine, &["a", "b"]);
    engine.take_changes();
    select(&mut engine, &["a"]);
    assert!(!engine.take_changes().touches(&[Slice::Keys]));
    preview(&mut engine, KeyOrder::Grid, 1);
    engine.take_changes();
    select(&mut engine, &["b", "c"]);
    assert!(engine.take_changes().touches(&[Slice::Keys]));
    assert_eq!(engine.key_pairs(), pairs(&[("b", "k1"), ("c", "k2")]));
}

#[test]
fn a_read_only_engine_refuses_a_preview() {
    let mut engine = sample();
    engine.set_mode(EngineMode::ReadOnly);
    assert_eq!(
        engine.dispatch(Action::PreviewKeys {
            order: KeyOrder::Grid,
            start: 1
        }),
        Err(EditError::ReadOnly)
    );
    assert!(!engine.key_plan().active);
}

#[test]
fn a_name_suggestion_avoids_other_holders() {
    let engine = sample();
    assert_eq!(
        engine.suggest_name(&id("b"), Some("a")),
        Some("a_1".to_owned())
    );
    assert_eq!(engine.suggest_name(&id("b"), Some("fresh")), None);
    assert_eq!(engine.suggest_name(&id("b"), None), None);
    assert_eq!(engine.suggest_name(&id("a"), Some(" a ")), None);
    assert_eq!(engine.suggest_name(&id("gone"), None), None);
}

#[test]
fn natural_order_reads_numbers_as_numbers() {
    assert_eq!(natural("a2", "a10"), Ordering::Less);
    assert_eq!(natural("B", "a"), Ordering::Greater);
    assert_eq!(natural("Room 7", "room 07"), Ordering::Equal);
    assert_eq!(natural("\u{e9}", "e"), Ordering::Equal);
    assert_eq!(natural("E\u{301}clair 2", "\u{e9}clair 10"), Ordering::Less);
    assert_eq!(natural("\u{c9}t\u{e9}", "ete"), Ordering::Equal);
    assert_eq!(natural("a", "ab"), Ordering::Less);
}

#[test]
fn the_grid_order_filters_and_searches() {
    let rows = grid(&[
        ["", "one"],
        ["dup", "two"],
        ["dup", "three"],
        ["ok", "Four"],
    ]);
    let names = Names::of(std::iter::empty(), &rows);
    let query = |filter: GridFilter, search: &str| GridQuery {
        search: search.to_owned(),
        filter,
        sort: None,
    };
    assert_eq!(grid_order(&rows, &names, &query(GridFilter::All, "")), None);
    assert_eq!(
        grid_order(&rows, &names, &query(GridFilter::Issues, "")),
        Some(vec![0, 1, 2])
    );
    assert_eq!(
        grid_order(&rows, &names, &query(GridFilter::All, "four")),
        Some(vec![3])
    );
    assert_eq!(
        grid_order(
            &rows,
            &names,
            &GridQuery {
                search: String::new(),
                filter: GridFilter::All,
                sort: Some((0, SortDir::Asc)),
            }
        ),
        Some(vec![1, 2, 3, 0])
    );
}

#[test]
fn the_name_index_follows_edits() {
    let mut engine = sample();
    let names = engine.document().names();
    assert_eq!(names.holders("a"), [id("a")]);
    assert_eq!(names.bound("a"), 1);
    assert_eq!(names.bound("t"), 0);
    assert_eq!(names.holders("t"), [id("t")]);
    assert_eq!(names.row_status("a"), RowStatus::Bound);
    select(&mut engine, &["a"]);
    engine.dispatch(Action::Remove).expect("remove");
    let names = engine.document().names();
    assert_eq!(names.holders("a"), Vec::<ElementId>::new());
    assert_eq!(names.row_status("a"), RowStatus::Missing);
}
