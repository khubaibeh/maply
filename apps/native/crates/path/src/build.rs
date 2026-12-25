use kurbo::Point;
use mappd_model::doc::{Node, PathData, Segment};

use crate::meta::{ALIAS_BIT, Mode};

pub(crate) fn node(segment: Segment, points: &[Point], meta: u8) -> Node {
    let mut slots = [Point::ZERO; 3];
    for (slot, point) in slots.iter_mut().zip(points) {
        *slot = *point;
    }
    Node {
        segment,
        points: slots,
        meta,
    }
}

#[derive(Clone, Debug, Default)]
pub struct PathBuilder {
    nodes: Vec<Node>,
}

impl PathBuilder {
    pub fn new() -> Self {
        Self::default()
    }

    fn push(mut self, segment: Segment, points: &[Point], meta: u8) -> Self {
        self.nodes.push(node(segment, points, meta));
        self
    }

    pub fn move_to(self, p: impl Into<Point>, mode: Mode) -> Self {
        self.push(Segment::Move, &[p.into()], mode.bits())
    }

    pub fn line_to(self, p: impl Into<Point>, mode: Mode) -> Self {
        self.push(Segment::Line, &[p.into()], mode.bits())
    }

    pub fn cubic_to(
        self,
        c1: impl Into<Point>,
        c2: impl Into<Point>,
        p: impl Into<Point>,
        mode: Mode,
    ) -> Self {
        self.push(
            Segment::Cubic,
            &[c1.into(), c2.into(), p.into()],
            mode.bits(),
        )
    }

    pub fn quad_to(self, q: impl Into<Point>, p: impl Into<Point>, mode: Mode) -> Self {
        self.push(Segment::Quad, &[q.into(), p.into()], mode.bits())
    }

    pub fn cubic_home(
        self,
        c1: impl Into<Point>,
        c2: impl Into<Point>,
        p: impl Into<Point>,
    ) -> Self {
        self.push(Segment::Cubic, &[c1.into(), c2.into(), p.into()], ALIAS_BIT)
    }

    pub fn close(self) -> Self {
        self.push(Segment::Close, &[], 0)
    }

    pub fn build(self) -> PathData {
        PathData { nodes: self.nodes }
    }
}
