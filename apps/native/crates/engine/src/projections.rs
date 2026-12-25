use std::cmp::Ordering;
use std::sync::Arc;

use kurbo::{Rect, Size};
use mappd_model::doc::{Camera, Canvas, Element, ElementId, Shape, ShapeKind};

use crate::access::Mode;
use crate::document::Document;
use crate::geometry::shape_rect;
use crate::session::Selection;
use crate::stats::TypeCounts;
use crate::topics::Topics;

const ROW_LIMIT: usize = 500;
const ORDER_ROWS: usize = 250_000;
const ORDER_CACHE: usize = 8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Versioned {
    pub generation: u64,
    pub revision: u64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DocSlice {
    pub version: Versioned,
    pub name: String,
    pub canvas: Canvas,
    pub total: usize,
    pub types: TypeCounts,
    pub min_size: Size,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TurnFrame {
    pub rect: Rect,
    pub angle: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SelectionSlice {
    pub version: Versioned,
    pub size: usize,
    pub primary: Option<ElementId>,
    pub rect: Option<Rect>,
    pub frame: Option<TurnFrame>,
    pub locked: bool,
    pub types: Vec<ShapeKind>,
    pub selection_revision: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum SummaryKey {
    Name,
    Fill,
    Stroke,
    StrokeWidth,
    X,
    Y,
    Width,
    Height,
    Locked,
    Visible,
    Bindable,
    FontSize,
    Text,
}

#[derive(Clone, Debug, PartialEq)]
pub enum FieldValue {
    Text(String),
    Number(f64),
    Flag(bool),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Mixed {
    Same(FieldValue),
    Mixed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct SummarySlice {
    pub version: Versioned,
    pub fields: Vec<(SummaryKey, Mixed)>,
}

impl SummarySlice {
    pub fn get(&self, key: SummaryKey) -> Option<&Mixed> {
        self.fields.iter().find(|(k, _)| *k == key).map(|(_, v)| v)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CameraSlice {
    pub version: Versioned,
    pub view: Camera,
}

#[derive(Clone, Debug, PartialEq)]
pub struct HoverSlice {
    pub version: Versioned,
    pub id: Option<ElementId>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct GridSlice {
    pub version: Versioned,
    pub headers: Vec<String>,
    pub row_count: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Resources {
    pub fonts_ready: bool,
    pub pending_images: usize,
}

impl Default for Resources {
    fn default() -> Resources {
        Resources {
            fonts_ready: true,
            pending_images: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ResourcesSlice {
    pub version: Versioned,
    pub resources: Resources,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AccessSlice {
    pub version: Versioned,
    pub mode: Mode,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub struct RowFilter {
    pub search: String,
    pub types: Vec<ShapeKind>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub id: ElementId,
    pub name: String,
    pub kind: ShapeKind,
    pub visible: bool,
    pub locked: bool,
    pub selected: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RowWindow {
    pub version: Versioned,
    pub total: usize,
    pub start: usize,
    pub rows: Vec<Row>,
}

#[derive(Clone, Copy, Debug)]
pub enum RowList<'a> {
    Stack(&'a Document),
    Listed(&'a [ElementId]),
}

impl<'a> RowList<'a> {
    pub fn len(&self) -> usize {
        match self {
            RowList::Stack(document) => document.len(),
            RowList::Listed(ids) => ids.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub fn id_at(&self, index: usize) -> Option<&'a ElementId> {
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

    pub fn slice(&self, start: usize, end: usize) -> Vec<ElementId> {
        (start..end.min(self.len())).filter_map(|i| self.id_at(i).cloned()).collect()
    }

    pub fn iter(&self) -> impl Iterator<Item = &'a ElementId> + '_ {
        (0..self.len()).filter_map(|i| self.id_at(i))
    }
}

#[derive(Debug)]
struct CachedOrder {
    rows_revision: (u64, u64),
    types: Vec<ShapeKind>,
    search: String,
    ids: Vec<ElementId>,
}

#[derive(Debug, Default)]
pub(crate) struct Projections {
    doc: Option<Arc<DocSlice>>,
    selection: Option<Arc<SelectionSlice>>,
    summary: Option<Arc<SummarySlice>>,
    orders: Vec<CachedOrder>,
}

pub(crate) fn versioned(document: &Document) -> Versioned {
    Versioned {
        generation: document.generation(),
        revision: document.revision(),
    }
}

fn lower(element: &Element) -> String {
    element.shape.base().name.as_deref().unwrap_or("").to_lowercase()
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

fn kind_holds(key: SummaryKey, kind: ShapeKind) -> bool {
    use ShapeKind::{Circle, Image, Path, Rect, Text};
    match key {
        SummaryKey::Name | SummaryKey::Locked | SummaryKey::Visible => true,
        SummaryKey::Fill => kind != Image,
        SummaryKey::Stroke | SummaryKey::StrokeWidth | SummaryKey::Bindable => matches!(kind, Rect | Circle | Path),
        SummaryKey::X | SummaryKey::Y => kind != Circle,
        SummaryKey::Width | SummaryKey::Height => matches!(kind, Rect | Text | Image),
        SummaryKey::FontSize | SummaryKey::Text => kind == Text,
    }
}

const SUMMARY_KEYS: [SummaryKey; 13] = [
    SummaryKey::Name,
    SummaryKey::Fill,
    SummaryKey::Stroke,
    SummaryKey::StrokeWidth,
    SummaryKey::X,
    SummaryKey::Y,
    SummaryKey::Width,
    SummaryKey::Height,
    SummaryKey::Locked,
    SummaryKey::Visible,
    SummaryKey::Bindable,
    SummaryKey::FontSize,
    SummaryKey::Text,
];

fn field_of(shape: &Shape, key: SummaryKey) -> Option<FieldValue> {
    let base = shape.base();
    let num = |v: f64| Some(FieldValue::Number(v));
    let paint = |p: &mappd_model::doc::Paint| Some(FieldValue::Text(p.to_string()));
    match (key, shape) {
        (SummaryKey::Name, _) => Some(FieldValue::Text(base.name.clone().unwrap_or_default())),
        (SummaryKey::Locked, _) => Some(FieldValue::Flag(base.locked)),
        (SummaryKey::Visible, _) => Some(FieldValue::Flag(base.visible)),
        (SummaryKey::Fill, Shape::Rect(s)) => paint(&s.fill),
        (SummaryKey::Fill, Shape::Circle(s)) => paint(&s.fill),
        (SummaryKey::Fill, Shape::Path(s)) => paint(&s.fill),
        (SummaryKey::Fill, Shape::Text(s)) => paint(&s.fill),
        (SummaryKey::Stroke, Shape::Rect(s)) => paint(&s.stroke),
        (SummaryKey::Stroke, Shape::Circle(s)) => paint(&s.stroke),
        (SummaryKey::Stroke, Shape::Path(s)) => paint(&s.stroke),
        (SummaryKey::StrokeWidth, Shape::Rect(s)) => num(s.stroke_width),
        (SummaryKey::StrokeWidth, Shape::Circle(s)) => num(s.stroke_width),
        (SummaryKey::StrokeWidth, Shape::Path(s)) => num(s.stroke_width),
        (SummaryKey::Bindable, Shape::Rect(s)) => Some(FieldValue::Flag(s.bindable)),
        (SummaryKey::Bindable, Shape::Circle(s)) => Some(FieldValue::Flag(s.bindable)),
        (SummaryKey::Bindable, Shape::Path(s)) => Some(FieldValue::Flag(s.bindable)),
        (SummaryKey::X, Shape::Rect(s)) => num(s.origin.x),
        (SummaryKey::X, Shape::Path(s)) => num(s.origin.x),
        (SummaryKey::X, Shape::Text(s)) => num(s.origin.x),
        (SummaryKey::X, Shape::Image(s)) => num(s.origin.x),
        (SummaryKey::Y, Shape::Rect(s)) => num(s.origin.y),
        (SummaryKey::Y, Shape::Path(s)) => num(s.origin.y),
        (SummaryKey::Y, Shape::Text(s)) => num(s.origin.y),
        (SummaryKey::Y, Shape::Image(s)) => num(s.origin.y),
        (SummaryKey::Width, Shape::Rect(s)) => num(s.size.width),
        (SummaryKey::Width, Shape::Text(s)) => num(s.size.width),
        (SummaryKey::Width, Shape::Image(s)) => num(s.size.width),
        (SummaryKey::Height, Shape::Rect(s)) => num(s.size.height),
        (SummaryKey::Height, Shape::Text(s)) => num(s.size.height),
        (SummaryKey::Height, Shape::Image(s)) => num(s.size.height),
        (SummaryKey::FontSize, Shape::Text(s)) => num(s.font_size),
        (SummaryKey::Text, Shape::Text(s)) => Some(FieldValue::Text(s.text.clone())),
        _ => None,
    }
}

impl Projections {
    pub(crate) fn invalidate(&mut self, topics: Topics) {
        if topics.intersects(Topics::DOC) {
            self.doc = None;
        }
        if topics.intersects(Topics::SELECTION) {
            self.selection = None;
        }
        if topics.intersects(Topics::SUMMARY) {
            self.summary = None;
        }
    }

    pub(crate) fn doc(&mut self, document: &Document, types: TypeCounts, min_size: Size) -> Arc<DocSlice> {
        let slice = self.doc.get_or_insert_with(|| {
            Arc::new(DocSlice {
                version: versioned(document),
                name: document.name().to_owned(),
                canvas: document.canvas().clone(),
                total: document.len(),
                types,
                min_size,
            })
        });
        Arc::clone(slice)
    }

    pub(crate) fn selection(&mut self, document: &Document, selection: &Selection) -> Arc<SelectionSlice> {
        let slice = self.selection.get_or_insert_with(|| {
            let members: Vec<&Arc<Element>> = selection.ids().iter().filter_map(|id| document.get(id)).collect();
            let rect = members.iter().map(|e| shape_rect(&e.shape)).reduce(|a, b| a.union(b));
            let types = [ShapeKind::Rect, ShapeKind::Circle, ShapeKind::Path, ShapeKind::Text, ShapeKind::Image]
                .into_iter()
                .filter(|kind| members.iter().any(|e| e.shape.kind() == *kind))
                .collect();
            let frame = (selection.len() == 1)
                .then(|| selection.primary().and_then(|id| document.get(id)))
                .flatten()
                .and_then(|e| {
                    let angle = e.shape.rotation()?;
                    let (origin, size) = match &e.shape {
                        Shape::Rect(s) => (s.origin, s.size),
                        Shape::Text(s) => (s.origin, s.size),
                        Shape::Image(s) => (s.origin, s.size),
                        Shape::Circle(_) | Shape::Path(_) => return None,
                    };
                    Some(TurnFrame {
                        rect: Rect::from_origin_size(origin, size),
                        angle,
                    })
                });
            Arc::new(SelectionSlice {
                version: versioned(document),
                size: selection.len(),
                primary: selection.primary().cloned(),
                rect,
                frame,
                locked: members.iter().any(|e| e.shape.base().locked),
                types,
                selection_revision: selection.revision(),
            })
        });
        Arc::clone(slice)
    }

    pub(crate) fn summary(&mut self, document: &Document, selection: &Selection) -> Arc<SummarySlice> {
        let slice = self.summary.get_or_insert_with(|| {
            let members: Vec<&Arc<Element>> = selection.ids().iter().filter_map(|id| document.get(id)).collect();
            let fields = SUMMARY_KEYS
                .into_iter()
                .filter_map(|key| {
                    let mut values = members
                        .iter()
                        .filter(|e| kind_holds(key, e.shape.kind()))
                        .filter_map(|e| field_of(&e.shape, key));
                    let first = values.next()?;
                    let mixed = values.any(|v| v != first);
                    Some((key, if mixed { Mixed::Mixed } else { Mixed::Same(first) }))
                })
                .collect();
            Arc::new(SummarySlice {
                version: versioned(document),
                fields,
            })
        });
        Arc::clone(slice)
    }

    pub(crate) fn order<'a>(&'a mut self, document: &'a Document, rows_revision: u64, filter: &RowFilter) -> RowList<'a> {
        if filter.search.is_empty() && filter.types.is_empty() {
            return RowList::Stack(document);
        }
        let revision = (document.generation(), rows_revision);
        let search = filter.search.to_lowercase();
        let hit = self.orders.iter().position(|c| {
            c.rows_revision == revision && c.types == filter.types && c.search == search
        });
        if let Some(at) = hit {
            return RowList::Listed(&self.orders[at].ids);
        }
        let narrower = self
            .orders
            .iter()
            .filter(|c| {
                c.rows_revision == revision
                    && c.types == filter.types
                    && !c.search.is_empty()
                    && search.contains(c.search.as_str())
            })
            .min_by_key(|c| c.ids.len());
        let stack_at = |id: &ElementId| document.position_of(id).map_or(0, |at| document.len() - at);
        let source: Vec<&Arc<Element>> = match narrower {
            Some(cached) => cached.ids.iter().filter_map(|id| document.get(id)).collect(),
            None => document
                .order()
                .iter()
                .rev()
                .filter_map(|id| document.get(id))
                .filter(|e| filter.types.is_empty() || filter.types.contains(&e.shape.kind()))
                .collect(),
        };
        let ids = if search.is_empty() {
            source.into_iter().map(|e| e.id.clone()).collect()
        } else {
            let mut hits: Vec<(u8, usize, String, usize, &ElementId)> = source
                .into_iter()
                .filter_map(|e| {
                    let name = lower(e);
                    name.contains(search.as_str()).then(|| {
                        (score(&name, &search), name.encode_utf16().count(), name, stack_at(&e.id), &e.id)
                    })
                })
                .collect();
            hits.sort_by(|a, b| {
                a.0.cmp(&b.0)
                    .then(a.1.cmp(&b.1))
                    .then_with(|| utf16_cmp(&a.2, &b.2))
                    .then(a.3.cmp(&b.3))
            });
            hits.into_iter().map(|h| h.4.clone()).collect::<Vec<_>>()
        };
        let mut held: usize = ids.len();
        let fresh = CachedOrder {
            rows_revision: revision,
            types: filter.types.clone(),
            search,
            ids,
        };
        let mut kept = vec![fresh];
        for cached in std::mem::take(&mut self.orders) {
            if cached.rows_revision == revision && kept.len() < ORDER_CACHE && held + cached.ids.len() <= ORDER_ROWS {
                held += cached.ids.len();
                kept.push(cached);
            }
        }
        self.orders = kept;
        RowList::Listed(&self.orders[0].ids)
    }

    pub(crate) fn rows(
        &mut self,
        document: &Document,
        selection: &Selection,
        rows_revision: u64,
        filter: &RowFilter,
        start: usize,
        count: usize,
    ) -> RowWindow {
        let list = self.order(document, rows_revision, filter);
        let total = list.len();
        let start = start.min(total);
        let end = total.min(start + count.min(ROW_LIMIT));
        let rows = (start..end)
            .filter_map(|i| list.id_at(i))
            .filter_map(|id| document.get(id))
            .map(|e| {
                let base = e.shape.base();
                Row {
                    id: e.id.clone(),
                    name: base.name.clone().unwrap_or_default(),
                    kind: e.shape.kind(),
                    visible: base.visible,
                    locked: base.locked,
                    selected: selection.contains(&e.id),
                }
            })
            .collect();
        RowWindow {
            version: versioned(document),
            total,
            start,
            rows,
        }
    }
}
