mod common;

use common::{base, content, engine_with, id, text_shape};
use kurbo::{Point, Size};
use mappd_engine::engine::Engine;
use mappd_engine::names::Names;
use mappd_model::doc::{Element, NameGrid, Paint, RectShape, Shape};
use mappd_model::engine::{
    Action, BindStatus, CellWrite, EditError, ElementTotals, Engine as _, FixScope, GRID_PAGE,
    GridFilter, GridLimit, GridProblem, GridQuery, InvalidReason, Outcome, Patch, RowBind,
    RowFilter, RowStatus, RowTotals, SelectIntent,
};

fn rect(key: &str, name: &str) -> Element {
    placed(key, name, 0.0)
}

fn placed(key: &str, name: &str, x: f64) -> Element {
    Element {
        id: id(key),
        order_key: format!("a{key}"),
        shape: Shape::Rect(RectShape {
            base: base(name),
            origin: Point::new(x, 0.0),
            size: Size::new(10.0, 10.0),
            fill: "#336699".parse().expect("paint"),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

fn keys(list: &[&str]) -> NameGrid {
    NameGrid {
        headers: vec!["key".to_owned(), "room".to_owned()],
        rows: list
            .iter()
            .map(|key| vec![(*key).to_owned(), "x".to_owned()])
            .collect(),
    }
}

fn elements() -> Vec<Element> {
    vec![
        rect("a", "a"),
        rect("b", "b"),
        rect("blank", ""),
        rect("d1", "d"),
        rect("d2", "d"),
        Element {
            id: id("t"),
            order_key: "at".to_owned(),
            shape: text_shape("t", "label", Point::new(300.0, 300.0)),
        },
    ]
}

fn rows() -> NameGrid {
    keys(&["a", "d", "d", "", "k1", "bad key"])
}

fn sample() -> Engine {
    let mut document = content(elements());
    document.grid = rows();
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

fn listed(engine: &Engine, filter: &RowFilter) -> Vec<String> {
    engine
        .rows(filter, 0)
        .rows
        .into_iter()
        .map(|row| row.id.0)
        .collect()
}

#[test]
fn the_names_index_keeps_its_counts_through_edits() {
    let list = elements();
    let mut names = Names::of(&list, &rows());
    assert_eq!(
        names.totals(),
        RowTotals {
            missing: 3,
            bound: 1,
            conflict: 2,
            issues: 4,
        }
    );
    assert_eq!(names.bindable_count(), 5);
    assert_eq!(names.unbound_count(), 2);
    assert_eq!(names.flagged_count(), 3);
    names.remove(&list[4]);
    assert_eq!(
        names.totals(),
        RowTotals {
            missing: 3,
            bound: 3,
            conflict: 0,
            issues: 4,
        }
    );
    assert_eq!(names.flagged_count(), 1);
    assert_eq!(names.unbound_count(), 2);
    names.add(&list[4]);
    assert_eq!(names.totals().conflict, 2);
    assert_eq!(names.flagged_count(), 3);
    names.set_grid(&keys(&[]));
    assert_eq!(names.totals(), RowTotals::default());
    assert_eq!(names.unbound_count(), 5);
    names.set_grid(&rows());
    assert_eq!(names.unbound_count(), 2);
    assert_eq!(names.first_row("d"), Some(1));
    assert_eq!(names.first_row(""), None);
}

#[test]
fn doc_and_grid_report_the_counts() {
    let engine = sample();
    let doc = engine.doc();
    assert_eq!((doc.issue_count, doc.unbound), (3, 2));
    let grid = engine.grid();
    assert_eq!(grid.row_count, 6);
    assert_eq!(grid.rows.issues, 4);
    assert_eq!(
        grid.elements,
        ElementTotals {
            bound: 3,
            unbound: 2,
            off: 1,
        }
    );
}

#[test]
fn grid_rows_carry_status_issues_holders_and_suggestions() {
    let engine = sample();
    let page = engine.grid_rows(&GridQuery::default(), 0);
    assert_eq!((page.total, page.start, page.rows.len()), (6, 0, 6));
    let a = &page.rows[0];
    assert_eq!(
        (a.status, a.holders, a.issues.len(), &a.suggestion),
        (RowStatus::Bound, 1, 0, &None)
    );
    let d = &page.rows[1];
    assert_eq!(d.status, RowStatus::Conflict);
    assert_eq!(d.holders, 2);
    assert_eq!(d.issues, ["duplicate-key"]);
    assert!(d.suggestion.as_ref().is_some_and(|name| name != "d"));
    let blank = &page.rows[3];
    assert_eq!(blank.issues, ["blank-key"]);
    assert_eq!(blank.suggestion, None);
    assert_eq!(page.rows[5].issues, ["key-error"]);
    let conflicts = engine.grid_rows(
        &GridQuery {
            filter: GridFilter::Conflict,
            ..GridQuery::default()
        },
        0,
    );
    let indexes: Vec<usize> = conflicts.rows.iter().map(|row| row.index).collect();
    assert_eq!((conflicts.total, indexes), (2, vec![1, 2]));
    assert!(engine.grid_rows(&GridQuery::default(), 1).rows.is_empty());
}

#[test]
fn grid_rows_page_by_the_grid_page() {
    let list: Vec<String> = (0..GRID_PAGE + 6).map(|i| format!("k{i}")).collect();
    let refs: Vec<&str> = list.iter().map(String::as_str).collect();
    let mut document = content(Vec::new());
    document.grid = keys(&refs);
    let engine = engine_with(document);
    let page = engine.grid_rows(&GridQuery::default(), 1);
    assert_eq!(
        (page.total, page.start, page.rows.len()),
        (GRID_PAGE + 6, GRID_PAGE, 6)
    );
    assert_eq!(page.rows[0].index, GRID_PAGE);
}

#[test]
fn binding_reads_the_one_selected_element() {
    let mut engine = sample();
    assert_eq!(engine.binding(), None);
    select(&mut engine, &["a"]);
    let a = engine.binding().expect("binding");
    assert_eq!(
        (a.status, a.row, a.issues.len()),
        (BindStatus::Bound, Some(0), 0)
    );
    select(&mut engine, &["b"]);
    let b = engine.binding().expect("binding");
    assert_eq!((b.status, b.row), (BindStatus::Unbound, None));
    assert!(b.suggestions.is_empty());
    select(&mut engine, &["blank"]);
    let blank = engine.binding().expect("binding");
    assert_eq!(blank.issues, ["empty"]);
    assert!(!blank.suggestions.is_empty());
    select(&mut engine, &["d1"]);
    let d = engine.binding().expect("binding");
    assert_eq!(d.issues, ["duplicate"]);
    assert!(!d.suggestions.is_empty());
    assert!(d.suggestions.iter().all(|name| name != "d"));
    select(&mut engine, &["t"]);
    assert_eq!(engine.binding().expect("binding").status, BindStatus::Off);
    select(&mut engine, &["a", "b"]);
    assert_eq!(engine.binding(), None);
}

#[test]
fn rows_show_issues_and_binds_and_filter_by_them() {
    let mut engine = sample();
    let all = engine.rows(&RowFilter::default(), 0);
    let row = |key: &str| {
        all.rows
            .iter()
            .find(|row| row.id.0 == key)
            .expect("row")
            .clone()
    };
    assert_eq!(row("a").bind, RowBind::Bound);
    assert_eq!(row("b").bind, RowBind::Unbound);
    assert_eq!(row("t").bind, RowBind::None);
    assert_eq!(row("d1").issues, ["duplicate"]);
    assert_eq!(row("blank").issues, ["empty"]);
    let mut issues = listed(
        &engine,
        &RowFilter {
            issues_only: true,
            ..RowFilter::default()
        },
    );
    issues.sort();
    assert_eq!(issues, ["blank", "d1", "d2"]);
    let mut unbound = listed(
        &engine,
        &RowFilter {
            unbound_only: true,
            ..RowFilter::default()
        },
    );
    unbound.sort();
    assert_eq!(unbound, ["b", "blank"]);
    select(&mut engine, &["d1", "d2", "a"]);
    assert_eq!(engine.selected_row(&RowFilter::default()).errors, 2);
    select(&mut engine, &["a", "b", "t", "blank"]);
    assert_eq!(engine.selection().rowless, 1);
    select(&mut engine, &["b"]);
    assert_eq!(engine.selection().rowless, 0);
}

fn named(engine: &Engine, key: &str) -> String {
    engine
        .document()
        .get(&id(key))
        .expect("element")
        .shape
        .base()
        .name
        .clone()
}

fn applied(label: &str) -> Result<Outcome, EditError> {
    Ok(Outcome::Applied {
        label: label.to_owned(),
    })
}

fn loose() -> Engine {
    let mut engine = engine_with(content(vec![
        rect("x1", "x"),
        rect("x2", "x"),
        rect("bad", "bad name"),
        rect("blank", ""),
        rect("ok", "fine"),
    ]));
    engine.take_changes();
    engine
}

#[test]
fn rename_to_cleans_the_name() {
    let mut engine = sample();
    assert_eq!(
        engine.dispatch(Action::RenameTo {
            id: id("b"),
            name: "  room  ".to_owned(),
        }),
        applied("Rename")
    );
    assert_eq!(named(&engine, "b"), "room");
    assert_eq!(
        engine.dispatch(Action::RenameTo {
            id: id("b"),
            name: "   ".to_owned(),
        }),
        Ok(Outcome::Unchanged)
    );
    assert_eq!(
        engine.dispatch(Action::RenameTo {
            id: id("gone"),
            name: "x".to_owned(),
        }),
        Err(EditError::Invalid(InvalidReason::Missing(id("gone"))))
    );
}

#[test]
fn a_name_patch_numbers_several_shapes_in_reading_order() {
    let mut engine = engine_with(content(vec![
        placed("r", "r", 200.0),
        placed("p", "p", 0.0),
        placed("q", "q", 100.0),
    ]));
    select(&mut engine, &["r", "q", "p"]);
    assert_eq!(
        engine.dispatch(Action::Patch {
            ids: None,
            patch: Patch {
                name: Some("room".to_owned()),
                ..Patch::default()
            },
            label: "Edit".to_owned(),
            coalesce: None,
        }),
        applied("Rename")
    );
    assert_eq!(
        [
            named(&engine, "p"),
            named(&engine, "q"),
            named(&engine, "r")
        ],
        ["room_1", "room_2", "room_3"]
    );
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(named(&engine, "p"), "p");
}

#[test]
fn fixing_all_names_clears_every_issue_and_keeps_the_lowest_holder() {
    let mut engine = loose();
    assert_eq!(engine.doc().issue_count, 4);
    assert_eq!(
        engine.dispatch(Action::FixNames(FixScope::All)),
        applied("Fix names")
    );
    assert_eq!(engine.doc().issue_count, 0);
    assert_eq!(named(&engine, "x1"), "x");
    assert_ne!(named(&engine, "x2"), "x");
    assert_eq!(named(&engine, "ok"), "fine");
    assert!(!named(&engine, "blank").is_empty());
    assert_eq!(
        engine.dispatch(Action::FixNames(FixScope::All)),
        Ok(Outcome::Unchanged)
    );
}

#[test]
fn fixing_the_selection_touches_only_selected_shapes() {
    let mut engine = loose();
    select(&mut engine, &["x2"]);
    assert_eq!(
        engine.dispatch(Action::FixNames(FixScope::Selection)),
        applied("Fix names")
    );
    assert_ne!(named(&engine, "x2"), "x");
    assert_eq!(named(&engine, "x1"), "x");
    assert_eq!(named(&engine, "bad"), "bad name");
    assert_eq!(engine.doc().issue_count, 2);
}

#[test]
fn applying_a_suggestion_renames_to_a_free_name() {
    let mut engine = loose();
    assert_eq!(
        engine.dispatch(Action::ApplySuggestion {
            id: id("x2"),
            draft: None,
        }),
        applied("Rename")
    );
    assert_ne!(named(&engine, "x2"), "x");
    assert_eq!(
        engine.dispatch(Action::ApplySuggestion {
            id: id("ok"),
            draft: None,
        }),
        Ok(Outcome::Unchanged)
    );
}

#[test]
fn a_key_selects_its_top_bindable_holder() {
    let mut engine = sample();
    engine
        .dispatch(Action::Select(SelectIntent::Key("d".to_owned())))
        .expect("select");
    assert_eq!(engine.selected().ids(), [id("d2")]);
    engine
        .dispatch(Action::Select(SelectIntent::Key("k1".to_owned())))
        .expect("select");
    assert!(engine.selected().ids().is_empty());
    engine
        .dispatch(Action::Select(SelectIntent::Key(String::new())))
        .expect("select");
    assert!(engine.selected().ids().is_empty());
}

fn grid_of(engine: &Engine) -> NameGrid {
    engine.document().grid().clone()
}

fn keys_of(engine: &Engine) -> Vec<String> {
    grid_of(engine)
        .rows
        .iter()
        .map(|row| row[0].clone())
        .collect()
}

fn write(row: usize, col: usize, value: &str) -> CellWrite {
    CellWrite {
        row,
        col,
        value: value.to_owned(),
    }
}

#[test]
fn set_cells_cleans_values_and_undoes() {
    let mut engine = sample();
    let before = grid_of(&engine);
    let outcome = engine.dispatch(Action::SetCells {
        writes: vec![write(4, 0, "  k2 "), write(4, 1, " y "), write(4, 1, " z ")],
        label: String::new(),
    });
    assert_eq!(outcome, applied("Edit cells"));
    assert_eq!(grid_of(&engine).rows[4], ["k2", " z "]);
    let same = engine.dispatch(Action::SetCells {
        writes: vec![write(4, 0, "k2")],
        label: "Edit cells".to_owned(),
    });
    assert_eq!(same, Ok(Outcome::Unchanged));
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
}

#[test]
fn a_grid_error_sets_the_problem_until_a_grid_edit_works() {
    let mut engine = sample();
    let outcome = engine.dispatch(Action::SetCells {
        writes: vec![write(99, 0, "x")],
        label: String::new(),
    });
    assert_eq!(outcome, Err(EditError::Invalid(InvalidReason::GridRange)));
    assert_eq!(engine.grid().problem, Some(GridProblem::Range));
    assert!(
        engine
            .take_changes()
            .contains(mappd_model::engine::Slice::Grid)
    );
    let outcome = engine.dispatch(Action::InsertColumns {
        at: 0,
        headers: vec!["notes".to_owned()],
    });
    assert_eq!(outcome, Err(EditError::Invalid(InvalidReason::KeyColumn)));
    assert_eq!(engine.grid().problem, Some(GridProblem::KeyColumn));
    engine
        .dispatch(Action::RenameHeader {
            col: 1,
            name: "room".to_owned(),
        })
        .expect("unchanged");
    assert_eq!(engine.grid().problem, None);
    let wide = (0..60).map(|c| format!("c{c}")).collect();
    let outcome = engine.dispatch(Action::InsertColumns {
        at: 1,
        headers: wide,
    });
    assert_eq!(
        outcome,
        Err(EditError::Invalid(InvalidReason::GridLimit(
            GridLimit::Columns
        )))
    );
    assert_eq!(engine.grid().problem, Some(GridProblem::Columns));
    engine.dispatch(Action::ClearGridProblem).expect("clears");
    assert_eq!(engine.grid().problem, None);
}

#[test]
fn a_block_grows_the_grid_and_undoes_in_one_step() {
    let mut engine = sample();
    let before = grid_of(&engine);
    let block = vec![vec!["p".to_owned(), "q".to_owned()], vec!["r".to_owned()]];
    let outcome = engine.dispatch(Action::WriteBlock {
        row: 6,
        col: 1,
        block,
    });
    assert_eq!(outcome, applied("Paste cells"));
    let grid = grid_of(&engine);
    assert_eq!(grid.headers, ["key", "room", "column_3"]);
    assert_eq!(grid.rows.len(), 8);
    assert_eq!(grid.rows[0], ["a", "x", ""]);
    assert_eq!(grid.rows[6], ["", "p", "q"]);
    assert_eq!(grid.rows[7], ["", "r", ""]);
    assert_eq!(engine.grid().row_count, 8);
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
    let outcome = engine.dispatch(Action::WriteBlock {
        row: 7,
        col: 0,
        block: vec![vec!["x".to_owned()]],
    });
    assert_eq!(outcome, Err(EditError::Invalid(InvalidReason::GridRange)));
}

#[test]
fn rows_insert_remove_and_move() {
    let mut engine = sample();
    let before = grid_of(&engine);
    assert_eq!(
        engine.dispatch(Action::InsertRows { at: 1, count: 2 }),
        applied("Add rows")
    );
    assert_eq!(
        keys_of(&engine),
        ["a", "", "", "d", "d", "", "k1", "bad key"]
    );
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(
        engine.dispatch(Action::RemoveRows(vec![5, 0, 1])),
        applied("Delete rows")
    );
    assert_eq!(keys_of(&engine), ["d", "", "k1"]);
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
    assert_eq!(
        engine.dispatch(Action::MoveRows {
            from: 0,
            count: 2,
            to: 3,
        }),
        applied("Move rows")
    );
    assert_eq!(keys_of(&engine), ["d", "", "k1", "a", "d", "bad key"]);
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
    assert_eq!(
        engine.dispatch(Action::MoveRows {
            from: 0,
            count: 2,
            to: 5,
        }),
        Err(EditError::Invalid(InvalidReason::GridRange))
    );
}

#[test]
fn key_and_element_rows_add_only_new_keys() {
    let mut engine = sample();
    let outcome = engine.dispatch(Action::AddKeyRows(vec![
        " n1 ".to_owned(),
        "n1".to_owned(),
        "a".to_owned(),
        String::new(),
    ]));
    assert_eq!(outcome, applied("Add as rows"));
    assert_eq!(grid_of(&engine).rows[6], ["n1", ""]);
    assert_eq!(engine.grid().row_count, 7);
    assert_eq!(
        engine.dispatch(Action::AddElementRows(None)),
        applied("Add as rows")
    );
    assert_eq!(keys_of(&engine)[7..], ["b"]);
    assert_eq!(
        engine.dispatch(Action::AddElementRows(None)),
        Ok(Outcome::Unchanged)
    );
    select(&mut engine, &["t"]);
    assert_eq!(
        engine.dispatch(Action::AddSelectionRows),
        Ok(Outcome::Unchanged)
    );
}

#[test]
fn columns_insert_remove_and_rename() {
    let mut engine = sample();
    let before = grid_of(&engine);
    assert_eq!(
        engine.dispatch(Action::InsertColumns {
            at: 1,
            headers: vec![" notes ".to_owned()],
        }),
        applied("Add column")
    );
    let grid = grid_of(&engine);
    assert_eq!(grid.headers, ["key", "notes", "room"]);
    assert_eq!(grid.rows[0], ["a", "", "x"]);
    assert_eq!(
        engine.dispatch(Action::RemoveColumns { at: 1, count: 2 }),
        applied("Delete columns")
    );
    assert_eq!(grid_of(&engine).headers, ["key"]);
    assert_eq!(grid_of(&engine).rows[0], ["a"]);
    engine.dispatch(Action::Undo).expect("undo");
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
    assert_eq!(
        engine.dispatch(Action::RenameHeader {
            col: 0,
            name: " ".to_owned(),
        }),
        applied("Rename column")
    );
    assert_eq!(grid_of(&engine).headers[0], "name");
    assert_eq!(
        engine.dispatch(Action::RemoveColumns { at: 0, count: 1 }),
        Err(EditError::Invalid(InvalidReason::KeyColumn))
    );
}

#[test]
fn key_holders_count_bindable_holders() {
    let engine = sample();
    assert_eq!(engine.key_holders("d"), 2);
    assert_eq!(engine.key_holders("a"), 1);
    assert_eq!(engine.key_holders("label"), 0);
    assert_eq!(engine.key_holders(""), 0);
}

#[test]
fn replace_grid_normalizes_and_undoes_in_one_step() {
    let mut engine = sample();
    let before = grid_of(&engine);
    let next = NameGrid {
        headers: vec![String::new(), " notes ".to_owned()],
        rows: vec![
            vec![" n1 ".to_owned()],
            vec!["n2".to_owned(), "x".to_owned(), "dropped".to_owned()],
        ],
    };
    let outcome = engine.dispatch(Action::ReplaceGrid {
        grid: next.clone(),
        label: "Import names".to_owned(),
    });
    assert_eq!(outcome, applied("Import names"));
    let grid = grid_of(&engine);
    assert_eq!(grid.headers, ["name", "notes"]);
    assert_eq!(grid.rows, [vec!["n1", ""], vec!["n2", "x"]]);
    assert_eq!(engine.grid().row_count, 2);
    assert_eq!(engine.key_holders("n1"), 0);
    assert_eq!(
        engine.dispatch(Action::ReplaceGrid {
            grid: next,
            label: String::new(),
        }),
        Ok(Outcome::Unchanged)
    );
    engine.dispatch(Action::Undo).expect("undo");
    assert_eq!(grid_of(&engine), before);
    let outcome = engine.dispatch(Action::ReplaceGrid {
        grid: keys(&["a"]),
        label: String::new(),
    });
    assert_eq!(outcome, applied("Import grid"));
}
