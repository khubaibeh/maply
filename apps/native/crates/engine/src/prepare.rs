use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;

use mappd_model::doc::{self, Element, ElementId};
use mappd_model::engine::{Keep, Prepared};

use crate::document::{Built, Content, Document, RemotePatch};
use crate::session::SessionKeep;

#[derive(Debug)]
enum Work {
    Load(doc::Document),
    Patch {
        base: Vec<Arc<Element>>,
        content: Content,
        patch: RemotePatch,
    },
}

#[derive(Debug)]
pub(crate) struct Ready {
    pub(crate) content: Content,
    pub(crate) built: Built,
}

#[derive(Debug)]
enum Phase {
    Pending(Box<Work>),
    Done(Box<Ready>),
    Cancelled,
}

#[derive(Debug)]
pub struct Prepare {
    patch: bool,
    keep: Keep,
    base_revision: u64,
    base_generation: u64,
    pub(crate) kept: Option<SessionKeep>,
    phase: Phase,
}

impl Prepare {
    fn new(work: Work, base: &Document, keep: Keep, kept: Option<SessionKeep>) -> Prepare {
        Prepare {
            patch: matches!(work, Work::Patch { .. }),
            keep,
            base_revision: base.revision(),
            base_generation: base.generation(),
            kept,
            phase: Phase::Pending(Box::new(work)),
        }
    }

    pub(crate) fn load(
        document: doc::Document,
        base: &Document,
        keep: Keep,
        kept: Option<SessionKeep>,
    ) -> Prepare {
        Prepare::new(Work::Load(document), base, keep, kept)
    }

    pub(crate) fn patch(
        mut patch: RemotePatch,
        base: &Document,
        keep: Keep,
        kept: Option<SessionKeep>,
    ) -> Prepare {
        let content = Content {
            name: patch.name.take().unwrap_or_else(|| base.name().to_owned()),
            canvas: patch.canvas.take().unwrap_or_else(|| base.canvas().clone()),
            grid: patch.grid.take().unwrap_or_else(|| base.grid().clone()),
            elements: Vec::new(),
        };
        let work = Work::Patch {
            base: base.arrival().into_iter().cloned().collect(),
            content,
            patch,
        };
        Prepare::new(work, base, keep, kept)
    }

    pub(crate) fn is_stale_patch(&self, document: &Document) -> bool {
        self.patch
            && (self.base_revision != document.revision()
                || self.base_generation != document.generation())
    }

    pub(crate) fn take(self) -> Option<Ready> {
        match self.phase {
            Phase::Done(ready) => Some(*ready),
            Phase::Pending(_) | Phase::Cancelled => None,
        }
    }
}

fn run(work: Work) -> Ready {
    let mut content = match work {
        Work::Load(document) => Content {
            name: document.name,
            canvas: document.canvas,
            grid: document.grid,
            elements: document.elements.into_iter().map(Arc::new).collect(),
        },
        Work::Patch {
            base,
            mut content,
            patch,
        } => {
            let removed: HashSet<ElementId> = patch.removed.into_iter().collect();
            let mut replaced: HashMap<ElementId, Arc<Element>> = patch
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
    let built = Built::of(std::mem::take(&mut content.elements));
    Ready { content, built }
}

impl Prepared for Prepare {
    fn base_generation(&self) -> u64 {
        self.base_generation
    }

    fn base_revision(&self) -> u64 {
        self.base_revision
    }

    fn keep(&self) -> Keep {
        self.keep
    }

    fn done(&self) -> bool {
        matches!(self.phase, Phase::Done(_))
    }

    fn step(&mut self, _budget: Duration) -> bool {
        self.phase = match std::mem::replace(&mut self.phase, Phase::Cancelled) {
            Phase::Pending(work) => Phase::Done(Box::new(run(*work))),
            phase => phase,
        };
        self.done()
    }

    fn cancel(&mut self) {
        self.phase = Phase::Cancelled;
    }
}
