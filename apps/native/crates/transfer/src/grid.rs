use mappd_model::doc::NameGrid;
use mappd_model::wire::json::js_number;
use serde_json::Value;

use crate::names::clean_name;

const COLUMN_LIMIT: usize = 50;

const CELL_LIMIT: usize = 1_000_000;

const KEY_HEADER: &str = "name";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GridNotice {
    Unreadable,
    RowsCut(usize),
    ColumnsCut(usize),
    CellsCut(usize),
    KeysCleaned(usize),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalGrid {
    pub grid: NameGrid,
    pub notices: Vec<GridNotice>,
}

fn clean_header(raw: &str, col: usize) -> String {
    let header = clean_name(raw);
    if col == 0 && header.is_empty() {
        KEY_HEADER.to_owned()
    } else {
        header
    }
}

pub fn normalize_grid(grid: NameGrid) -> NormalGrid {
    let mut notices = Vec::new();
    let source = if grid.headers.is_empty() {
        vec![KEY_HEADER.to_owned()]
    } else {
        grid.headers
    };
    let columns = source.len().min(COLUMN_LIMIT);
    if source.len() > columns {
        notices.push(GridNotice::ColumnsCut(source.len() - columns));
    }
    let headers: Vec<String> = source
        .iter()
        .take(columns)
        .enumerate()
        .map(|(col, raw)| clean_header(raw, col))
        .collect();
    let kept = grid.rows.len().min(CELL_LIMIT / columns);
    if grid.rows.len() > kept {
        notices.push(GridNotice::RowsCut(grid.rows.len() - kept));
    }
    let mut cut = 0;
    let mut cleaned = 0;
    let rows = grid
        .rows
        .into_iter()
        .take(kept)
        .map(|mut row| {
            if row.len() > columns {
                cut += row[columns..]
                    .iter()
                    .filter(|cell| !cell.is_empty())
                    .count();
            }
            row.resize(columns, String::new());
            let clean = clean_name(&row[0]);
            if clean != row[0] {
                row[0] = clean;
                cleaned += 1;
            }
            row
        })
        .collect();
    if cut > 0 {
        notices.push(GridNotice::CellsCut(cut));
    }
    if cleaned > 0 {
        notices.push(GridNotice::KeysCleaned(cleaned));
    }
    NormalGrid {
        grid: NameGrid { headers, rows },
        notices,
    }
}

fn cell_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number
            .as_f64()
            .filter(|v| v.is_finite())
            .map(js_number)
            .unwrap_or_default(),
        Value::Bool(flag) => flag.to_string(),
        _ => String::new(),
    }
}

fn cells(value: Option<&Value>) -> Option<Vec<String>> {
    value
        .and_then(Value::as_array)
        .map(|items| items.iter().map(cell_text).collect())
}

pub fn coerce_grid(value: Option<&Value>) -> NormalGrid {
    let Some(record) = value.and_then(Value::as_object) else {
        return NormalGrid {
            grid: NameGrid {
                headers: vec![KEY_HEADER.to_owned()],
                rows: Vec::new(),
            },
            notices: vec![GridNotice::Unreadable],
        };
    };
    let headers = cells(record.get("headers"));
    let raw_rows = record.get("rows").and_then(Value::as_array);
    let bad = headers.is_none() || raw_rows.is_none();
    let rows = raw_rows.map_or_else(Vec::new, |rows| {
        rows.iter()
            .map(|row| cells(Some(row)).unwrap_or_default())
            .collect()
    });
    let mut normal = normalize_grid(NameGrid {
        headers: headers.unwrap_or_default(),
        rows,
    });
    if bad {
        normal.notices.insert(0, GridNotice::Unreadable);
    }
    normal
}
