use std::collections::HashSet;
use std::num::NonZeroUsize;
use std::sync::Arc;

use mappd_raster::{
    Apply, AssetId, Image, ItemId, Job, Output, Region, Renderer, TileSpec, Variant,
};

pub trait Backend {
    fn reset(&mut self, generation: u64, revision: u64);
    fn apply(&mut self, apply: Apply);
    fn lift(&mut self, variant: Variant, ids: Arc<HashSet<ItemId>>);
    fn put_asset(&mut self, id: AssetId, image: Image);
    fn tiles(&mut self, job: Job, variant: Variant, specs: Vec<TileSpec>);
    fn layer(&mut self, job: Job, variant: Variant, region: Region);
    fn overview(&mut self, job: Job, px: u32);
    fn deliver(&mut self) -> Vec<Output>;
    fn in_flight(&self) -> usize;
}

impl Backend for Renderer {
    fn reset(&mut self, generation: u64, revision: u64) {
        Renderer::reset(self, generation, revision);
    }

    fn apply(&mut self, apply: Apply) {
        Renderer::apply(self, apply);
    }

    fn lift(&mut self, variant: Variant, ids: Arc<HashSet<ItemId>>) {
        Renderer::lift(self, variant, ids);
    }

    fn put_asset(&mut self, id: AssetId, image: Image) {
        Renderer::put_asset(self, id, image);
    }

    fn tiles(&mut self, job: Job, variant: Variant, specs: Vec<TileSpec>) {
        Renderer::tiles(self, job, variant, specs);
    }

    fn layer(&mut self, job: Job, variant: Variant, region: Region) {
        Renderer::layer(self, job, variant, region);
    }

    fn overview(&mut self, job: Job, px: u32) {
        Renderer::overview(self, job, px);
    }

    fn deliver(&mut self) -> Vec<Output> {
        Renderer::deliver(self)
    }

    fn in_flight(&self) -> usize {
        Renderer::in_flight(self)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Pool,
    Single,
}

#[derive(Debug)]
pub enum Received {
    Output(Output),
    Resync,
    Failed,
}

pub type MakeBackend = Box<dyn FnMut(Mode) -> Box<dyn Backend>>;

pub struct Port {
    backend: Box<dyn Backend>,
    make: MakeBackend,
    mode: Mode,
    broken: bool,
}

pub fn pool_size() -> NonZeroUsize {
    std::thread::available_parallelism()
        .map(|n| n.get().saturating_sub(1))
        .ok()
        .and_then(NonZeroUsize::new)
        .unwrap_or(NonZeroUsize::MIN)
}

impl Port {
    pub fn new(mut make: MakeBackend) -> Port {
        Port {
            backend: make(Mode::Pool),
            make,
            mode: Mode::Pool,
            broken: false,
        }
    }

    pub fn renderer() -> Port {
        Port::new(Box::new(|mode| {
            let workers = match mode {
                Mode::Pool => pool_size(),
                Mode::Single => NonZeroUsize::MIN,
            };
            Box::new(Renderer::spawn(workers))
        }))
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    pub fn is_broken(&self) -> bool {
        self.broken
    }

    pub fn in_flight(&self) -> usize {
        if self.broken {
            0
        } else {
            self.backend.in_flight()
        }
    }

    pub fn reset(&mut self, generation: u64, revision: u64) {
        if !self.broken {
            self.backend.reset(generation, revision);
        }
    }

    pub fn apply(&mut self, apply: Apply) {
        if !self.broken {
            self.backend.apply(apply);
        }
    }

    pub fn lift(&mut self, variant: Variant, ids: Arc<HashSet<ItemId>>) {
        if !self.broken {
            self.backend.lift(variant, ids);
        }
    }

    pub fn put_asset(&mut self, id: AssetId, image: Image) {
        if !self.broken {
            self.backend.put_asset(id, image);
        }
    }

    pub fn tiles(&mut self, job: Job, variant: Variant, specs: Vec<TileSpec>) {
        if !self.broken {
            self.backend.tiles(job, variant, specs);
        }
    }

    pub fn layer(&mut self, job: Job, variant: Variant, region: Region) {
        if !self.broken {
            self.backend.layer(job, variant, region);
        }
    }

    pub fn overview(&mut self, job: Job, px: u32) {
        if !self.broken {
            self.backend.overview(job, px);
        }
    }

    pub fn receive(&mut self) -> Vec<Received> {
        if self.broken {
            return Vec::new();
        }
        let mut out = Vec::new();
        for output in self.backend.deliver() {
            match output {
                Output::Failed if self.mode == Mode::Pool => {
                    self.backend = (self.make)(Mode::Single);
                    self.mode = Mode::Single;
                    out.push(Received::Resync);
                    return out;
                }
                Output::Failed => {
                    self.broken = true;
                    out.push(Received::Failed);
                    return out;
                }
                Output::Resync { .. } => out.push(Received::Resync),
                output => out.push(Received::Output(output)),
            }
        }
        out
    }
}
