use std::sync::Arc;
use std::time::Duration;

use mappd_model::doc;
use mappd_model::engine::{Keep, Prepared};

use crate::document::{Built, Content, Document};
use crate::session::SessionKeep;

#[derive(Debug)]
pub(crate) struct Ready {
    pub(crate) content: Content,
    pub(crate) built: Built,
}

#[derive(Debug)]
enum Phase {
    Pending(Box<doc::Document>),
    Done(Box<Ready>),
    Cancelled,
}

#[derive(Debug)]
pub struct Prepare {
    keep: Keep,
    base_revision: u64,
    base_generation: u64,
    pub(crate) kept: Option<SessionKeep>,
    phase: Phase,
}

impl Prepare {
    pub(crate) fn load(
        document: doc::Document,
        base: &Document,
        keep: Keep,
        kept: Option<SessionKeep>,
    ) -> Prepare {
        Prepare {
            keep,
            base_revision: base.revision(),
            base_generation: base.generation(),
            kept,
            phase: Phase::Pending(Box::new(document)),
        }
    }

    pub(crate) fn take(self) -> Option<Ready> {
        match self.phase {
            Phase::Done(ready) => Some(*ready),
            Phase::Pending(_) | Phase::Cancelled => None,
        }
    }
}

fn run(document: doc::Document) -> Ready {
    let mut content = Content {
        name: document.name,
        canvas: document.canvas,
        grid: document.grid,
        elements: document.elements.into_iter().map(Arc::new).collect(),
    };
    let built = Built::of(std::mem::take(&mut content.elements), &content.grid);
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
            Phase::Pending(document) => Phase::Done(Box::new(run(*document))),
            phase => phase,
        };
        self.done()
    }

    fn cancel(&mut self) {
        self.phase = Phase::Cancelled;
    }
}
