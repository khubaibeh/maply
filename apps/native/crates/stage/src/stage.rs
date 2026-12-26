use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant};

use kurbo::{Affine, Rect};
use mappd_model::doc::{Canvas, Element, ElementId, Paint};
use mappd_model::engine::{Changes, Engine, Slice};
use mappd_raster::{
    AssetFeed, AssetId, Assets, Backdrop, Bounds, CellBox, Coverage, Filter, Fonts, IN_FLIGHT,
    Image, Item, ItemId, Job, LayerExtent, Layers, OVERVIEW_PX, Offset, Output, PER_JOB, PaintOp,
    PaintPlan, Placement, Region, Scale, Scene, Settled, Shape, TileCache, TileKey, Typesetter,
    Variant, VisibleRange, layer_covers, layer_window, missing_tiles, plan_paint, render_region,
};
use rune::Pixels;

use crate::camera::{
    Direction, FIT_MAX_ZOOM, FIT_PAD, FIT_SELECTION_MAX_ZOOM, FIT_SELECTION_PAD, View, clamp_view,
    fit_rect, next_zoom, same_view, union_rect, zoom_at,
};
use crate::compose::{
    ComposeInput, Composition, CoverFrom, Hold, Plan, TransformPreview, choose_composition,
    layer_offset,
};
use crate::images::{AssetSource, IMAGE_KEEP, Loader, images_fit, notice};
use crate::look::{Look, Patterns};
use crate::mapping::{color, item_of, path_records};
use crate::mirror::{Mirror, Synced};
use crate::port::{Port, Received};
use crate::saver::{CameraSaver, CameraStore, read_camera};

type LayerAsk = (Variant, u64, (u64, i64, i64, i64, i64));

pub const OVERVIEW_EVERY: Duration = Duration::from_millis(500);
pub const PUMP_BUDGET: Duration = Duration::from_millis(4);
pub const LIVE_CAP_ELEMENTS: usize = 400;
pub const LIVE_CAP_RECORDS: usize = 40_000;
pub const DRAWING_STOPPED: &str = "Drawing stopped. Reload the page to draw again.";
pub const NEXT: Variant = Variant(u64::MAX);
pub const DPR_MIN: f64 = 1.0;
pub const DPR_MAX: f64 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resize {
    Window,
    Layout,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Viewport {
    pub width: f64,
    pub height: f64,
    pub dpr: f64,
}

impl Default for Viewport {
    fn default() -> Self {
        Viewport {
            width: 1.0,
            height: 1.0,
            dpr: 1.0,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Gesture {
    pub transform: TransformPreview,
    pub shown: Option<Vec<Element>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Shown {
    Tiles,
    Lifted,
    Live,
    Moved,
    Layer,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PxRect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl PxRect {
    fn of(cell: CellBox) -> PxRect {
        PxRect {
            x0: cell.x0 as f64,
            y0: cell.y0 as f64,
            x1: cell.x1 as f64,
            y1: cell.y1 as f64,
        }
    }

    pub fn width(&self) -> f64 {
        self.x1 - self.x0
    }

    pub fn height(&self) -> f64 {
        self.y1 - self.y0
    }
}

#[derive(Clone, Debug)]
pub struct Picture {
    pub at: PxRect,
    pub clip: Option<PxRect>,
    pub pixels: Pixels,
}

#[derive(Clone, Debug)]
pub enum PaperFill {
    Color(Paint),
    Checker,
}

#[derive(Clone, Debug)]
pub struct Frame {
    pub viewport: Viewport,
    pub paper: PxRect,
    pub fill: PaperFill,
    pub pictures: Vec<Picture>,
    pub shown: Shown,
    pub exact: bool,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Polled {
    pub changed: bool,
    pub wake: Option<Duration>,
}

struct Shot {
    revision: u64,
    x: f64,
    y: f64,
    scale: f64,
    width: u32,
    height: u32,
    pixels: Pixels,
}

struct Layer {
    variant: Variant,
    shot: Shot,
}

#[derive(Default)]
struct Lift {
    plan: Plan,
    variant: Variant,
    ids: Option<Arc<HashSet<ItemId>>>,
}

struct Selected {
    revision: u64,
    ids: Vec<ElementId>,
    set: Arc<HashSet<ItemId>>,
}

#[derive(Clone)]
struct LiveSet {
    selection: u64,
    revision: u64,
    elements: Option<Arc<Vec<Element>>>,
}

#[derive(Clone)]
struct CoverHeld {
    variant: Variant,
    elements: Arc<Vec<Element>>,
}

pub struct Stage {
    port: Port,
    mirror: Mirror,
    tiles: TileCache<Pixels>,
    requested: HashMap<TileKey, u64>,
    job: u64,
    overview: Option<Shot>,
    overview_job: Option<Job>,
    overview_asked: Option<Duration>,
    overview_empty: Option<u64>,
    fronts: HashMap<Variant, u64>,
    lift: Lift,
    layer: Option<Layer>,
    layer_job: Option<Job>,
    layer_asked: Option<LayerAsk>,
    hold: Option<Hold>,
    feed: AssetFeed,
    loader: Option<Loader>,
    assets: Assets,
    failed_assets: HashSet<AssetId>,
    viewport: Viewport,
    sized: bool,
    window: Option<(f64, f64)>,
    look: Look,
    patterns: Patterns,
    saver: CameraSaver,
    project: Option<String>,
    selected: Selected,
    live_cache: Option<LiveSet>,
    cover: Option<CoverHeld>,
    gesture: Option<Gesture>,
    edited: Option<ElementId>,
    canvas_preview: Option<Canvas>,
    hand: bool,
    text_editing: bool,
    space: bool,
    grab: Option<(f64, f64)>,
    notices: Vec<String>,
    frame: Frame,
    now: Duration,
    text: RefCell<Option<Typesetter>>,
}

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(Fonts::load_system)
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}

fn gaps(coverage: &Coverage) -> usize {
    match coverage {
        Coverage::Full => 0,
        Coverage::Partial { gaps } => *gaps,
    }
}

fn subtract(cell: CellBox, holes: &[CellBox]) -> Vec<CellBox> {
    let mut pieces = vec![cell];
    for hole in holes {
        let mut next = Vec::new();
        for p in pieces {
            let x0 = p.x0.max(hole.x0);
            let y0 = p.y0.max(hole.y0);
            let x1 = p.x1.min(hole.x1);
            let y1 = p.y1.min(hole.y1);
            if x1 <= x0 || y1 <= y0 {
                next.push(p);
                continue;
            }
            let mut push = |b: CellBox| {
                if b.x1 > b.x0 && b.y1 > b.y0 {
                    next.push(b);
                }
            };
            push(CellBox { y1: y0, ..p });
            push(CellBox { y0: y1, ..p });
            push(CellBox {
                x1: x0,
                y0,
                y1,
                ..p
            });
            push(CellBox {
                x0: x1,
                y0,
                y1,
                ..p
            });
        }
        pieces = next;
    }
    pieces
}

fn pixels_of(width: u32, height: u32, rgba: Vec<u8>) -> Pixels {
    Pixels::from_rgba(width, height, rgba)
}

fn bounds_of(rect: Rect) -> Bounds {
    Bounds::new(rect.x0, rect.y0, rect.x1, rect.y1)
}

fn empty_frame() -> Frame {
    Frame {
        viewport: Viewport::default(),
        paper: PxRect {
            x0: 0.0,
            y0: 0.0,
            x1: 0.0,
            y1: 0.0,
        },
        fill: PaperFill::Color(Paint::None),
        pictures: Vec::new(),
        shown: Shown::Tiles,
        exact: false,
    }
}

impl Stage {
    pub fn new(port: Port, assets: Option<Box<dyn AssetSource>>, look: Look) -> Stage {
        Stage {
            port,
            mirror: Mirror::new(),
            tiles: TileCache::new(),
            requested: HashMap::new(),
            job: 1,
            overview: None,
            overview_job: None,
            overview_asked: None,
            overview_empty: None,
            fronts: HashMap::new(),
            lift: Lift::default(),
            layer: None,
            layer_job: None,
            layer_asked: None,
            hold: None,
            feed: AssetFeed::new(),
            loader: assets.map(Loader::spawn),
            assets: Assets::new(),
            failed_assets: HashSet::new(),
            viewport: Viewport::default(),
            sized: false,
            window: None,
            look,
            patterns: Patterns::new(look, 1.0),
            saver: CameraSaver::new(),
            project: None,
            selected: Selected {
                revision: 0,
                ids: Vec::new(),
                set: Arc::new(HashSet::new()),
            },
            live_cache: None,
            cover: None,
            gesture: None,
            edited: None,
            canvas_preview: None,
            hand: false,
            text_editing: false,
            space: false,
            grab: None,
            notices: Vec::new(),
            frame: empty_frame(),
            now: Duration::ZERO,
            text: RefCell::new(None),
        }
    }

    pub fn frame(&self) -> &Frame {
        &self.frame
    }

    pub fn patterns(&self) -> &Patterns {
        &self.patterns
    }

    pub fn look(&self) -> Look {
        self.look
    }

    pub fn viewport(&self) -> Viewport {
        self.viewport
    }

    pub fn mirror(&self) -> &Mirror {
        &self.mirror
    }

    pub fn port(&self) -> &Port {
        &self.port
    }

    pub fn tile_count(&self) -> usize {
        self.tiles.len()
    }

    pub fn is_settled(&self) -> bool {
        self.mirror.is_idle()
            && self.frame.exact
            && self.loader.as_ref().is_none_or(|l| l.waiting() == 0)
            && (self.port.is_broken() || self.port.in_flight() == 0)
    }

    pub fn take_notices(&mut self) -> Vec<String> {
        std::mem::take(&mut self.notices)
    }

    pub fn set_viewport(&mut self, width: f64, height: f64, dpr: f64) {
        let next = Viewport {
            width: width.max(1.0),
            height: height.max(1.0),
            dpr: dpr.clamp(DPR_MIN, DPR_MAX),
        };
        self.sized = true;
        if next != self.viewport {
            self.viewport = next;
            self.patterns = Patterns::new(self.look, next.dpr);
        }
    }

    pub fn layout(
        &mut self,
        engine: &mut dyn Engine,
        width: f64,
        height: f64,
        dpr: f64,
        window: (f64, f64),
    ) {
        let next = Viewport {
            width: width.max(1.0),
            height: height.max(1.0),
            dpr: dpr.clamp(DPR_MIN, DPR_MAX),
        };
        if self.sized && next == self.viewport {
            self.window.get_or_insert(window);
            return;
        }
        let cause = if self.window.is_some_and(|w| w != window) {
            Resize::Window
        } else {
            Resize::Layout
        };
        self.window = Some(window);
        self.resize(engine, width, height, dpr, cause);
    }

    pub fn resize(
        &mut self,
        engine: &mut dyn Engine,
        width: f64,
        height: f64,
        dpr: f64,
        cause: Resize,
    ) {
        let old = self.viewport;
        let sized = self.sized;
        self.set_viewport(width, height, dpr);
        let next = self.viewport;
        if !sized
            || cause != Resize::Window
            || (old.width == next.width && old.height == next.height)
        {
            return;
        }
        let view = self.view(engine);
        let fitted = fit_rect(
            self.world_box(engine),
            old.width,
            old.height,
            FIT_PAD,
            FIT_MAX_ZOOM,
        );
        if same_view(view, fitted) {
            self.fit(engine);
        } else {
            self.move_view(
                engine,
                View {
                    x: view.x + (old.width - next.width) / 2.0 / view.zoom,
                    y: view.y + (old.height - next.height) / 2.0 / view.zoom,
                    zoom: view.zoom,
                },
            );
        }
    }

    pub fn set_look(&mut self, look: Look) {
        if look != self.look {
            self.look = look;
            self.patterns = Patterns::new(look, self.viewport.dpr);
        }
    }

    pub fn set_project(&mut self, store: &mut dyn CameraStore, project: Option<String>) {
        if self.project != project {
            self.saver.flush(store);
            self.project = project;
        }
    }

    pub fn set_selection(&mut self, revision: u64, ids: impl IntoIterator<Item = ElementId>) {
        let ids: Vec<ElementId> = ids.into_iter().collect();
        let set = ids.iter().map(|id| ItemId::new(&id.0)).collect();
        self.selected = Selected {
            revision,
            ids,
            set: Arc::new(set),
        };
    }

    pub fn set_gesture(&mut self, gesture: Option<Gesture>) {
        self.gesture = gesture;
    }

    pub fn set_edited(&mut self, edited: Option<ElementId>) {
        self.edited = edited;
    }

    pub fn set_canvas_preview(&mut self, canvas: Option<Canvas>) {
        self.canvas_preview = canvas;
    }

    pub fn set_hand(&mut self, hand: bool) {
        self.hand = hand;
    }

    pub fn set_text_editing(&mut self, editing: bool) {
        self.text_editing = editing;
        if editing {
            self.space = false;
        }
    }

    pub fn hold_move(&mut self, dx: f64, dy: f64) {
        if self.lift.plan == Plan::None {
            return;
        }
        self.hold = Some(Hold {
            dx,
            dy,
            plan: self.lift.plan,
            variant: self.lift.variant,
            revision: self.mirror.revision(),
            live: false,
        });
    }

    pub fn hold_live(&mut self, engine: &dyn Engine) {
        if self.lift.plan == Plan::None || self.lift.variant == Variant::BASE {
            self.hold = self.hold.filter(|h| !h.live);
            return;
        }
        let ready = self
            .live_set(engine)
            .is_some_and(|live| self.live_ready(&live));
        self.hold = if ready {
            Some(Hold {
                dx: 0.0,
                dy: 0.0,
                plan: self.lift.plan,
                variant: self.lift.variant,
                revision: self.mirror.revision(),
                live: true,
            })
        } else {
            self.hold.filter(|h| !h.live)
        };
    }

    pub fn hand(&self) -> bool {
        self.hand
    }

    pub fn space(&self) -> bool {
        self.space
    }

    pub fn set_space(&mut self, down: bool) {
        self.space = down && !self.text_editing;
    }

    pub fn is_panning(&self) -> bool {
        self.grab.is_some()
    }

    pub fn wants_pan(&self, middle: bool) -> bool {
        middle || self.space || self.hand
    }

    pub fn grab(&mut self, x: f64, y: f64) {
        self.grab = Some((x, y));
    }

    pub fn drag_to(&mut self, engine: &mut dyn Engine, x: f64, y: f64) -> bool {
        let Some((lx, ly)) = self.grab else {
            return false;
        };
        self.grab = Some((x, y));
        self.pan_by(engine, x - lx, y - ly);
        true
    }

    pub fn release(&mut self) -> bool {
        self.grab.take().is_some()
    }

    pub fn view(&self, engine: &dyn Engine) -> View {
        View::of(engine.camera())
    }

    fn frame_now(&self, engine: &dyn Engine) -> Canvas {
        self.canvas_preview
            .clone()
            .unwrap_or_else(|| engine.doc().canvas)
    }

    pub fn world_box(&self, engine: &dyn Engine) -> Rect {
        union_rect(self.frame_now(engine).frame.rect(), self.mirror.content())
    }

    pub fn move_view(&mut self, engine: &mut dyn Engine, view: View) {
        let world = self.world_box(engine);
        let clamped = clamp_view(view, self.viewport.width, self.viewport.height, world);
        engine.move_camera(clamped.camera());
    }

    pub fn pan_by(&mut self, engine: &mut dyn Engine, dx: f64, dy: f64) {
        let view = self.view(engine).panned(dx, dy);
        self.move_view(engine, view);
    }

    pub fn zoom_around(&mut self, engine: &mut dyn Engine, next: f64, sx: f64, sy: f64) {
        let view = zoom_at(self.view(engine), next, sx, sy);
        self.move_view(engine, view);
    }

    pub fn zoom_by(&mut self, engine: &mut dyn Engine, factor: f64, sx: f64, sy: f64) {
        let zoom = self.view(engine).zoom * factor;
        self.zoom_around(engine, zoom, sx, sy);
    }

    pub fn zoom_step(&mut self, engine: &mut dyn Engine, direction: Direction) {
        let next = next_zoom(self.view(engine).zoom, direction);
        let (sx, sy) = (self.viewport.width / 2.0, self.viewport.height / 2.0);
        self.zoom_around(engine, next, sx, sy);
    }

    pub fn zoom_to(&mut self, engine: &mut dyn Engine, zoom: f64) {
        let (sx, sy) = (self.viewport.width / 2.0, self.viewport.height / 2.0);
        self.zoom_around(engine, zoom, sx, sy);
    }

    pub fn fit(&mut self, engine: &mut dyn Engine) {
        let world = self.world_box(engine);
        let view = fit_rect(
            world,
            self.viewport.width,
            self.viewport.height,
            FIT_PAD,
            FIT_MAX_ZOOM,
        );
        engine.move_camera(view.camera());
    }

    pub fn fit_selection(&mut self, engine: &mut dyn Engine) {
        let Some(bounds) = engine.selection().bounds else {
            return;
        };
        let view = fit_rect(
            bounds,
            self.viewport.width,
            self.viewport.height,
            FIT_SELECTION_PAD,
            FIT_SELECTION_MAX_ZOOM,
        );
        engine.move_camera(view.camera());
    }

    pub fn restore_camera(&mut self, engine: &mut dyn Engine, store: &dyn CameraStore) -> bool {
        let Some(view) = self.project.as_deref().and_then(|p| read_camera(store, p)) else {
            return false;
        };
        engine.move_camera(view.camera());
        true
    }

    fn next_job(&mut self) -> Job {
        let job = Job(self.job);
        self.job += 1;
        job
    }

    fn camera(&self, engine: &dyn Engine) -> mappd_raster::Camera {
        let view = self.view(engine);
        mappd_raster::Camera {
            x: view.x,
            y: view.y,
            zoom: view.zoom,
        }
    }

    fn range(&self, engine: &dyn Engine) -> VisibleRange {
        VisibleRange::of(
            self.camera(engine),
            self.viewport.width,
            self.viewport.height,
            self.viewport.dpr,
        )
    }

    pub fn poll(
        &mut self,
        engine: &mut dyn Engine,
        changes: Changes,
        now: Duration,
        store: &mut dyn CameraStore,
    ) -> Polled {
        self.now = now;
        let mut changed = false;
        if changes.contains(Slice::Doc) || self.mirror.generation().is_none() {
            changed |= self.sync(engine);
        }
        if changes.touches(&[Slice::Doc, Slice::Selection, Slice::Points]) {
            self.plan_layers(engine);
        }
        if changes.contains(Slice::Camera)
            && let Some(project) = self.project.clone()
        {
            self.saver.note(store, &project, self.view(engine), now);
        }
        changed |= self.receive(engine);
        changed |= self.take_assets();
        self.tiles
            .process(self.lift.ids.as_deref(), self.lift.variant);
        let started = Instant::now();
        changed |= self
            .mirror
            .pump(&mut self.port, &mut || started.elapsed() < PUMP_BUDGET);
        if self.mirror.is_idle() {
            self.request_assets();
            self.plan_layers(engine);
            self.request_layer(engine);
            self.request_tiles(engine);
        }
        self.frame = self.compose(engine);
        let saver = self.saver.tick(store, now);
        let busy = !self.mirror.is_idle()
            || self.port.in_flight() > 0
            || self.loader.as_ref().is_some_and(|l| l.waiting() > 0)
            || self.hold.is_some();
        let wake = if busy { Some(Duration::ZERO) } else { saver };
        Polled { changed, wake }
    }

    fn sync(&mut self, engine: &dyn Engine) -> bool {
        match self.mirror.sync(engine) {
            Synced::Same => false,
            Synced::Change(change) => {
                if let mappd_raster::Change::Load { .. } = change {
                    self.reset_lift();
                    self.feed.forget();
                    self.assets.clear();
                    self.failed_assets.clear();
                    self.overview = None;
                    self.overview_job = None;
                    self.overview_empty = None;
                    self.requested.clear();
                    self.fronts.clear();
                } else {
                    self.live_cache = None;
                }
                self.tiles.invalidate(change);
                true
            }
        }
    }

    fn reset_lift(&mut self) {
        self.lift = Lift::default();
        self.layer = None;
        self.hold = None;
        self.layer_asked = None;
        self.cover = None;
        self.live_cache = None;
    }

    fn plan_layers(&mut self, engine: &dyn Engine) {
        let revision = self.selected.revision;
        if Variant(revision) == self.lift.variant && self.lift.plan != Plan::None {
            return;
        }
        if let Some(hold) = self.hold {
            if !hold.live {
                return;
            }
            self.hold = None;
        }
        let previous = self.lift.variant;
        let total = engine.doc().total;
        let points = engine.points().active;
        let size = self.selected.ids.len();
        self.lift = if size == 0 || points {
            Lift::default()
        } else if size >= total {
            Lift {
                plan: Plan::All,
                variant: Variant(revision),
                ids: None,
            }
        } else {
            Lift {
                plan: Plan::Lift,
                variant: Variant(revision),
                ids: Some(self.selected.set.clone()),
            }
        };
        if let Some(ids) = &self.lift.ids {
            self.port.lift(self.lift.variant, ids.clone());
        }
        if previous != Variant::BASE && previous != self.lift.variant {
            self.tiles.drop_variant(previous);
        }
        if self
            .layer
            .as_ref()
            .is_some_and(|l| l.variant != self.lift.variant)
        {
            self.layer = None;
        }
    }

    fn accepts(&self, variant: Variant) -> bool {
        variant == Variant::BASE
            || (variant == self.lift.variant && self.lift.plan == Plan::Lift)
            || (variant == NEXT && self.hold.is_some_and(|h| h.plan == Plan::All && !h.live))
    }

    fn receive(&mut self, engine: &dyn Engine) -> bool {
        let received = self.port.receive();
        let changed = !received.is_empty();
        let generation = self.mirror.generation().unwrap_or(0);
        for message in received {
            match message {
                Received::Output(Output::Tile {
                    stamp,
                    variant,
                    spec,
                    bitmap,
                }) => {
                    let key = TileKey { variant, spec };
                    if self
                        .requested
                        .get(&key)
                        .is_some_and(|&r| r <= stamp.revision)
                    {
                        self.requested.remove(&key);
                    }
                    if self.accepts(variant) {
                        let pixels = pixels_of(bitmap.width(), bitmap.height(), bitmap.into_rgba());
                        self.tiles
                            .put(key, stamp.generation, stamp.revision, pixels);
                    }
                }
                Received::Output(Output::Layer {
                    stamp,
                    variant,
                    region,
                    bitmap,
                }) => {
                    if self.layer_job == Some(stamp.job) {
                        self.layer_job = None;
                    }
                    if variant != self.lift.variant || stamp.generation != generation {
                        continue;
                    }
                    let (width, height) = (bitmap.width(), bitmap.height());
                    self.layer = Some(Layer {
                        variant,
                        shot: Shot {
                            revision: stamp.revision,
                            x: region.x,
                            y: region.y,
                            scale: region.scale,
                            width,
                            height,
                            pixels: pixels_of(width, height, bitmap.into_rgba()),
                        },
                    });
                }
                Received::Output(Output::Overview { stamp, overview }) => {
                    if self.overview_job == Some(stamp.job) {
                        self.overview_job = None;
                    }
                    if stamp.generation != generation {
                        continue;
                    }
                    self.overview = overview.map(|o| {
                        let (width, height) = (o.bitmap.width(), o.bitmap.height());
                        Shot {
                            revision: stamp.revision,
                            x: o.x,
                            y: o.y,
                            scale: o.scale,
                            width,
                            height,
                            pixels: pixels_of(width, height, o.bitmap.into_rgba()),
                        }
                    });
                    if self.overview.is_none() {
                        self.overview_empty = Some(stamp.revision);
                    }
                }
                Received::Output(Output::Resync { .. }) | Received::Resync => {
                    self.mirror.snapshot();
                    self.requested.clear();
                    self.overview_job = None;
                    self.layer_job = None;
                    self.layer_asked = None;
                    self.feed.forget();
                    if let Some(ids) = &self.lift.ids {
                        self.port.lift(self.lift.variant, ids.clone());
                    }
                }
                Received::Output(Output::Failed) | Received::Failed => {
                    self.notices.push(DRAWING_STOPPED.to_owned());
                }
            }
        }
        let _ = engine;
        changed
    }

    fn take_assets(&mut self) -> bool {
        let Some(loader) = self.loader.as_mut() else {
            return false;
        };
        let loaded = loader.take();
        let changed = !loaded.is_empty();
        for (load, outcome) in loaded {
            let image = outcome.as_ref().ok().cloned();
            let id = load.id.clone();
            match self.feed.settle(load, outcome.map(|_| ()), self.now) {
                Settled::Deliver(id) => {
                    if let Some(image) = image {
                        self.deliver_asset(id, image);
                    }
                }
                Settled::Report(id, problem) => {
                    self.failed_assets.insert(id);
                    self.notices.push(notice(problem).to_owned());
                }
                Settled::Quiet => {
                    if image.is_none() {
                        self.failed_assets.insert(id);
                    }
                }
            }
        }
        changed
    }

    fn deliver_asset(&mut self, id: AssetId, image: Image) {
        self.failed_assets.remove(&id);
        self.port.put_asset(id.clone(), image.clone());
        self.assets.put(id, image);
        self.tiles.stale_all();
        self.requested.clear();
        self.live_cache = None;
    }

    fn request_assets(&mut self) {
        let Some(loader) = self.loader.as_mut() else {
            return;
        };
        for load in self.feed.sync(self.mirror.assets(), self.now) {
            loader.request(load);
        }
    }

    fn tile_variants(&self) -> Vec<Variant> {
        let lift: Vec<Variant> = (self.lift.plan == Plan::Lift
            && self.lift.variant != Variant::BASE)
            .then_some(self.lift.variant)
            .into_iter()
            .collect();
        match (self.hold, &self.gesture) {
            (Some(h), _) if h.plan == Plan::All && !h.live => vec![NEXT],
            (Some(_), _) | (None, None) => [vec![Variant::BASE], lift].concat(),
            (None, Some(_)) => [lift, vec![Variant::BASE]].concat(),
        }
    }

    fn request_tiles(&mut self, engine: &dyn Engine) {
        let cap = IN_FLIGHT;
        if self.port.is_broken() || self.port.in_flight() >= cap {
            return;
        }
        let revision = self.mirror.revision();
        let range = self.range(engine);
        let mut keep = HashSet::new();
        for variant in self.tile_variants() {
            keep.extend(range.tiles().map(|spec| TileKey { variant, spec }));
            let mut wanted = missing_tiles(&self.tiles, &range, variant, revision, &self.requested);
            while !wanted.is_empty() && self.port.in_flight() < cap {
                let batch: Vec<_> = wanted.drain(..PER_JOB.min(wanted.len())).collect();
                for &spec in &batch {
                    self.requested.insert(TileKey { variant, spec }, revision);
                }
                let job = self.next_job();
                self.port.tiles(job, variant, batch);
            }
            if !wanted.is_empty() {
                self.tiles.trim(&keep);
                return;
            }
        }
        self.tiles.trim(&keep);
        let due = self
            .overview_asked
            .is_none_or(|at| self.now.saturating_sub(at) > OVERVIEW_EVERY);
        let stale = match &self.overview {
            None => self.overview_empty != Some(revision),
            Some(o) => o.revision != revision,
        };
        if self.port.in_flight() < cap && self.overview_job.is_none() && stale && due {
            self.overview_asked = Some(self.now);
            let job = self.next_job();
            self.overview_job = Some(job);
            self.port.overview(job, OVERVIEW_PX);
        }
    }

    fn drag_offset(&self) -> Option<Offset> {
        self.gesture.as_ref().and_then(|g| {
            let t = g.transform;
            (t.moves && !t.copy).then(|| {
                let [.., e, f] = t.matrix.as_coeffs();
                Offset { dx: e, dy: f }
            })
        })
    }

    fn offset_of(affine: Option<Affine>) -> Option<Offset> {
        affine.map(|a| {
            let [.., e, f] = a.as_coeffs();
            Offset { dx: e, dy: f }
        })
    }

    fn request_layer(&mut self, engine: &dyn Engine) {
        if self.lift.plan != Plan::Lift {
            return;
        }
        let Some(selected) = engine.selection().bounds else {
            return;
        };
        let camera = self.camera(engine);
        let scale = Scale::for_zoom(camera.zoom, self.viewport.dpr).value();
        let Some(area) = layer_window(
            bounds_of(selected),
            camera,
            self.viewport.width,
            self.viewport.height,
            scale,
            self.drag_offset(),
        ) else {
            return;
        };
        let revision = self.mirror.revision();
        let offset = Self::offset_of(layer_offset(
            self.gesture.as_ref().map(|g| g.transform),
            self.hold,
        ));
        if let Some(layer) = &self.layer
            && layer.variant == self.lift.variant
            && layer.shot.revision == revision
            && layer_covers(
                LayerExtent {
                    x: layer.shot.x,
                    y: layer.shot.y,
                    scale: layer.shot.scale,
                    width: layer.shot.width,
                    height: layer.shot.height,
                },
                area,
                camera,
                self.viewport.width,
                self.viewport.height,
                offset,
            )
        {
            return;
        }
        let key = (self.lift.variant, revision, area.key());
        if self.layer_asked == Some(key) {
            return;
        }
        self.layer_asked = Some(key);
        let job = self.next_job();
        self.layer_job = Some(job);
        self.port.layer(job, self.lift.variant, area.region());
    }

    fn live_set(&mut self, engine: &dyn Engine) -> Option<Arc<Vec<Element>>> {
        let size = self.selected.ids.len();
        if size == 0 || size > LIVE_CAP_ELEMENTS {
            return None;
        }
        let revision = self.mirror.revision();
        if let Some(cache) = &self.live_cache
            && cache.selection == self.selected.revision
            && cache.revision == revision
        {
            return cache.elements.clone();
        }
        let mut out = Vec::new();
        let mut records = 0;
        let mut over = false;
        for id in &self.selected.ids {
            let Some(element) = engine.element(id) else {
                continue;
            };
            records += path_records(&element);
            if records > LIVE_CAP_RECORDS {
                over = true;
                break;
            }
            out.push(element);
        }
        out.sort_by(|a, b| a.order_key.cmp(&b.order_key).then_with(|| a.id.cmp(&b.id)));
        let fits = images_fit(out.iter().filter_map(image_asset), IMAGE_KEEP);
        let elements = (!over && fits).then(|| Arc::new(out));
        self.live_cache = Some(LiveSet {
            selection: self.selected.revision,
            revision,
            elements: elements.clone(),
        });
        elements
    }

    fn live_ready(&self, elements: &[Element]) -> bool {
        elements.iter().filter_map(image_asset).all(|id| {
            let id = AssetId::new(id);
            self.assets.get(&id).is_some()
                || self.failed_assets.contains(&id)
                || self.loader.is_none()
        })
    }

    fn shown_items(&self, elements: &[Element], matrix: Option<Affine>) -> Vec<Item> {
        let shown = self.gesture.as_ref().and_then(|g| g.shown.as_ref());
        match (matrix, shown) {
            (Some(_), Some(shown)) => shown.iter().filter_map(item_of).collect(),
            (Some(m), None) => {
                let [a, b, c, d, e, f] = m.as_coeffs();
                let moves = a == 1.0 && b == 0.0 && c == 0.0 && d == 1.0;
                elements
                    .iter()
                    .filter_map(item_of)
                    .map(|item| if moves { item.translated(e, f) } else { item })
                    .collect()
            }
            (None, _) => elements.iter().filter_map(item_of).collect(),
        }
    }

    fn draw_items(&self, engine: &dyn Engine, items: Vec<Item>) -> Option<Picture> {
        if items.is_empty() {
            return None;
        }
        let view = self.view(engine);
        let k = view.zoom * self.viewport.dpr;
        let (rx, ry) = (js_round(view.x * k), js_round(view.y * k));
        let painted = items
            .iter()
            .map(Item::paint_bounds)
            .reduce(|a, b| a.union(&b))?;
        let w_px = (self.viewport.width * self.viewport.dpr).ceil();
        let h_px = (self.viewport.height * self.viewport.dpr).ceil();
        let x0 = ((painted.x0 * k - rx).floor() - 2.0).max(0.0);
        let y0 = ((painted.y0 * k - ry).floor() - 2.0).max(0.0);
        let x1 = ((painted.x1 * k - rx).ceil() + 2.0).min(w_px);
        let y1 = ((painted.y1 * k - ry).ceil() + 2.0).min(h_px);
        if x1 <= x0 || y1 <= y0 {
            return None;
        }
        let mut scene = Scene::new();
        for item in items {
            scene.put(item);
        }
        let index = scene.snapshot();
        let region = Region {
            x: (x0 + rx) / k,
            y: (y0 + ry) / k,
            scale: k,
            width: (x1 - x0) as u32,
            height: (y1 - y0) as u32,
        };
        let mut slot = self.text.borrow_mut();
        let text = slot.get_or_insert_with(|| Typesetter::new(fonts()));
        let bitmap = render_region(
            &Layers {
                index: &index,
                assets: &self.assets,
                filter: &Filter::All,
            },
            region,
            text,
        );
        let (width, height) = (bitmap.width(), bitmap.height());
        Some(Picture {
            at: PxRect {
                x0,
                y0,
                x1: x0 + f64::from(width),
                y1: y0 + f64::from(height),
            },
            clip: None,
            pixels: pixels_of(width, height, bitmap.into_rgba()),
        })
    }

    fn placement(&self, engine: &dyn Engine, ox: i64, oy: i64) -> Placement {
        let camera = self.camera(engine);
        Placement {
            camera,
            k: camera.zoom * self.viewport.dpr,
            ox,
            oy,
        }
    }

    fn backdrop(&self) -> Option<Backdrop> {
        self.overview.as_ref().map(|o| Backdrop {
            revision: o.revision,
            x: o.x,
            y: o.y,
            scale: o.scale,
        })
    }

    fn plan_for(
        &self,
        engine: &dyn Engine,
        range: &VisibleRange,
        variant: Variant,
        revision: u64,
        ox: i64,
        oy: i64,
    ) -> PaintPlan<'_, Pixels> {
        plan_paint(
            &self.tiles,
            self.backdrop(),
            range,
            variant,
            revision,
            self.placement(engine, ox, oy),
        )
    }

    fn pictures_of(
        &self,
        engine: &dyn Engine,
        plan: &PaintPlan<'_, Pixels>,
        ox: i64,
        oy: i64,
        out: &mut Vec<Picture>,
    ) {
        let place = self.placement(engine, ox, oy);
        for op in &plan.ops {
            match op {
                PaintOp::Tile(p) => out.push(Picture {
                    at: PxRect::of(p.at),
                    clip: None,
                    pixels: p.entry.bitmap().clone(),
                }),
                PaintOp::Patch { cell, tiles } => {
                    for t in tiles {
                        out.push(Picture {
                            at: PxRect::of(t.at),
                            clip: Some(PxRect::of(*cell)),
                            pixels: t.entry.bitmap().clone(),
                        });
                    }
                }
                PaintOp::Backdrop { cells, holes } => {
                    let Some(o) = &self.overview else {
                        continue;
                    };
                    let s = place.k / o.scale;
                    let x0 = js_round((o.x - place.camera.x) * place.k) + ox as f64;
                    let y0 = js_round((o.y - place.camera.y) * place.k) + oy as f64;
                    let at = PxRect {
                        x0,
                        y0,
                        x1: x0 + f64::from(o.width) * s,
                        y1: y0 + f64::from(o.height) * s,
                    };
                    for cell in cells {
                        for piece in subtract(*cell, holes) {
                            out.push(Picture {
                                at,
                                clip: Some(PxRect::of(piece)),
                                pixels: o.pixels.clone(),
                            });
                        }
                    }
                }
            }
        }
    }

    fn draw_set(
        &mut self,
        engine: &dyn Engine,
        range: &VisibleRange,
        variant: Variant,
        ox: i64,
        oy: i64,
        out: &mut Vec<Picture>,
    ) -> (u64, bool) {
        let revision = self.mirror.revision();
        let now = gaps(
            &self
                .plan_for(engine, range, variant, revision, ox, oy)
                .coverage,
        );
        let front = self.fronts.get(&variant).copied();
        let mut chosen = revision;
        if now > 0
            && let Some(front) = front
            && front != revision
            && gaps(
                &self
                    .plan_for(engine, range, variant, front, ox, oy)
                    .coverage,
            ) == 0
        {
            chosen = front;
        }
        if now == 0 {
            if front != Some(revision) {
                self.tiles.drop_previous_of(variant);
            }
            self.fronts.insert(variant, revision);
        }
        let plan = self.plan_for(engine, range, variant, chosen, ox, oy);
        let full = plan.coverage == Coverage::Full;
        self.pictures_of(engine, &plan, ox, oy, out);
        (chosen, full)
    }

    fn set_ready(&self, engine: &dyn Engine, range: &VisibleRange, variant: Variant) -> bool {
        gaps(
            &self
                .plan_for(engine, range, variant, self.mirror.revision(), 0, 0)
                .coverage,
        ) == 0
    }

    fn tiles_exact(&self, range: &VisibleRange, variant: Variant) -> bool {
        let revision = self.mirror.revision();
        range.tiles().all(|spec| {
            self.tiles
                .get(&TileKey { variant, spec })
                .is_some_and(|e| e.revision() == revision && !e.is_dirty())
        })
    }

    fn draw_layer(&self, engine: &dyn Engine, offset: Affine, out: &mut Vec<Picture>) {
        let Some(layer) = &self.layer else {
            return;
        };
        let view = self.view(engine);
        let k = view.zoom * self.viewport.dpr;
        let [.., e, f] = offset.as_coeffs();
        let s = k / layer.shot.scale;
        let x0 = js_round((layer.shot.x - view.x) * k) + js_round(e * k);
        let y0 = js_round((layer.shot.y - view.y) * k) + js_round(f * k);
        out.push(Picture {
            at: PxRect {
                x0,
                y0,
                x1: x0 + f64::from(layer.shot.width) * s,
                y1: y0 + f64::from(layer.shot.height) * s,
            },
            clip: None,
            pixels: layer.shot.pixels.clone(),
        });
    }

    fn cover_items(
        &self,
        engine: &dyn Engine,
        from: &[Element],
        frame: Rect,
        paper: Paint,
    ) -> Option<Vec<Item>> {
        let view = self.view(engine);
        let k = view.zoom * self.viewport.dpr;
        let pad = 3.0 / k;
        let skip: HashSet<&ElementId> = from.iter().map(|e| &e.id).collect();
        let mut found: HashMap<ElementId, Element> = HashMap::new();
        let mut records = 0;
        let mut boxes = Vec::new();
        for element in from {
            let Some(item) = item_of(element) else {
                continue;
            };
            let b = item.paint_bounds();
            let rect = Rect::new(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad);
            boxes.push(rect);
            for id in engine.query_rect(rect, LIVE_CAP_ELEMENTS + from.len() + 1) {
                if skip.contains(&id) || found.contains_key(&id) {
                    continue;
                }
                let Some(element) = engine.element(&id) else {
                    continue;
                };
                if !element.shape.base().visible {
                    continue;
                }
                records += path_records(&element);
                found.insert(id, element);
            }
            if found.len() > LIVE_CAP_ELEMENTS || records > LIVE_CAP_RECORDS {
                return None;
            }
        }
        let mut under: Vec<Element> = found.into_values().collect();
        under.sort_by(|a, b| a.order_key.cmp(&b.order_key).then_with(|| a.id.cmp(&b.id)));
        if !images_fit(
            from.iter().chain(under.iter()).filter_map(image_asset),
            IMAGE_KEEP,
        ) {
            return None;
        }
        let fill = color(paper).or_else(|| color(Paint::rgb(self.look.background.rgb)));
        let mut items: Vec<Item> = boxes
            .into_iter()
            .filter_map(|r| {
                let clipped = r.intersect(frame);
                (clipped.width() > 0.0 && clipped.height() > 0.0).then_some(clipped)
            })
            .enumerate()
            .map(|(i, r)| Item {
                id: ItemId::new(&format!("cover-{i}")),
                order: mappd_raster::OrderKey::new(""),
                shape: Shape::Rect {
                    rect: mappd_raster::Rect {
                        x: r.x0,
                        y: r.y0,
                        width: r.width(),
                        height: r.height(),
                    },
                    rotation: 0.0,
                    fill,
                    stroke: None,
                },
            })
            .collect();
        items.extend(under.iter().filter_map(item_of));
        Some(items)
    }

    fn compose(&mut self, engine: &dyn Engine) -> Frame {
        let view = self.view(engine);
        let viewport = self.viewport;
        let k = view.zoom * viewport.dpr;
        let canvas = self.frame_now(engine);
        let frame = canvas.frame.rect();
        let fx = js_round((frame.x0 - view.x) * k);
        let fy = js_round((frame.y0 - view.y) * k);
        let fw = js_round((frame.x1 - view.x) * k) - fx;
        let fh = js_round((frame.y1 - view.y) * k) - fy;
        let paper = PxRect {
            x0: fx,
            y0: fy,
            x1: fx + fw,
            y1: fy + fh,
        };
        let fill = match canvas.color {
            Paint::None => PaperFill::Checker,
            other => PaperFill::Color(other),
        };
        let range = self.range(engine);
        let revision = self.mirror.revision();
        let transform = self.gesture.as_ref().map(|g| g.transform);
        let hold = self.hold;
        let edited = self.edited.clone();
        let live = self.live_set(engine).filter(|l| self.live_ready(l));
        let mut pictures = Vec::new();
        let mut exact = false;
        let lift_variant = self.lift.variant;
        let edits_alone = || {
            edited.as_ref().is_some_and(|id| {
                self.lift.plan == Plan::All
                    && self.selected.ids.len() == 1
                    && engine.selection().primary.as_ref() == Some(id)
            })
        };
        let lift_ready = || self.set_ready(engine, &range, lift_variant);
        let chosen = choose_composition(&ComposeInput {
            plan: self.lift.plan,
            lift_variant,
            lift_has_edited: edited.as_ref().is_some_and(|id| {
                self.lift
                    .ids
                    .as_ref()
                    .is_some_and(|ids| ids.contains(&ItemId::new(&id.0)))
            }),
            transform,
            hold,
            live: live.is_some(),
            edited: edited.is_some(),
            layer: self.layer.as_ref().map(|l| l.variant),
            cover: self.cover.as_ref().map(|c| c.variant),
            edits_alone: &edits_alone,
            lift_ready: &lift_ready,
        });
        if transform.is_some()
            && matches!(
                chosen,
                Composition::LiftLive { .. }
                    | Composition::LiftLayer { .. }
                    | Composition::LiftEdited
                    | Composition::LiftTiles
            )
        {
            self.cover = None;
        }
        let live_items = |stage: &Stage, matrix: Option<Affine>, skip: Option<&ElementId>| {
            let elements: Vec<Element> = live
                .as_deref()
                .map(|l| l.iter().filter(|e| Some(&e.id) != skip).cloned().collect())
                .unwrap_or_default();
            stage.shown_items(&elements, matrix)
        };
        let shown = match chosen {
            Composition::Alone => Shown::Lifted,
            Composition::Live { matrix } => {
                let items = live_items(self, matrix, None);
                pictures.extend(self.draw_items(engine, items));
                Shown::Live
            }
            Composition::Moved { dx, dy } => {
                self.draw_set(
                    engine,
                    &range,
                    Variant::BASE,
                    js_round(dx * k) as i64,
                    js_round(dy * k) as i64,
                    &mut pictures,
                );
                Shown::Moved
            }
            Composition::LiftLive { matrix } => {
                self.draw_set(engine, &range, lift_variant, 0, 0, &mut pictures);
                let items = live_items(self, matrix, edited.as_ref());
                pictures.extend(self.draw_items(engine, items));
                Shown::Live
            }
            Composition::LiftLayer { offset } => {
                self.draw_set(engine, &range, lift_variant, 0, 0, &mut pictures);
                self.draw_layer(engine, offset, &mut pictures);
                Shown::Layer
            }
            Composition::LiftEdited => {
                self.draw_set(engine, &range, lift_variant, 0, 0, &mut pictures);
                Shown::Lifted
            }
            Composition::Cover { from, keep, matrix } => {
                let (drawn, _) = self.draw_set(engine, &range, Variant::BASE, 0, 0, &mut pictures);
                let source = match from {
                    CoverFrom::Live => live.clone(),
                    CoverFrom::Held => self.cover.as_ref().map(|c| c.elements.clone()),
                };
                let mut items = Vec::new();
                if (keep || drawn != revision)
                    && let Some(source) = &source
                {
                    items.extend(
                        self.cover_items(engine, source, frame, canvas.color)
                            .unwrap_or_default(),
                    );
                }
                let mut shown = live_items(self, matrix, None);
                let base = items.len();
                for (i, item) in shown.iter_mut().enumerate() {
                    item.order = mappd_raster::OrderKey::new(&format!(
                        "~{:08}{}",
                        base + i,
                        item.order.as_str()
                    ));
                }
                items.extend(shown);
                pictures.extend(self.draw_items(engine, items));
                if keep && let Some(live) = &live {
                    self.cover = Some(CoverHeld {
                        variant: lift_variant,
                        elements: live.clone(),
                    });
                }
                Shown::Live
            }
            Composition::TilesLive { matrix } => {
                exact = self
                    .draw_set(engine, &range, Variant::BASE, 0, 0, &mut pictures)
                    .1;
                let items = live_items(self, Some(matrix), None);
                pictures.extend(self.draw_items(engine, items));
                Shown::Live
            }
            Composition::Layer { offset } => {
                self.draw_set(engine, &range, Variant::BASE, 0, 0, &mut pictures);
                self.draw_layer(engine, offset, &mut pictures);
                Shown::Layer
            }
            Composition::LiftTiles | Composition::Tiles => {
                exact = self
                    .draw_set(engine, &range, Variant::BASE, 0, 0, &mut pictures)
                    .1;
                Shown::Tiles
            }
        };
        if let Some(hold) = hold {
            let next = if hold.plan == Plan::All && !hold.live {
                NEXT
            } else {
                Variant::BASE
            };
            let stale = revision != hold.revision;
            let ready = !stale && self.tiles.is_settled() && self.tiles_exact(&range, next);
            if ready || stale || !matches!(shown, Shown::Live | Shown::Layer | Shown::Moved) {
                self.hold = None;
                if hold.plan == Plan::All && !hold.live {
                    if ready {
                        self.tiles.promote(NEXT, Variant::BASE);
                    } else {
                        self.tiles.drop_variant(NEXT);
                    }
                    self.fronts.remove(&NEXT);
                }
                return self.compose(engine);
            }
        }
        Frame {
            viewport,
            paper,
            fill,
            pictures,
            shown,
            exact: exact && self.tiles.is_settled() && self.tiles.revision() == revision,
        }
    }
}

fn image_asset(element: &Element) -> Option<&str> {
    match &element.shape {
        mappd_model::doc::Shape::Image(s) => s.asset_id.as_deref(),
        _ => None,
    }
}
