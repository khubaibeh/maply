use std::cell::RefCell;
use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::sync::Arc;

use kurbo::Rect;
use mappd_model::doc::{Element, ElementId, Paint, Shape, ShapeKind};
use mappd_model::engine::{
    Changes, DocInfo, Field, FieldValue, ROWS_PAGE, RowBind, RowFilter, RowInfo, RowsPage, Scalar,
    SelectedRow, SelectionInfo, Slice,
};

use crate::document::Document;
use crate::geometry::shape_rect;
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

const FIELDS: [Field; 10] = [
    Field::Name,
    Field::Fill,
    Field::Stroke,
    Field::StrokeWidth,
    Field::Locked,
    Field::Visible,
    Field::Text,
    Field::FontSize,
    Field::Rotation,
    Field::Bindable,
];

#[derive(Clone, Debug)]
pub enum RowList<'a> {
    Stack(&'a Document),
    Listed(Arc<[ElementId]>),
}

impl RowList<'_> {
    pub fn len(&self) -> usize {
        match self {
            RowList::Stack(document) => document.len(),
            RowList::Listed(ids) => ids.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn id_at(&self, index: usize) -> Option<&ElementId> {
        match self {
            RowList::Stack(document) => {
                let order = document.order();
                order.len().checked_sub(index + 1).map(|at| &order[at])
            }
            RowList::Listed(ids) => ids.get(index),
        }
    }

    pub fn index_of(&self, id: &ElementId) -> Option<usize> {
        match self {
            RowList::Stack(document) => document.position_of(id).map(|at| document.len() - 1 - at),
            RowList::Listed(ids) => ids.iter().position(|other| other == id),
        }
    }

    pub fn iter(&self) -> impl Iterator<Item = &ElementId> + '_ {
        (0..self.len()).filter_map(|i| self.id_at(i))
    }
}

#[derive(Debug)]
struct CachedOrder {
    revision: (u64, u64),
    kinds: Vec<ShapeKind>,
    search: String,
    ids: Arc<[ElementId]>,
}

#[derive(Debug, Default)]
pub(crate) struct Projections {
    doc: RefCell<Option<DocInfo>>,
    selection: RefCell<Option<SelectionInfo>>,
    orders: RefCell<Vec<CachedOrder>>,
}

fn lower(element: &Element) -> String {
    element
        .shape
        .base()
        .name
        .as_deref()
        .unwrap_or("")
        .to_lowercase()
}

fn utf16_cmp(a: &str, b: &str) -> Ordering {
    a.encode_utf16().cmp(b.encode_utf16())
}

fn score(name: &str, search: &str) -> u8 {
    if name == search {
        0
    } else if name.starts_with(search) {
        1
    } else {
        2
    }
}

pub(crate) fn can_bind(kind: ShapeKind) -> bool {
    matches!(kind, ShapeKind::Rect | ShapeKind::Circle | ShapeKind::Path)
}

fn holds(field: Field, kind: ShapeKind) -> bool {
    match field {
        Field::Name | Field::Locked | Field::Visible => true,
        Field::Fill => kind != ShapeKind::Image,
        Field::Stroke | Field::StrokeWidth | Field::Bindable => can_bind(kind),
        Field::Text | Field::FontSize => kind == ShapeKind::Text,
        Field::Rotation => matches!(kind, ShapeKind::Rect | ShapeKind::Text | ShapeKind::Image),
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
        (Field::Name, _) => Some(Seen::Text(base.name.as_deref().unwrap_or(""))),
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

fn summarize(members: &[&Arc<Element>]) -> BTreeMap<Field, FieldValue> {
    FIELDS
        .into_iter()
        .filter_map(|field| {
            let mut values = members
                .iter()
                .filter(|e| holds(field, e.shape.kind()))
                .filter_map(|e| field_of(&e.shape, field));
            let first = values.next()?;
            let mixed = values.any(|v| v != first);
            Some((
                field,
                if mixed {
                    FieldValue::Mixed
                } else {
                    FieldValue::Same(first.scalar())
                },
            ))
        })
        .collect()
}

impl Projections {
    pub(crate) fn invalidate(&mut self, changes: Changes) {
        if changes.contains(Slice::Doc) {
            *self.doc.get_mut() = None;
        }
        if changes.touches(&[Slice::Selection, Slice::Summary]) {
            *self.selection.get_mut() = None;
        }
    }

    pub(crate) fn doc(&self, make: impl FnOnce() -> DocInfo) -> DocInfo {
        self.doc.borrow_mut().get_or_insert_with(make).clone()
    }

    pub(crate) fn selection(&self, document: &Document, selection: &Selection) -> SelectionInfo {
        self.selection
            .borrow_mut()
            .get_or_insert_with(|| {
                let members: Vec<&Arc<Element>> = selection
                    .ids()
                    .iter()
                    .filter_map(|id| document.get(id))
                    .collect();
                let single = match members.as_slice() {
                    [only] => Some(*only),
                    _ => None,
                };
                let own = single.and_then(|e| own_box(&e.shape));
                SelectionInfo {
                    generation: document.generation(),
                    revision: selection.revision(),
                    size: selection.len(),
                    primary: selection.primary().cloned(),
                    kinds: KINDS
                        .into_iter()
                        .filter(|kind| members.iter().any(|e| e.shape.kind() == *kind))
                        .collect(),
                    bounds: members
                        .iter()
                        .map(|e| shape_rect(&e.shape))
                        .reduce(|a, b| a.union(b)),
                    angle: own.map(|(_, angle)| angle),
                    own_size: own.map(|(rect, _)| rect.size()),
                    locked: members.iter().any(|e| e.shape.base().locked),
                    fields: summarize(&members),
                    asset: single.and_then(|e| asset_of(&e.shape)),
                    bindable: members.iter().filter(|e| can_bind(e.shape.kind())).count(),
                    rowless: 0,
                }
            })
            .clone()
    }

    pub(crate) fn order<'a>(
        &self,
        document: &'a Document,
        rows_revision: u64,
        filter: &RowFilter,
    ) -> RowList<'a> {
        if filter.search.is_empty() && filter.kinds.is_empty() {
            return RowList::Stack(document);
        }
        let revision = (document.generation(), rows_revision);
        let search = filter.search.to_lowercase();
        let mut orders = self.orders.borrow_mut();
        let fits = |c: &CachedOrder| c.revision == revision && c.kinds == filter.kinds;
        if let Some(hit) = orders.iter().find(|c| fits(c) && c.search == search) {
            return RowList::Listed(Arc::clone(&hit.ids));
        }
        let narrower = orders
            .iter()
            .filter(|c| fits(c) && !c.search.is_empty() && search.contains(c.search.as_str()))
            .min_by_key(|c| c.ids.len());
        let source: Vec<&Arc<Element>> = match narrower {
            Some(cached) => cached
                .ids
                .iter()
                .filter_map(|id| document.get(id))
                .collect(),
            None => document
                .order()
                .iter()
                .rev()
                .filter_map(|id| document.get(id))
                .filter(|e| filter.kinds.is_empty() || filter.kinds.contains(&e.shape.kind()))
                .collect(),
        };
        let ids: Arc<[ElementId]> = if search.is_empty() {
            source.into_iter().map(|e| e.id.clone()).collect()
        } else {
            let stack_at =
                |id: &ElementId| document.position_of(id).map_or(0, |at| document.len() - at);
            let mut hits: Vec<(u8, usize, String, usize, &ElementId)> = source
                .into_iter()
                .filter_map(|e| {
                    let name = lower(e);
                    name.contains(search.as_str()).then(|| {
                        (
                            score(&name, &search),
                            name.encode_utf16().count(),
                            name,
                            stack_at(&e.id),
                            &e.id,
                        )
                    })
                })
                .collect();
            hits.sort_by(|a, b| {
                a.0.cmp(&b.0)
                    .then(a.1.cmp(&b.1))
                    .then_with(|| utf16_cmp(&a.2, &b.2))
                    .then(a.3.cmp(&b.3))
            });
            hits.into_iter().map(|h| h.4.clone()).collect()
        };
        let mut held = ids.len();
        let mut kept = vec![CachedOrder {
            revision,
            kinds: filter.kinds.clone(),
            search,
            ids: Arc::clone(&ids),
        }];
        for cached in orders.drain(..) {
            if cached.revision == revision
                && kept.len() < ORDER_CACHE
                && held + cached.ids.len() <= ORDER_ROWS
            {
                held += cached.ids.len();
                kept.push(cached);
            }
        }
        *orders = kept;
        RowList::Listed(ids)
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
            .filter_map(|i| list.id_at(i))
            .filter_map(|id| document.get(id))
            .map(|e| {
                let base = e.shape.base();
                RowInfo {
                    id: e.id.clone(),
                    name: base.name.clone().unwrap_or_default(),
                    kind: e.shape.kind(),
                    issues: Vec::new(),
                    visible: base.visible,
                    locked: base.locked,
                    selected: selection.contains(&e.id),
                    bind: RowBind::None,
                }
            })
            .collect();
        RowsPage {
            generation: document.generation(),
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
            errors: 0,
            size: selection.len(),
        }
    }
}
