use mappd_names::grid::NameGrid;
use mappd_names::import::{
    FirstRow, ImportApplied, ImportChoice, ImportFailure, ImportMode, ImportPlan, KeyStats, Mark,
    MergeResult, applying_text, generated_header, guess_first_row, guess_key_column, incoming_grid,
    key_stats, merge_grid, preview_footer,
};

fn rows(values: &[&[&str]]) -> Vec<Vec<String>> {
    values
        .iter()
        .map(|row| row.iter().map(|value| (*value).to_owned()).collect())
        .collect()
}

fn grid(headers: &[&str], body: &[&[&str]]) -> NameGrid {
    NameGrid {
        headers: headers.iter().map(|value| (*value).to_owned()).collect(),
        rows: rows(body),
    }
}

fn current() -> NameGrid {
    grid(
        &["name", "Floor", "note"],
        &[
            &["door_1", "1", "keep"],
            &["wall", "2", "w"],
            &["", "x", ""],
        ],
    )
}

#[test]
fn matches_headers_by_trimmed_text_in_any_case_appends_new_headers_and_keeps_other_cells() {
    let incoming = grid(
        &["name", " floor ", "area"],
        &[&["wall", "3", "9"], &["gate", "4", "1"]],
    );
    assert_eq!(
        merge_grid(&current(), &incoming),
        MergeResult {
            grid: grid(
                &["name", "Floor", "note", "area"],
                &[
                    &["door_1", "1", "keep", ""],
                    &["wall", "3", "w", "9"],
                    &["", "x", "", ""],
                    &["gate", "4", "", "1"]
                ]
            ),
            updated: 1,
            added: 1,
            new_columns: 1,
        }
    );
}

#[test]
fn appends_a_key_that_repeats_in_the_import_and_blank_keys() {
    let incoming = grid(
        &["name", "Floor"],
        &[&["wall", "5"], &["wall", "6"], &["", "7"]],
    );
    let merged = merge_grid(&current(), &incoming);
    assert_eq!(
        merged.grid.rows,
        rows(&[
            &["door_1", "1", "keep"],
            &["wall", "5", "w"],
            &["", "x", ""],
            &["wall", "6", ""],
            &["", "7", ""]
        ])
    );
    assert_eq!((merged.updated, merged.added), (1, 2));
}

#[test]
fn guesses_a_header_row() {
    assert_eq!(guess_first_row(&[]), FirstRow::Data);
    assert_eq!(
        guess_first_row(&rows(&[&["a", " Label "]])),
        FirstRow::Header
    );
    assert_eq!(
        guess_first_row(&rows(&[
            &["room", "area"],
            &["a", "1,5"],
            &["b", ""],
            &["c", "-2e3"]
        ])),
        FirstRow::Header
    );
    assert_eq!(
        guess_first_row(&rows(&[&["room", "area"], &["a", "1"], &["b", "x"]])),
        FirstRow::Data
    );
    assert_eq!(
        guess_first_row(&rows(&[&["1", "2"], &["3", "4"]])),
        FirstRow::Data
    );
    assert_eq!(
        guess_first_row(&rows(&[&["room", "area"], &["a", "1."]])),
        FirstRow::Data
    );
    assert_eq!(
        guess_first_row(&rows(&[&["room", "area"], &["a", ".5"]])),
        FirstRow::Header
    );
    assert_eq!(guess_first_row(&rows(&[&["room"]])), FirstRow::Data);
}

#[test]
fn guesses_the_key_column() {
    let is_name = |key: &str| key == "rect_1" || key == "rect_2";
    assert_eq!(
        guess_key_column(
            &rows(&[&["floor", "Code", "id"]]),
            FirstRow::Header,
            is_name
        ),
        2
    );
    let body = rows(&[&["x", "y"], &["1", " rect_1 "], &["2", "rect_2"]]);
    assert_eq!(guess_key_column(&body, FirstRow::Header, is_name), 1);
    assert_eq!(guess_key_column(&body, FirstRow::Data, |_| false), 0);
    assert_eq!(guess_key_column(&[], FirstRow::Data, is_name), 0);
}

#[test]
fn moves_the_key_column_first_and_names_headers() {
    let table = rows(&[&["floor", "", "code"], &["1", "x", " a "], &["2"]]);
    assert_eq!(
        incoming_grid(&table, FirstRow::Header, 2),
        NameGrid {
            headers: rows(&[&["code", "floor", "column_2"]]).remove(0),
            rows: rows(&[&["a", "1", "x"], &["2"]])
        }
    );
    assert_eq!(
        incoming_grid(&table, FirstRow::Data, 2),
        NameGrid {
            headers: rows(&[&["name", "column_2", "column_3"]]).remove(0),
            rows: rows(&[&["code", "floor", ""], &["a", "1", "x"], &["2"]]),
        }
    );
    assert_eq!(
        incoming_grid(&[], FirstRow::Header, 0),
        grid(&["name"], &[])
    );
    assert_eq!(generated_header(4), "column_5");
}

#[test]
fn counts_keys_for_the_preview() {
    let incoming = grid(
        &["name"],
        &[&["a"], &["a"], &[""], &["b c"], &["b c"], &["d"]],
    );
    assert_eq!(
        key_stats(&incoming, |key| key == "a"),
        KeyStats {
            rows: 6,
            matched: 2,
            duplicates: 4,
            blank: 1,
            key_errors: 2
        }
    );
}

#[test]
fn plans_an_import_with_a_report_and_messages() {
    let table = rows(&[&["Room", "name"], &["1", "wall"], &["2", "gate"]]);
    let choice = ImportChoice {
        first_row: None,
        key_col: Some(9),
        mode: ImportMode::Merge,
    };
    let plan = ImportPlan::new(&table, 3, &current(), |key| key == "wall", choice);
    assert_eq!(plan.first_row, FirstRow::Header);
    assert_eq!(plan.key_col, 1);
    assert_eq!(plan.columns, ["Room (column 1)", "name (column 2)"]);
    assert_eq!(plan.result().headers, ["name", "Floor", "note", "Room"]);
    let report = plan.report(|key| key == "wall");
    assert_eq!(
        (
            report.cut,
            report.dropped,
            report.updated,
            report.added,
            report.new_columns
        ),
        (3, 0, 1, 1, 1)
    );
    let lines = report.lines();
    assert_eq!(lines.len(), 9);
    assert_eq!(
        (lines[5].label, lines[5].value, lines[5].mark),
        ("Cells cut by the limits", 3, Mark::Bad)
    );
    assert_eq!(plan.applied().text(), "Merged 2 rows.");
    let replace = ImportPlan::new(
        &table,
        0,
        &current(),
        |_| false,
        ImportChoice {
            first_row: Some(FirstRow::Data),
            key_col: Some(0),
            mode: ImportMode::Replace,
        },
    );
    assert_eq!(replace.columns, ["Column 1", "Column 2"]);
    assert_eq!(replace.result(), &replace.incoming);
    assert_eq!(replace.report(|_| false).lines().len(), 6);
    assert_eq!(replace.report(|_| false).added, 3);
    assert_eq!(replace.applied().text(), "Imported 3 rows.");
    assert_eq!(
        ImportApplied::Applied {
            rows: 1,
            mode: ImportMode::Replace
        }
        .text(),
        "Imported 1 row."
    );
    assert_eq!(
        ImportApplied::Applied {
            rows: 12_345,
            mode: ImportMode::Merge
        }
        .text(),
        "Merged 12,345 rows."
    );
    assert_eq!(
        ImportApplied::Stale.text(),
        "The import is out of date. Pick the file again."
    );
    assert_eq!(ImportMode::Merge.label(), "Merge names");
    assert_eq!(ImportFailure::TooBig.text(), "That file is over 20 MB.");
    assert_eq!(
        preview_footer(50, 1_000),
        "Showing the first 50 of 1,000 rows."
    );
    assert_eq!(applying_text(ImportMode::Replace, 1), "Replacing 1 row…");
    assert_eq!(replace.into_result().rows.len(), 3);
}

#[test]
fn counts_cells_the_grid_limits_drop() {
    let wide: Vec<Vec<String>> = vec![
        (0..60).map(|col| format!("h{col}")).collect(),
        vec!["k".to_owned(); 60],
    ];
    let choice = ImportChoice {
        first_row: Some(FirstRow::Header),
        key_col: Some(0),
        mode: ImportMode::Replace,
    };
    let plan = ImportPlan::new(&wide, 0, &NameGrid::default(), |_| false, choice);
    assert_eq!(plan.report(|_| false).dropped, 10);
    assert_eq!(plan.preview_rows().len(), 1);
}
