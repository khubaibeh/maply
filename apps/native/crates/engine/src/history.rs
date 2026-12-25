use std::collections::{HashMap, VecDeque};
use std::sync::Arc;

use mappd_model::doc::{Canvas, Element, Frame, NameGrid, Paint, PathData, Rgba, Shape};

use crate::change::{ChangeSet, ElementChange, GridChange, Swap};
use crate::session::Selection;

pub const ENTRY_LIMIT: usize = 200;
pub const BYTE_LIMIT: usize = 67_108_864;
pub const PAYLOAD_LIMIT: usize = 33_554_432;
pub const ENTRY_COST: usize = 256;
const OBJECT_COST: usize = 64;
const CHANGE_COST: usize = 48;
const CELL_COST: usize = 48;
const SEGMENT_BYTES: usize = 50;
const CHUNK_SEGMENTS: usize = 16_384 / SEGMENT_BYTES;

#[derive(Clone, Debug)]
pub struct Record {
    pub label: String,
    pub change_set: Arc<ChangeSet>,
    pub selection_before: Arc<Selection>,
    pub selection_after: Arc<Selection>,
    pub coalesce: Option<String>,
}

#[derive(Clone, Debug)]
pub struct Entry {
    pub record: Record,
    pub before_bytes: usize,
    pub after_bytes: usize,
    pub structural_bytes: usize,
    pub selection_bytes: usize,
}

impl Entry {
    pub fn undo_charge(&self) -> usize {
        self.before_bytes + self.structural_bytes + ENTRY_COST + self.selection_bytes
    }

    pub fn redo_charge(&self) -> usize {
        self.after_bytes + self.structural_bytes + ENTRY_COST + self.selection_bytes
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Measured {
    pub before_bytes: usize,
    pub after_bytes: usize,
    pub structural_bytes: usize,
    pub largest_payload: usize,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Field<'a> {
    Number(f64),
    Flag(bool),
    Text(&'a str),
    Null,
    Path(&'a PathData),
    Crop(&'a Frame),
    Paint(Paint),
}

fn paint_len(paint: Paint) -> usize {
    match paint {
        Paint::None => 4,
        Paint::Color(Rgba { alpha: None, .. }) => 7,
        Paint::Color(Rgba { alpha: Some(_), .. }) => 9,
    }
}

fn text_bytes(s: &str) -> usize {
    16 + s.encode_utf16().count() * 2
}

fn chunk_count(path: &PathData) -> usize {
    path.nodes.len().div_ceil(CHUNK_SEGMENTS)
}

fn path_bytes(path: &PathData) -> usize {
    path.nodes.len() * SEGMENT_BYTES
}

fn field_bytes(field: Field) -> usize {
    match field {
        Field::Number(_) | Field::Flag(_) | Field::Null => 8,
        Field::Text(s) => text_bytes(s),
        Field::Path(p) => OBJECT_COST + path_bytes(p) + chunk_count(p) * OBJECT_COST,
        Field::Crop(_) => OBJECT_COST + 4 * 16,
        Field::Paint(p) => 16 + paint_len(p) * 2,
    }
}

fn payload_of(field: Field) -> usize {
    match field {
        Field::Path(p) => path_bytes(p),
        Field::Text(s) => s.encode_utf16().count() * 2,
        Field::Paint(p) => paint_len(p) * 2,
        _ => 0,
    }
}

fn unshared_bytes(from: &PathData, to: &PathData) -> usize {
    let theirs: Vec<&[mappd_model::doc::Node]> = to.nodes.chunks(CHUNK_SEGMENTS).collect();
    OBJECT_COST
        + from
            .nodes
            .chunks(CHUNK_SEGMENTS)
            .enumerate()
            .filter(|(i, chunk)| theirs.get(*i) != Some(chunk))
            .map(|(_, chunk)| OBJECT_COST + chunk.len() * SEGMENT_BYTES)
            .sum::<usize>()
}

fn fields(element: &Element) -> Vec<(&'static str, Field<'_>)> {
    let base = element.shape.base();
    let mut out = Vec::with_capacity(16);
    out.extend([
        ("id", Field::Text(&element.id.0)),
        ("orderKey", Field::Text(&element.order_key)),
        ("name", Field::Text(base.name.as_deref().unwrap_or(""))),
        ("locked", Field::Flag(base.locked)),
        ("visible", Field::Flag(base.visible)),
    ]);
    let num = Field::Number;
    match &element.shape {
        Shape::Rect(s) => {
            out.extend([
                ("type", Field::Text("rect")),
                ("x", num(s.origin.x)),
                ("y", num(s.origin.y)),
                ("width", num(s.size.width)),
                ("height", num(s.size.height)),
                ("strokeWidth", num(s.stroke_width)),
                ("bindable", Field::Flag(s.bindable)),
                ("fill", Field::Paint(s.fill)),
                ("stroke", Field::Paint(s.stroke)),
            ]);
            out.extend(s.rotation.map(|r| ("rotation", num(r))));
        }
        Shape::Circle(s) => out.extend([
            ("type", Field::Text("circle")),
            ("cx", num(s.center.x)),
            ("cy", num(s.center.y)),
            ("r", num(s.r)),
            ("strokeWidth", num(s.stroke_width)),
            ("bindable", Field::Flag(s.bindable)),
            ("fill", Field::Paint(s.fill)),
            ("stroke", Field::Paint(s.stroke)),
        ]),
        Shape::Path(s) => out.extend([
            ("type", Field::Text("path")),
            ("x", num(s.origin.x)),
            ("y", num(s.origin.y)),
            ("path", Field::Path(&s.path)),
            ("closed", Field::Flag(s.closed)),
            ("strokeWidth", num(s.stroke_width)),
            ("bindable", Field::Flag(s.bindable)),
            ("fill", Field::Paint(s.fill)),
            ("stroke", Field::Paint(s.stroke)),
        ]),
        Shape::Text(s) => {
            out.extend([
                ("type", Field::Text("text")),
                ("x", num(s.origin.x)),
                ("y", num(s.origin.y)),
                ("width", num(s.size.width)),
                ("height", num(s.size.height)),
                ("text", Field::Text(&s.text)),
                ("fontSize", num(s.font_size)),
                ("bindable", Field::Flag(false)),
                ("fill", Field::Paint(s.fill)),
            ]);
            out.extend(s.rotation.map(|r| ("rotation", num(r))));
        }
        Shape::Image(s) => {
            out.extend([
                ("type", Field::Text("image")),
                ("x", num(s.origin.x)),
                ("y", num(s.origin.y)),
                ("width", num(s.size.width)),
                ("height", num(s.size.height)),
                (
                    "assetId",
                    s.asset_id.as_deref().map_or(Field::Null, Field::Text),
                ),
                ("crop", Field::Crop(&s.crop)),
                ("bindable", Field::Flag(false)),
            ]);
            out.extend(s.rotation.map(|r| ("rotation", num(r))));
        }
    }
    out
}

pub fn element_bytes(element: &Element) -> usize {
    OBJECT_COST
        + fields(element)
            .into_iter()
            .map(|(_, f)| 8 + field_bytes(f))
            .sum::<usize>()
}

struct Diff {
    before: usize,
    after: usize,
    payload: usize,
}

fn same(a: Field, b: Field) -> bool {
    match (a, b) {
        (Field::Path(x), Field::Path(y)) => std::ptr::eq(x, y) || x == y,
        _ => a == b,
    }
}

fn diff(before: &Element, after: &Element) -> Diff {
    let (mine, theirs) = (fields(before), fields(after));
    let mut out = Diff {
        before: 0,
        after: 0,
        payload: 0,
    };
    for (key, old) in &mine {
        match theirs.iter().find(|(k, _)| k == key).map(|(_, f)| *f) {
            Some(new) if same(*old, new) => {}
            Some(new) => {
                match (old, new) {
                    (Field::Path(a), Field::Path(b)) => {
                        out.before += 8 + unshared_bytes(a, b);
                        out.after += 8 + unshared_bytes(b, a);
                    }
                    _ => {
                        out.before += 8 + field_bytes(*old);
                        out.after += 8 + field_bytes(new);
                    }
                }
                out.payload = out.payload.max(payload_of(new));
            }
            None => out.before += 8 + field_bytes(*old),
        }
    }
    for (key, new) in &theirs {
        if !mine.iter().any(|(k, _)| k == key) {
            out.after += 8 + field_bytes(*new);
            out.payload = out.payload.max(payload_of(*new));
        }
    }
    out
}

fn largest_of(element: &Element) -> usize {
    match &element.shape {
        Shape::Path(s) => path_bytes(&s.path),
        Shape::Text(s) => s.text.encode_utf16().count() * 2,
        _ => 0,
    }
}

fn canvas_bytes(canvas: &Canvas) -> usize {
    OBJECT_COST + 4 * 16 + 8 + field_bytes(Field::Paint(canvas.color))
}

fn rows_bytes<'a>(rows: impl IntoIterator<Item = &'a Vec<String>>) -> usize {
    rows.into_iter()
        .map(|row| OBJECT_COST + row.iter().map(|c| text_bytes(c)).sum::<usize>())
        .sum()
}

fn grid_bytes(grid: &NameGrid) -> usize {
    OBJECT_COST + grid.headers.iter().map(|h| text_bytes(h)).sum::<usize>() + rows_bytes(&grid.rows)
}

#[derive(Clone, Copy, Debug, Default)]
struct GridCost {
    before: usize,
    after: usize,
    structural: usize,
}

fn grid_change_bytes(change: &GridChange) -> GridCost {
    match change {
        GridChange::Replace(swap) => GridCost {
            before: grid_bytes(&swap.before),
            after: grid_bytes(&swap.after),
            structural: OBJECT_COST,
        },
        GridChange::Cells(cells) => GridCost {
            before: cells.iter().map(|c| text_bytes(&c.before)).sum(),
            after: cells.iter().map(|c| text_bytes(&c.after)).sum(),
            structural: OBJECT_COST + cells.len() * CELL_COST,
        },
        GridChange::Rows {
            removed, inserted, ..
        } => GridCost {
            before: rows_bytes(removed),
            after: rows_bytes(inserted),
            structural: OBJECT_COST + 16,
        },
        GridChange::MoveRows { .. } => GridCost {
            before: 0,
            after: 0,
            structural: OBJECT_COST + 24,
        },
        GridChange::Columns {
            removed, inserted, ..
        } => GridCost {
            before: rows_bytes([&removed.headers]) + rows_bytes(&removed.cells),
            after: rows_bytes([&inserted.headers]) + rows_bytes(&inserted.cells),
            structural: OBJECT_COST + 16,
        },
        GridChange::Header { before, after, .. } => GridCost {
            before: text_bytes(before),
            after: text_bytes(after),
            structural: OBJECT_COST + 8,
        },
        GridChange::Batch(changes) => changes.iter().map(grid_change_bytes).fold(
            GridCost {
                structural: OBJECT_COST,
                ..GridCost::default()
            },
            |sum, cost| GridCost {
                before: sum.before + cost.before,
                after: sum.after + cost.after,
                structural: sum.structural + cost.structural,
            },
        ),
    }
}

pub fn selection_bytes(selection: &Selection) -> usize {
    OBJECT_COST * 2 + selection.len() * 44
}

pub fn measure(change_set: &ChangeSet) -> Measured {
    let mut m = Measured {
        structural_bytes: OBJECT_COST + text_bytes(&change_set.label),
        ..Measured::default()
    };
    for change in &change_set.elements {
        m.structural_bytes += CHANGE_COST;
        match change {
            ElementChange::Add(after) => {
                m.after_bytes += element_bytes(after);
                m.largest_payload = m.largest_payload.max(largest_of(after));
            }
            ElementChange::Remove(before) => m.before_bytes += element_bytes(before),
            ElementChange::Update { before, after } => {
                let diff = diff(before, after);
                m.before_bytes += diff.before;
                m.after_bytes += diff.after;
                m.largest_payload = m.largest_payload.max(diff.payload);
            }
        }
    }
    if let Some(canvas) = &change_set.canvas {
        m.before_bytes += canvas_bytes(&canvas.before);
        m.after_bytes += canvas_bytes(&canvas.after);
    }
    if let Some(name) = &change_set.name {
        m.before_bytes += text_bytes(&name.before);
        m.after_bytes += text_bytes(&name.after);
    }
    if let Some(grid) = &change_set.grid {
        let cost = grid_change_bytes(grid);
        m.before_bytes += cost.before;
        m.after_bytes += cost.after;
        m.structural_bytes += cost.structural;
    }
    m
}

fn merge_swap<T: Clone>(first: &Option<Swap<T>>, second: &Option<Swap<T>>) -> Option<Swap<T>> {
    match (first, second) {
        (None, None) => None,
        (Some(only), None) | (None, Some(only)) => Some(only.clone()),
        (Some(a), Some(b)) => Some(Swap {
            before: a.before.clone(),
            after: b.after.clone(),
        }),
    }
}

fn merge_grid(first: &Option<GridChange>, second: &Option<GridChange>) -> Option<GridChange> {
    match (first, second) {
        (None, None) => None,
        (Some(only), None) | (None, Some(only)) => Some(only.clone()),
        (Some(GridChange::Cells(a)), Some(GridChange::Cells(b))) => {
            Some(GridChange::Cells(a.iter().chain(b).cloned().collect()))
        }
        (Some(a), Some(b)) => Some(GridChange::Batch(vec![a.clone(), b.clone()])),
    }
}

fn merge_changes(first: &ChangeSet, second: &ChangeSet) -> ChangeSet {
    let mut order = Vec::new();
    let mut by_id: HashMap<&mappd_model::doc::ElementId, Option<ElementChange>> = HashMap::new();
    for change in &first.elements {
        if by_id.insert(change.id(), Some(change.clone())).is_none() {
            order.push(change.id());
        }
    }
    for change in &second.elements {
        let id = change.id();
        let merged = match by_id.get(id) {
            None => {
                order.push(id);
                Some(change.clone())
            }
            Some(None) => Some(change.clone()),
            Some(Some(prior)) => {
                ElementChange::from_sides(prior.before().cloned(), change.after().cloned())
            }
        };
        by_id.insert(id, merged);
    }
    ChangeSet {
        key: first.key,
        label: first.label.clone(),
        elements: order
            .into_iter()
            .filter_map(|id| by_id.remove(id).flatten())
            .collect(),
        canvas: merge_swap(&first.canvas, &second.canvas),
        name: merge_swap(&first.name, &second.name),
        grid: merge_grid(&first.grid, &second.grid),
    }
}

fn assets_of(change_set: &ChangeSet) -> impl Iterator<Item = &str> {
    change_set.elements.iter().flat_map(|change| {
        [change.before(), change.after()]
            .into_iter()
            .flatten()
            .filter_map(|e| match &e.shape {
                Shape::Image(image) => image.asset_id.as_deref(),
                _ => None,
            })
    })
}

#[derive(Debug, Default)]
pub struct History {
    undo: VecDeque<Entry>,
    redo: Vec<Entry>,
    retained_bytes: usize,
    pins: HashMap<String, usize>,
    evicted: usize,
}

impl History {
    pub fn undo_entries(&self) -> impl DoubleEndedIterator<Item = &Entry> + ExactSizeIterator {
        self.undo.iter()
    }

    pub fn redo_entries(&self) -> impl DoubleEndedIterator<Item = &Entry> + ExactSizeIterator {
        self.redo.iter()
    }

    pub fn undo_label(&self) -> Option<&str> {
        self.undo.back().map(|e| e.record.label.as_str())
    }

    pub fn redo_label(&self) -> Option<&str> {
        self.redo.last().map(|e| e.record.label.as_str())
    }

    pub fn retained_bytes(&self) -> usize {
        self.retained_bytes
    }

    pub fn evicted(&self) -> usize {
        self.evicted
    }

    pub fn pinned_assets(&self) -> impl Iterator<Item = &str> {
        self.pins.keys().map(String::as_str)
    }

    fn pin(&mut self, entry: &Entry, up: bool) {
        for asset in assets_of(&entry.record.change_set) {
            let count = self.pins.entry(asset.to_owned()).or_default();
            if up {
                *count += 1;
            } else {
                *count = count.saturating_sub(1);
                if *count == 0 {
                    self.pins.remove(asset);
                }
            }
        }
    }

    pub(crate) fn clear(&mut self) {
        self.undo.clear();
        self.redo.clear();
        self.retained_bytes = 0;
        self.pins.clear();
    }

    fn entry_of(record: Record, measured: Measured) -> Entry {
        let after = if Arc::ptr_eq(&record.selection_after, &record.selection_before) {
            0
        } else {
            selection_bytes(&record.selection_after)
        };
        Entry {
            selection_bytes: selection_bytes(&record.selection_before) + after,
            before_bytes: measured.before_bytes,
            after_bytes: measured.after_bytes,
            structural_bytes: measured.structural_bytes,
            record,
        }
    }

    pub(crate) fn record(&mut self, record: Record, measured: Measured) {
        for entry in std::mem::take(&mut self.redo) {
            self.retained_bytes -= entry.redo_charge();
            self.pin(&entry, false);
        }
        let joins = record.coalesce.is_some()
            && self
                .undo
                .back()
                .is_some_and(|top| top.record.coalesce == record.coalesce);
        let top = if joins { self.undo.pop_back() } else { None };
        let entry = match top {
            Some(top) => {
                self.retained_bytes -= top.undo_charge();
                self.pin(&top, false);
                let change_set = merge_changes(&top.record.change_set, &record.change_set);
                let measured = measure(&change_set);
                Self::entry_of(
                    Record {
                        label: top.record.label,
                        change_set: Arc::new(change_set),
                        selection_before: top.record.selection_before,
                        selection_after: record.selection_after,
                        coalesce: record.coalesce,
                    },
                    measured,
                )
            }
            None => Self::entry_of(record, measured),
        };
        self.push(entry);
        self.evict();
    }

    fn push(&mut self, entry: Entry) {
        self.retained_bytes += entry.undo_charge();
        self.pin(&entry, true);
        self.undo.push_back(entry);
    }

    fn evict(&mut self) {
        while self.undo.len() > 1
            && (self.undo.len() + self.redo.len() > ENTRY_LIMIT || self.retained_bytes > BYTE_LIMIT)
        {
            let Some(entry) = self.undo.pop_front() else {
                break;
            };
            self.retained_bytes -= entry.undo_charge();
            self.pin(&entry, false);
            self.evicted += 1;
        }
    }

    pub(crate) fn take_undo(&mut self) -> Option<Entry> {
        let entry = self.undo.pop_back()?;
        self.retained_bytes -= entry.undo_charge();
        Some(entry)
    }

    pub(crate) fn take_redo(&mut self) -> Option<Entry> {
        let entry = self.redo.pop()?;
        self.retained_bytes -= entry.redo_charge();
        Some(entry)
    }

    pub(crate) fn put_undo(&mut self, entry: Entry) {
        self.retained_bytes += entry.undo_charge();
        self.undo.push_back(entry);
        self.evict();
    }

    pub(crate) fn put_redo(&mut self, entry: Entry) {
        self.retained_bytes += entry.redo_charge();
        self.redo.push(entry);
    }
}
