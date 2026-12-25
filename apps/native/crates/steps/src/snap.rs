use kurbo::Point;
use mappd_geom::frame::Frame;

use crate::guide::Axis;

pub const SNAP_REACH: f64 = 6.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Snapped {
    pub delta: f64,
    pub at: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct SnapTargets<'a> {
    pub xs: &'a [f64],
    pub ys: &'a [f64],
}

impl<'a> SnapTargets<'a> {
    pub fn along(&self, axis: Axis) -> &'a [f64] {
        match axis {
            Axis::X => self.xs,
            Axis::Y => self.ys,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Snapping {
    On,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct StepContext<'a> {
    pub canvas: Frame,
    pub snap: Option<SnapTargets<'a>>,
    pub snapping: Snapping,
    pub zoom: f64,
}

impl StepContext<'_> {
    pub fn reach(&self) -> f64 {
        SNAP_REACH / self.zoom
    }

    pub fn targets(&self, axis: Axis) -> &[f64] {
        self.snap.map_or(&[], |snap| snap.along(axis))
    }

    pub fn snap_edge(&self, axis: Axis, value: f64) -> Option<Snapped> {
        snap_axis(
            self.targets(axis),
            &frame_lines(self.canvas, axis),
            &[value],
            self.reach(),
        )
    }
}

pub fn frame_lines(frame: Frame, axis: Axis) -> [f64; 3] {
    match axis {
        Axis::X => [frame.x, frame.x + frame.width / 2.0, frame.x + frame.width],
        Axis::Y => [
            frame.y,
            frame.y + frame.height / 2.0,
            frame.y + frame.height,
        ],
    }
}

fn nearest(sorted: &[f64], value: f64) -> f64 {
    let lo = sorted.partition_point(|&v| v < value);
    let mut best = f64::NAN;
    let mut gap = f64::INFINITY;
    for i in [lo.checked_sub(1), Some(lo)].into_iter().flatten() {
        let Some(&v) = sorted.get(i) else { continue };
        let d = (v - value).abs();
        if d < gap {
            gap = d;
            best = v;
        }
    }
    best
}

pub fn snap_axis(targets: &[f64], frame: &[f64], edges: &[f64], reach: f64) -> Option<Snapped> {
    let mut best = None;
    let mut gap = reach;
    for &edge in edges {
        if !targets.is_empty() {
            let hit = nearest(targets, edge);
            let d = (hit - edge).abs();
            if d <= gap {
                gap = d;
                best = Some(Snapped {
                    delta: hit - edge,
                    at: hit,
                });
            }
        }
        for &target in frame {
            let d = (target - edge).abs();
            if d <= gap {
                gap = d;
                best = Some(Snapped {
                    delta: target - edge,
                    at: target,
                });
            }
        }
    }
    best
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PointSnap {
    pub at: Point,
    pub x: Option<f64>,
    pub y: Option<f64>,
}

pub fn snap_point(
    targets: SnapTargets<'_>,
    canvas: Option<Frame>,
    at: Point,
    zoom: f64,
) -> PointSnap {
    let reach = SNAP_REACH / zoom;
    let lines = |axis| canvas.map(|frame| frame_lines(frame, axis));
    let sx = snap_axis(
        targets.xs,
        lines(Axis::X).as_ref().map_or(&[], |l| l),
        &[at.x],
        reach,
    );
    let sy = snap_axis(
        targets.ys,
        lines(Axis::Y).as_ref().map_or(&[], |l| l),
        &[at.y],
        reach,
    );
    PointSnap {
        at: Point::new(sx.map_or(at.x, |s| s.at), sy.map_or(at.y, |s| s.at)),
        x: sx.map(|s| s.at),
        y: sy.map(|s| s.at),
    }
}
