use std::sync::Arc;

use mappd_model::doc::{Canvas, Element, ElementId, NameGrid};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Direction {
    Forward,
    Backward,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Swap<T> {
    pub before: T,
    pub after: T,
}

impl<T> Swap<T> {
    pub fn side(&self, direction: Direction) -> &T {
        match direction {
            Direction::Forward => &self.after,
            Direction::Backward => &self.before,
        }
    }
}

#[derive(Clone, Debug)]
pub enum ElementChange {
    Add(Arc<Element>),
    Remove(Arc<Element>),
    Update {
        before: Arc<Element>,
        after: Arc<Element>,
    },
}

impl ElementChange {
    pub fn id(&self) -> &ElementId {
        match self {
            ElementChange::Add(e) | ElementChange::Remove(e) => &e.id,
            ElementChange::Update { before, .. } => &before.id,
        }
    }

    pub fn before(&self) -> Option<&Arc<Element>> {
        match self {
            ElementChange::Add(_) => None,
            ElementChange::Remove(e) | ElementChange::Update { before: e, .. } => Some(e),
        }
    }

    pub fn after(&self) -> Option<&Arc<Element>> {
        match self {
            ElementChange::Remove(_) => None,
            ElementChange::Add(e) | ElementChange::Update { after: e, .. } => Some(e),
        }
    }

    pub(crate) fn from_sides(
        before: Option<Arc<Element>>,
        after: Option<Arc<Element>>,
    ) -> Option<ElementChange> {
        match (before, after) {
            (None, None) => None,
            (None, Some(after)) => Some(ElementChange::Add(after)),
            (Some(before), None) => Some(ElementChange::Remove(before)),
            (Some(before), Some(after)) => Some(ElementChange::Update { before, after }),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CellChange {
    pub row: usize,
    pub col: usize,
    pub before: String,
    pub after: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct ColumnSlice {
    pub headers: Vec<String>,
    pub cells: Vec<Vec<String>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum GridChange {
    Cells(Vec<CellChange>),
    Replace(Swap<NameGrid>),
    Rows {
        at: usize,
        removed: Vec<Vec<String>>,
        inserted: Vec<Vec<String>>,
    },
    MoveRows {
        from: usize,
        count: usize,
        to: usize,
    },
    Columns {
        at: usize,
        removed: ColumnSlice,
        inserted: ColumnSlice,
    },
    Header {
        col: usize,
        before: String,
        after: String,
    },
    Batch(Vec<GridChange>),
}

#[derive(Clone, Debug, Default)]
pub struct ChangeSet {
    pub key: u64,
    pub label: String,
    pub elements: Vec<ElementChange>,
    pub canvas: Option<Swap<Canvas>>,
    pub name: Option<Swap<String>>,
    pub grid: Option<GridChange>,
}

impl ChangeSet {
    pub fn new(label: impl Into<String>) -> ChangeSet {
        ChangeSet {
            label: label.into(),
            ..ChangeSet::default()
        }
    }

    pub fn is_empty(&self) -> bool {
        self.elements.is_empty()
            && self.canvas.is_none()
            && self.name.is_none()
            && self.grid.is_none()
    }
}

fn spliced<T: Clone>(items: &[T], at: usize, count: usize, inserted: &[T]) -> Vec<T> {
    let at = at.min(items.len());
    let end = (at + count).min(items.len());
    items[..at]
        .iter()
        .chain(inserted)
        .chain(&items[end..])
        .cloned()
        .collect()
}

pub(crate) fn apply_grid(grid: &NameGrid, change: &GridChange, direction: Direction) -> NameGrid {
    let forward = direction == Direction::Forward;
    match change {
        GridChange::Replace(swap) => swap.side(direction).clone(),
        GridChange::Cells(cells) => {
            let mut rows = grid.rows.clone();
            for cell in cells {
                if let Some(slot) = rows.get_mut(cell.row).and_then(|row| row.get_mut(cell.col)) {
                    *slot = if forward { &cell.after } else { &cell.before }.clone();
                }
            }
            NameGrid {
                headers: grid.headers.clone(),
                rows,
            }
        }
        GridChange::Rows {
            at,
            removed,
            inserted,
        } => {
            let (out, gone) = if forward {
                (inserted, removed)
            } else {
                (removed, inserted)
            };
            NameGrid {
                headers: grid.headers.clone(),
                rows: spliced(&grid.rows, *at, gone.len(), out),
            }
        }
        GridChange::MoveRows { from, count, to } => {
            let (from, to) = if forward { (*from, *to) } else { (*to, *from) };
            let end = (from + count).min(grid.rows.len());
            let moved = &grid.rows[from.min(end)..end];
            let rest = spliced(&grid.rows, from, *count, &[]);
            NameGrid {
                headers: grid.headers.clone(),
                rows: spliced(&rest, to, 0, moved),
            }
        }
        GridChange::Columns {
            at,
            removed,
            inserted,
        } => {
            let (out, gone) = if forward {
                (inserted, removed)
            } else {
                (removed, inserted)
            };
            let blank = vec![String::new(); out.headers.len()];
            let width = gone.headers.len();
            NameGrid {
                headers: spliced(&grid.headers, *at, width, &out.headers),
                rows: grid
                    .rows
                    .iter()
                    .enumerate()
                    .map(|(r, row)| spliced(row, *at, width, out.cells.get(r).unwrap_or(&blank)))
                    .collect(),
            }
        }
        GridChange::Header { col, before, after } => {
            let mut headers = grid.headers.clone();
            if let Some(slot) = headers.get_mut(*col) {
                *slot = if forward { after } else { before }.clone();
            }
            NameGrid {
                headers,
                rows: grid.rows.clone(),
            }
        }
        GridChange::Batch(changes) => {
            let mut next = grid.clone();
            let mut step = |change: &GridChange| next = apply_grid(&next, change, direction);
            if forward {
                changes.iter().for_each(&mut step);
            } else {
                changes.iter().rev().for_each(&mut step);
            }
            next
        }
    }
}
