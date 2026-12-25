use std::borrow::Cow;

use kurbo::Point;
use mappd_geom::path::Ends;
use mappd_model::doc::{Node, PathData, Segment};

use crate::build::node;
use crate::meta::{ALIAS_BIT, MODE_BITS, RESERVED_META, end_slot, point_count};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum PathFault {
    Number,
    Meta,
    Alias,
    Grammar,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum MetaSource {
    Stored,
    Missing,
}

fn same_number(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}

fn same_point(a: Point, b: Point) -> bool {
    same_number(a.x, b.x) && same_number(a.y, b.y)
}

pub(crate) fn same_record(a: &Node, b: &Node, points: usize) -> bool {
    a.segment == b.segment
        && a.meta == b.meta
        && a.points[..points]
            .iter()
            .zip(&b.points[..points])
            .all(|(p, q)| same_point(*p, *q))
}

pub(crate) fn identical(a: &[Node], b: &[Node]) -> bool {
    a.len() == b.len() && a.iter().zip(b).all(|(p, q)| same_record(p, q, 3))
}

pub(crate) fn active(record: &Node) -> &[Point] {
    &record.points[..point_count(record.segment)]
}

pub fn path_fault(path: &PathData, source: MetaSource) -> Option<PathFault> {
    let mut start = Point::ZERO;
    let mut open = false;
    let mut alias = false;
    for record in &path.nodes {
        if active(record)
            .iter()
            .any(|p| !p.x.is_finite() || !p.y.is_finite())
        {
            return Some(PathFault::Number);
        }
        let meta = match source {
            MetaSource::Stored => record.meta,
            MetaSource::Missing => 0,
        };
        if meta & RESERVED_META != 0 {
            return Some(PathFault::Meta);
        }
        if alias && record.segment != Segment::Close {
            return Some(PathFault::Alias);
        }
        alias = false;
        match record.segment {
            Segment::Move => {
                if meta & ALIAS_BIT != 0 {
                    return Some(PathFault::Alias);
                }
                start = record.points[0];
                open = true;
                continue;
            }
            Segment::Close => {
                if meta != 0 {
                    return Some(PathFault::Meta);
                }
                open = false;
                continue;
            }
            Segment::Line | Segment::Cubic | Segment::Quad => {}
        }
        if source == MetaSource::Stored && !open {
            return Some(PathFault::Grammar);
        }
        if meta & ALIAS_BIT == 0 {
            continue;
        }
        if meta & MODE_BITS != 0 {
            return Some(PathFault::Alias);
        }
        let end = record.points[end_slot(record.segment)];
        if end.x != start.x || end.y != start.y {
            return Some(PathFault::Alias);
        }
        alias = true;
    }
    alias.then_some(PathFault::Alias)
}

fn kept(record: &Node, meta: u8) -> Node {
    node(record.segment, active(record), meta)
}

fn normalized_records(path: &PathData, ends: Ends) -> Vec<Node> {
    let mut out = Vec::with_capacity(path.nodes.len() + 1);
    let mut current = false;
    let mut open = false;
    let mut spans = false;
    let mut start = Point::ZERO;
    for record in &path.nodes {
        match record.segment {
            Segment::Move => {
                out.push(kept(record, record.meta));
                start = record.points[0];
                current = true;
                open = true;
                spans = false;
                continue;
            }
            Segment::Close => {
                if open && spans {
                    out.push(node(Segment::Close, &[], 0));
                }
                if current {
                    open = false;
                }
                continue;
            }
            Segment::Line | Segment::Cubic | Segment::Quad => {}
        }
        if !current {
            start = record.points[0];
            out.push(node(Segment::Move, &[start], 0));
            current = true;
            open = true;
            spans = false;
            if record.segment == Segment::Line {
                continue;
            }
        } else if !open {
            out.push(node(Segment::Move, &[start], 0));
            open = true;
        }
        out.push(kept(record, record.meta));
        spans = true;
    }
    if ends == Ends::Closed && open && spans {
        out.push(node(Segment::Close, &[], 0));
    }
    out
}

pub fn editable_path(path: &PathData, ends: Ends) -> Cow<'_, PathData> {
    let records = normalized_records(path, ends);
    let same = records.len() == path.nodes.len()
        && records
            .iter()
            .zip(&path.nodes)
            .all(|(a, b)| same_record(a, b, point_count(a.segment)));
    if same {
        Cow::Borrowed(path)
    } else {
        Cow::Owned(PathData { nodes: records })
    }
}

pub fn closed_of(path: &PathData) -> bool {
    path.nodes
        .last()
        .is_some_and(|node| node.segment == Segment::Close)
}
