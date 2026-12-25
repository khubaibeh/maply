use std::sync::Arc;

use mappd_model::doc::{Element, ElementId};

use crate::document::{Content, Document, RemotePatch, compare_order};
use crate::session::SessionKeep;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Keep {
    Session,
    Fresh,
}

#[derive(Clone, Debug)]
pub enum Source {
    Load(Content),
    Patch(RemotePatch),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Kind {
    Load,
    Patch,
}

#[derive(Debug)]
enum Work {
    Load(Content),
    Patch {
        base: Vec<Arc<Element>>,
        content: Content,
        patch: RemotePatch,
    },
}

#[derive(Debug)]
pub struct Prepare {
    kind: Kind,
    base_revision: u64,
    base_generation: u64,
    kept: Option<SessionKeep>,
    work: Work,
}

#[derive(Debug)]
pub struct Prepared {
    kind: Kind,
    base_revision: u64,
    base_generation: u64,
    pub(crate) kept: Option<SessionKeep>,
    pub(crate) content: Content,
    pub(crate) sorted: Vec<ElementId>,
}

impl Prepare {
    pub(crate) fn new(source: Source, base: &Document, kept: Option<SessionKeep>) -> Prepare {
        let (kind, work) = match source {
            Source::Load(content) => (Kind::Load, Work::Load(content)),
            Source::Patch(mut patch) => {
                let content = Content {
                    name: patch.name.take().unwrap_or_else(|| base.name().to_owned()),
                    canvas: patch.canvas.take().unwrap_or_else(|| base.canvas().clone()),
                    grid: patch.grid.take().unwrap_or_else(|| base.grid().clone()),
                    elements: Vec::new(),
                };
                let base = base.arrival().into_iter().cloned().collect();
                (
                    Kind::Patch,
                    Work::Patch {
                        base,
                        content,
                        patch,
                    },
                )
            }
        };
        Prepare {
            kind,
            base_revision: base.revision(),
            base_generation: base.generation(),
            kept,
            work,
        }
    }

    pub fn run(self) -> Prepared {
        let content = match self.work {
            Work::Load(content) => content,
            Work::Patch {
                base,
                mut content,
                patch,
            } => {
                let removed: std::collections::HashSet<ElementId> =
                    patch.removed.into_iter().collect();
                let mut replaced: std::collections::HashMap<ElementId, Arc<Element>> = patch
                    .elements
                    .iter()
                    .map(|e| (e.id.clone(), Arc::clone(e)))
                    .collect();
                content.elements = base
                    .into_iter()
                    .filter(|e| !removed.contains(&e.id))
                    .map(|e| replaced.remove(&e.id).unwrap_or(e))
                    .collect();
                content.elements.extend(
                    patch
                        .elements
                        .into_iter()
                        .filter(|e| replaced.contains_key(&e.id)),
                );
                content
            }
        };
        let mut order: Vec<&Arc<Element>> = content.elements.iter().collect();
        if !order.is_sorted_by(|a, b| compare_order(a, b).is_le()) {
            order.sort_by(|a, b| compare_order(a, b));
        }
        let sorted = order.into_iter().map(|e| e.id.clone()).collect();
        Prepared {
            kind: self.kind,
            base_revision: self.base_revision,
            base_generation: self.base_generation,
            kept: self.kept,
            content,
            sorted,
        }
    }
}

impl Prepared {
    pub(crate) fn is_stale_patch(&self, document: &Document) -> bool {
        self.kind == Kind::Patch
            && (self.base_revision != document.revision()
                || self.base_generation != document.generation())
    }
}
