use std::collections::HashSet;
use std::sync::Arc;

use mappd_model::doc::{Element, ElementId, Paint, Shape};
use mappd_model::engine::{Changes, RowFilter, SameBy, SelectIntent, Slice};

use crate::change::{ChangeSet, Direction, ElementChange};
use crate::document::Document;
use crate::projections::RowList;

fn fill_of(shape: &Shape) -> Option<&Paint> {
    match shape {
        Shape::Rect(s) => Some(&s.fill),
        Shape::Circle(s) => Some(&s.fill),
        Shape::Path(s) => Some(&s.fill),
        Shape::Text(s) => Some(&s.fill),
        Shape::Image(_) => None,
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Selection {
    revision: u64,
    ids: Vec<ElementId>,
    membership: HashSet<ElementId>,
    primary: Option<ElementId>,
}

impl Selection {
    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn ids(&self) -> &[ElementId] {
        &self.ids
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn contains(&self, id: &ElementId) -> bool {
        self.membership.contains(id)
    }

    pub fn primary(&self) -> Option<&ElementId> {
        self.primary.as_ref()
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
        ids: impl IntoIterator<Item = ElementId>,
        primary: Option<&ElementId>,
    ) -> Arc<Selection> {
        let mut membership = HashSet::new();
        let ids: Vec<ElementId> = ids
            .into_iter()
            .filter(|id| membership.insert(id.clone()))
            .collect();
        let Some(last) = ids.last() else {
            return Arc::clone(&self.empty);
        };
        let primary = primary
            .filter(|p| membership.contains(*p))
            .unwrap_or(last)
            .clone();
        let revision = self.next_revision;
        self.next_revision += 1;
        Arc::new(Selection {
            revision,
            ids,
            membership,
            primary: Some(primary),
        })
    }

    pub(crate) fn resolve<'a>(
        &mut self,
        intent: SelectIntent,
        document: &'a Document,
        order: impl Fn(&RowFilter) -> RowList<'a>,
    ) -> Arc<Selection> {
        let live = |ids: Vec<ElementId>| ids.into_iter().filter(|id| document.contains(id));
        let open = |e: &Element| !e.shape.base().locked && e.shape.base().visible;
        match intent {
            SelectIntent::None => Arc::clone(&self.empty),
            SelectIntent::Set(ids) => self.make(live(ids), None),
            SelectIntent::Add(ids) => {
                let current = self.selection.ids.clone();
                self.make(current.into_iter().chain(live(ids)), None)
            }
            SelectIntent::Toggle(id) => {
                if !document.contains(&id) {
                    return Arc::clone(&self.selection);
                }
                let current = Arc::clone(&self.selection);
                if current.contains(&id) {
                    let kept = current.ids.iter().filter(|other| **other != id).cloned();
                    self.make(kept, current.primary())
                } else {
                    let added = current.ids.iter().cloned().chain([id.clone()]);
                    self.make(added, Some(&id))
                }
            }
            SelectIntent::All => {
                let ids: Vec<ElementId> = document
                    .arrival()
                    .into_iter()
                    .filter(|e| open(e))
                    .map(|e| e.id.clone())
                    .collect();
                self.make(ids, None)
            }
            SelectIntent::Listed(filter) => {
                let list = order(&filter);
                let ids: Vec<ElementId> = list
                    .iter()
                    .filter(|id| document.get(id).is_some_and(|e| open(e)))
                    .cloned()
                    .collect();
                self.make(ids, None)
            }
            SelectIntent::Same(by) => {
                let Some(primary) = self
                    .selection
                    .primary()
                    .and_then(|id| document.get(id))
                    .cloned()
                else {
                    return Arc::clone(&self.selection);
                };
                let ids: Vec<ElementId> = document
                    .arrival()
                    .into_iter()
                    .filter(|e| open(e))
                    .filter(|e| match by {
                        SameBy::Kind => e.shape.kind() == primary.shape.kind(),
                        SameBy::Fill => fill_of(&e.shape)
                            .is_some_and(|fill| Some(fill) == fill_of(&primary.shape)),
                    })
                    .map(|e| e.id.clone())
                    .collect();
                self.make(ids, Some(&primary.id))
            }
            SelectIntent::Range { to, filter } => {
                let list = order(&filter);
                let Some(end) = list.index_of(&to) else {
                    return Arc::clone(&self.selection);
                };
                let Some(start) = self.anchor.as_ref().and_then(|a| list.index_of(a)) else {
                    return self.make([to], None);
                };
                let ids: Vec<ElementId> = (start.min(end)..=start.max(end))
                    .filter_map(|i| list.id_at(i).cloned())
                    .collect();
                self.make(ids, Some(&to))
            }
            SelectIntent::Rect { .. } | SelectIntent::Key(_) => Arc::clone(&self.selection),
        }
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
        if let Some(primary) = &selection.primary {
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

    pub(crate) fn reconcile(&mut self, change_set: &ChangeSet, direction: Direction) -> Changes {
        let forward = direction == Direction::Forward;
        if forward && !self.selection.is_empty() && self.clears_selection(change_set) {
            let mut mask = Changes::NONE;
            if self
                .hovered
                .as_ref()
                .is_some_and(|h| self.selection.contains(h))
            {
                self.hovered = None;
                mask.insert(Slice::Hover);
            }
            if self
                .anchor
                .as_ref()
                .is_some_and(|a| self.selection.contains(a))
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
        if gone.iter().any(|id| self.selection.contains(id)) {
            let current = Arc::clone(&self.selection);
            let kept = current.ids.iter().filter(|id| !gone.contains(id)).cloned();
            let next = self.make(kept, current.primary());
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
        let ids = kept
            .selection
            .ids
            .iter()
            .filter(|id| document.contains(id))
            .cloned();
        let next = self.make(ids, kept.selection.primary());
        let mask = self.replace(next);
        self.anchor = kept.anchor.filter(|a| document.contains(a));
        mask
    }
}
