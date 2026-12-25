use serde_json::Value;

use crate::names::clean_name;
use crate::text::{cut_utf16, many};

pub const MAX_COLUMNS: usize = 50;

pub const MAX_CELLS: usize = 1_000_000;

pub const CELL_LIMIT: usize = 32_767;

pub const KEY_HEADER: &str = "name";

pub fn clean_cell(raw: &str) -> &str {
    cut_utf16(raw, CELL_LIMIT)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NameGrid {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

impl Default for NameGrid {
    fn default() -> Self {
        Self {
            headers: vec![KEY_HEADER.to_owned()],
            rows: Vec::new(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GridNotice {
    Unreadable,
    RowsCut(usize),
    ColumnsCut(usize),
    CellsCut(usize),
    KeysCleaned(usize),
}

impl GridNotice {
    pub fn text(self) -> String {
        match self {
            Self::Unreadable => "The name grid could not be read, so it was reset.".to_owned(),
            Self::RowsCut(count) => {
                format!("Cut {} past the grid limit.", many(count, "row", "rows"))
            }
            Self::ColumnsCut(count) => format!(
                "Cut {} past the grid limit.",
                many(count, "column", "columns")
            ),
            Self::CellsCut(count) => format!(
                "Dropped {} outside the grid columns.",
                many(count, "cell", "cells")
            ),
            Self::KeysCleaned(count) => {
                format!("Trimmed {} in the name grid.", many(count, "key", "keys"))
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalGrid {
    pub grid: NameGrid,
    pub notices: Vec<GridNotice>,
}

struct Overflow {
    columns: usize,
    columns_cut: usize,
    rows_cut: usize,
}

fn overflow(headers: usize, rows: usize) -> Overflow {
    let source = headers.max(1);
    let columns = source.min(MAX_COLUMNS);
    Overflow {
        columns,
        columns_cut: source - columns,
        rows_cut: rows.saturating_sub(MAX_CELLS / columns),
    }
}

fn filled(cells: &[String]) -> usize {
    cells.iter().filter(|cell| !cell.is_empty()).count()
}

impl NameGrid {
    pub fn cells(&self) -> usize {
        self.headers.len() * self.rows.len()
    }

    pub fn normalize(self) -> NormalGrid {
        let Self {
            mut headers,
            mut rows,
        } = self;
        let Overflow {
            columns,
            columns_cut,
            rows_cut,
        } = overflow(headers.len(), rows.len());
        let mut notices = Vec::new();
        if headers.is_empty() {
            headers.push(KEY_HEADER.to_owned());
        }
        if columns_cut > 0 {
            notices.push(GridNotice::ColumnsCut(columns_cut));
            headers.truncate(columns);
        }
        for (col, header) in headers.iter_mut().enumerate() {
            let clean = clean_name(header);
            *header = if col == 0 && clean.is_empty() {
                KEY_HEADER.to_owned()
            } else {
                clean
            };
        }
        if rows_cut > 0 {
            notices.push(GridNotice::RowsCut(rows_cut));
            rows.truncate(rows.len() - rows_cut);
        }
        let mut cut = 0;
        let mut cleaned = 0;
        for row in &mut rows {
            if row.len() > columns {
                cut += filled(&row[columns..]);
            }
            row.resize(columns, String::new());
            let clean = clean_name(&row[0]);
            if clean != row[0] {
                row[0] = clean;
                cleaned += 1;
            }
        }
        if cut > 0 {
            notices.push(GridNotice::CellsCut(cut));
        }
        if cleaned > 0 {
            notices.push(GridNotice::KeysCleaned(cleaned));
        }
        NormalGrid {
            grid: Self { headers, rows },
            notices,
        }
    }

    pub(crate) fn dropped_by_limits(&self) -> usize {
        let Overflow {
            columns_cut,
            rows_cut,
            ..
        } = overflow(self.headers.len(), self.rows.len());
        let dropped = rows_cut * self.headers.len().max(1) + columns_cut * self.rows.len();
        dropped.min(self.cells())
    }
}

fn cell_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number
            .as_f64()
            .map(|n| ryu_js::Buffer::new().format(n).to_owned())
            .unwrap_or_default(),
        Value::Bool(flag) => flag.to_string(),
        Value::Null | Value::Array(_) | Value::Object(_) => String::new(),
    }
}

pub fn coerce_grid(value: &Value) -> NormalGrid {
    let Value::Object(record) = value else {
        return NormalGrid {
            grid: NameGrid::default(),
            notices: vec![GridNotice::Unreadable],
        };
    };
    let headers = record.get("headers").and_then(Value::as_array);
    let rows = record.get("rows").and_then(Value::as_array);
    let grid = NameGrid {
        headers: headers
            .map(|cells| cells.iter().map(cell_text).collect())
            .unwrap_or_default(),
        rows: rows
            .map(|rows| {
                rows.iter()
                    .map(|row| {
                        row.as_array()
                            .map(|cells| cells.iter().map(cell_text).collect())
                            .unwrap_or_default()
                    })
                    .collect()
            })
            .unwrap_or_default(),
    };
    let mut normal = grid.normalize();
    if headers.is_none() || rows.is_none() {
        normal.notices.insert(0, GridNotice::Unreadable);
    }
    normal
}
