use std::cell::RefCell;
use std::collections::HashSet;
use std::num::NonZeroUsize;
use std::rc::Rc;
use std::sync::Arc;

use mappd_raster::{
    Apply, AssetId, Image, ItemId, Job, Output, Region, Renderer, TileSpec, Variant,
};
use mappd_stage::port::{Backend, Mode, Port};

#[derive(Clone, Debug, PartialEq)]
pub enum Sent {
    Reset {
        generation: u64,
        revision: u64,
    },
    Apply(Apply),
    Lift(Variant),
    Asset(AssetId),
    Tiles {
        variant: Variant,
        specs: Vec<TileSpec>,
        before: usize,
    },
    Layer(Variant),
    Overview,
}

#[derive(Debug, Default)]
pub struct Log {
    pub sent: Vec<Sent>,
    pub made: Vec<Mode>,
    pub fail_next: bool,
}

pub type Shared = Rc<RefCell<Log>>;

struct Recorder {
    log: Shared,
    inner: Option<Renderer>,
}

impl Recorder {
    fn note(&self, sent: Sent) {
        self.log.borrow_mut().sent.push(sent);
    }
}

impl Backend for Recorder {
    fn reset(&mut self, generation: u64, revision: u64) {
        self.note(Sent::Reset {
            generation,
            revision,
        });
        if let Some(r) = &mut self.inner {
            r.reset(generation, revision);
        }
    }

    fn apply(&mut self, apply: Apply) {
        self.note(Sent::Apply(apply.clone()));
        if let Some(r) = &mut self.inner {
            r.apply(apply);
        }
    }

    fn lift(&mut self, variant: Variant, ids: Arc<HashSet<ItemId>>) {
        self.note(Sent::Lift(variant));
        if let Some(r) = &mut self.inner {
            r.lift(variant, ids);
        }
    }

    fn put_asset(&mut self, id: AssetId, image: Image) {
        self.note(Sent::Asset(id.clone()));
        if let Some(r) = &mut self.inner {
            r.put_asset(id, image);
        }
    }

    fn tiles(&mut self, job: Job, variant: Variant, specs: Vec<TileSpec>) {
        self.note(Sent::Tiles {
            variant,
            specs: specs.clone(),
            before: self.in_flight(),
        });
        if let Some(r) = &mut self.inner {
            r.tiles(job, variant, specs);
        }
    }

    fn layer(&mut self, job: Job, variant: Variant, region: Region) {
        self.note(Sent::Layer(variant));
        if let Some(r) = &mut self.inner {
            r.layer(job, variant, region);
        }
    }

    fn overview(&mut self, job: Job, px: u32) {
        self.note(Sent::Overview);
        if let Some(r) = &mut self.inner {
            r.overview(job, px);
        }
    }

    fn deliver(&mut self) -> Vec<Output> {
        if std::mem::take(&mut self.log.borrow_mut().fail_next) {
            return vec![Output::Failed];
        }
        self.inner
            .as_mut()
            .map(Renderer::deliver)
            .unwrap_or_default()
    }

    fn in_flight(&self) -> usize {
        self.inner.as_ref().map_or(0, Renderer::in_flight)
    }
}

pub fn port(render: bool) -> (Port, Shared) {
    let log = Shared::default();
    let shared = log.clone();
    let port = Port::new(Box::new(move |mode| {
        shared.borrow_mut().made.push(mode);
        let workers = match mode {
            Mode::Pool => NonZeroUsize::new(2).unwrap_or(NonZeroUsize::MIN),
            Mode::Single => NonZeroUsize::MIN,
        };
        Box::new(Recorder {
            log: shared.clone(),
            inner: render.then(|| Renderer::spawn(workers)),
        })
    }));
    (port, log)
}
