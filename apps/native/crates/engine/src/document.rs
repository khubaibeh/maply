use std::cell::{OnceCell, RefCell};
use std::cmp::Ordering;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::time::Instant;

use kurbo::{Point, Rect};
use mappd_geom::frame::Frame as GeomFrame;
use mappd_index::index::{Change, Direction as Way, Edit, Index, Stamp};
use mappd_index::order::JsOrder;
use mappd_index::slots::Slot;
use mappd_model::doc::{Canvas, Element, ElementId, Frame, NameGrid, Paint, ShapeKind};

use crate::change::{ChangeSet, Direction, ElementChange, Swap, apply_grid};
use crate::shape::{geom_of, geometry_changed};

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

pub(crate) fn next_generation() -> u64 {
    NEXT_GENERATION.fetch_add(1, AtomicOrdering::Relaxed)
}

const BULK_ORDER: usize = 256;

pub type Spatial = Index<ElementId, u64>;

pub mod bits {
    pub const RECT: u16 = 1;
    pub const CIRCLE: u16 = 2;
    pub const PATH: u16 = 4;
    pub const TEXT: u16 = 8;
    pub const IMAGE: u16 = 16;
    pub const KINDS: u16 = 31;
    pub const LOCKED: u16 = 32;
    pub const UNLOCKED: u16 = 64;
    pub const VISIBLE: u16 = 128;
    pub const HIDDEN: u16 = 256;
    pub const BLOCKED: u16 = LOCKED | HIDDEN;
}

pub fn kind_bit(kind: ShapeKind) -> u16 {
    match kind {
        ShapeKind::Rect => bits::RECT,
        ShapeKind::Circle => bits::CIRCLE,
        ShapeKind::Path => bits::PATH,
        ShapeKind::Text => bits::TEXT,
        ShapeKind::Image => bits::IMAGE,
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fact {
    pub rect: Rect,
    pub paint: Rect,
    pub pad: f64,
    pub bits: u16,
}

impl Fact {
    pub fn of(element: &Element) -> Fact {
        let geom = geom_of(&element.shape);
        Fact {
            rect: geom.shape_rect().edges(),
            paint: geom.paint_bounds(),
            pad: geom.paint_pad(),
            bits: Fact::bits_of(element),
        }
    }

    fn bits_of(element: &Element) -> u16 {
        let base = element.shape.base();
        kind_bit(element.shape.kind())
            | if base.locked {
                bits::LOCKED
            } else {
                bits::UNLOCKED
            }
            | if base.visible {
                bits::VISIBLE
            } else {
                bits::HIDDEN
            }
    }

    pub fn open(&self) -> bool {
        self.bits & bits::BLOCKED == 0
    }
}

#[derive(Debug)]
pub struct Lower {
    pub text: Box<str>,
    pub units: usize,
    pub astral: bool,
}

impl Lower {
    fn of(name: &str) -> Lower {
        let text: Box<str> = name.to_lowercase().into();
        Lower {
            units: text.encode_utf16().count(),
            astral: text.chars().any(|c| c.len_utf16() > 1),
            text,
        }
    }

    pub fn cmp_units(&self, other: &Lower) -> Ordering {
        if self.astral || other.astral {
            self.text.encode_utf16().cmp(other.text.encode_utf16())
        } else {
            self.text.cmp(&other.text)
        }
    }
}

#[derive(Debug)]
struct Item {
    element: Arc<Element>,
    seq: u64,
    fact: Fact,
    lower: OnceCell<Lower>,
}

impl Item {
    fn new(element: Arc<Element>, seq: u64) -> Item {
        Item {
            fact: Fact::of(&element),
            element,
            seq,
            lower: OnceCell::new(),
        }
    }
}

pub fn default_canvas() -> Canvas {
    Canvas {
        frame: Frame::new(0.0, 0.0, 1920.0, 1080.0),
        color: Paint::rgb(0xffffff),
    }
}

pub fn empty_grid() -> NameGrid {
    NameGrid {
        headers: vec!["name".to_owned()],
        rows: Vec::new(),
    }
}

pub fn compare_order(a: &Element, b: &Element) -> Ordering {
    a.order_key.cmp(&b.order_key).then_with(|| a.id.cmp(&b.id))
}

#[derive(Clone, Debug)]
pub struct Content {
    pub name: String,
    pub canvas: Canvas,
    pub grid: NameGrid,
    pub elements: Vec<Arc<Element>>,
}

#[derive(Debug)]
pub(crate) struct Built {
    pub(crate) index: Spatial,
    items: Vec<Option<Item>>,
    order: Vec<Slot>,
}

impl Built {
    pub(crate) fn of(elements: Vec<Arc<Element>>) -> Built {
        let items: Vec<Option<Item>> = elements
            .into_iter()
            .enumerate()
            .map(|(seq, element)| Some(Item::new(element, seq as u64)))
            .collect();
        let index = Index::load(
            Stamp {
                generation: 0,
                revision: 0,
            },
            items
                .iter()
                .flatten()
                .map(|item| (item.element.id.clone(), item.fact.paint)),
        );
        let slots: Vec<Slot> = index.table().iter().map(|(slot, _)| slot).collect();
        let element = |slot: &Slot| match &items[slot.index()] {
            Some(item) => &item.element,
            None => unreachable!(),
        };
        let mut order = slots;
        if !order.is_sorted_by(|a, b| compare_order(element(a), element(b)).is_le()) {
            order.sort_by(|a, b| compare_order(element(a), element(b)));
        }
        Built {
            index,
            items,
            order,
        }
    }
}

#[derive(Debug)]
pub struct Document {
    index: RefCell<Spatial>,
    items: Vec<Option<Item>>,
    order: Vec<Slot>,
    live: usize,
    next_seq: u64,
    name: String,
    canvas: Canvas,
    grid: NameGrid,
    generation: u64,
    revision: u64,
    order_revision: u64,
    content_revision: u64,
}

impl Default for Document {
    fn default() -> Document {
        Document {
            index: RefCell::new(Spatial::default()),
            items: Vec::new(),
            order: Vec::new(),
            live: 0,
            next_seq: 0,
            name: "Untitled".to_owned(),
            canvas: default_canvas(),
            grid: empty_grid(),
            generation: next_generation(),
            revision: 0,
            order_revision: 0,
            content_revision: 0,
        }
    }
}

fn way(direction: Direction) -> Way {
    match direction {
        Direction::Forward => Way::Forward,
        Direction::Backward => Way::Backward,
    }
}

impl Document {
    pub fn slot_of(&self, id: &ElementId) -> Option<Slot> {
        let slot = self.index.borrow().table().slot_of(id)?;
        self.items[slot.index()].as_ref().map(|_| slot)
    }

    pub fn at(&self, slot: Slot) -> Option<&Arc<Element>> {
        self.items
            .get(slot.index())?
            .as_ref()
            .map(|item| &item.element)
    }

    pub fn fact(&self, slot: Slot) -> Option<&Fact> {
        self.items
            .get(slot.index())?
            .as_ref()
            .map(|item| &item.fact)
    }

    pub fn lower(&self, slot: Slot) -> Option<&Lower> {
        let item = self.items.get(slot.index())?.as_ref()?;
        Some(
            item.lower
                .get_or_init(|| Lower::of(&item.element.shape.base().name)),
        )
    }

    pub fn get(&self, id: &ElementId) -> Option<&Arc<Element>> {
        self.at(self.slot_of(id)?)
    }

    pub fn contains(&self, id: &ElementId) -> bool {
        self.slot_of(id).is_some()
    }

    pub fn len(&self) -> usize {
        self.live
    }

    pub fn capacity(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.live == 0
    }

    pub fn order(&self) -> &[Slot] {
        &self.order
    }

    pub fn elements(&self) -> impl DoubleEndedIterator<Item = &Arc<Element>> + ExactSizeIterator {
        self.order
            .iter()
            .map(|slot| match &self.items[slot.index()] {
                Some(item) => &item.element,
                None => unreachable!(),
            })
    }

    pub fn ids(&self) -> impl DoubleEndedIterator<Item = &ElementId> + ExactSizeIterator {
        self.elements().map(|e| &e.id)
    }

    pub fn arrival_slots(&self) -> Vec<Slot> {
        let index = self.index.borrow();
        let table = index.table();
        let mut slots: Vec<Slot> = table
            .iter()
            .map(|(slot, _)| slot)
            .filter(|slot| self.items[slot.index()].is_some())
            .collect();
        if !table.in_entry_order() {
            slots.sort_unstable_by_key(|slot| self.items[slot.index()].as_ref().map(|i| i.seq));
        }
        slots
    }

    pub fn arrival(&self) -> Vec<&Arc<Element>> {
        self.arrival_slots()
            .into_iter()
            .filter_map(|slot| self.at(slot))
            .collect()
    }

    pub fn position_of(&self, id: &ElementId) -> Option<usize> {
        let slot = self.slot_of(id)?;
        let at = self.position(self.at(slot)?);
        (self.order.get(at) == Some(&slot)).then_some(at)
    }

    pub fn search(&self, area: Rect, into: &mut Vec<ElementId>) -> usize {
        let items = &self.items;
        self.index
            .borrow_mut()
            .search(area, |slot| paint_of(items, slot), into)
    }

    pub fn search_capped(&self, area: Rect, limit: usize, into: &mut Vec<ElementId>) -> usize {
        let items = &self.items;
        self.index
            .borrow_mut()
            .search_capped(area, limit, |slot| paint_of(items, slot), into)
    }

    pub fn pick<'a, O: JsOrder>(
        &'a self,
        at: Point,
        tolerance: f64,
        mut rank: impl FnMut(&'a Element, &'a Fact) -> Option<O>,
        mut hits: impl FnMut(&'a Element) -> bool,
    ) -> Option<ElementId> {
        let items = &self.items;
        let item =
            |slot: Slot| -> Option<&'a Item> { items.get(slot.index()).and_then(Option::as_ref) };
        self.index.borrow_mut().pick(
            at,
            tolerance,
            |slot| item(slot).and_then(|i| rank(&i.element, &i.fact)),
            |slot| item(slot).is_some_and(|i| hits(&i.element)),
        )
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn canvas(&self) -> &Canvas {
        &self.canvas
    }

    pub fn grid(&self) -> &NameGrid {
        &self.grid
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn order_revision(&self) -> u64 {
        self.order_revision
    }

    pub fn content_revision(&self) -> u64 {
        self.content_revision
    }

    pub fn held_box(&self, canvas: GeomFrame) -> Option<GeomFrame> {
        let held = self
            .items
            .iter()
            .flatten()
            .map(|item| item.fact.rect)
            .filter(|rect| canvas.holds_edges(*rect))
            .reduce(|a, b| {
                Rect::new(
                    a.x0.min(b.x0),
                    a.y0.min(b.y0),
                    a.x1.max(b.x1),
                    a.y1.max(b.y1),
                )
            })?;
        Some(GeomFrame::new(
            held.x0,
            held.y0,
            held.x1 - held.x0,
            held.y1 - held.y0,
        ))
    }

    pub fn settle(&mut self, now: Instant) {
        let stamp = Stamp {
            generation: self.generation,
            revision: self.revision,
        };
        let items = &self.items;
        let index = self.index.get_mut();
        if index.index_due(now, self.revision) {
            let built = index.input(stamp, |slot| paint_of(items, slot)).build();
            index.install(built, stamp, |slot| paint_of(items, slot));
        }
    }

    fn element_at(&self, slot: Slot) -> &Element {
        match &self.items[slot.index()] {
            Some(item) => &item.element,
            None => unreachable!(),
        }
    }

    fn position(&self, element: &Element) -> usize {
        self.order.partition_point(|slot| {
            compare_order(self.element_at(*slot), element) == Ordering::Less
        })
    }

    pub(crate) fn swap(&mut self, content: Content, built: Built) {
        let Built {
            index,
            items,
            order,
        } = built;
        self.live = items.len();
        self.next_seq = items.len() as u64;
        self.index = RefCell::new(index);
        self.items = items;
        self.order = order;
        self.name = content.name;
        self.canvas = content.canvas;
        self.grid = content.grid;
        self.generation = next_generation();
        self.revision = 0;
        self.order_revision += 1;
        self.content_revision += 1;
    }

    pub(crate) fn apply(&mut self, change_set: &ChangeSet, direction: Direction) {
        let touches = change_set
            .elements
            .iter()
            .filter(|c| match c {
                ElementChange::Update { before, after } => before.order_key != after.order_key,
                _ => true,
            })
            .count();
        let bulk = touches > BULK_ORDER;
        let mut changes = Vec::with_capacity(change_set.elements.len());
        let mut step = |change: &ElementChange| {
            if let Some(c) = self.apply_change(change, direction, bulk) {
                changes.push(c);
            }
        };
        match direction {
            Direction::Forward => change_set.elements.iter().for_each(&mut step),
            Direction::Backward => change_set.elements.iter().rev().for_each(&mut step),
        }
        if direction == Direction::Backward {
            changes.reverse();
        }
        if bulk {
            self.resort();
        }
        if touches > 0 {
            self.order_revision += 1;
        }
        if let Some(canvas) = &change_set.canvas {
            self.canvas = canvas.side(direction).clone();
        }
        if let Some(name) = &change_set.name {
            self.name = name.side(direction).clone();
        }
        if let Some(grid) = &change_set.grid {
            self.grid = apply_grid(&self.grid, grid, direction);
        }
        self.revision += 1;
        if !change_set.elements.is_empty() {
            self.content_revision += 1;
            let edit = Arc::new(Edit {
                key: change_set.key,
                changes,
                moves: Vec::new(),
                group: None,
            });
            let items = &self.items;
            self.index.get_mut().apply(
                edit,
                way(direction),
                self.revision,
                Instant::now(),
                |slot| paint_of(items, slot),
            );
        }
    }

    fn resort(&mut self) {
        let mut order: Vec<Slot> = {
            let index = self.index.borrow();
            index
                .table()
                .iter()
                .map(|(slot, _)| slot)
                .filter(|slot| self.items[slot.index()].is_some())
                .collect()
        };
        order.sort_unstable_by(|a, b| compare_order(self.element_at(*a), self.element_at(*b)));
        self.order = order;
    }

    fn apply_change(
        &mut self,
        change: &ElementChange,
        direction: Direction,
        bulk: bool,
    ) -> Option<Change> {
        let forward = direction == Direction::Forward;
        match change {
            ElementChange::Add(e) if forward => Some(Change::Added(self.put(e, bulk))),
            ElementChange::Remove(e) if !forward => Some(Change::Removed(self.put(e, bulk))),
            ElementChange::Add(e) => self.drop(&e.id, bulk).map(Change::Added),
            ElementChange::Remove(e) => self.drop(&e.id, bulk).map(Change::Removed),
            ElementChange::Update { before, after } => {
                let to = if forward { after } else { before };
                let slot = self.slot_of(&to.id)?;
                let moved = self.element_at(slot).order_key != to.order_key;
                if moved && !bulk {
                    self.unlist(slot);
                }
                let reshaped = self.replace(slot, to);
                if moved && !bulk {
                    let at = self.position(to);
                    self.order.insert(at, slot);
                }
                Some(if reshaped {
                    Change::Reshaped(slot)
                } else {
                    Change::Restyled(slot)
                })
            }
        }
    }

    fn replace(&mut self, slot: Slot, to: &Arc<Element>) -> bool {
        let Some(item) = self.items[slot.index()].as_mut() else {
            return false;
        };
        let (was, now) = (item.element.shape.base(), to.shape.base());
        let renamed = was.name != now.name;
        let flagged = was.locked != now.locked || was.visible != now.visible;
        let reshaped = geometry_changed(&item.element.shape, &to.shape);
        item.element = Arc::clone(to);
        if reshaped {
            item.fact = Fact::of(to);
        } else if flagged {
            item.fact.bits = Fact::bits_of(to);
        }
        if renamed {
            item.lower = OnceCell::new();
        }
        reshaped
    }

    fn put(&mut self, element: &Arc<Element>, bulk: bool) -> Slot {
        if self.contains(&element.id) {
            self.drop(&element.id, bulk);
        }
        let seq = self.next_seq;
        self.next_seq += 1;
        let slot = self.index.get_mut().enter(element.id.clone());
        if self.items.len() <= slot.index() {
            self.items.resize_with(slot.index() + 1, || None);
        }
        self.items[slot.index()] = Some(Item::new(Arc::clone(element), seq));
        self.live += 1;
        if !bulk {
            let at = self.position(element);
            self.order.insert(at, slot);
        }
        slot
    }

    fn unlist(&mut self, slot: Slot) {
        let at = self.position(self.element_at(slot));
        if self.order.get(at) == Some(&slot) {
            self.order.remove(at);
        } else if let Some(at) = self.order.iter().position(|o| *o == slot) {
            self.order.remove(at);
        }
    }

    fn drop(&mut self, id: &ElementId, bulk: bool) -> Option<Slot> {
        let slot = self.slot_of(id)?;
        if !bulk {
            self.unlist(slot);
        }
        self.items[slot.index()] = None;
        self.live -= 1;
        Some(slot)
    }

    pub(crate) fn changes_from(&self, patch: RemotePatch) -> ChangeSet {
        let mut elements: Vec<ElementChange> = patch
            .elements
            .into_iter()
            .filter_map(|after| match self.get(&after.id) {
                None => Some(ElementChange::Add(after)),
                Some(before) if Arc::ptr_eq(before, &after) => None,
                Some(before) => Some(ElementChange::Update {
                    before: Arc::clone(before),
                    after,
                }),
            })
            .collect();
        elements.extend(patch.removed.iter().filter_map(|id| {
            self.get(id)
                .map(|before| ElementChange::Remove(Arc::clone(before)))
        }));
        ChangeSet {
            label: "Remote".to_owned(),
            elements,
            name: patch.name.filter(|n| *n != self.name).map(|after| Swap {
                before: self.name.clone(),
                after,
            }),
            canvas: patch.canvas.map(|after| Swap {
                before: self.canvas.clone(),
                after,
            }),
            grid: patch.grid.map(|after| {
                crate::change::GridChange::Replace(Swap {
                    before: self.grid.clone(),
                    after,
                })
            }),
            ..ChangeSet::default()
        }
    }
}

fn paint_of(items: &[Option<Item>], slot: Slot) -> Option<Rect> {
    items
        .get(slot.index())?
        .as_ref()
        .map(|item| item.fact.paint)
}

#[derive(Clone, Debug, Default)]
pub struct RemotePatch {
    pub elements: Vec<Arc<Element>>,
    pub removed: Vec<ElementId>,
    pub name: Option<String>,
    pub canvas: Option<Canvas>,
    pub grid: Option<NameGrid>,
}
