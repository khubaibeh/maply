use std::sync::Arc;

use foldhash::{HashSet, HashSetExt};
use kurbo::Rect;
use mappd_geom::frame::Frame;
use mappd_geom::hit::{Marquee, marquee_hit};
use mappd_index::slots::Slot;
use mappd_model::doc::{Element, ElementId, Paint, Shape};
use mappd_model::engine::{Changes, RowFilter, SameBy, SelectIntent, Slice};

use crate::change::{ChangeSet, Direction, ElementChange};
use crate::document::Document;
use crate::names::bindable;
use crate::projections::RowList;
use crate::shape::geom_of;

const DENSE_FLOOR: usize = 64;

fn fill_of(shape: &Shape) -> Option<&Paint> {
    match shape {
        Shape::Rect(s) => Some(&s.fill),
        Shape::Circle(s) => Some(&s.fill),
        Shape::Path(s) => Some(&s.fill),
        Shape::Text(s) => Some(&s.fill),
        Shape::Image(_) => None,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Membership {
    Sparse(HashSet<Slot>),
    Dense(Vec<u64>),
}

impl Default for Membership {
    fn default() -> Membership {
        Membership::Sparse(HashSet::new())
    }
}

impl Membership {
    fn new(len: usize, capacity: usize) -> Membership {
        if len >= DENSE_FLOOR && len * 16 >= capacity {
            Membership::Dense(vec![0; capacity.div_ceil(64)])
        } else {
            Membership::Sparse(HashSet::with_capacity(len))
        }
    }

    fn insert(&mut self, slot: Slot) -> bool {
        match self {
            Membership::Sparse(set) => set.insert(slot),
            Membership::Dense(words) => {
                let (word, bit) = (slot.index() / 64, 1u64 << (slot.index() % 64));
                if word >= words.len() {
                    words.resize(word + 1, 0);
                }
                let fresh = words[word] & bit == 0;
                words[word] |= bit;
                fresh
            }
        }
    }

    fn contains(&self, slot: Slot) -> bool {
        match self {
            Membership::Sparse(set) => set.contains(&slot),
            Membership::Dense(words) => words
                .get(slot.index() / 64)
                .is_some_and(|word| word & (1u64 << (slot.index() % 64)) != 0),
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    revision: u64,
    ids: Vec<ElementId>,
    slots: Vec<Slot>,
    membership: Membership,
    primary: usize,
}

impl Selection {
    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn ids(&self) -> &[ElementId] {
        &self.ids
    }

    pub fn slots(&self) -> &[Slot] {
        &self.slots
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn holds(&self, slot: Slot) -> bool {
        self.membership.contains(slot)
    }

    pub fn contains(&self, document: &Document, id: &ElementId) -> bool {
        document.slot_of(id).is_some_and(|slot| self.holds(slot))
    }

    pub fn primary(&self) -> Option<&ElementId> {
        self.ids.get(self.primary)
    }

    pub fn primary_slot(&self) -> Option<Slot> {
        self.slots.get(self.primary).copied()
    }
}

#[derive(Clone, Debug)]
pub struct SessionKeep {
    pub(crate) selection: Arc<Selection>,
    pub(crate) anchor: Option<ElementId>,
}

#[derive(Debug)]
pub(crate) struct Session {
    selection: Arc<Selection>,
    empty: Arc<Selection>,
    anchor: Option<ElementId>,
    hovered: Option<ElementId>,
    next_revision: u64,
    scratch: Vec<ElementId>,
}

fn open(element: &Element) -> bool {
    let base = element.shape.base();
    !base.locked && base.visible
}

impl Session {
    pub(crate) fn new() -> Session {
        let empty = Arc::new(Selection::default());
        Session {
            selection: Arc::clone(&empty),
            empty,
            anchor: None,
            hovered: None,
            next_revision: 1,
            scratch: Vec::new(),
        }
    }

    pub(crate) fn selection(&self) -> &Arc<Selection> {
        &self.selection
    }

    pub(crate) fn anchor(&self) -> Option<&ElementId> {
        self.anchor.as_ref()
    }

    pub(crate) fn hovered(&self) -> Option<&ElementId> {
        self.hovered.as_ref()
    }

    pub(crate) fn make(
        &mut self,
        document: &Document,
        slots: impl IntoIterator<Item = Slot>,
        primary: Option<Slot>,
    ) -> Arc<Selection> {
        let slots = slots.into_iter();
        let hint = slots.size_hint().0;
        let mut membership = Membership::new(hint, document.capacity());
        let mut ids = Vec::with_capacity(hint);
        let slots: Vec<Slot> = slots
            .filter(|slot| {
                let Some(element) = document.at(*slot) else {
                    return false;
                };
                let fresh = membership.insert(*slot);
                if fresh {
                    ids.push(element.id.clone());
                }
                fresh
            })
            .collect();
        if slots.is_empty() {
            return Arc::clone(&self.empty);
        }
        let primary = primary
            .filter(|p| membership.contains(*p))
            .and_then(|p| slots.iter().rposition(|s| *s == p))
            .unwrap_or(slots.len() - 1);
        let revision = self.next_revision;
        self.next_revision += 1;
        Arc::new(Selection {
            revision,
            ids,
            slots,
            membership,
            primary,
        })
    }

    fn of_ids(
        &mut self,
        document: &Document,
        ids: impl IntoIterator<Item = ElementId>,
        primary: Option<&ElementId>,
    ) -> Arc<Selection> {
        let slots: Vec<Slot> = ids
            .into_iter()
            .filter_map(|id| document.slot_of(&id))
            .collect();
        let primary = primary.and_then(|id| document.slot_of(id));
        self.make(document, slots, primary)
    }

    pub(crate) fn resolve<'a>(
        &mut self,
        intent: SelectIntent,
        document: &'a Document,
        order: impl Fn(&RowFilter) -> RowList<'a>,
    ) -> Arc<Selection> {
        let current = Arc::clone(&self.selection);
        let opened = |slot: &Slot| document.fact(*slot).is_some_and(|f| f.open());
        match intent {
            SelectIntent::None => Arc::clone(&self.empty),
            SelectIntent::Set(ids) => self.of_ids(document, ids, None),
            SelectIntent::Add(ids) => {
                let added = ids.iter().filter_map(|id| document.slot_of(id));
                let slots: Vec<Slot> = current.slots.iter().copied().chain(added).collect();
                self.make(document, slots, None)
            }
            SelectIntent::Toggle(id) => {
                let Some(slot) = document.slot_of(&id) else {
                    return current;
                };
                if current.holds(slot) {
                    let kept: Vec<Slot> = current
                        .slots
                        .iter()
                        .copied()
                        .filter(|s| *s != slot)
                        .collect();
                    self.make(document, kept, current.primary_slot())
                } else {
                    let added: Vec<Slot> = current.slots.iter().copied().chain([slot]).collect();
                    self.make(document, added, Some(slot))
                }
            }
            SelectIntent::All => {
                let mut slots = document.arrival_slots();
                slots.retain(opened);
                self.make(document, slots, None)
            }
            SelectIntent::Listed(filter) => {
                let list = order(&filter);
                let slots: Vec<Slot> = list.slots().filter(opened).collect();
                self.make(document, slots, None)
            }
            SelectIntent::Same(by) => {
                let Some(primary) = current.primary_slot() else {
                    return current;
                };
                let Some(model) = document.at(primary).cloned() else {
                    return current;
                };
                let mut slots = document.arrival_slots();
                slots.retain(|slot| {
                    document.at(*slot).is_some_and(|e| {
                        open(e)
                            && match by {
                                SameBy::Kind => e.shape.kind() == model.shape.kind(),
                                SameBy::Fill => fill_of(&e.shape)
                                    .is_some_and(|fill| Some(fill) == fill_of(&model.shape)),
                            }
                    })
                });
                self.make(document, slots, Some(primary))
            }
            SelectIntent::Range { to, filter } => {
                let list = order(&filter);
                let Some(end) = list.index_of(&to) else {
                    return current;
                };
                let Some(start) = self.anchor.as_ref().and_then(|a| list.index_of(a)) else {
                    return self.of_ids(document, [to], None);
                };
                let slots: Vec<Slot> = (start.min(end)..=start.max(end))
                    .filter_map(|i| list.slot_at(i))
                    .collect();
                let primary = document.slot_of(&to);
                self.make(document, slots, primary)
            }
            SelectIntent::Rect { rect, inside, add } => self.rect(document, rect, inside, add),
            SelectIntent::Key(key) => {
                let top = if key.is_empty() {
                    None
                } else {
                    document
                        .names()
                        .holders(&key)
                        .iter()
                        .filter(|id| document.get(id).is_some_and(|e| bindable(e)))
                        .max_by_key(|id| document.position_of(id))
                        .cloned()
                };
                self.of_ids(document, top, None)
            }
        }
    }

    fn rect(&mut self, document: &Document, rect: Rect, inside: bool, add: bool) -> Arc<Selection> {
        let mut found = std::mem::take(&mut self.scratch);
        document.search(rect, &mut found);
        let frame = Frame::new(rect.x0, rect.y0, rect.width(), rect.height());
        let mode = if inside {
            Marquee::Inside
        } else {
            Marquee::Touch
        };
        let mut slots = if add {
            self.selection.slots.clone()
        } else {
            Vec::new()
        };
        slots.extend(found.drain(..).filter_map(|id| {
            let slot = document.slot_of(&id)?;
            let element = document.at(slot)?;
            (open(element) && marquee_hit(&geom_of(&element.shape), frame, mode)).then_some(slot)
        }));
        self.scratch = found;
        self.make(document, slots, None)
    }

    pub(crate) fn select<'a>(
        &mut self,
        intent: SelectIntent,
        document: &'a Document,
        order: impl Fn(&RowFilter) -> RowList<'a>,
    ) -> Changes {
        let kept = matches!(intent, SelectIntent::Range { .. })
            .then(|| self.anchor.clone())
            .flatten();
        let next = self.resolve(intent, document, order);
        let mask = self.replace(next);
        if kept.is_some() {
            self.anchor = kept;
        }
        mask
    }

    pub(crate) fn replace(&mut self, selection: Arc<Selection>) -> Changes {
        if Arc::ptr_eq(&selection, &self.selection)
            || (selection.is_empty() && self.selection.is_empty())
        {
            return Changes::NONE;
        }
        if let Some(primary) = selection.primary() {
            self.anchor = Some(primary.clone());
        }
        self.selection = selection;
        Changes::of(&[Slice::Selection, Slice::Summary, Slice::Rows])
    }

    pub(crate) fn hover(&mut self, id: Option<ElementId>) -> Changes {
        if self.hovered == id {
            return Changes::NONE;
        }
        self.hovered = id;
        Changes::NONE.with(Slice::Hover)
    }

    fn clears_selection(&self, change_set: &ChangeSet) -> bool {
        let ids = &self.selection.ids;
        change_set.elements.len() == ids.len()
            && change_set
                .elements
                .iter()
                .zip(ids)
                .all(|(change, id)| matches!(change, ElementChange::Remove(e) if e.id == *id))
    }

    pub(crate) fn reconcile(
        &mut self,
        change_set: &ChangeSet,
        direction: Direction,
        document: &Document,
    ) -> Changes {
        let forward = direction == Direction::Forward;
        if forward && !self.selection.is_empty() && self.clears_selection(change_set) {
            let current = Arc::clone(&self.selection);
            let mut mask = Changes::NONE;
            if self
                .hovered
                .as_ref()
                .is_some_and(|h| current.ids.contains(h))
            {
                self.hovered = None;
                mask.insert(Slice::Hover);
            }
            if self
                .anchor
                .as_ref()
                .is_some_and(|a| current.ids.contains(a))
            {
                self.anchor = None;
            }
            let cleared = self.replace(Arc::clone(&self.empty));
            mask.merge(cleared);
            return mask;
        }
        let gone: HashSet<&ElementId> = change_set
            .elements
            .iter()
            .filter_map(|change| match (change, forward) {
                (ElementChange::Remove(e), true) | (ElementChange::Add(e), false) => Some(&e.id),
                _ => None,
            })
            .collect();
        if gone.is_empty() {
            return Changes::NONE;
        }
        let mut mask = Changes::NONE;
        if self.hovered.as_ref().is_some_and(|h| gone.contains(h)) {
            self.hovered = None;
            mask.insert(Slice::Hover);
        }
        if self.anchor.as_ref().is_some_and(|a| gone.contains(a)) {
            self.anchor = None;
        }
        let current = Arc::clone(&self.selection);
        if current.ids.iter().any(|id| gone.contains(id)) {
            let kept: Vec<Slot> = current
                .ids
                .iter()
                .zip(&current.slots)
                .filter(|(id, _)| !gone.contains(id))
                .map(|(_, slot)| *slot)
                .collect();
            let next = self.make(document, kept, current.primary_slot());
            let replaced = self.replace(next);
            mask.merge(replaced);
        }
        mask
    }

    pub(crate) fn reset(&mut self) {
        self.selection = Arc::clone(&self.empty);
        self.anchor = None;
        self.hovered = None;
    }

    pub(crate) fn keep(&self) -> SessionKeep {
        SessionKeep {
            selection: Arc::clone(&self.selection),
            anchor: self.anchor.clone(),
        }
    }

    pub(crate) fn restore(&mut self, kept: SessionKeep, document: &Document) -> Changes {
        let next = self.of_ids(
            document,
            kept.selection.ids.iter().cloned(),
            kept.selection.primary(),
        );
        let mask = self.replace(next);
        self.anchor = kept.anchor.filter(|a| document.contains(a));
        mask
    }
}
