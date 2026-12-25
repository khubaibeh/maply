use mappd_geom::frame::Frame;
use mappd_geom::num::{max, min};

use crate::snap::frame_lines;

pub const GUIDE_CAP: usize = 400;

const GUIDE_EPS: f64 = 0.01;

const GUIDE_SPAN: f64 = 4000.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Axis {
    X,
    Y,
}

impl Axis {
    pub fn cross(self) -> Axis {
        match self {
            Axis::X => Axis::Y,
            Axis::Y => Axis::X,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Guide {
    pub axis: Axis,
    pub at: f64,
    pub from: f64,
    pub to: f64,
}

pub(crate) fn drop_axis(guides: &mut Vec<Guide>, axis: Axis) {
    guides.retain(|guide| guide.axis != axis);
}

fn on_line(frame: Frame, axis: Axis, at: f64) -> bool {
    frame_lines(frame, axis)
        .iter()
        .any(|line| (line - at).abs() < GUIDE_EPS)
}

fn strip(guide: &Guide, span: f64) -> Frame {
    let length = guide.to - guide.from + span * 2.0;
    match guide.axis {
        Axis::X => Frame::new(
            guide.at - GUIDE_EPS,
            guide.from - span,
            GUIDE_EPS * 2.0,
            length,
        ),
        Axis::Y => Frame::new(
            guide.from - span,
            guide.at - GUIDE_EPS,
            length,
            GUIDE_EPS * 2.0,
        ),
    }
}

pub fn extend_guides<I>(
    guides: &[Guide],
    canvas: Frame,
    zoom: f64,
    mut search: impl FnMut(Frame) -> I,
) -> Vec<Guide>
where
    I: IntoIterator<Item = Option<Frame>>,
{
    let span = GUIDE_SPAN / zoom;
    guides
        .iter()
        .map(|guide| {
            let cross = guide.axis.cross();
            let (mut from, mut to) = (guide.from, guide.to);
            if on_line(canvas, guide.axis, guide.at) {
                let [c0, _, c1] = frame_lines(canvas, cross);
                from = min(from, c0);
                to = max(to, c1);
            }
            let mut near = None;
            let mut gap = f64::INFINITY;
            for rect in search(strip(guide, span))
                .into_iter()
                .take(GUIDE_CAP)
                .flatten()
            {
                if !on_line(rect, guide.axis, guide.at) {
                    continue;
                }
                let [r0, _, r1] = frame_lines(rect, cross);
                let d = if r1 < guide.from {
                    guide.from - r1
                } else if r0 > guide.to {
                    r0 - guide.to
                } else {
                    0.0
                };
                if d < gap {
                    gap = d;
                    near = Some(rect);
                }
            }
            if let Some(rect) = near {
                let [r0, _, r1] = frame_lines(rect, cross);
                from = min(from, r0);
                to = max(to, r1);
            }
            Guide { from, to, ..*guide }
        })
        .collect()
}
