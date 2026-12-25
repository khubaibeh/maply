use kurbo::Point;
use mappd_model::doc::{Node, PathData, Segment};

const MODE_BITS: u8 = 3;
const ALIAS_BIT: u8 = 4;
const RESERVED_META: u8 = 0xf8;

pub(crate) const SEGMENT_BYTES: usize = 50;

pub(crate) fn point_count(segment: Segment) -> usize {
    match segment {
        Segment::Move | Segment::Line => 1,
        Segment::Cubic => 3,
        Segment::Quad => 2,
        Segment::Close => 0,
    }
}

fn end_slot(segment: Segment) -> usize {
    match segment {
        Segment::Cubic => 2,
        Segment::Quad => 1,
        _ => 0,
    }
}

fn active(node: &Node, segment: Segment, meta: u8) -> Node {
    let count = point_count(segment);
    let mut points = [Point::ZERO; 3];
    points[..count].copy_from_slice(&node.points[..count]);
    Node {
        segment,
        points,
        meta,
    }
}

fn same_active(a: &Node, b: &Node) -> bool {
    let count = point_count(a.segment);
    a.segment == b.segment
        && a.meta == b.meta
        && a.points[..count]
            .iter()
            .zip(&b.points[..count])
            .all(|(p, q)| p.x.to_bits() == q.x.to_bits() && p.y.to_bits() == q.y.to_bits())
}

fn normalized_nodes(path: &PathData, legacy_closed: bool) -> Vec<Node> {
    let mut out: Vec<Node> = Vec::with_capacity(path.nodes.len() + 1);
    let mut current = false;
    let mut open = false;
    let mut spans = false;
    let mut start = Point::ZERO;
    let move_to = |out: &mut Vec<Node>, at: Point| {
        out.push(Node {
            segment: Segment::Move,
            points: [at, Point::ZERO, Point::ZERO],
            meta: 0,
        })
    };
    for node in &path.nodes {
        match node.segment {
            Segment::Move => {
                out.push(active(node, Segment::Move, node.meta));
                start = node.points[0];
                current = true;
                open = true;
                spans = false;
                continue;
            }
            Segment::Close => {
                if open && spans {
                    out.push(active(node, Segment::Close, 0));
                }
                if current {
                    open = false;
                }
                continue;
            }
            _ => {}
        }
        if !current {
            start = node.points[0];
            move_to(&mut out, start);
            current = true;
            open = true;
            spans = false;
            if node.segment == Segment::Line {
                continue;
            }
        } else if !open {
            move_to(&mut out, start);
            open = true;
        }
        out.push(active(node, node.segment, node.meta));
        spans = true;
    }
    if legacy_closed && open && spans {
        out.push(Node {
            segment: Segment::Close,
            points: [Point::ZERO; 3],
            meta: 0,
        });
    }
    out
}

pub(crate) enum Normalized {
    Same(PathData),
    Changed(PathData),
}

impl Normalized {
    pub(crate) fn path(self) -> PathData {
        match self {
            Normalized::Same(path) | Normalized::Changed(path) => path,
        }
    }
}

pub(crate) fn normalize(path: PathData, legacy_closed: bool) -> Normalized {
    let nodes = normalized_nodes(&path, legacy_closed);
    let same = nodes.len() == path.nodes.len()
        && nodes
            .iter()
            .zip(&path.nodes)
            .all(|(a, b)| same_active(a, b));
    if same {
        Normalized::Same(path)
    } else {
        Normalized::Changed(PathData { nodes })
    }
}

pub(crate) fn contour_ends(path: &PathData) -> bool {
    path.nodes
        .last()
        .is_some_and(|node| node.segment == Segment::Close)
}

pub(crate) fn is_sound(path: &PathData) -> bool {
    let mut start = Point::ZERO;
    let mut open = false;
    let mut alias = false;
    for node in &path.nodes {
        let count = point_count(node.segment);
        if !node.points[..count]
            .iter()
            .all(|p| p.x.is_finite() && p.y.is_finite())
        {
            return false;
        }
        if node.meta & RESERVED_META != 0 {
            return false;
        }
        if alias && node.segment != Segment::Close {
            return false;
        }
        alias = false;
        match node.segment {
            Segment::Move => {
                if node.meta & ALIAS_BIT != 0 {
                    return false;
                }
                start = node.points[0];
                open = true;
            }
            Segment::Close => {
                if node.meta != 0 {
                    return false;
                }
                open = false;
            }
            segment => {
                if !open {
                    return false;
                }
                if node.meta & ALIAS_BIT != 0 {
                    if node.meta & MODE_BITS != 0 || node.points[end_slot(segment)] != start {
                        return false;
                    }
                    alias = true;
                }
            }
        }
    }
    !alias
}
