use kurbo::{Affine, Point, Rect};
use mappd_geom::frame::{Aspect, Frame, limits_for, scale_into};
use mappd_geom::num::{max, round};
use mappd_geom::rotation::{centre_of, cos_sin, outer_box, quarter_turn, turn_point};
use mappd_model::engine::{GestureSample, Handle};

use crate::guide::{Axis, Guide, drop_axis};
use crate::handles::turn_handle;
use crate::snap::{Snapped, Snapping, StepContext};

const OWN_FIT_STEPS: usize = 24;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ratio {
    Free,
    Keep,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rounding {
    Whole,
    Exact,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TurnFrame {
    pub frame: Frame,
    pub angle: f64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OwnStart {
    pub frame: Frame,
    pub angle: f64,
    pub limits: Frame,
}

impl OwnStart {
    pub fn new(turned: TurnFrame, bounds: Frame, canvas: Frame) -> Self {
        OwnStart {
            frame: turned.frame,
            angle: turned.angle,
            limits: limits_for(canvas, bounds),
        }
    }

    pub fn quarter(&self) -> bool {
        quarter_turn(self.angle)
    }
}

pub struct Resize<'a> {
    pub frame: Frame,
    pub handle: Handle,
    pub at: Point,
    pub ratio: Ratio,
    pub snap: Option<&'a dyn Fn(Axis, f64) -> Option<Snapped>>,
    pub rounding: Rounding,
    pub limits: Option<Frame>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ResizeResult {
    pub matrix: Affine,
    pub frame: Frame,
    pub guides: Vec<Guide>,
}

#[derive(Debug, Clone, Copy)]
struct Sides {
    west: bool,
    east: bool,
    north: bool,
    south: bool,
}

impl Sides {
    fn of(handle: Handle) -> Self {
        use Handle::*;
        Sides {
            west: matches!(handle, W | Nw | Sw),
            east: matches!(handle, E | Ne | Se),
            north: matches!(handle, N | Nw | Ne),
            south: matches!(handle, S | Sw | Se),
        }
    }

    fn horizontal(self) -> bool {
        self.west || self.east
    }

    fn vertical(self) -> bool {
        self.north || self.south
    }
}

fn sign_or_one(v: f64) -> f64 {
    if v < 0.0 { -1.0 } else { 1.0 }
}

fn round_edge(value: f64, base: f64) -> f64 {
    if value == base { value } else { round(value) }
}

fn place(lo: &mut f64, hi: &mut f64, centre: f64, size: f64, centred: bool, at_hi: bool) {
    if centred {
        *lo = centre - size / 2.0;
        *hi = centre + size / 2.0;
    } else if at_hi {
        *hi = *lo + size;
    } else {
        *lo = *hi - size;
    }
}

pub fn resize_box(resize: &Resize<'_>, sample: &GestureSample) -> ResizeResult {
    let b = resize.frame;
    let side = Sides::of(resize.handle);
    let (horizontal, vertical) = (side.horizontal(), side.vertical());
    let from_center = sample.alt;
    let uniform = sample.shift || resize.ratio == Ratio::Keep;
    let cx = b.x + b.width / 2.0;
    let cy = b.y + b.height / 2.0;
    let mut guides = Vec::new();
    let mut x0 = b.x;
    let mut x1 = b.x + b.width;
    let mut y0 = b.y;
    let mut y1 = b.y + b.height;
    let mut snapped_x = false;
    let mut snapped_y = false;
    let snap = |axis, value| resize.snap.and_then(|snap| snap(axis, value));
    if horizontal && b.width > 0.0 {
        let mut edge = (if side.east { x1 } else { x0 }) + sample.at.x - resize.at.x;
        if let Some(hit) = snap(Axis::X, edge) {
            edge += hit.delta;
            snapped_x = true;
            guides.push(Guide {
                axis: Axis::X,
                at: hit.at,
                from: b.y,
                to: b.y + b.height,
            });
        }
        if from_center {
            let half = if side.east { edge - cx } else { cx - edge };
            x0 = cx - half;
            x1 = cx + half;
        } else if side.east {
            x1 = edge;
        } else {
            x0 = edge;
        }
    }
    if vertical && b.height > 0.0 {
        let mut edge = (if side.south { y1 } else { y0 }) + sample.at.y - resize.at.y;
        if let Some(hit) = snap(Axis::Y, edge) {
            edge += hit.delta;
            snapped_y = true;
            guides.push(Guide {
                axis: Axis::Y,
                at: hit.at,
                from: b.x,
                to: b.x + b.width,
            });
        }
        if from_center {
            let half = if side.south { edge - cy } else { cy - edge };
            y0 = cy - half;
            y1 = cy + half;
        } else if side.south {
            y1 = edge;
        } else {
            y0 = edge;
        }
    }
    let solid = b.width > 0.0 && b.height > 0.0;
    if uniform && solid {
        let sx = (x1 - x0) / b.width;
        let sy = (y1 - y0) / b.height;
        let corner = horizontal && vertical;
        let s = if corner {
            max(sx.abs(), sy.abs())
        } else if horizontal {
            sx.abs()
        } else {
            sy.abs()
        };
        let sign_x = if corner || horizontal {
            sign_or_one(sx)
        } else {
            1.0
        };
        let sign_y = if corner || vertical {
            sign_or_one(sy)
        } else {
            1.0
        };
        let width = b.width * s * sign_x;
        let height = b.height * s * sign_y;
        place(
            &mut x0,
            &mut x1,
            cx,
            width,
            !horizontal || from_center,
            side.east,
        );
        place(
            &mut y0,
            &mut y1,
            cy,
            height,
            !vertical || from_center,
            side.south,
        );
        if corner && sx.abs() < sy.abs() && snapped_x {
            guides.remove(0);
        }
        if corner && sy.abs() < sx.abs() && snapped_y {
            guides.pop();
        }
    }
    if let Some(limits) = resize.limits {
        let ax = if !horizontal || from_center {
            cx
        } else if side.east {
            b.x
        } else {
            b.x + b.width
        };
        let ay = if !vertical || from_center {
            cy
        } else if side.south {
            b.y
        } else {
            b.y + b.height
        };
        let aspect = if uniform && solid {
            Aspect::Uniform
        } else {
            Aspect::Free
        };
        let inside = scale_into(
            Rect::new(x0, y0, x1, y1),
            limits,
            Point::new(ax, ay),
            aspect,
        );
        if inside.x0 != x0 || inside.x1 != x1 {
            drop_axis(&mut guides, Axis::X);
        }
        if inside.y0 != y0 || inside.y1 != y1 {
            drop_axis(&mut guides, Axis::Y);
        }
        (x0, y0, x1, y1) = (inside.x0, inside.y0, inside.x1, inside.y1);
    }
    match resize.rounding {
        Rounding::Whole => {
            x0 = round_edge(x0, b.x);
            x1 = round_edge(x1, b.x + b.width);
            y0 = round_edge(y0, b.y);
            y1 = round_edge(y1, b.y + b.height);
            if b.width > 0.0 && (x1 - x0).abs() < 1.0 {
                x1 = x0 + if x1 >= x0 { 1.0 } else { -1.0 };
            }
            if b.height > 0.0 && (y1 - y0).abs() < 1.0 {
                y1 = y0 + if y1 >= y0 { 1.0 } else { -1.0 };
            }
            if uniform && solid {
                let rx = (x1 - x0) / b.width;
                let ry = (y1 - y0) / b.height;
                if rx.abs() != ry.abs() {
                    if horizontal && (!vertical || rx.abs() >= ry.abs()) {
                        let height = b.height * rx.abs() * sign_or_one(ry);
                        place(
                            &mut y0,
                            &mut y1,
                            cy,
                            height,
                            !vertical || from_center,
                            side.south,
                        );
                    } else {
                        let width = b.width * ry.abs() * sign_or_one(rx);
                        place(
                            &mut x0,
                            &mut x1,
                            cx,
                            width,
                            !horizontal || from_center,
                            side.east,
                        );
                    }
                }
            }
        }
        Rounding::Exact => {
            if (b.width > 0.0 && x1 == x0) || (b.height > 0.0 && y1 == y0) {
                return ResizeResult {
                    matrix: Affine::IDENTITY,
                    frame: b,
                    guides: Vec::new(),
                };
            }
        }
    }
    let sx = if b.width > 0.0 {
        (x1 - x0) / b.width
    } else {
        1.0
    };
    let sy = if b.height > 0.0 {
        (y1 - y0) / b.height
    } else {
        1.0
    };
    let matrix = Affine::new([
        sx,
        0.0,
        0.0,
        sy,
        if b.width > 0.0 { x0 - sx * b.x } else { 0.0 },
        if b.height > 0.0 { y0 - sy * b.y } else { 0.0 },
    ]);
    ResizeResult {
        matrix,
        frame: Frame::from_corners(Point::new(x0, y0), Point::new(x1, y1)),
        guides,
    }
}

pub fn own_matrix(own: &OwnStart, to: &TurnFrame) -> Affine {
    let sx = if own.frame.width > 0.0 {
        to.frame.width / own.frame.width
    } else {
        1.0
    };
    let sy = if own.frame.height > 0.0 {
        to.frame.height / own.frame.height
    } else {
        1.0
    };
    let (c, s) = cos_sin(own.angle);
    let a = c * c * sx + s * s * sy;
    let skew = c * s * (sx - sy);
    let d = s * s * sx + c * c * sy;
    let from = centre_of(own.frame);
    let target = centre_of(to.frame);
    Affine::new([
        a,
        skew,
        skew,
        d,
        target.x - (a * from.x + skew * from.y),
        target.y - (skew * from.x + d * from.y),
    ])
}

pub fn quarter_frame(own: &OwnStart, m: Affine) -> TurnFrame {
    let [a, b, c, d, e, f] = m.as_coeffs();
    let from = centre_of(own.frame);
    let x = a * from.x + c * from.y + e;
    let y = b * from.x + d * from.y + f;
    let swap = cos_sin(own.angle).1.abs() == 1.0;
    let width = own.frame.width * (if swap { d } else { a }).abs();
    let height = own.frame.height * (if swap { a } else { d }).abs();
    TurnFrame {
        frame: Frame::new(x - width / 2.0, y - height / 2.0, width, height),
        angle: own.angle,
    }
}

pub fn own_resize(
    own: &OwnStart,
    handle: Handle,
    at: Point,
    sample: &GestureSample,
    ratio: Ratio,
) -> TurnFrame {
    let centre = centre_of(own.frame);
    let from = turn_point(-own.angle, centre, at);
    let fit = |p: Point| -> Option<TurnFrame> {
        let local = GestureSample {
            at: turn_point(-own.angle, centre, p),
            ..sample.clone()
        };
        let resize = Resize {
            frame: own.frame,
            handle,
            at: from,
            ratio,
            snap: None,
            rounding: Rounding::Whole,
            limits: None,
        };
        let sized = resize_box(&resize, &local).frame;
        let world = turn_point(own.angle, centre, centre_of(sized));
        let frame = Frame::new(
            world.x - sized.width / 2.0,
            world.y - sized.height / 2.0,
            sized.width,
            sized.height,
        );
        let turned = TurnFrame {
            frame,
            angle: own.angle,
        };
        own.limits
            .holds(outer_box(frame, own.angle))
            .then_some(turned)
    };
    if let Some(whole) = fit(sample.at) {
        return whole;
    }
    let (mut lo, mut hi) = (0.0, 1.0);
    let mut best = TurnFrame {
        frame: own.frame,
        angle: own.angle,
    };
    for _ in 0..OWN_FIT_STEPS {
        let t = (lo + hi) / 2.0;
        match fit(Point::new(
            at.x + (sample.at.x - at.x) * t,
            at.y + (sample.at.y - at.y) * t,
        )) {
            Some(frame) => {
                lo = t;
                best = frame;
            }
            None => hi = t,
        }
    }
    best
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResizeStart {
    pub at: Point,
    pub handle: Handle,
    pub bounds: Option<Frame>,
    pub own: Option<OwnStart>,
    pub ratio: Ratio,
}

impl ResizeStart {
    pub fn new(
        at: Point,
        handle: Handle,
        bounds: Option<Frame>,
        own: Option<OwnStart>,
        ratio: Ratio,
    ) -> Self {
        let handle = match own {
            Some(own) if own.quarter() => turn_handle(handle, own.angle),
            _ => handle,
        };
        ResizeStart {
            at,
            handle,
            bounds,
            own,
            ratio,
        }
    }

    pub fn snaps(&self) -> bool {
        !matches!(self.own, Some(own) if !own.quarter())
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ResizeStep {
    pub matrix: Affine,
    pub guides: Vec<Guide>,
    pub own: Option<TurnFrame>,
}

pub fn resize_step(
    start: &ResizeStart,
    context: &StepContext<'_>,
    sample: &GestureSample,
) -> Option<ResizeStep> {
    if let Some(own) = start.own.filter(|own| !own.quarter()) {
        let frame = own_resize(&own, start.handle, start.at, sample, start.ratio);
        return Some(ResizeStep {
            matrix: own_matrix(&own, &frame),
            guides: Vec::new(),
            own: Some(frame),
        });
    }
    let bounds = start.bounds?;
    let snapper = |axis, value| context.snap_edge(axis, value);
    let snaps = !sample.mods && context.snapping == Snapping::On;
    let resize = Resize {
        frame: bounds,
        handle: start.handle,
        at: start.at,
        ratio: start.ratio,
        snap: snaps.then_some(&snapper as &dyn Fn(Axis, f64) -> Option<Snapped>),
        rounding: Rounding::Whole,
        limits: Some(limits_for(context.canvas, bounds)),
    };
    let result = resize_box(&resize, sample);
    let own = start.own.map(|own| quarter_frame(&own, result.matrix));
    Some(ResizeStep {
        matrix: result.matrix,
        guides: result.guides,
        own,
    })
}
