use kurbo::{Point, Rect};
use mappd_geom::bezier::snap_angle;
use mappd_geom::frame::reach;
use mappd_path::contours::{Curve, DraftKnot, DraftShape, continue_handle};
use mappd_path::meta::Mode;
use mappd_path::topology::mode_for;

use crate::create::{Axis, Guide, Mods, SnapFn};

pub const DRAG_PX: f64 = 3.0;
pub const CLOSE_PX: f64 = 8.0;
pub const SNAP_PX: f64 = 6.0;
pub const MOUSE_KNOT: f64 = 7.0;
pub const TOUCH_KNOT: f64 = 12.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PenKnot {
    pub at: Point,
    pub in_h: Option<Point>,
    pub out_h: Option<Point>,
    pub mode: Mode,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PenState {
    pub knots: Vec<PenKnot>,
    pub fixed: Vec<Curve>,
    pub auto_out: bool,
    pub closed: bool,
}

#[derive(Clone, Copy)]
pub struct PenInput<'a> {
    pub at: Point,
    pub mods: Mods,
    pub zoom: f64,
    pub radius: f64,
    pub snap: Option<SnapFn<'a>>,
    pub frame: Option<Rect>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pointer {
    at: Point,
    mods: Mods,
    zoom: f64,
    radius: f64,
    frame: Option<Rect>,
}

impl Pointer {
    fn of(input: &PenInput) -> Pointer {
        Pointer {
            at: input.at,
            mods: input.mods,
            zoom: input.zoom,
            radius: input.radius,
            frame: input.frame,
        }
    }

    fn input<'a>(self, snap: Option<SnapFn<'a>>) -> PenInput<'a> {
        PenInput {
            at: self.at,
            mods: self.mods,
            zoom: self.zoom,
            radius: self.radius,
            snap,
            frame: self.frame,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Target {
    Close,
    Last,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pressed {
    Place,
    Last,
    Close,
    Finish,
    Ignored,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Released {
    Step,
    Close,
    None,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PressKind {
    Place,
    Last,
    Close,
}

#[derive(Clone, Debug, PartialEq)]
struct Press {
    kind: PressKind,
    base: PenState,
    from: Point,
    anchor: Point,
    moved: bool,
    held: Option<Point>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Preview<'a> {
    pub state: &'a PenState,
    pub ghost: Option<Point>,
    pub target: Target,
    pub guides: &'a [Guide],
    pub lit: Vec<usize>,
    pub pressing: bool,
}

fn mirror(p: Point, h: Point) -> Point {
    Point::new(2.0 * p.x - h.x, 2.0 * p.y - h.y)
}

fn collapsed(p: Point, h: Option<Point>) -> Option<Point> {
    h.filter(|h| *h != p)
}

fn keep_pull(p: Point, h: Point, frame: Option<Rect>) -> Point {
    let Some(f) = frame else {
        return h;
    };
    let m = mirror(p, h);
    let t = reach(h.x.min(m.x), h.x.max(m.x), p.x, f.x0, f.x1).min(reach(
        h.y.min(m.y),
        h.y.max(m.y),
        p.y,
        f.y0,
        f.y1,
    ));
    if t >= 1.0 {
        h
    } else {
        Point::new(p.x + (h.x - p.x) * t, p.y + (h.y - p.y) * t)
    }
}

pub fn continue_state(
    knots: &[DraftKnot],
    spans: Vec<Curve>,
    in_handle: Option<Point>,
) -> PenState {
    let last = knots.len().saturating_sub(1);
    PenState {
        knots: knots
            .iter()
            .enumerate()
            .map(|(i, knot)| PenKnot {
                at: knot.point,
                in_h: if i == last { in_handle } else { None },
                out_h: None,
                mode: knot.mode,
            })
            .collect(),
        fixed: spans,
        auto_out: true,
        closed: false,
    }
}

pub fn prefix_of(state: &PenState) -> usize {
    if state.fixed.is_empty() {
        0
    } else {
        state.fixed.len() + 1
    }
}

fn out_of(state: &PenState, i: usize, next: Point) -> Option<Point> {
    let knot = state.knots[i];
    if i == state.fixed.len() && state.auto_out && !state.fixed.is_empty() {
        return collapsed(
            knot.at,
            Some(continue_handle(knot.at, knot.mode, knot.in_h, next)),
        );
    }
    collapsed(knot.at, knot.out_h)
}

pub fn span_of(state: &PenState, i: usize, ghost: Option<Point>) -> Curve {
    if i < state.fixed.len() {
        return state.fixed[i];
    }
    let a = state.knots[i];
    let closing = i == state.knots.len() - 1;
    let next = if closing {
        state.knots[0]
    } else {
        state.knots[i + 1]
    };
    let b = ghost.unwrap_or(next.at);
    let out = out_of(state, i, b);
    let in_h = match ghost {
        None => collapsed(b, next.in_h),
        Some(_) => None,
    };
    if out.is_none() && in_h.is_none() {
        return if closing && ghost.is_none() {
            Curve::Close
        } else {
            Curve::Line
        };
    }
    Curve::Cubic(out.unwrap_or(a.at), in_h.unwrap_or(b))
}

fn span_in(state: &PenState, i: usize) -> Option<Point> {
    let n = state.knots.len();
    match span_of(state, if i == 0 { n - 1 } else { i - 1 }, None) {
        Curve::Cubic(_, c2) => Some(c2),
        _ => None,
    }
}

fn span_out(state: &PenState, i: usize) -> Option<Point> {
    match span_of(state, i, None) {
        Curve::Cubic(c1, _) => Some(c1),
        _ => None,
    }
}

pub fn mode_at(state: &PenState, i: usize) -> Mode {
    let knot = state.knots[i];
    let n = state.knots.len();
    let has_in = state.closed || i > 0;
    let has_out = state.closed || i + 1 < n;
    if !has_in || !has_out || i < state.fixed.len() {
        return knot.mode;
    }
    match (span_in(state, i), span_out(state, i)) {
        (Some(a), Some(b)) => mode_for(knot.mode, knot.at, a, b),
        _ => knot.mode,
    }
}

pub fn shape_of(state: &PenState) -> DraftShape {
    let n = state.knots.len();
    let count = if state.closed { n } else { n.saturating_sub(1) };
    DraftShape {
        knots: (0..n)
            .map(|i| DraftKnot {
                point: state.knots[i].at,
                mode: mode_at(state, i),
            })
            .collect(),
        spans: (0..count).map(|i| span_of(state, i, None)).collect(),
        closed: state.closed,
    }
}

pub fn constrain45(from: Point, to: Point) -> Point {
    snap_angle(from, to)
}

#[derive(Clone, Debug, Default)]
pub struct PenDraft {
    pub state: PenState,
    pub independent: bool,
    start: PenState,
    undos: Vec<PenState>,
    redos: Vec<PenState>,
    press: Option<Press>,
    last: Option<Pointer>,
    ghost_at: Option<Point>,
    target_at: Option<Target>,
    guide_list: Vec<Guide>,
}

impl PenDraft {
    pub fn new(start: PenState) -> PenDraft {
        PenDraft {
            state: start.clone(),
            start,
            ..PenDraft::default()
        }
    }

    pub fn continued(&self) -> bool {
        !self.start.fixed.is_empty()
    }

    pub fn pressing(&self) -> bool {
        self.press.is_some()
    }

    pub fn changed(&self) -> bool {
        self.state != self.start
    }

    pub fn can_finish(&self) -> bool {
        if self.continued() {
            return self.state.knots.len() > self.start.knots.len() || self.state.closed;
        }
        self.state.knots.len() >= 2
    }

    pub fn can_close(&self) -> bool {
        !self.state.closed && self.state.knots.len() >= 2
    }

    pub fn can_undo(&self) -> bool {
        self.press.is_some() || !self.undos.is_empty()
    }

    pub fn can_redo(&self) -> bool {
        !self.redos.is_empty()
    }

    pub fn preview(&self) -> Preview<'_> {
        Preview {
            state: &self.state,
            ghost: match self.press {
                None => self.ghost_at,
                Some(_) => None,
            },
            target: match &self.press {
                None => self.target_at.unwrap_or(Target::None),
                Some(p) if p.kind == PressKind::Close => Target::Close,
                Some(_) => Target::None,
            },
            guides: &self.guide_list,
            lit: self.lit_spans(),
            pressing: self.press.is_some(),
        }
    }

    pub fn target_of(&self, input: &PenInput) -> Target {
        let knots = &self.state.knots;
        let (Some(first), Some(last)) = (knots.first(), knots.last()) else {
            return Target::None;
        };
        if self.state.closed {
            return Target::None;
        }
        if self.can_close() && first.at.distance(input.at) * input.zoom <= CLOSE_PX {
            return Target::Close;
        }
        if last.at.distance(input.at) * input.zoom <= input.radius {
            return Target::Last;
        }
        Target::None
    }

    pub fn hover(&mut self, input: &PenInput) {
        self.last = Some(Pointer::of(input));
        if self.press.is_some() {
            return;
        }
        let target = self.target_of(input);
        self.target_at = Some(target);
        if target != Target::None || self.state.closed {
            self.ghost_at = match target {
                Target::Close => self.state.knots.first().map(|k| k.at),
                _ => None,
            };
            self.guide_list.clear();
        } else {
            let (point, guides) = self.anchor_of(input, &self.state.knots);
            self.ghost_at = (!self.state.knots.is_empty()).then_some(point);
            self.guide_list = guides;
        }
    }

    pub fn down(&mut self, input: &PenInput, double: bool) -> Pressed {
        self.last = Some(Pointer::of(input));
        if self.state.closed {
            return Pressed::Ignored;
        }
        if double {
            return if self.can_finish() {
                Pressed::Finish
            } else {
                Pressed::Ignored
            };
        }
        let target = self.target_of(input);
        let base = self.state.clone();
        let (kind, anchor) = match target {
            Target::Close => (PressKind::Close, base.knots[0].at),
            Target::Last => (PressKind::Last, base.knots[base.knots.len() - 1].at),
            Target::None => {
                let (point, guides) = self.anchor_of(input, &base.knots);
                self.guide_list = guides;
                (PressKind::Place, point)
            }
        };
        self.press = Some(Press {
            kind,
            base,
            from: input.at,
            anchor,
            moved: false,
            held: None,
        });
        self.evaluate(input);
        match kind {
            PressKind::Place => Pressed::Place,
            PressKind::Last => Pressed::Last,
            PressKind::Close => Pressed::Close,
        }
    }

    pub fn moved(&mut self, input: &PenInput) {
        if self.press.is_none() {
            self.hover(input);
            return;
        }
        self.last = Some(Pointer::of(input));
        self.evaluate(input);
    }

    pub fn modifiers(&mut self, mods: Mods, snap: Option<SnapFn>) {
        let Some(last) = self.last else {
            return;
        };
        let next = Pointer { mods, ..last }.input(snap);
        if self.press.is_none() {
            self.hover(&next);
        } else {
            self.moved(&next);
        }
    }

    pub fn up(&mut self) -> Released {
        let Some(press) = self.press.take() else {
            return Released::None;
        };
        self.guide_list.clear();
        if press.kind == PressKind::Close {
            self.state.closed = true;
            self.record(press.base);
            return Released::Close;
        }
        if self.state == press.base {
            self.state = press.base;
            return Released::None;
        }
        self.record(press.base);
        Released::Step
    }

    pub fn cancel_press(&mut self) -> bool {
        let Some(press) = self.press.take() else {
            return false;
        };
        self.state = press.base;
        self.guide_list.clear();
        true
    }

    pub fn undo(&mut self, snap: Option<SnapFn>) -> bool {
        if self.cancel_press() {
            return true;
        }
        let Some(previous) = self.undos.pop() else {
            return false;
        };
        self.redos
            .push(std::mem::replace(&mut self.state, previous));
        self.rehover(snap);
        true
    }

    pub fn redo(&mut self, snap: Option<SnapFn>) -> bool {
        if self.press.is_some() {
            return false;
        }
        let Some(next) = self.redos.pop() else {
            return false;
        };
        self.undos.push(std::mem::replace(&mut self.state, next));
        self.rehover(snap);
        true
    }

    pub fn backspace(&mut self, snap: Option<SnapFn>) -> bool {
        if self.cancel_press() {
            return true;
        }
        let floor = if self.continued() {
            self.start.knots.len()
        } else {
            0
        };
        if self.state.knots.len() <= floor {
            return false;
        }
        let base = self.state.clone();
        self.state.knots.pop();
        self.record(base);
        self.rehover(snap);
        true
    }

    pub fn close(&mut self) -> bool {
        if self.press.is_some() || !self.can_close() {
            return false;
        }
        let base = self.state.clone();
        self.state.closed = true;
        self.record(base);
        true
    }

    fn record(&mut self, base: PenState) {
        self.undos.push(base);
        self.redos.clear();
    }

    fn rehover(&mut self, snap: Option<SnapFn>) {
        if let Some(last) = self.last
            && self.press.is_none()
        {
            self.hover(&last.input(snap));
        }
    }

    fn lit_spans(&self) -> Vec<usize> {
        let Some(press) = self.press.as_ref().filter(|p| p.moved) else {
            return Vec::new();
        };
        let n = self.state.knots.len();
        match press.kind {
            PressKind::Close if n >= 2 => vec![0, n - 1],
            PressKind::Place if n >= 2 => vec![n - 2],
            _ => Vec::new(),
        }
    }

    fn anchor_of(&self, input: &PenInput, knots: &[PenKnot]) -> (Point, Vec<Guide>) {
        let previous = knots.last().map(|k| k.at);
        let raw = match previous {
            Some(p) if input.mods.shift => constrain45(p, input.at),
            _ => input.at,
        };
        let Some(snap) = input.snap.filter(|_| !input.mods.mods) else {
            return (raw, Vec::new());
        };
        let reach = SNAP_PX / input.zoom;
        let (own_x, own_y) = own_snap(knots, raw, reach);
        let other = snap(raw);
        let near = |v: Option<f64>, value: f64| v.filter(|v| (v - value).abs() <= reach);
        let pick = |value: f64, mine: Option<f64>, theirs: Option<f64>| -> Option<(f64, bool)> {
            let (mine, theirs) = (near(mine, value), near(theirs, value));
            match (mine, theirs) {
                (None, None) => None,
                (Some(m), Some(t)) if (m - value).abs() <= (t - value).abs() => Some((m, false)),
                (Some(m), None) => Some((m, false)),
                (_, Some(t)) => Some((t, true)),
            }
        };
        let px = pick(raw.x, own_x, other.x.then_some(other.at.x));
        let py = pick(raw.y, own_y, other.y.then_some(other.at.y));
        let outside_x = px.is_some_and(|p| p.1);
        let outside_y = py.is_some_and(|p| p.1);
        let mut sx = px.map(|p| p.0);
        let mut sy = py.map(|p| p.0);
        let mut point = Point::new(sx.unwrap_or(raw.x), sy.unwrap_or(raw.y));
        if let Some(prev) = previous
            && input.mods.shift
            && (sx.is_some() || sy.is_some())
        {
            let (dx, dy) = (raw.x - prev.x, raw.y - prev.y);
            let length = dx.hypot(dy);
            let (ux, uy) = if length == 0.0 {
                (0.0, 0.0)
            } else {
                (dx / length, dy / length)
            };
            let mut options: Vec<(Point, bool, bool)> = Vec::new();
            if let Some(x) = sx
                && ux.abs() > 1e-9
            {
                let t = (x - prev.x) / ux;
                options.push((
                    Point::new(x, prev.y + uy * t),
                    true,
                    uy.abs() < 1e-9 && sy.is_some(),
                ));
            }
            if let Some(y) = sy
                && uy.abs() > 1e-9
            {
                let t = (y - prev.y) / uy;
                options.push((
                    Point::new(prev.x + ux * t, y),
                    ux.abs() < 1e-9 && sx.is_some(),
                    true,
                ));
            }
            let best = options
                .into_iter()
                .filter(|o| o.0.distance(raw) <= reach)
                .min_by(|a, b| a.0.distance(raw).total_cmp(&b.0.distance(raw)));
            let Some((at, x, y)) = best else {
                return (raw, Vec::new());
            };
            point = at;
            sx = x.then_some(point.x);
            sy = y.then_some(point.y);
        }
        let mut guides = Vec::new();
        if sx.is_some() {
            guides.push(if outside_x {
                line_guide(Axis::X, point)
            } else {
                guide_for(Axis::X, point, knots)
            });
        }
        if sy.is_some() {
            guides.push(if outside_y {
                line_guide(Axis::Y, point)
            } else {
                guide_for(Axis::Y, point, knots)
            });
        }
        (point, guides)
    }

    fn evaluate(&mut self, input: &PenInput) {
        let Some(mut press) = self.press.take() else {
            return;
        };
        let at = input.at;
        if !press.moved && at.distance(press.from) * input.zoom >= DRAG_PX {
            press.moved = true;
        }
        if press.kind == PressKind::Place && !press.moved {
            let from = PenInput {
                at: press.from,
                ..*input
            };
            let (point, guides) = self.anchor_of(&from, &press.base.knots);
            press.anchor = point;
            self.guide_list = guides;
        }
        let free = input.mods.alt || self.independent;
        let p = press.anchor;
        let drag = Point::new(p.x + at.x - press.from.x, p.y + at.y - press.from.y);
        let pull = match (press.moved, input.mods.shift) {
            (false, _) => None,
            (true, true) => Some(constrain45(p, drag)),
            (true, false) => Some(drag),
        };
        let handle = pull
            .filter(|h| *h != p)
            .map(|h| keep_pull(p, h, input.frame));
        let base = &press.base;
        match press.kind {
            PressKind::Place => {
                if !free {
                    press.held = handle.map(|h| mirror(p, h));
                }
                let knot = match (free, handle) {
                    (true, _) => PenKnot {
                        at: p,
                        in_h: press.held,
                        out_h: handle,
                        mode: Mode::Corner,
                    },
                    (false, None) => PenKnot {
                        at: p,
                        in_h: None,
                        out_h: None,
                        mode: Mode::Corner,
                    },
                    (false, Some(h)) => PenKnot {
                        at: p,
                        in_h: press.held,
                        out_h: Some(h),
                        mode: Mode::Symmetric,
                    },
                };
                let mut next = base.clone();
                next.knots.push(knot);
                self.state = next;
            }
            PressKind::Last => {
                let i = base.knots.len() - 1;
                let knot = base.knots[i];
                let end_of_base = !base.fixed.is_empty() && i == base.fixed.len();
                if end_of_base && handle.is_none() {
                    self.state = base.clone();
                } else {
                    let mode = match (handle, knot.in_h) {
                        (None, _) if end_of_base => knot.mode,
                        (None, _) => Mode::Corner,
                        (Some(h), Some(in_h)) if end_of_base => {
                            mode_for(knot.mode, knot.at, in_h, h)
                        }
                        (Some(_), _) => Mode::Corner,
                    };
                    let mut next = base.clone();
                    if end_of_base {
                        next.auto_out = false;
                    }
                    next.knots[i] = PenKnot {
                        out_h: handle,
                        mode,
                        ..knot
                    };
                    self.state = next;
                }
            }
            PressKind::Close => {
                let first = base.knots[0];
                let mut next = base.clone();
                next.closed = true;
                if let Some(h) = handle {
                    let in_h = mirror(first.at, h);
                    let mut out_h = first.out_h;
                    let mut mode = first.mode;
                    if free {
                        mode = Mode::Corner;
                    } else if first.mode == Mode::Symmetric {
                        out_h = Some(h);
                    } else if first.mode != Mode::Corner
                        && let Some(o) = out_h
                    {
                        let length = o.distance(first.at);
                        let reach = h.distance(first.at);
                        out_h = Some(Point::new(
                            first.at.x + (h.x - first.at.x) / reach * length,
                            first.at.y + (h.y - first.at.y) / reach * length,
                        ));
                    }
                    next.knots[0] = PenKnot {
                        in_h: Some(in_h),
                        out_h,
                        mode,
                        ..first
                    };
                }
                self.state = next;
            }
        }
        self.press = Some(press);
    }
}

fn own_snap(knots: &[PenKnot], at: Point, reach: f64) -> (Option<f64>, Option<f64>) {
    let mut x: Option<f64> = None;
    let mut y: Option<f64> = None;
    for knot in knots {
        let k = knot.at;
        if (k.x - at.x).abs() <= reach && x.is_none_or(|x| (k.x - at.x).abs() < (x - at.x).abs()) {
            x = Some(k.x);
        }
        if (k.y - at.y).abs() <= reach && y.is_none_or(|y| (k.y - at.y).abs() < (y - at.y).abs()) {
            y = Some(k.y);
        }
    }
    (x, y)
}

fn line_guide(axis: Axis, point: Point) -> Guide {
    Guide {
        axis,
        at: match axis {
            Axis::X => point.x,
            Axis::Y => point.y,
        },
        from: f64::NEG_INFINITY,
        to: f64::INFINITY,
    }
}

fn guide_for(axis: Axis, point: Point, knots: &[PenKnot]) -> Guide {
    let (at, along) = match axis {
        Axis::X => (point.x, point.y),
        Axis::Y => (point.y, point.x),
    };
    let (mut from, mut to) = (along, along);
    for knot in knots {
        let (k_at, value) = match axis {
            Axis::X => (knot.at.x, knot.at.y),
            Axis::Y => (knot.at.y, knot.at.x),
        };
        if k_at != at {
            continue;
        }
        from = from.min(value);
        to = to.max(value);
    }
    Guide { axis, at, from, to }
}
