use std::collections::{HashMap, HashSet, VecDeque};
use std::num::NonZeroUsize;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;

use crossbeam_channel::{Receiver, RecvTimeoutError, Sender, TryRecvError, unbounded};

use crate::assets::{Assets, Image};
use crate::cache::Variant;
use crate::draw::{Filter, Split};
use crate::item::{AssetId, Item, ItemId};
use crate::scene::{Index, Scene};
use crate::text::{Fonts, Typesetter};
use crate::tile::{
    Bitmap, Layers, Overview, Region, TILE_BYTES, TileSpec, render_overview, render_region,
    render_tile,
};

pub const FRAME_BYTES: usize = 4 * TILE_BYTES;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Job(pub u64);

#[derive(Clone, Debug, PartialEq)]
pub struct Translate {
    pub ids: Vec<ItemId>,
    pub dx: f64,
    pub dy: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Chunk {
    More,
    Last,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Apply {
    pub generation: u64,
    pub revision: u64,
    pub chunk: Chunk,
    pub put: Vec<Item>,
    pub remove: Vec<ItemId>,
    pub translate: Option<Translate>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stamp {
    pub job: Job,
    pub generation: u64,
    pub revision: u64,
}

#[derive(Debug)]
pub enum Output {
    Tile {
        stamp: Stamp,
        variant: Variant,
        spec: TileSpec,
        bitmap: Bitmap,
    },
    Layer {
        stamp: Stamp,
        variant: Variant,
        region: Region,
        bitmap: Bitmap,
    },
    Overview {
        stamp: Stamp,
        overview: Option<Overview>,
    },
    Resync {
        generation: u64,
    },
    Failed,
}

impl Output {
    fn bytes(&self) -> usize {
        match self {
            Output::Tile { bitmap, .. } | Output::Layer { bitmap, .. } => bitmap.byte_len(),
            Output::Overview { overview, .. } => {
                overview.as_ref().map_or(0, |o| o.bitmap.byte_len())
            }
            Output::Resync { .. } | Output::Failed => 0,
        }
    }

    fn job(&self) -> Option<Job> {
        match self {
            Output::Tile { stamp, .. }
            | Output::Layer { stamp, .. }
            | Output::Overview { stamp, .. } => Some(stamp.job),
            Output::Resync { .. } | Output::Failed => None,
        }
    }
}

enum Command {
    Reset {
        generation: u64,
        revision: u64,
    },
    Apply(Apply),
    Lift {
        variant: Variant,
        ids: Arc<HashSet<ItemId>>,
    },
    Split {
        variant: Variant,
        split: Split,
    },
    Tiles {
        job: Job,
        variant: Variant,
        specs: Vec<TileSpec>,
    },
    Layer {
        job: Job,
        variant: Variant,
        region: Region,
    },
    Overview {
        job: Job,
        px: u32,
    },
    Asset {
        id: AssetId,
        image: Image,
    },
}

enum Task {
    Tile { variant: Variant, spec: TileSpec },
    Layer { variant: Variant, region: Region },
    Overview { px: u32 },
}

struct Work {
    index: Arc<Index>,
    assets: Arc<Assets>,
    filter: Filter,
    stamp: Stamp,
    task: Task,
}

pub struct Renderer {
    commands: Option<Sender<Command>>,
    results: Receiver<Output>,
    queue: VecDeque<Output>,
    core: Option<JoinHandle<()>>,
    jobs: HashMap<Job, usize>,
    failed: bool,
}

impl Renderer {
    pub fn spawn(workers: NonZeroUsize) -> Self {
        let (commands, inbox) = unbounded();
        let (results, outbox) = unbounded();
        let core = std::thread::Builder::new()
            .name("mappd-raster-core".into())
            .spawn(move || Core::new(results).run(inbox, workers))
            .expect("spawn raster core thread");
        Self {
            commands: Some(commands),
            results: outbox,
            queue: VecDeque::new(),
            core: Some(core),
            jobs: HashMap::new(),
            failed: false,
        }
    }

    fn send(&self, command: Command) {
        if let Some(commands) = &self.commands {
            let _ = commands.send(command);
        }
    }

    pub fn in_flight(&self) -> usize {
        self.jobs.len()
    }

    pub fn reset(&mut self, generation: u64, revision: u64) {
        self.send(Command::Reset {
            generation,
            revision,
        });
    }

    pub fn apply(&mut self, apply: Apply) {
        self.send(Command::Apply(apply));
    }

    pub fn lift(&mut self, variant: Variant, ids: Arc<HashSet<ItemId>>) {
        self.send(Command::Lift { variant, ids });
    }

    pub fn split(&mut self, variant: Variant, split: Split) {
        self.send(Command::Split { variant, split });
    }

    pub fn put_asset(&mut self, id: AssetId, image: Image) {
        self.send(Command::Asset { id, image });
    }

    pub fn tiles(&mut self, job: Job, variant: Variant, specs: Vec<TileSpec>) {
        if !specs.is_empty() {
            *self.jobs.entry(job).or_default() += specs.len();
        }
        self.send(Command::Tiles {
            job,
            variant,
            specs,
        });
    }

    pub fn layer(&mut self, job: Job, variant: Variant, region: Region) {
        *self.jobs.entry(job).or_default() += 1;
        self.send(Command::Layer {
            job,
            variant,
            region,
        });
    }

    pub fn overview(&mut self, job: Job, px: u32) {
        *self.jobs.entry(job).or_default() += 1;
        self.send(Command::Overview { job, px });
    }

    fn take(&mut self, output: Output) -> Output {
        if let Some(job) = output.job()
            && let Some(left) = self.jobs.get_mut(&job)
        {
            *left -= 1;
            if *left == 0 {
                self.jobs.remove(&job);
            }
        }
        output
    }

    pub fn deliver(&mut self) -> Vec<Output> {
        loop {
            match self.results.try_recv() {
                Ok(output) => {
                    let output = self.take(output);
                    self.queue.push_back(output);
                }
                Err(TryRecvError::Empty) => break,
                Err(TryRecvError::Disconnected) => {
                    if !self.failed {
                        self.failed = true;
                        self.jobs.clear();
                        self.queue.push_back(Output::Failed);
                    }
                    break;
                }
            }
        }
        let mut out = Vec::new();
        let mut bytes = 0;
        while let Some(next) = self.queue.front() {
            let size = next.bytes();
            if !out.is_empty() && bytes + size > FRAME_BYTES {
                break;
            }
            bytes += size;
            out.extend(self.queue.pop_front());
        }
        out
    }

    pub fn recv_timeout(&mut self, timeout: Duration) -> Option<Output> {
        if let Some(output) = self.queue.pop_front() {
            return Some(output);
        }
        match self.results.recv_timeout(timeout) {
            Ok(output) => Some(self.take(output)),
            Err(RecvTimeoutError::Timeout | RecvTimeoutError::Disconnected) => None,
        }
    }
}

impl Drop for Renderer {
    fn drop(&mut self) {
        self.commands = None;
        if let Some(core) = self.core.take() {
            let _ = core.join();
        }
    }
}

struct Core {
    scene: Scene,
    generation: u64,
    revision: u64,
    assets: Arc<Assets>,
    lift: (Variant, Arc<HashSet<ItemId>>),
    split: Option<(Variant, Split)>,
    results: Sender<Output>,
}

impl Core {
    fn new(results: Sender<Output>) -> Self {
        Self {
            scene: Scene::new(),
            generation: 0,
            revision: 0,
            assets: Arc::new(Assets::new()),
            lift: (Variant::BASE, Arc::new(HashSet::new())),
            split: None,
            results,
        }
    }

    fn run(mut self, inbox: Receiver<Command>, workers: NonZeroUsize) {
        let fonts = Arc::new(Fonts::load_system());
        let (work, jobs) = unbounded::<Work>();
        let pool: Vec<JoinHandle<()>> = (0..workers.get())
            .map(|i| {
                let jobs = jobs.clone();
                let results = self.results.clone();
                let fonts = fonts.clone();
                std::thread::Builder::new()
                    .name(format!("mappd-raster-{i}"))
                    .spawn(move || worker(&fonts, &jobs, &results))
                    .expect("spawn raster worker thread")
            })
            .collect();
        drop(jobs);
        for command in inbox {
            self.handle(command, &work);
        }
        drop(work);
        for handle in pool {
            let _ = handle.join();
        }
    }

    fn filter_for(&self, variant: Variant, side: Side) -> Filter {
        if variant == Variant::BASE {
            return Filter::All;
        }
        if let Some((at, split)) = &self.split
            && *at == variant
        {
            return if side == Side::Inside {
                Filter::Above(split.clone())
            } else {
                Filter::Below(split.clone())
            };
        }
        let (lift_variant, ids) = &self.lift;
        match (
            side == Side::Inside,
            *lift_variant == variant && !ids.is_empty(),
        ) {
            (true, true) => Filter::Only(ids.clone()),
            (false, true) => Filter::Except(ids.clone()),
            (true, false) => Filter::Nothing,
            (false, false) => Filter::All,
        }
    }

    fn handle(&mut self, command: Command, work: &Sender<Work>) {
        match command {
            Command::Reset {
                generation,
                revision,
            } => {
                self.scene.clear();
                self.generation = generation;
                self.revision = revision;
                self.assets = Arc::new(Assets::new());
            }
            Command::Apply(apply) => {
                if apply.generation != self.generation {
                    let _ = self.results.send(Output::Resync {
                        generation: self.generation,
                    });
                    return;
                }
                for id in &apply.remove {
                    self.scene.remove(id);
                }
                for item in apply.put {
                    self.scene.put(item);
                }
                if let Some(t) = apply.translate {
                    self.scene.translate(&t.ids, t.dx, t.dy);
                }
                if apply.chunk == Chunk::Last {
                    self.revision = apply.revision;
                }
            }
            Command::Lift { variant, ids } => self.lift = (variant, ids),
            Command::Split { variant, split } => self.split = Some((variant, split)),
            Command::Asset { id, image } => Arc::make_mut(&mut self.assets).put(id, image),
            Command::Tiles {
                job,
                variant,
                specs,
            } => {
                let filter = self.filter_for(variant, Side::Outside);
                for spec in specs {
                    self.dispatch(work, job, filter.clone(), Task::Tile { variant, spec });
                }
            }
            Command::Layer {
                job,
                variant,
                region,
            } => {
                let filter = self.filter_for(variant, Side::Inside);
                self.dispatch(work, job, filter, Task::Layer { variant, region });
            }
            Command::Overview { job, px } => {
                self.dispatch(work, job, Filter::All, Task::Overview { px })
            }
        }
    }

    fn dispatch(&mut self, work: &Sender<Work>, job: Job, filter: Filter, task: Task) {
        let _ = work.send(Work {
            index: self.scene.snapshot(),
            assets: self.assets.clone(),
            filter,
            stamp: Stamp {
                job,
                generation: self.generation,
                revision: self.revision,
            },
            task,
        });
    }
}

fn worker(fonts: &Fonts, jobs: &Receiver<Work>, results: &Sender<Output>) {
    let mut text = Typesetter::new(fonts);
    for work in jobs {
        let source = Layers {
            index: &work.index,
            assets: &work.assets,
            filter: &work.filter,
        };
        let stamp = work.stamp;
        let task = work.task;
        let output = catch_unwind(AssertUnwindSafe(|| match task {
            Task::Tile { variant, spec } => Output::Tile {
                stamp,
                variant,
                spec,
                bitmap: render_tile(&source, spec, &mut text),
            },
            Task::Layer { variant, region } => Output::Layer {
                stamp,
                variant,
                region,
                bitmap: render_region(&source, region, &mut text),
            },
            Task::Overview { px } => Output::Overview {
                stamp,
                overview: render_overview(&source, px, &mut text),
            },
        }))
        .unwrap_or(Output::Failed);
        if results.send(output).is_err() {
            return;
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Side {
    Inside,
    Outside,
}
