use std::collections::{BTreeSet, HashMap, HashSet};

use mappd_model::doc::{Element, ElementId, NameGrid};
use mappd_model::engine::{CellWrite, EditError, GridLimit, InvalidReason};
use mappd_names::grid::{KEY_HEADER, MAX_CELLS, MAX_COLUMNS, NameGrid as Grid, clean_cell};
use mappd_names::names::{NameIssues, clean_name};

use crate::change::{CellChange, ChangeSet, ColumnSlice, GridChange, Swap};
use crate::engine::{Context, EditPlan, Planned};
use crate::names::{bindable, name_of};

type Command = Box<dyn FnOnce(&Context) -> Result<Planned, EditError>>;

fn cell_value(col: usize, value: &str) -> String {
    if col == 0 {
        clean_name(value)
    } else {
        clean_cell(value).to_owned()
    }
}

fn header_value(col: usize, value: &str) -> String {
    let header = clean_name(value);
    if col == 0 && header.is_empty() {
        KEY_HEADER.to_owned()
    } else {
        header
    }
}

fn fits(rows: usize, columns: usize) -> Result<(), EditError> {
    let limit = if columns > MAX_COLUMNS {
        GridLimit::Columns
    } else if rows.saturating_mul(columns) > MAX_CELLS {
        GridLimit::Cells
    } else {
        return Ok(());
    };
    Err(EditError::Invalid(InvalidReason::GridLimit(limit)))
}

fn out_of_range() -> EditError {
    EditError::Invalid(InvalidReason::GridRange)
}

fn key_column() -> EditError {
    EditError::Invalid(InvalidReason::KeyColumn)
}

fn grid_plan(label: &str, change: GridChange) -> Result<Planned, EditError> {
    Ok(EditPlan::new(ChangeSet {
        grid: Some(change),
        ..ChangeSet::new(label)
    })
    .into())
}

fn batch(mut changes: Vec<GridChange>) -> GridChange {
    if changes.len() == 1 {
        changes.remove(0)
    } else {
        GridChange::Batch(changes)
    }
}

fn fit_row(row: &[String], columns: usize) -> Vec<String> {
    (0..columns)
        .map(|c| cell_value(c, row.get(c).map_or("", String::as_str)))
        .collect()
}

fn blank_row(columns: usize) -> Vec<String> {
    vec![String::new(); columns]
}

fn cell_changes(grid: &NameGrid, writes: &[CellWrite]) -> Option<Vec<CellChange>> {
    let columns = grid.headers.len();
    let mut changes: Vec<CellChange> = Vec::new();
    let mut seen: HashMap<(usize, usize), usize> = HashMap::new();
    for write in writes {
        if write.row >= grid.rows.len() || write.col >= columns {
            return None;
        }
        let after = cell_value(write.col, &write.value);
        if let Some(&at) = seen.get(&(write.row, write.col)) {
            changes[at].after = after;
            continue;
        }
        let before = grid.rows[write.row]
            .get(write.col)
            .cloned()
            .unwrap_or_default();
        seen.insert((write.row, write.col), changes.len());
        changes.push(CellChange {
            row: write.row,
            col: write.col,
            before,
            after,
        });
    }
    changes.retain(|change| change.before != change.after);
    Some(changes)
}

pub fn set_cells(writes: Vec<CellWrite>, label: String) -> Command {
    Box::new(move |context| {
        let Some(changes) = cell_changes(context.document.grid(), &writes) else {
            return Err(out_of_range());
        };
        if changes.is_empty() {
            return Ok(Planned::Unchanged);
        }
        let label = if label.is_empty() {
            "Edit cells"
        } else {
            &label
        };
        grid_plan(label, GridChange::Cells(changes))
    })
}

pub fn write_block(row: usize, col: usize, block: Vec<Vec<String>>) -> Command {
    Box::new(move |context| {
        let grid = context.document.grid();
        if row > grid.rows.len() || col >= grid.headers.len() {
            return Err(out_of_range());
        }
        let height = block.len();
        let width = block.iter().map(Vec::len).max().unwrap_or(0);
        if height == 0 || width == 0 {
            return Ok(Planned::Unchanged);
        }
        let columns = grid.headers.len().max(col + width);
        let rows = grid.rows.len().max(row + height);
        fits(rows, columns)?;
        let mut changes = Vec::new();
        if columns > grid.headers.len() {
            let headers = (grid.headers.len()..columns)
                .map(|c| format!("column_{}", c + 1))
                .collect();
            changes.push(GridChange::Columns {
                at: grid.headers.len(),
                removed: ColumnSlice::default(),
                inserted: ColumnSlice {
                    headers,
                    cells: Vec::new(),
                },
            });
        }
        if rows > grid.rows.len() {
            changes.push(GridChange::Rows {
                at: grid.rows.len(),
                removed: Vec::new(),
                inserted: (grid.rows.len()..rows)
                    .map(|_| blank_row(columns))
                    .collect(),
            });
        }
        let mut cells = Vec::new();
        for (r, line) in block.iter().enumerate() {
            let old = grid.rows.get(row + r);
            for c in 0..width {
                let target = col + c;
                let after = cell_value(target, line.get(c).map_or("", String::as_str));
                let before = old
                    .and_then(|old| old.get(target))
                    .cloned()
                    .unwrap_or_default();
                if before != after {
                    cells.push(CellChange {
                        row: row + r,
                        col: target,
                        before,
                        after,
                    });
                }
            }
        }
        if !cells.is_empty() {
            changes.push(GridChange::Cells(cells));
        }
        if changes.is_empty() {
            return Ok(Planned::Unchanged);
        }
        grid_plan("Paste cells", batch(changes))
    })
}

fn insert_rows(
    context: &Context,
    at: usize,
    rows: &[Vec<String>],
    label: &str,
) -> Result<Planned, EditError> {
    let grid = context.document.grid();
    if at > grid.rows.len() {
        return Err(out_of_range());
    }
    if rows.is_empty() {
        return Ok(Planned::Unchanged);
    }
    let columns = grid.headers.len();
    fits(grid.rows.len() + rows.len(), columns)?;
    let inserted = rows.iter().map(|row| fit_row(row, columns)).collect();
    grid_plan(
        label,
        GridChange::Rows {
            at,
            removed: Vec::new(),
            inserted,
        },
    )
}

pub fn insert_blank_rows(at: usize, count: usize) -> Command {
    Box::new(move |context| {
        let columns = context.document.grid().headers.len();
        let rows: Vec<Vec<String>> = (0..count).map(|_| blank_row(columns)).collect();
        insert_rows(context, at, &rows, "Add rows")
    })
}

fn key_rows(context: &Context, keys: &[String]) -> Result<Planned, EditError> {
    let grid = context.document.grid();
    let names = context.document.names();
    let columns = grid.headers.len();
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    for raw in keys {
        let key = clean_name(raw);
        if key.is_empty() || seen.contains(&key) || names.rows(&key) > 0 {
            continue;
        }
        let mut row = blank_row(columns);
        if let Some(first) = row.first_mut() {
            first.clone_from(&key);
        }
        seen.insert(key);
        rows.push(row);
    }
    insert_rows(context, grid.rows.len(), &rows, "Add as rows")
}

pub fn add_key_rows(keys: Vec<String>) -> Command {
    Box::new(move |context| key_rows(context, &keys))
}

pub fn add_element_rows(ids: Option<Vec<ElementId>>) -> Command {
    Box::new(move |context| {
        let document = context.document;
        let names = document.names();
        let pick = |element: &Element| {
            let name = name_of(element);
            (bindable(element)
                && !name.is_empty()
                && names.rows(name) == 0
                && !NameIssues::of(name).has_error())
            .then(|| name.to_owned())
        };
        let keys: Vec<String> = match &ids {
            Some(ids) => ids
                .iter()
                .filter_map(|id| document.get(id))
                .filter_map(|element| pick(element))
                .collect(),
            None => document
                .elements()
                .filter_map(|element| pick(element))
                .collect(),
        };
        key_rows(context, &keys)
    })
}

pub fn add_selection_rows() -> Command {
    Box::new(|context| {
        let ids = context.selection.ids().to_vec();
        add_element_rows(Some(ids))(context)
    })
}

fn runs(indexes: &[usize]) -> Vec<(usize, usize)> {
    let sorted: BTreeSet<usize> = indexes.iter().copied().collect();
    let mut out: Vec<(usize, usize)> = Vec::new();
    for index in sorted {
        match out.last_mut() {
            Some((at, count)) if *at + *count == index => *count += 1,
            _ => out.push((index, 1)),
        }
    }
    out
}

pub fn remove_rows(indexes: Vec<usize>) -> Command {
    Box::new(move |context| {
        let grid = context.document.grid();
        if indexes.iter().any(|&index| index >= grid.rows.len()) {
            return Err(out_of_range());
        }
        let runs = runs(&indexes);
        if runs.is_empty() {
            return Ok(Planned::Unchanged);
        }
        let changes = runs
            .iter()
            .rev()
            .map(|&(at, count)| GridChange::Rows {
                at,
                removed: grid.rows[at..at + count].to_vec(),
                inserted: Vec::new(),
            })
            .collect();
        let label = if indexes.len() == 1 {
            "Delete row"
        } else {
            "Delete rows"
        };
        grid_plan(label, batch(changes))
    })
}

pub fn move_rows(from: usize, count: usize, to: usize) -> Command {
    Box::new(move |context| {
        let total = context.document.grid().rows.len();
        if count == 0 || from + count > total || to > total - count {
            return Err(out_of_range());
        }
        if from == to {
            return Ok(Planned::Unchanged);
        }
        let label = if count == 1 { "Move row" } else { "Move rows" };
        grid_plan(label, GridChange::MoveRows { from, count, to })
    })
}

pub fn insert_columns(at: usize, headers: Vec<String>) -> Command {
    Box::new(move |context| {
        let grid = context.document.grid();
        if at < 1 {
            return Err(key_column());
        }
        if at > grid.headers.len() {
            return Err(out_of_range());
        }
        if headers.is_empty() {
            return Ok(Planned::Unchanged);
        }
        fits(grid.rows.len(), grid.headers.len() + headers.len())?;
        let named = headers
            .iter()
            .map(|header| header_value(at, header))
            .collect();
        let label = if headers.len() == 1 {
            "Add column"
        } else {
            "Add columns"
        };
        grid_plan(
            label,
            GridChange::Columns {
                at,
                removed: ColumnSlice::default(),
                inserted: ColumnSlice {
                    headers: named,
                    cells: Vec::new(),
                },
            },
        )
    })
}

pub fn remove_columns(at: usize, count: usize) -> Command {
    Box::new(move |context| {
        let grid = context.document.grid();
        if at < 1 {
            return Err(key_column());
        }
        if count == 0 || at + count > grid.headers.len() {
            return Err(out_of_range());
        }
        let removed = ColumnSlice {
            headers: grid.headers[at..at + count].to_vec(),
            cells: grid
                .rows
                .iter()
                .map(|row| {
                    let end = (at + count).min(row.len());
                    row[at.min(end)..end].to_vec()
                })
                .collect(),
        };
        let label = if count == 1 {
            "Delete column"
        } else {
            "Delete columns"
        };
        grid_plan(
            label,
            GridChange::Columns {
                at,
                removed,
                inserted: ColumnSlice::default(),
            },
        )
    })
}

pub fn rename_header(col: usize, raw: String) -> Command {
    Box::new(move |context| {
        let grid = context.document.grid();
        let Some(before) = grid.headers.get(col) else {
            return Err(out_of_range());
        };
        let after = header_value(col, &raw);
        if after == *before {
            return Ok(Planned::Unchanged);
        }
        grid_plan(
            "Rename column",
            GridChange::Header {
                col,
                before: before.clone(),
                after,
            },
        )
    })
}

pub fn replace_grid(next: NameGrid, label: String) -> Command {
    Box::new(move |context| {
        let normal = Grid {
            headers: next.headers,
            rows: next.rows,
        }
        .normalize()
        .grid;
        let after = NameGrid {
            headers: normal.headers,
            rows: normal.rows,
        };
        let before = context.document.grid();
        if after == *before {
            return Ok(Planned::Unchanged);
        }
        let label = if label.is_empty() {
            "Import grid"
        } else {
            &label
        };
        grid_plan(
            label,
            GridChange::Replace(Swap {
                before: before.clone(),
                after,
            }),
        )
    })
}
