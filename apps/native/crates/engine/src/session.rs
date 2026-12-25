use std::collections::HashSet;
use std::sync::Arc;

use mappd_model::doc::ElementId;

use crate::change::{ChangeSet, Direction, ElementChange};
use crate::document::Document;
use crate::topics::Topics;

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

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SelectIntent {
    Set(Vec<ElementId>),
    Add(Vec<ElementId>),
    Toggle(ElementId),
    All,
    None,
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

    pub(crate) fn make(&mut self, ids: impl IntoIterator<Item = ElementId>, primary: Option<&ElementId>) -> Arc<Selection> {
        let mut membership = HashSet::new();
        let ids: Vec<ElementId> = ids.into_iter().filter(|id| membership.insert(id.clone())).collect();
        let Some(last) = ids.last() else {
            return Arc::clone(&self.empty);
        };
        let primary = primary.filter(|p| membership.contains(*p)).unwrap_or(last).clone();
        let revision = self.next_revision;
        self.next_revision += 1;
        Arc::new(Selection {
            revision,
            ids,
            membership,
            primary: Some(primary),
        })
    }

    pub(crate) fn resolve(&mut self, intent: SelectIntent, document: &Document) -> Arc<Selection> {
        let live = |ids: Vec<ElementId>| ids.into_iter().filter(|id| document.contains(id));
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
                    .filter(|e| !e.shape.base().locked && e.shape.base().visible)
                    .map(|e| e.id.clone())
                    .collect();
                self.make(ids, None)
            }
        }
    }

    pub(crate) fn replace(&mut self, selection: Arc<Selection>) -> Topics {
        if Arc::ptr_eq(&selection, &self.selection) || (selection.is_empty() && self.selection.is_empty()) {
            return Topics::NONE;
        }
        if let Some(primary) = &selection.primary {
            self.anchor = Some(primary.clone());
        }
        self.selection = selection;
        Topics::SELECTION | Topics::SUMMARY | Topics::ROWS
    }

    pub(crate) fn hover(&mut self, id: Option<ElementId>) -> Topics {
        if self.hovered == id {
            return Topics::NONE;
        }
        self.hovered = id;
        Topics::HOVER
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

    pub(crate) fn reconcile(&mut self, change_set: &ChangeSet, direction: Direction) -> Topics {
        let forward = direction == Direction::Forward;
        if forward && !self.selection.is_empty() && self.clears_selection(change_set) {
            let mut mask = Topics::NONE;
            if self.hovered.as_ref().is_some_and(|h| self.selection.contains(h)) {
                self.hovered = None;
                mask |= Topics::HOVER;
            }
            if self.anchor.as_ref().is_some_and(|a| self.selection.contains(a)) {
                self.anchor = None;
            }
            return mask | self.replace(Arc::clone(&self.empty));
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
            return Topics::NONE;
        }
        let mut mask = Topics::NONE;
        if self.hovered.as_ref().is_some_and(|h| gone.contains(h)) {
            self.hovered = None;
            mask |= Topics::HOVER;
        }
        if self.anchor.as_ref().is_some_and(|a| gone.contains(a)) {
            self.anchor = None;
        }
        if gone.iter().any(|id| self.selection.contains(id)) {
            let current = Arc::clone(&self.selection);
            let kept = current.ids.iter().filter(|id| !gone.contains(id)).cloned();
            let next = self.make(kept, current.primary());
            mask |= self.replace(next);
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

    pub(crate) fn restore(&mut self, kept: SessionKeep, document: &Document) -> Topics {
        let ids = kept.selection.ids.iter().filter(|id| document.contains(id)).cloned();
        let next = self.make(ids, kept.selection.primary());
        let mask = self.replace(next);
        self.anchor = kept.anchor.filter(|a| document.contains(a));
        mask
    }
}
