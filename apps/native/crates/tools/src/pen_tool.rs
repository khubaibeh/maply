use std::collections::HashSet;

use kurbo::{Point, Vec2};
use mappd_model::doc::{Base, Element, ElementId, PathData, PathShape, Shape};
use mappd_model::engine::{Action, EditResult, Engine, EngineMode};
use mappd_names::names::ElementKind;
use mappd_path::bounds::path_bounds;
use mappd_path::contours::{Curve, DraftShape, continue_base, draft_records, replace_contour};
use mappd_path::edit::EditResult as PathEdit;
use mappd_path::topology::{PathQuery, Topology};

use crate::create::{Board, Mods, Snapped};
use crate::engine::{canvas_of, snap_with};
use crate::js_round;
use crate::names::Namer;
use crate::pen::{
    CLOSE_PX, MOUSE_KNOT, PenDraft, PenInput, PenState, Pressed, Released, TOUCH_KNOT, Target,
    continue_state, shape_of,
};
use crate::style::{CONTENT_FILL, CONTENT_STROKE};

pub const DRAW_PATH: &str = "Draw path";
pub const CLOSE_PATH: &str = "Close path";
pub const CONTINUE_PATH: &str = "Continue path";
pub const PATH_CHANGED: &str = "The path changed, so the new points were not added";
pub const PEN_STROKE_WIDTH: f64 = 2.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct End {
    pub node: usize,
    pub at: Point,
}

#[derive(Clone, Debug, PartialEq)]
struct Rings {
    element: Element,
    selection: u64,
    ends: Vec<End>,
}

#[derive(Clone, Debug, PartialEq)]
struct PenBase {
    element: Element,
    contour: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Aim {
    Close,
    Last,
    Continue,
    None,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PenStatus {
    pub drafting: bool,
    pub can_finish: bool,
    pub can_close: bool,
    pub armed: bool,
    pub independent: bool,
    pub continued: bool,
}

#[derive(Debug)]
pub enum PenOut {
    Ran(EditResult),
    Notice(String),
}

#[derive(Debug, Default)]
pub struct PenTool {
    draft: Option<PenDraft>,
    base: Option<PenBase>,
    generation: u64,
    rings: Option<Rings>,
    finished_here: HashSet<ElementId>,
    mods: Mods,
    pointer: Option<Point>,
    pub independent: bool,
    pub touch: bool,
}

fn shift_shape(shape: &DraftShape, d: Vec2) -> DraftShape {
    let mut out = shape.clone();
    for knot in &mut out.knots {
        knot.point += d;
    }
    for span in &mut out.spans {
        *span = match *span {
            Curve::Quad(q) => Curve::Quad(q + d),
            Curve::Cubic(a, b) => Curve::Cubic(a + d, b + d),
            other => other,
        };
    }
    out
}

pub fn pen_shape(shape: &DraftShape, name: String) -> Shape {
    let world = PathData {
        nodes: draft_records(shape),
    };
    let area = path_bounds(&world);
    let origin = Point::new(js_round(area.x0), js_round(area.y0));
    let local = shift_shape(shape, Point::ZERO - origin);
    Shape::Path(PathShape {
        base: Base {
            name,
            locked: false,
            visible: true,
        },
        origin,
        path: PathData {
            nodes: draft_records(&local),
        },
        closed: shape.closed,
        fill: if shape.closed {
            CONTENT_FILL
        } else {
            mappd_model::doc::Paint::None
        },
        stroke: CONTENT_STROKE,
        stroke_width: PEN_STROKE_WIDTH,
        bindable: true,
    })
}

fn open_path(engine: &dyn Engine, id: &ElementId) -> Option<Element> {
    let element = engine.element(id)?;
    match &element.shape {
        Shape::Path(p) if !p.base.locked && p.base.visible => Some(element),
        _ => None,
    }
}

fn path_of(element: &Element) -> Option<&PathShape> {
    match &element.shape {
        Shape::Path(p) => Some(p),
        _ => None,
    }
}

impl PenTool {
    pub fn draft(&self) -> Option<&PenDraft> {
        self.draft.as_ref()
    }

    pub fn drafting(&self) -> bool {
        self.draft.is_some()
    }

    pub fn pressing(&self) -> bool {
        self.draft.as_ref().is_some_and(PenDraft::pressing)
    }

    pub fn base_style(&self) -> Option<&PathShape> {
        self.base.as_ref().and_then(|b| path_of(&b.element))
    }

    fn board<'a>(engine: &dyn Engine, zoom: f64, snap: &'a dyn Fn(Point) -> Snapped) -> Board<'a> {
        Board {
            canvas: canvas_of(engine),
            zoom,
            snap: Some(snap),
        }
    }

    pub fn arm(&mut self, engine: &dyn Engine) {
        self.rings = None;
        let selection = engine.selection();
        if selection.size != 1 {
            return;
        }
        let Some(element) = selection
            .primary
            .as_ref()
            .and_then(|id| open_path(engine, id))
        else {
            return;
        };
        let Some(path) = path_of(&element) else {
            return;
        };
        let topo = Topology::new(&path.path);
        let ends: Vec<End> = topo
            .all_nodes()
            .into_iter()
            .filter(|n| topo.is_end(*n))
            .map(|node| End {
                node,
                at: path.origin + topo.point(node).to_vec2(),
            })
            .collect();
        if !ends.is_empty() {
            self.rings = Some(Rings {
                element,
                selection: selection.selection_revision,
                ends,
            });
        }
    }

    fn live_rings(&self, engine: &dyn Engine) -> Option<&Rings> {
        let rings = self.rings.as_ref()?;
        let stale = self.draft.is_some()
            || engine.selection().selection_revision != rings.selection
            || engine.element(&rings.element.id).as_ref() != Some(&rings.element)
            || engine.mode() != EngineMode::Ready
            || self.finished_here.contains(&rings.element.id);
        (!stale).then_some(rings)
    }

    fn draft_live(&self, engine: &dyn Engine) -> bool {
        let base_gone = self
            .base
            .as_ref()
            .is_some_and(|b| engine.element(&b.element.id).as_ref() != Some(&b.element));
        self.draft.is_some()
            && engine.mode() == EngineMode::Ready
            && engine.doc().generation == self.generation
            && !base_gone
    }

    pub fn live_draft(&self, engine: &dyn Engine) -> Option<&PenDraft> {
        if self.draft_live(engine) {
            self.draft.as_ref()
        } else {
            None
        }
    }

    pub fn sync(&mut self, engine: &dyn Engine) {
        if self.draft.is_some() && !self.draft_live(engine) {
            self.drop_draft();
        }
        if self.rings.is_some() && self.live_rings(engine).is_none() {
            self.rings = None;
        }
    }

    pub fn ring_ends(&self, engine: &dyn Engine) -> Vec<End> {
        self.live_rings(engine)
            .map(|r| r.ends.clone())
            .unwrap_or_default()
    }

    pub fn ring_at(&self, engine: &dyn Engine, at: Point) -> Option<End> {
        let zoom = engine.camera().zoom;
        let rings = self.live_rings(engine)?;
        rings
            .ends
            .iter()
            .map(|end| (end, end.at.distance(at) * zoom))
            .filter(|(_, d)| *d <= CLOSE_PX)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(end, _)| *end)
    }

    pub fn hot_ring(&self, engine: &dyn Engine) -> Option<End> {
        let at = self.pointer?;
        if self.mods.mods {
            return None;
        }
        self.ring_at(engine, at)
    }

    pub fn armed(&self, engine: &dyn Engine) -> bool {
        self.live_rings(engine).is_some()
    }

    pub fn status(&self, engine: &dyn Engine) -> PenStatus {
        let armed = self.armed(engine);
        let draft = self.live_draft(engine);
        PenStatus {
            drafting: draft.is_some_and(|d| !d.state.knots.is_empty()),
            can_finish: draft.is_some_and(PenDraft::can_finish),
            can_close: draft.is_some_and(|d| !d.pressing() && d.can_close()),
            armed,
            independent: self.independent,
            continued: draft.is_some_and(PenDraft::continued),
        }
    }

    pub fn pointer(&self) -> Option<Point> {
        self.pointer
    }

    pub fn aim(&self, engine: &dyn Engine) -> Aim {
        if let Some(draft) = self.live_draft(engine) {
            return match draft.preview().target {
                Target::Close => Aim::Close,
                Target::Last => Aim::Last,
                Target::None => Aim::None,
            };
        }
        if self.hot_ring(engine).is_some() {
            Aim::Continue
        } else {
            Aim::None
        }
    }

    fn start(&mut self, engine: &dyn Engine, state: PenState, base: Option<PenBase>) {
        let mut draft = PenDraft::new(state);
        draft.independent = self.independent;
        self.draft = Some(draft);
        self.base = base;
        self.generation = engine.doc().generation;
        self.rings = None;
    }

    fn drop_draft(&mut self) {
        self.draft = None;
        self.base = None;
    }

    fn start_continue(&mut self, engine: &dyn Engine, element: Element, node: usize) -> bool {
        let Some(path) = path_of(&element) else {
            return false;
        };
        let topo = Topology::new(&path.path);
        let Some(base) = continue_base(&topo, node) else {
            return false;
        };
        let o = path.origin.to_vec2();
        let knots: Vec<_> = base
            .knots
            .iter()
            .map(|k| mappd_path::contours::DraftKnot {
                point: k.point + o,
                mode: k.mode,
            })
            .collect();
        let spans = base
            .spans
            .iter()
            .map(|s| match *s {
                Curve::Quad(q) => Curve::Quad(q + o),
                Curve::Cubic(a, b) => Curve::Cubic(a + o, b + o),
                other => other,
            })
            .collect();
        let in_handle = base.in_handle.map(|h| h + o);
        let contour = base.contour;
        self.start(
            engine,
            continue_state(&knots, spans, in_handle),
            Some(PenBase { element, contour }),
        );
        true
    }

    pub fn continue_from(&mut self, engine: &dyn Engine, id: &ElementId, node: usize) -> bool {
        if self.draft.is_some() || engine.mode() != EngineMode::Ready {
            return false;
        }
        match open_path(engine, id) {
            Some(element) => self.start_continue(engine, element, node),
            None => false,
        }
    }

    fn valid(&mut self, engine: &dyn Engine) -> bool {
        self.sync(engine);
        self.draft.is_some()
    }

    fn input<'a>(
        &self,
        engine: &dyn Engine,
        at: Point,
        mods: Mods,
        snap: Option<&'a dyn Fn(Point) -> Snapped>,
    ) -> PenInput<'a> {
        let canvas = canvas_of(engine);
        let board = Board {
            canvas,
            zoom: engine.camera().zoom,
            snap: None,
        };
        PenInput {
            at: board.in_frame(at),
            mods,
            zoom: engine.camera().zoom,
            radius: if self.touch { TOUCH_KNOT } else { MOUSE_KNOT },
            snap,
            frame: Some(canvas),
        }
    }

    pub fn down(
        &mut self,
        engine: &mut dyn Engine,
        at: Point,
        mods: Mods,
        double: bool,
    ) -> Option<PenOut> {
        self.mods = mods;
        self.pointer = Some(at);
        self.valid(engine);
        if self.draft.is_none() {
            let end = if mods.mods {
                None
            } else {
                self.ring_at(engine, at)
            };
            match (end, self.rings.clone()) {
                (Some(end), Some(rings)) => {
                    if !self.start_continue(engine, rings.element, end.node) {
                        return None;
                    }
                }
                _ => {
                    if double {
                        return None;
                    }
                    self.start(engine, PenState::default(), None);
                }
            }
        }
        let zoom = engine.camera().zoom;
        let outcome = {
            let snap_fn = snap_with(engine, zoom);
            let board = Self::board(engine, zoom, &snap_fn);
            let snap = |p: Point| board.snapped(p, false);
            let input = self.input(engine, at, mods, Some(&snap));
            self.draft.as_mut()?.down(&input, double)
        };
        match outcome {
            Pressed::Finish => self.finish(engine),
            _ => None,
        }
    }

    pub fn moved(&mut self, engine: &dyn Engine, at: Point, mods: Mods) {
        self.mods = mods;
        self.pointer = Some(at);
        if !self.valid(engine) {
            return;
        }
        let zoom = engine.camera().zoom;
        let snap_fn = snap_with(engine, zoom);
        let board = Self::board(engine, zoom, &snap_fn);
        let snap = |p: Point| board.snapped(p, false);
        let input = self.input(engine, at, mods, Some(&snap));
        if let Some(draft) = self.draft.as_mut() {
            draft.moved(&input);
        }
    }

    pub fn up(&mut self, engine: &mut dyn Engine) -> Option<PenOut> {
        if !self.valid(engine) {
            return None;
        }
        match self.draft.as_mut()?.up() {
            Released::Close => self.finish(engine),
            Released::Step | Released::None => None,
        }
    }

    pub fn set_independent(&mut self, engine: &dyn Engine, on: bool) {
        self.independent = on;
        if let Some(draft) = self.draft.as_mut() {
            draft.independent = on;
        }
        self.modifiers(engine, self.mods);
    }

    pub fn modifiers(&mut self, engine: &dyn Engine, mods: Mods) {
        self.mods = mods;
        if self.draft.is_none() || self.pointer.is_none() {
            return;
        }
        let zoom = engine.camera().zoom;
        let snap_fn = snap_with(engine, zoom);
        let board = Self::board(engine, zoom, &snap_fn);
        let snap = |p: Point| board.snapped(p, false);
        if let Some(draft) = self.draft.as_mut() {
            draft.modifiers(mods, Some(&snap));
        }
    }

    pub fn cancel_press(&mut self) -> bool {
        self.draft.as_mut().is_some_and(PenDraft::cancel_press)
    }

    pub fn new_path(&mut self) {
        self.rings = None;
    }

    pub fn discard(&mut self) {
        if let Some(draft) = self.draft.as_mut() {
            draft.cancel_press();
        }
        self.drop_draft();
    }

    pub fn leave(&mut self, engine: &mut dyn Engine) -> Option<PenOut> {
        let out = match self.draft.as_mut() {
            Some(draft) => {
                draft.cancel_press();
                if draft.can_finish() {
                    self.finish(engine)
                } else {
                    None
                }
            }
            None => None,
        };
        self.drop_draft();
        self.rings = None;
        self.finished_here.clear();
        out
    }

    pub fn finish_draft(&mut self, engine: &mut dyn Engine) -> Option<PenOut> {
        let draft = self.draft.as_mut()?;
        draft.cancel_press();
        if draft.can_finish() {
            self.finish(engine)
        } else {
            self.drop_draft();
            None
        }
    }

    pub fn close_draft(&mut self, engine: &mut dyn Engine) -> Option<PenOut> {
        if !self.draft.as_mut()?.close() {
            return None;
        }
        self.finish(engine)
    }

    pub fn key(
        &mut self,
        engine: &mut dyn Engine,
        event: &rune::KeyEvent,
    ) -> Option<Option<PenOut>> {
        if !self.valid(engine) {
            return None;
        }
        let zoom = engine.camera().zoom;
        if event.is_command('z') || event.is_command('y') {
            let snap_fn = snap_with(engine, zoom);
            let board = Self::board(engine, zoom, &snap_fn);
            let snap = |p: Point| board.snapped(p, false);
            let draft = self.draft.as_mut()?;
            if event.is_command('y') || event.mods.shift {
                draft.redo(Some(&snap));
            } else {
                draft.undo(Some(&snap));
            }
            return Some(None);
        }
        if event.mods.cmd || matches!(event.key, rune::Key::Command(_)) {
            return None;
        }
        match event.key {
            rune::Key::Enter => Some(self.finish_draft(engine)),
            rune::Key::Escape => {
                let draft = self.draft.as_mut()?;
                if !draft.cancel_press() {
                    self.drop_draft();
                }
                Some(None)
            }
            rune::Key::Backspace | rune::Key::Delete => {
                let snap_fn = snap_with(engine, zoom);
                let board = Self::board(engine, zoom, &snap_fn);
                let snap = |p: Point| board.snapped(p, false);
                self.draft.as_mut()?.backspace(Some(&snap));
                Some(None)
            }
            _ => None,
        }
    }

    fn finish(&mut self, engine: &mut dyn Engine) -> Option<PenOut> {
        let draft = self.draft.take()?;
        let base = self.base.take();
        if !draft.can_finish() {
            return None;
        }
        let shape = shape_of(&draft.state);
        match base {
            None => {
                let name = Namer::new(engine).take(ElementKind::Path);
                let result = engine.dispatch(Action::Add {
                    shapes: vec![pen_shape(&shape, name)],
                    label: DRAW_PATH.to_owned(),
                });
                if result.is_ok()
                    && let Some(id) = engine.selection().primary
                {
                    self.finished_here.insert(id);
                }
                Some(PenOut::Ran(result))
            }
            Some(base) => {
                if engine.element(&base.element.id).as_ref() != Some(&base.element) {
                    return Some(PenOut::Notice(PATH_CHANGED.to_owned()));
                }
                let path = path_of(&base.element)?;
                let topo = Topology::new(&path.path);
                let local = shift_shape(&shape, Point::ZERO - path.origin);
                match replace_contour(&topo, base.contour, &local) {
                    PathEdit::Rejected(problem) => Some(PenOut::Notice(problem.text().to_owned())),
                    PathEdit::Unchanged => None,
                    PathEdit::Changed(changed) => {
                        let label = if draft.state.closed {
                            CLOSE_PATH
                        } else {
                            CONTINUE_PATH
                        };
                        let id = base.element.id.clone();
                        let result = engine.dispatch(Action::ReplacePath {
                            id: id.clone(),
                            before: Box::new(base.element),
                            path: changed.path,
                            label: label.to_owned(),
                        });
                        if result.is_ok() {
                            self.finished_here.insert(id);
                        }
                        Some(PenOut::Ran(result))
                    }
                }
            }
        }
    }
}
