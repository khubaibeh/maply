use kurbo::Point;
use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Segment {
    Move,
    Line,
    Cubic,
    Quad,
    Close,
}

impl Segment {
    pub const fn code(self) -> u8 {
        match self {
            Segment::Move => 0,
            Segment::Line => 1,
            Segment::Cubic => 2,
            Segment::Quad => 3,
            Segment::Close => 4,
        }
    }

    pub const fn from_code(code: u8) -> Option<Segment> {
        match code {
            0 => Some(Segment::Move),
            1 => Some(Segment::Line),
            2 => Some(Segment::Cubic),
            3 => Some(Segment::Quad),
            4 => Some(Segment::Close),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Node {
    pub segment: Segment,
    pub points: [Point; 3],
    pub meta: u8,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct PathData {
    pub nodes: Vec<Node>,
}

impl PathData {
    pub fn is_closed(&self) -> bool {
        self.nodes
            .last()
            .is_some_and(|node| node.segment == Segment::Close)
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct PathOut {
    tags: Vec<u8>,
    coords: Vec<f64>,
    meta: Vec<u8>,
}

impl From<&PathData> for PathOut {
    fn from(path: &PathData) -> PathOut {
        PathOut {
            tags: path.nodes.iter().map(|n| n.segment.code()).collect(),
            coords: path
                .nodes
                .iter()
                .flat_map(|n| n.points.iter().flat_map(|p| [p.x, p.y]))
                .collect(),
            meta: path.nodes.iter().map(|n| n.meta).collect(),
        }
    }
}
