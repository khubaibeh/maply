use mappd_names::grid::{CELL_LIMIT, GridNotice, NameGrid, NormalGrid, clean_cell, coerce_grid};
use serde_json::json;

fn strings(values: &[&str]) -> Vec<String> {
    values.iter().map(|value| (*value).to_owned()).collect()
}

#[test]
fn normalizes_headers_rows_and_keys() {
    let grid = NameGrid {
        headers: strings(&[" ", "a\u{1}"]),
        rows: vec![strings(&[" k "]), strings(&["k", "1", "x", ""])],
    };
    assert_eq!(
        grid.normalize(),
        NormalGrid {
            grid: NameGrid {
                headers: strings(&["name", "a"]),
                rows: vec![strings(&["k", ""]), strings(&["k", "1"])]
            },
            notices: vec![GridNotice::CellsCut(1), GridNotice::KeysCleaned(1)],
        }
    );
    let empty = NameGrid {
        headers: Vec::new(),
        rows: vec![Vec::new()],
    }
    .normalize();
    assert_eq!(
        empty.grid,
        NameGrid {
            headers: strings(&["name"]),
            rows: vec![strings(&[""])]
        }
    );
    assert_eq!(empty.notices, []);
}

#[test]
fn cuts_columns_and_rows_past_the_limits() {
    let headers: Vec<String> = (0..52).map(|col| format!("h{col}")).collect();
    let rows = vec![vec![String::new(); 52]; 20_001];
    let normal = NameGrid { headers, rows }.normalize();
    assert_eq!(
        normal.notices,
        [GridNotice::ColumnsCut(2), GridNotice::RowsCut(1)]
    );
    assert_eq!(normal.grid.cells(), 1_000_000);
}

#[test]
fn reads_a_stored_grid_tolerantly() {
    let normal = coerce_grid(
        &json!({ "headers": ["name", 2.5, true, null], "rows": [["a", 1e21, -0.0], "x"] }),
    );
    assert_eq!(normal.grid.headers, strings(&["name", "2.5", "true", ""]));
    assert_eq!(
        normal.grid.rows,
        vec![
            strings(&["a", "1e+21", "0", ""]),
            strings(&["", "", "", ""])
        ]
    );
    assert_eq!(normal.notices, []);
    let bad = coerce_grid(&json!({ "rows": [["a"]] }));
    assert_eq!(
        bad.grid,
        NameGrid {
            headers: strings(&["name"]),
            rows: vec![strings(&["a"])]
        }
    );
    assert_eq!(bad.notices, [GridNotice::Unreadable]);
    assert_eq!(
        coerce_grid(&json!(7)),
        NormalGrid {
            grid: NameGrid::default(),
            notices: vec![GridNotice::Unreadable]
        }
    );
}

#[test]
fn cuts_long_cells_without_breaking_a_pair() {
    let long = format!("{}😀", "a".repeat(CELL_LIMIT - 1));
    assert_eq!(clean_cell(&long), "a".repeat(CELL_LIMIT - 1));
    assert_eq!(clean_cell("short"), "short");
}

#[test]
fn words_grid_notices() {
    assert_eq!(
        GridNotice::Unreadable.text(),
        "The name grid could not be read, so it was reset."
    );
    assert_eq!(
        GridNotice::RowsCut(1).text(),
        "Cut 1 row past the grid limit."
    );
    assert_eq!(
        GridNotice::ColumnsCut(1_234).text(),
        "Cut 1,234 columns past the grid limit."
    );
    assert_eq!(
        GridNotice::CellsCut(2).text(),
        "Dropped 2 cells outside the grid columns."
    );
    assert_eq!(
        GridNotice::KeysCleaned(1_000_000).text(),
        "Trimmed 1,000,000 keys in the name grid."
    );
}
