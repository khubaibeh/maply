use std::fmt;

use kurbo::Point;
use serde::{Deserialize, Serialize};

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

#[derive(Debug, PartialEq, Eq)]
pub enum PathError {
    BadTag(u8),
    CoordCount { tags: usize, coords: usize },
    MetaCount { tags: usize, meta: usize },
    MissingMeta,
}

impl fmt::Display for PathError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PathError::BadTag(t) => write!(f, "path tag {t} is not valid"),
            PathError::CoordCount { tags, coords } => write!(f, "{coords} coords for {tags} tags"),
            PathError::MetaCount { tags, meta } => write!(f, "{meta} meta bytes for {tags} tags"),
            PathError::MissingMeta => f.write_str("path has no meta"),
        }
    }
}

impl std::error::Error for PathError {}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(crate) struct PathWire {
    tags: Vec<u8>,
    coords: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    meta: Option<Vec<u8>>,
}

impl TryFrom<PathWire> for PathData {
    type Error = PathError;

    fn try_from(wire: PathWire) -> Result<PathData, PathError> {
        let count = wire.tags.len();
        if wire.coords.len() != count * 6 {
            return Err(PathError::CoordCount {
                tags: count,
                coords: wire.coords.len(),
            });
        }
        if let Some(meta) = &wire.meta
            && meta.len() != count
        {
            return Err(PathError::MetaCount {
                tags: count,
                meta: meta.len(),
            });
        }
        let nodes = wire
            .tags
            .iter()
            .zip(wire.coords.as_chunks::<6>().0)
            .enumerate()
            .map(|(i, (&tag, &[x0, y0, x1, y1, x2, y2]))| {
                let segment = Segment::from_code(tag).ok_or(PathError::BadTag(tag))?;
                let points = [Point::new(x0, y0), Point::new(x1, y1), Point::new(x2, y2)];
                let meta = wire.meta.as_ref().map_or(0, |m| m[i]);
                Ok(Node {
                    segment,
                    points,
                    meta,
                })
            })
            .collect::<Result<_, _>>()?;
        Ok(PathData { nodes })
    }
}

impl From<&PathData> for PathWire {
    fn from(path: &PathData) -> PathWire {
        PathWire {
            tags: path.nodes.iter().map(|n| n.segment.code()).collect(),
            coords: path
                .nodes
                .iter()
                .flat_map(|n| n.points.iter().flat_map(|p| [p.x, p.y]))
                .collect(),
            meta: Some(path.nodes.iter().map(|n| n.meta).collect()),
        }
    }
}
