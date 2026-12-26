use std::cell::RefCell;
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::Arc;

use kurbo::Rect;
use mappd_index::slots::Slot;
use mappd_model::doc::{Element, ElementId, Paint, Shape, ShapeKind};
use mappd_model::engine::{
    Changes, DocInfo, Field, FieldValue, ROWS_PAGE, RowFilter, RowInfo, RowsPage, Scalar,
    SelectedRow, SelectionInfo, Slice,
};

use crate::document::{Document, bits, kind_bit};
use crate::session::Selection;

const ORDER_ROWS: usize = 250_000;
const ORDER_CACHE: usize = 8;

const KINDS: [ShapeKind; 5] = [
    ShapeKind::Rect,
    ShapeKind::Circle,
    ShapeKind::Path,
    ShapeKind::Text,
    ShapeKind::Image,
];

const VALUED: [Field; 8] = [
    Field::Name,
    Field::Fill,
    Field::Stroke,
    Field::StrokeWidth,
    Field::Text,
    Field::FontSize,
    Field::Rotation,
    Field::Bindable,
];

const BINDS: u16 = bits::RECT | bits::CIRCLE | bits::PATH;

#[derive(Debug)]
pub struct SlotList {
    slots: Box<[Slot]>,
    ranks: Option<Ranks>,
}

#[derive(Debug)]
struct Ranks {
    search: Box<str>,
    width: usize,
    rank: RefCell<Box<[u32]>>,
    starts: Box<[u32]>,
    sorted: RefCell<Box<[bool]>>,
}

fn score(name: &str, search: &str) -> usize {
    if name == search {
        0
    } else if name.starts_with(search) {
        1
    } else {
        2
    }
}

impl SlotList {
    fn plain(slots: Vec<Slot>) -> SlotList {
        SlotList {
            slots: slots.into(),
            ranks: None,
        }
    }

    fn ranked(slots: Vec<Slot>, keys: &[(u8, u32)], longest: usize, search: &str) -> SlotList {
        let width = longest + 1;
        let mut counts = vec![0u32; width * 3 + 1];
        let key = |(score, units): (u8, u32)| score as usize * width + units as usize;
        for k in keys {
            counts[key(*k) + 1] += 1;
        }
        for k in 1..counts.len() {
            counts[k] += counts[k - 1];
        }
        let starts: Box<[u32]> = counts.clone().into();
        let mut rank = vec![0u32; keys.len()];
        for (p, k) in keys.iter().enumerate() {
            let at = &mut counts[key(*k)];
            rank[*at as usize] = p as u32;
            *at += 1;
        }
        SlotList {
            slots: slots.into(),
            ranks: Some(Ranks {
                search: search.into(),
                width,
                rank: RefCell::new(rank.into()),
                starts,
                sorted: RefCell::new(vec![false; width * 3].into()),
            }),
        }
    }

    fn len(&self) -> usize {
        self.slots.len()
    }

    fn position_at(&self, document: &Document, index: usize) -> Option<usize> {
        if index >= self.slots.len() {
            return None;
        }
        let Some(ranks) = &self.ranks else {
            return Some(index);
        };
        let key = ranks.starts.partition_point(|s| *s as usize <= index) - 1;
        ranks.ready(document, &self.slots, key);
        Some(ranks.rank.borrow()[index] as usize)
    }

    fn slot_at(&self, document: &Document, index: usize) -> Option<Slot> {
        self.position_at(document, index).map(|p| self.slots[p])
    }

    fn index_of(&self, document: &Document, slot: Slot) -> Option<usize> {
        let position = self.slots.iter().position(|s| *s == slot)?;
        let Some(ranks) = &self.ranks else {
            return Some(position);
        };
        let lower = document.lower(slot)?;
        let key = score(&lower.text, &ranks.search) * ranks.width + lower.units;
        let (from, to) = (ranks.starts[key] as usize, ranks.starts[key + 1] as usize);
        let rank = ranks.rank.borrow();
        if ranks.sorted.borrow()[key] {
            return rank[from..to]
                .iter()
                .position(|p| *p as usize == position)
                .map(|at| from + at);
        }
        let before = rank[from..to]
            .iter()
            .filter(|p| {
                let other = document.lower(self.slots[**p as usize]);
                other.is_some_and(|o| {
                    o.cmp_units(lower)
                        .then((**p as usize).cmp(&position))
                        .is_lt()
                })
            })
            .count();
        Some(from + before)
    }
}

impl Ranks {
    fn ready(&self, document: &Document, slots: &[Slot], key: usize) {
        if std::mem::replace(&mut self.sorted.borrow_mut()[key], true) {
            return;
        }
        let (from, to) = (self.starts[key] as usize, self.starts[key + 1] as usize);
        if to - from < 2 {
            return;
        }
        let mut rank = self.rank.borrow_mut();
        rank[from..to].sort_unstable_by(|a, b| {
            let x = document.lower(slots[*a as usize]);
            let y = document.lower(slots[*b as usize]);
            match (x, y) {
                (Some(x), Some(y)) => x.cmp_units(y).then(a.cmp(b)),
                _ => a.cmp(b),
            }
        });
    }
}

#[derive(Clone, Debug)]
pub struct RowList<'a> {
    document: &'a Document,
    list: Option<Rc<SlotList>>,
}

impl<'a> RowList<'a> {
    pub fn len(&self) -> usize {
        match &self.list {
            None => self.document.len(),
            Some(list) => list.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn slot_at(&self, index: usize) -> Option<Slot> {
        match &self.list {
            None => {
                let order = self.document.order();
                order.len().checked_sub(index + 1).map(|at| order[at])
            }
            Some(list) => list.slot_at(self.document, index),
        }
    }

    pub fn id_at(&self, index: usize) -> Option<&'a ElementId> {
        self.slot_at(index)
            .and_then(|slot| self.document.at(slot))
            .map(|e| &e.id)
    }

    pub fn index_of(&self, id: &ElementId) -> Option<usize> {
        match &self.list {
            None => self
                .document
                .position_of(id)
                .map(|at| self.document.len() - 1 - at),
            Some(list) => list.index_of(self.document, self.document.slot_of(id)?),
        }
    }

    pub fn slots(&self) -> impl Iterator<Item = Slot> + '_ {
        (0..self.len()).filter_map(|i| self.slot_at(i))
    }

    pub fn iter(&self) -> impl Iterator<Item = &'a ElementId> + '_ {
        (0..self.len()).filter_map(|i| self.id_at(i))
    }
}

#[derive(Debug)]
struct CachedOrder {
    revision: (u64, u64),
    kinds: Vec<ShapeKind>,
    flags: Flags,
    search: String,
    list: Rc<SlotList>,
}

#[derive(Debug, Default)]
pub(crate) struct Projections {
    doc: RefCell<Option<DocInfo>>,
    selection: RefCell<Option<SelectionInfo>>,
    orders: RefCell<Vec<CachedOrder>>,
    errors: RefCell<Option<((u64, u64, u64), usize)>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Flags {
    issues: bool,
    unbound: bool,
    names: u64,
}

impl Flags {
    fn of(document: &Document, filter: &RowFilter) -> Flags {
        let on = filter.issues_only || filter.unbound_only;
        Flags {
            issues: filter.issues_only,
            unbound: filter.unbound_only,
            names: if on { document.names().version() } else { 0 },
        }
    }

    fn keeps(self, document: &Document, element: &Element) -> bool {
        let names = document.names();
        (!self.issues || names.flagged(element)) && (!self.unbound || names.unbound(element))
    }
}

fn kinds_of(field: Field) -> u16 {
    match field {
        Field::Name | Field::Locked | Field::Visible => bits::KINDS,
        Field::Fill => bits::KINDS & !bits::IMAGE,
        Field::Stroke | Field::StrokeWidth | Field::Bindable => BINDS,
        Field::Text | Field::FontSize => bits::TEXT,
        Field::Rotation => bits::RECT | bits::TEXT | bits::IMAGE,
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Seen<'a> {
    Text(&'a str),
    Paint(Paint),
    Number(f64),
    Bool(bool),
}

impl Seen<'_> {
    fn scalar(self) -> Scalar {
        match self {
            Seen::Text(text) => Scalar::Text(text.to_owned()),
            Seen::Paint(paint) => Scalar::Text(paint.to_string()),
            Seen::Number(n) => Scalar::Number(n),
            Seen::Bool(b) => Scalar::Bool(b),
        }
    }
}

fn field_of(shape: &Shape, field: Field) -> Option<Seen<'_>> {
    let base = shape.base();
    match (field, shape) {
        (Field::Name, _) => Some(Seen::Text(&base.name)),
        (Field::Locked, _) => Some(Seen::Bool(base.locked)),
        (Field::Visible, _) => Some(Seen::Bool(base.visible)),
        (Field::Fill, Shape::Rect(s)) => Some(Seen::Paint(s.fill)),
        (Field::Fill, Shape::Circle(s)) => Some(Seen::Paint(s.fill)),
        (Field::Fill, Shape::Path(s)) => Some(Seen::Paint(s.fill)),
        (Field::Fill, Shape::Text(s)) => Some(Seen::Paint(s.fill)),
        (Field::Stroke, Shape::Rect(s)) => Some(Seen::Paint(s.stroke)),
        (Field::Stroke, Shape::Circle(s)) => Some(Seen::Paint(s.stroke)),
        (Field::Stroke, Shape::Path(s)) => Some(Seen::Paint(s.stroke)),
        (Field::StrokeWidth, Shape::Rect(s)) => Some(Seen::Number(s.stroke_width)),
        (Field::StrokeWidth, Shape::Circle(s)) => Some(Seen::Number(s.stroke_width)),
        (Field::StrokeWidth, Shape::Path(s)) => Some(Seen::Number(s.stroke_width)),
        (Field::Bindable, Shape::Rect(s)) => Some(Seen::Bool(s.bindable)),
        (Field::Bindable, Shape::Circle(s)) => Some(Seen::Bool(s.bindable)),
        (Field::Bindable, Shape::Path(s)) => Some(Seen::Bool(s.bindable)),
        (Field::Text, Shape::Text(s)) => Some(Seen::Text(&s.text)),
        (Field::FontSize, Shape::Text(s)) => Some(Seen::Number(s.font_size)),
        (Field::Rotation, Shape::Rect(_) | Shape::Text(_) | Shape::Image(_)) => {
            Some(Seen::Number(shape.rotation().unwrap_or(0.0)))
        }
        _ => None,
    }
}

fn own_box(shape: &Shape) -> Option<(Rect, f64)> {
    let (origin, size, rotation) = match shape {
        Shape::Rect(s) => (s.origin, s.size, s.rotation),
        Shape::Text(s) => (s.origin, s.size, s.rotation),
        Shape::Image(s) => (s.origin, s.size, s.rotation),
        Shape::Circle(_) | Shape::Path(_) => return None,
    };
    Some((Rect::from_origin_size(origin, size), rotation?))
}

fn asset_of(shape: &Shape) -> Option<String> {
    match shape {
        Shape::Image(image) => image.asset_id.clone(),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Measure {
    pub bounds: Option<Rect>,
    pub bits: u16,
    pub pad: f64,
    pub bindable: usize,
}

pub fn measure(document: &Document, slots: &[Slot]) -> Measure {
    let mut out = Measure {
        bounds: None,
        bits: 0,
        pad: 0.0,
        bindable: 0,
    };
    let (mut x0, mut y0, mut x1, mut y1) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for slot in slots {
        let Some(fact) = document.fact(*slot) else {
            continue;
        };
        out.bits |= fact.bits;
        out.bindable += usize::from(fact.bits & BINDS != 0);
        if fact.pad > out.pad {
            out.pad = fact.pad;
        }
        let r = fact.rect;
        x0 = x0.min(r.x0);
        y0 = y0.min(r.y0);
        x1 = x1.max(r.x1);
        y1 = y1.max(r.y1);
    }
    if x0 != f64::INFINITY {
        out.bounds = Some(Rect::new(x0, y0, x1, y1));
    }
    out
}

fn flag(bits: u16, on: u16, off: u16) -> Option<FieldValue> {
    match (bits & on != 0, bits & off != 0) {
        (true, true) => Some(FieldValue::Mixed),
        (true, false) => Some(FieldValue::Same(Scalar::Bool(true))),
        (false, true) => Some(FieldValue::Same(Scalar::Bool(false))),
        (false, false) => None,
    }
}

fn summarize(document: &Document, slots: &[Slot], bits: u16) -> BTreeMap<Field, FieldValue> {
    let mut fields = BTreeMap::new();
    fields.extend(flag(bits, bits::LOCKED, bits::UNLOCKED).map(|v| (Field::Locked, v)));
    fields.extend(flag(bits, bits::VISIBLE, bits::HIDDEN).map(|v| (Field::Visible, v)));
    for field in VALUED {
        let wanted = kinds_of(field);
        if bits & wanted == 0 {
            continue;
        }
        let filtered = bits & bits::KINDS & !wanted != 0;
        let mut values = slots.iter().filter_map(|slot| {
            if filtered && document.fact(*slot).is_none_or(|f| f.bits & wanted == 0) {
                return None;
            }
            document.at(*slot).and_then(|e| field_of(&e.shape, field))
        });
        let Some(first) = values.next() else {
            continue;
        };
        let value = if values.any(|v| v != first) {
            FieldValue::Mixed
        } else {
            FieldValue::Same(first.scalar())
        };
        fields.insert(field, value);
    }
    fields
}

fn single<'a>(document: &'a Document, selection: &Selection) -> Option<&'a Element> {
    match selection.slots() {
        [only] => document.at(*only).map(Arc::as_ref),
        _ => None,
    }
}

impl Projections {
    pub(crate) fn invalidate(&mut self, changes: Changes) {
        if changes.touches(&[Slice::Doc, Slice::Grid]) {
            *self.doc.get_mut() = None;
        }
        if changes.touches(&[Slice::Selection, Slice::Summary, Slice::Grid]) {
            *self.selection.get_mut() = None;
        }
    }

    pub(crate) fn doc(&self, make: impl FnOnce() -> DocInfo) -> DocInfo {
        self.doc.borrow_mut().get_or_insert_with(make).clone()
    }

    pub(crate) fn selection(&self, document: &Document, selection: &Selection) -> SelectionInfo {
        let mut info = self
            .selection
            .borrow_mut()
            .get_or_insert_with(|| {
                let slots = selection.slots();
                let measured = measure(document, slots);
                let single = single(document, selection);
                let own = single.and_then(|e| own_box(&e.shape));
                SelectionInfo {
                    generation: document.generation(),
                    revision: document.revision(),
                    selection_revision: selection.revision(),
                    summary_ready: true,
                    size: selection.len(),
                    primary: selection.primary().cloned(),
                    kinds: KINDS
                        .into_iter()
                        .filter(|kind| measured.bits & kind_bit(*kind) != 0)
                        .collect(),
                    bounds: measured.bounds,
                    angle: own.map(|(_, angle)| angle),
                    own_size: own.map(|(rect, _)| rect.size()),
                    locked: measured.bits & bits::LOCKED != 0,
                    fields: summarize(document, slots, measured.bits),
                    asset: single.and_then(|e| asset_of(&e.shape)),
                    bindable: measured.bindable,
                    rowless: if slots.len() > 1 {
                        slots
                            .iter()
                            .filter_map(|slot| document.at(*slot))
                            .filter(|e| document.names().rowless(e))
                            .count()
                    } else {
                        0
                    },
                }
            })
            .clone();
        info.revision = document.revision();
        info
    }

    pub(crate) fn order<'a>(
        &self,
        document: &'a Document,
        rows_revision: u64,
        filter: &RowFilter,
    ) -> RowList<'a> {
        if filter.search.is_empty()
            && filter.kinds.is_empty()
            && !filter.issues_only
            && !filter.unbound_only
        {
            return RowList {
                document,
                list: None,
            };
        }
        let revision = (document.generation(), rows_revision);
        let flags = Flags::of(document, filter);
        let search = filter.search.to_lowercase();
        let mut orders = self.orders.borrow_mut();
        let fits =
            |c: &CachedOrder| c.revision == revision && c.kinds == filter.kinds && c.flags == flags;
        if let Some(hit) = orders.iter().find(|c| fits(c) && c.search == search) {
            return RowList {
                document,
                list: Some(Rc::clone(&hit.list)),
            };
        }
        let narrower = orders
            .iter()
            .filter(|c| fits(c) && !c.search.is_empty() && search.contains(c.search.as_str()))
            .min_by_key(|c| c.list.len());
        let kinds = filter
            .kinds
            .iter()
            .fold(0u16, |acc, kind| acc | kind_bit(*kind));
        let source: Vec<Slot> = match narrower {
            Some(cached) => cached.list.slots.to_vec(),
            None => document
                .order()
                .iter()
                .rev()
                .copied()
                .filter(|slot| {
                    kinds == 0 || document.fact(*slot).is_some_and(|f| f.bits & kinds != 0)
                })
                .filter(|slot| document.at(*slot).is_some_and(|e| flags.keeps(document, e)))
                .collect(),
        };
        let list = if search.is_empty() {
            SlotList::plain(source)
        } else {
            let mut keys = Vec::new();
            let mut longest = 0;
            let mut slots = Vec::new();
            for slot in source {
                let Some(name) = document.lower(slot) else {
                    continue;
                };
                if !name.text.contains(search.as_str()) {
                    continue;
                }
                longest = longest.max(name.units);
                keys.push((score(&name.text, &search) as u8, name.units as u32));
                slots.push(slot);
            }
            SlotList::ranked(slots, &keys, longest, &search)
        };
        let list = Rc::new(list);
        let mut held = list.len();
        let mut kept = vec![CachedOrder {
            revision,
            kinds: filter.kinds.clone(),
            flags,
            search,
            list: Rc::clone(&list),
        }];
        for cached in orders.drain(..) {
            if cached.revision == revision
                && kept.len() < ORDER_CACHE
                && held + cached.list.len() <= ORDER_ROWS
            {
                held += cached.list.len();
                kept.push(cached);
            }
        }
        *orders = kept;
        RowList {
            document,
            list: Some(list),
        }
    }

    pub(crate) fn rows(
        &self,
        document: &Document,
        selection: &Selection,
        rows_revision: u64,
        filter: &RowFilter,
        page: usize,
    ) -> RowsPage {
        let list = self.order(document, rows_revision, filter);
        let total = list.len();
        let start = page.saturating_mul(ROWS_PAGE).min(total);
        let rows = (start..total.min(start + ROWS_PAGE))
            .filter_map(|i| list.slot_at(i))
            .filter_map(|slot| document.at(slot).map(|e| (slot, e)))
            .map(|(slot, e)| {
                let base = e.shape.base();
                RowInfo {
                    id: e.id.clone(),
                    name: base.name.clone(),
                    kind: e.shape.kind(),
                    issues: document
                        .names()
                        .issues_of(e)
                        .iter()
                        .map(|issue| issue.key().to_owned())
                        .collect(),
                    visible: base.visible,
                    locked: base.locked,
                    selected: selection.holds(slot),
                    bind: document.names().row_bind(e),
                }
            })
            .collect();
        RowsPage {
            generation: document.generation(),
            revision: document.revision(),
            total,
            start,
            rows,
        }
    }

    pub(crate) fn selected_row(
        &self,
        document: &Document,
        selection: &Selection,
        rows_revision: u64,
        filter: &RowFilter,
    ) -> SelectedRow {
        let index = selection.primary().and_then(|primary| {
            self.order(document, rows_revision, filter)
                .index_of(primary)
        });
        SelectedRow {
            revision: selection.revision(),
            index,
            errors: self.errors(document, selection),
            size: selection.len(),
        }
    }

    fn errors(&self, document: &Document, selection: &Selection) -> usize {
        let key = (
            document.generation(),
            document.revision(),
            selection.revision(),
        );
        if let Some((at, count)) = *self.errors.borrow()
            && at == key
        {
            return count;
        }
        let names = document.names();
        let count = selection
            .slots()
            .iter()
            .filter_map(|slot| document.at(*slot))
            .filter(|e| names.flagged(e))
            .count();
        *self.errors.borrow_mut() = Some((key, count));
        count
    }
}
