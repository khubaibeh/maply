use std::collections::{HashMap, HashSet};

use kurbo::{CubicBez, Point, QuadBez, Vec2};
use mappd_geom::bezier::{
    FitInput, Sample, cubic_at, elevate, fit_fixed_tangents, inverse_cubic, inverse_quad,
};
use mappd_geom::num::{hypot, max, min};
use mappd_model::doc::{Node, PathData, Segment};

use crate::build::node;
use crate::edit::{Changed, EditProblem, EditResult, Remap, unique};
use crate::meta::{ALIAS_BIT, Mode};
use crate::records::{active, same_record};
use crate::topology::{Contour, Patch, PathQuery, Topology, unit};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Curve {
    Line,
    Close,
    Quad(Point),
    Cubic(Point, Point),
}

impl Curve {
    const fn straight(self) -> bool {
        matches!(self, Self::Line | Self::Close)
    }

    const fn interior(self) -> Self {
        match self {
            Self::Close => Self::Line,
            curve => curve,
        }
    }

    const fn reversed(self) -> Self {
        match self {
            Self::Cubic(c1, c2) => Self::Cubic(c2, c1),
            curve => curve,
        }
    }

    fn controls(&self) -> Vec<Point> {
        match *self {
            Self::Line | Self::Close => Vec::new(),
            Self::Quad(q) => vec![q],
            Self::Cubic(c1, c2) => vec![c1, c2],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DraftKnot {
    pub point: Point,
    pub mode: Mode,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DraftShape {
    pub knots: Vec<DraftKnot>,
    pub spans: Vec<Curve>,
    pub closed: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ContinueBase {
    pub contour: usize,
    pub reversed: bool,
    pub knots: Vec<DraftKnot>,
    pub spans: Vec<Curve>,
    pub in_handle: Option<Point>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Rejoin {
    Plain,
    Fit,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Knot {
    key: Option<usize>,
    point: Point,
    mode: Mode,
}

impl Knot {
    const fn unkeyed(self) -> Self {
        Self { key: None, ..self }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Span {
    key: Option<usize>,
    curve: Curve,
}

impl Span {
    const fn fresh(curve: Curve) -> Self {
        Self { key: None, curve }
    }

    const fn interior(self) -> Self {
        Self {
            curve: self.curve.interior(),
            ..self
        }
    }

    const fn reversed(self) -> Self {
        Self {
            curve: self.curve.reversed(),
            ..self
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
struct Shape {
    knots: Vec<Knot>,
    spans: Vec<Span>,
    closed: bool,
}

fn curve_at(view: &impl PathQuery, key: usize) -> Curve {
    match view.tag(key) {
        Segment::Cubic => Curve::Cubic(view.control(key, 0), view.control(key, 1)),
        Segment::Quad => Curve::Quad(view.control(key, 0)),
        Segment::Close => Curve::Close,
        Segment::Move | Segment::Line => Curve::Line,
    }
}

fn shape_of(view: &impl PathQuery, contour: &Contour) -> Shape {
    Shape {
        knots: view
            .nodes_of(contour)
            .into_iter()
            .map(|key| Knot {
                key: Some(key),
                point: view.point(key),
                mode: view.mode(key),
            })
            .collect(),
        spans: view
            .segments_of(contour)
            .into_iter()
            .map(|key| Span {
                key: Some(key),
                curve: curve_at(view, key),
            })
            .collect(),
        closed: contour.close.is_some(),
    }
}

fn draft_shape(draft: &DraftShape) -> Shape {
    Shape {
        knots: draft
            .knots
            .iter()
            .map(|knot| Knot {
                key: None,
                point: knot.point,
                mode: knot.mode,
            })
            .collect(),
        spans: draft
            .spans
            .iter()
            .map(|curve| Span::fresh(*curve))
            .collect(),
        closed: draft.closed,
    }
}

struct Written {
    rows: Vec<Node>,
    knots: Vec<usize>,
    spans: Vec<usize>,
}

fn write_shapes(shapes: &[Shape]) -> Written {
    let mut written = Written {
        rows: Vec::new(),
        knots: Vec::new(),
        spans: Vec::new(),
    };
    for shape in shapes {
        let Some(first) = shape.knots.first() else {
            continue;
        };
        written.knots.push(written.rows.len());
        written
            .rows
            .push(node(Segment::Move, &[first.point], first.mode.bits()));
        for (i, span) in shape.spans.iter().enumerate() {
            let closing = shape.closed && i == shape.spans.len() - 1;
            let end = if closing { first } else { &shape.knots[i + 1] };
            written.spans.push(written.rows.len());
            if closing && span.curve == Curve::Close {
                written.rows.push(node(Segment::Close, &[], 0));
                continue;
            }
            if !closing {
                written.knots.push(written.rows.len());
            }
            let segment = match span.curve {
                Curve::Line | Curve::Close => Segment::Line,
                Curve::Quad(_) => Segment::Quad,
                Curve::Cubic(..) => Segment::Cubic,
            };
            let mut points = span.curve.controls();
            points.push(end.point);
            written.rows.push(node(
                segment,
                &points,
                if closing { ALIAS_BIT } else { end.mode.bits() },
            ));
            if closing {
                written.rows.push(node(Segment::Close, &[], 0));
            }
        }
    }
    written
}

fn reverse_shape(shape: &Shape) -> Shape {
    if shape.closed {
        let mut knots = vec![shape.knots[0]];
        knots.extend(shape.knots[1..].iter().rev());
        let spans = shape
            .spans
            .iter()
            .rev()
            .map(|span| span.interior().reversed())
            .collect();
        return Shape {
            knots,
            spans,
            closed: true,
        };
    }
    Shape {
        knots: shape.knots.iter().rev().copied().collect(),
        spans: shape
            .spans
            .iter()
            .rev()
            .map(|span| span.interior().reversed())
            .collect(),
        closed: false,
    }
}

fn rotate_shape(shape: &Shape, at: usize) -> Shape {
    if !shape.closed || at == 0 {
        return shape.clone();
    }
    let n = shape.knots.len();
    let knots = (0..n).map(|i| shape.knots[(at + i) % n]).collect();
    let spans = (0..n)
        .map(|i| {
            let span = shape.spans[(at + i) % n];
            if i == n - 1 { span } else { span.interior() }
        })
        .collect();
    Shape {
        knots,
        spans,
        closed: true,
    }
}

struct Rebuilt {
    path: PathData,
    from: usize,
    remap: Remap,
    written: Written,
}

fn rebuild(topo: &Topology<'_>, first: usize, last: usize, shapes: &[Shape]) -> Option<Rebuilt> {
    let from = topo.contours()[first].start;
    let to = topo.contours()[last].end();
    let written = write_shapes(shapes);
    let mut spans = HashMap::new();
    let mut knots = HashMap::new();
    let (mut k, mut s) = (0, 0);
    for shape in shapes.iter().filter(|shape| !shape.knots.is_empty()) {
        for knot in &shape.knots {
            if let Some(key) = knot.key {
                knots.insert(key, from + written.knots[k]);
            }
            k += 1;
        }
        for span in &shape.spans {
            if let Some(key) = span.key {
                spans.insert(key, from + written.spans[s]);
            }
            s += 1;
        }
    }
    let path = write_range(topo.path(), from, to, &written.rows)?;
    let delta = written.rows.len() as isize - (to - from) as isize;
    let mut keys = spans;
    keys.extend(knots);
    Some(Rebuilt {
        path,
        from,
        remap: Remap::Range {
            from,
            to,
            delta,
            keys,
        },
        written,
    })
}

fn write_range(path: &PathData, from: usize, to: usize, next: &[Node]) -> Option<PathData> {
    let old = &path.nodes[from..to];
    let (n, m) = (old.len(), next.len());
    let same = |i: usize, j: usize| same_record(&old[i], &next[j], active(&old[i]).len());
    let mut head = 0;
    while head < n && head < m && same(head, head) {
        head += 1;
    }
    let mut tail = 0;
    while tail < n - head && tail < m - head && same(n - 1 - tail, m - 1 - tail) {
        tail += 1;
    }
    if head == n && head == m {
        return None;
    }
    let mut nodes = path.nodes.clone();
    nodes.splice(
        from + head..from + n - tail,
        next[head..m - tail].iter().copied(),
    );
    Some(PathData { nodes })
}

struct Picked {
    nodes: Vec<usize>,
    segments: Vec<usize>,
    focus: Option<usize>,
}

fn finish_shapes(
    topo: &Topology<'_>,
    first: usize,
    last: usize,
    shapes: &[Shape],
    reconcile: &[usize],
    fallback: bool,
    pick: impl FnOnce(&Rebuilt) -> Picked,
) -> EditResult {
    let Some(rebuilt) = rebuild(topo, first, last, shapes) else {
        return EditResult::Unchanged;
    };
    let settled = Topology::new(&rebuilt.path);
    let mut patch = Patch::new(&settled);
    patch.reconcile(reconcile.iter().filter_map(|key| rebuilt.remap.apply(*key)));
    let path = patch.build();
    let chosen = pick(&rebuilt);
    EditResult::Changed(Changed {
        path,
        remap: rebuilt.remap,
        nodes: chosen.nodes,
        segments: chosen.segments,
        focus: chosen.focus,
        fallback,
    })
}

fn span_cubic(span: &Span, a: &Knot, b: &Knot) -> CubicBez {
    match span.curve {
        Curve::Cubic(c1, c2) => CubicBez::new(a.point, c1, c2, b.point),
        Curve::Quad(q) => elevate(&QuadBez::new(a.point, q, b.point)),
        Curve::Line | Curve::Close => CubicBez::new(a.point, a.point, b.point, b.point),
    }
}

fn extent(span: &Span, a: &Knot, b: &Knot) -> bool {
    if a.point.x != b.point.x || a.point.y != b.point.y {
        return true;
    }
    span.curve
        .controls()
        .iter()
        .any(|c| c.x != a.point.x || c.y != a.point.y)
}

fn usable(options: [Vec2; 3]) -> Option<Vec2> {
    options.into_iter().find(|v| v.x != 0.0 || v.y != 0.0)
}

fn inverse_run(run: &[Span], knots: &[Knot]) -> Option<Curve> {
    if run.len() < 2 {
        return None;
    }
    match run[0].curve {
        Curve::Cubic(..) => {
            if !run
                .iter()
                .all(|span| matches!(span.curve, Curve::Cubic(..)))
            {
                return None;
            }
            let mut current = span_cubic(&run[0], &knots[0], &knots[1]);
            for i in 1..run.len() {
                let next = span_cubic(&run[i], &knots[i], &knots[i + 1]);
                current = inverse_cubic(&current, &next)?.0;
            }
            Some(Curve::Cubic(current.p1, current.p2))
        }
        Curve::Quad(_) => {
            let quad = |i: usize| match run[i].curve {
                Curve::Quad(q) => Some(QuadBez::new(knots[i].point, q, knots[i + 1].point)),
                Curve::Line | Curve::Close | Curve::Cubic(..) => None,
            };
            let mut current = quad(0)?;
            for i in 1..run.len() {
                current = inverse_quad(&current, &quad(i)?)?.0;
            }
            Some(Curve::Quad(current.p1))
        }
        Curve::Line | Curve::Close => None,
    }
}

const SAMPLES_PER_SPAN: usize = 16;

fn reconnect(run: &[Span], knots: &[Knot], rejoin: Rejoin) -> (Span, bool) {
    let a = knots[0];
    let b = knots[knots.len() - 1];
    if run.iter().all(|span| span.curve.straight()) {
        return (Span::fresh(Curve::Line), false);
    }
    if let Some(exact) = inverse_run(run, knots) {
        return (Span::fresh(exact), false);
    }
    let first_cubic = span_cubic(&run[0], &knots[0], &knots[1]);
    let last_span = &run[run.len() - 1];
    let last_cubic = span_cubic(last_span, &knots[knots.len() - 2], &b);
    let c1 = if run[0].curve.straight() {
        a.point
    } else {
        first_cubic.p1
    };
    let c2 = if last_span.curve.straight() {
        b.point
    } else {
        last_cubic.p2
    };
    let plain = Span::fresh(Curve::Cubic(c1, c2));
    if rejoin == Rejoin::Plain {
        return (plain, false);
    }
    let mut points = Vec::new();
    let mut lengths = Vec::new();
    let mut total = 0.0;
    let mut prev = a.point;
    for (i, span) in run.iter().enumerate() {
        let c = span_cubic(span, &knots[i], &knots[i + 1]);
        for k in 1..=SAMPLES_PER_SPAN {
            let p = cubic_at(&c, k as f64 / SAMPLES_PER_SPAN as f64);
            total += hypot(p.x - prev.x, p.y - prev.y);
            prev = p;
            if i == run.len() - 1 && k == SAMPLES_PER_SPAN {
                continue;
            }
            points.push(p);
            lengths.push(total);
        }
    }
    let samples: Vec<Sample> = points
        .into_iter()
        .zip(lengths)
        .map(|(point, length)| Sample {
            t: if total > 0.0 { length / total } else { 0.0 },
            point,
        })
        .collect();
    let from_a = |p: Point| Vec2::new(p.x - a.point.x, p.y - a.point.y);
    let from_b = |p: Point| Vec2::new(p.x - b.point.x, p.y - b.point.y);
    let start_tangent = usable([
        from_a(first_cubic.p1),
        from_a(first_cubic.p2),
        from_a(first_cubic.p3),
    ]);
    let end_tangent = usable([
        from_b(last_cubic.p2),
        from_b(last_cubic.p1),
        from_b(last_cubic.p0),
    ]);
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (
        f64::INFINITY,
        f64::INFINITY,
        f64::NEG_INFINITY,
        f64::NEG_INFINITY,
    );
    for (i, span) in run.iter().enumerate() {
        let c = span_cubic(span, &knots[i], &knots[i + 1]);
        for p in [c.p0, c.p1, c.p2, c.p3] {
            min_x = min(min_x, p.x);
            max_x = max(max_x, p.x);
            min_y = min(min_y, p.y);
            max_y = max(max_y, p.y);
        }
    }
    let fitted = fit_fixed_tangents(&FitInput {
        samples: &samples,
        start: a.point,
        end: b.point,
        start_tangent,
        end_tangent,
        bound: hypot(max_x - min_x, max_y - min_y),
    });
    match fitted {
        Some(fitted) => (Span::fresh(Curve::Cubic(fitted.p1, fitted.p2)), false),
        None => (plain, true),
    }
}

fn note(ends: &mut Vec<usize>, head: &Knot, tail: &Knot) {
    ends.extend(head.key.into_iter().chain(tail.key));
}

struct Pruned {
    shape: Option<Shape>,
    fallback: bool,
    ends: Vec<usize>,
}

fn prune_shape(shape: &Shape, selected: impl Fn(Option<usize>) -> bool, rejoin: Rejoin) -> Pruned {
    let n = shape.knots.len();
    let keep: Vec<bool> = shape.knots.iter().map(|knot| !selected(knot.key)).collect();
    let survivors = keep.iter().filter(|kept| **kept).count();
    if survivors == n {
        return Pruned {
            shape: Some(shape.clone()),
            fallback: false,
            ends: Vec::new(),
        };
    }
    if survivors == 0 {
        return Pruned {
            shape: None,
            fallback: false,
            ends: Vec::new(),
        };
    }
    let mut fallback = false;
    let mut ends = Vec::new();
    if !shape.closed {
        let lo = keep.iter().position(|kept| *kept).unwrap_or(0);
        let hi = keep.iter().rposition(|kept| *kept).unwrap_or(0);
        let mut knots = vec![shape.knots[lo]];
        let mut spans = Vec::new();
        let mut i = lo;
        while i < hi {
            let mut j = i + 1;
            while !keep[j] {
                j += 1;
            }
            if j == i + 1 {
                spans.push(shape.spans[i]);
            } else {
                let (joined, fell) = reconnect(&shape.spans[i..j], &shape.knots[i..=j], rejoin);
                fallback |= fell;
                spans.push(joined);
                note(&mut ends, &shape.knots[i], &shape.knots[j]);
            }
            knots.push(shape.knots[j]);
            i = j;
        }
        let shape = (!spans.is_empty()).then_some(Shape {
            knots,
            spans,
            closed: false,
        });
        return Pruned {
            shape,
            fallback,
            ends,
        };
    }
    let start = keep.iter().position(|kept| *kept).unwrap_or(0);
    let rotated = rotate_shape(shape, start);
    let rkeep: Vec<bool> = rotated
        .knots
        .iter()
        .map(|knot| !selected(knot.key))
        .collect();
    let mut knots = vec![rotated.knots[0]];
    let mut spans = Vec::new();
    let mut i = 0;
    while i < n {
        let mut j = i + 1;
        while j < n && !rkeep[j] {
            j += 1;
        }
        let target = j % n;
        let closing = j >= n;
        if j == i + 1 {
            spans.push(rotated.spans[i]);
        } else {
            let mut around: Vec<Knot> = rotated.knots[i..j.min(n)].to_vec();
            around.push(if closing {
                rotated.knots[0]
            } else {
                rotated.knots[j]
            });
            let (joined, fell) = reconnect(&rotated.spans[i..j], &around, rejoin);
            fallback |= fell;
            let head = rotated.knots[i];
            let tail = rotated.knots[target];
            if closing && survivors == 1 && !extent(&joined, &head, &tail) {
                return Pruned {
                    shape: None,
                    fallback,
                    ends,
                };
            }
            let joined = if closing && joined.curve == Curve::Line && survivors > 1 {
                Span {
                    curve: Curve::Close,
                    ..joined
                }
            } else {
                joined
            };
            spans.push(joined);
            note(&mut ends, &head, &tail);
        }
        if !closing {
            knots.push(rotated.knots[j]);
        }
        i = j;
    }
    Pruned {
        shape: Some(Shape {
            knots,
            spans,
            closed: true,
        }),
        fallback,
        ends,
    }
}

fn selected_contours(topo: &Topology<'_>, keys: &[usize]) -> Vec<usize> {
    let mut out: Vec<usize> = unique(keys.iter().filter_map(|key| topo.contour_index(*key)));
    out.sort_unstable();
    out
}

pub fn delete_points(topo: &Topology<'_>, nodes: &[usize], rejoin: Rejoin) -> EditResult {
    let set: HashSet<usize> = nodes
        .iter()
        .copied()
        .filter(|node| topo.is_node(*node))
        .collect();
    let Some(&highest) = set.iter().max() else {
        return EditResult::Unchanged;
    };
    let keys: Vec<usize> = set.iter().copied().collect();
    let contours = selected_contours(topo, &keys);
    let (first, last) = (contours[0], contours[contours.len() - 1]);
    let mut shapes = Vec::new();
    let mut ends = Vec::new();
    let mut fallback = false;
    for c in first..=last {
        let shape = shape_of(topo, &topo.contours()[c]);
        if !contours.contains(&c) {
            shapes.push(shape);
            continue;
        }
        let pruned = prune_shape(
            &shape,
            |key| key.is_some_and(|key| set.contains(&key)),
            rejoin,
        );
        fallback |= pruned.fallback;
        ends.extend(pruned.ends);
        shapes.extend(pruned.shape);
    }
    let order = topo.all_nodes();
    finish_shapes(topo, first, last, &shapes, &ends, fallback, |rebuilt| {
        let at = order.iter().position(|node| *node == highest).unwrap_or(0);
        let survivor = |node: &&usize| !set.contains(*node);
        let after = order[at + 1..]
            .iter()
            .filter(survivor)
            .find_map(|node| rebuilt.remap.apply(*node));
        let focus = after.or_else(|| {
            order[..at]
                .iter()
                .rev()
                .filter(survivor)
                .find_map(|node| rebuilt.remap.apply(*node))
        });
        Picked {
            nodes: Vec::new(),
            segments: Vec::new(),
            focus,
        }
    })
}

fn split_runs(shape: &Shape, cut: &impl Fn(Option<usize>) -> bool) -> Vec<Shape> {
    let n = shape.knots.len();
    if !shape.closed {
        let mut out = Vec::new();
        let mut knots = vec![shape.knots[0]];
        let mut spans = Vec::new();
        for (i, span) in shape.spans.iter().enumerate() {
            if cut(span.key) {
                if !spans.is_empty() {
                    out.push(Shape {
                        knots,
                        spans,
                        closed: false,
                    });
                }
                knots = vec![shape.knots[i + 1]];
                spans = Vec::new();
                continue;
            }
            spans.push(*span);
            knots.push(shape.knots[i + 1]);
        }
        if !spans.is_empty() {
            out.push(Shape {
                knots,
                spans,
                closed: false,
            });
        }
        return out;
    }
    let Some(d) = shape.spans.iter().position(|span| cut(span.key)) else {
        return vec![shape.clone()];
    };
    let mut knots = Vec::with_capacity(n + 1);
    let mut spans = Vec::with_capacity(n);
    for i in 0..=n {
        let at = (d + 1 + i) % n;
        knots.push(if i == n {
            shape.knots[at].unkeyed()
        } else {
            shape.knots[at]
        });
        if i < n {
            spans.push(shape.spans[at].interior());
        }
    }
    split_runs(
        &Shape {
            knots,
            spans,
            closed: false,
        },
        cut,
    )
}

pub fn delete_segments(topo: &Topology<'_>, segments: &[usize]) -> EditResult {
    let set: HashSet<usize> = segments
        .iter()
        .copied()
        .filter(|segment| topo.is_segment(*segment))
        .collect();
    if set.is_empty() {
        return EditResult::Unchanged;
    }
    let keys: Vec<usize> = set.iter().copied().collect();
    let contours = selected_contours(topo, &keys);
    let (first, last) = (contours[0], contours[contours.len() - 1]);
    let cut = |key: Option<usize>| key.is_some_and(|key| set.contains(&key));
    let mut shapes = Vec::new();
    for c in first..=last {
        let shape = shape_of(topo, &topo.contours()[c]);
        if contours.contains(&c) {
            shapes.extend(split_runs(&shape, &cut));
        } else {
            shapes.push(shape);
        }
    }
    finish_shapes(topo, first, last, &shapes, &[], false, |_| Picked {
        nodes: Vec::new(),
        segments: Vec::new(),
        focus: None,
    })
}

pub fn can_open(topo: &Topology<'_>, node: usize) -> bool {
    topo.is_node(node) && topo.incoming(node).is_some() && topo.outgoing(node).is_some()
}

pub fn open_at(topo: &Topology<'_>, node: usize) -> EditResult {
    if !can_open(topo, node) {
        return EditResult::Rejected(EditProblem::NeedsTwoSides);
    }
    let Some(c) = topo.contour_index(node) else {
        return EditResult::Rejected(EditProblem::NeedsTwoSides);
    };
    let shape = shape_of(topo, &topo.contours()[c]);
    let at = shape
        .knots
        .iter()
        .position(|knot| knot.key == Some(node))
        .unwrap_or(0);
    let shapes = if shape.closed {
        let rotated = rotate_shape(&shape, at);
        let mut knots = rotated.knots.clone();
        knots.push(rotated.knots[0].unkeyed());
        vec![Shape {
            knots,
            spans: rotated.spans.iter().map(|span| span.interior()).collect(),
            closed: false,
        }]
    } else {
        let mut tail = vec![shape.knots[at].unkeyed()];
        tail.extend(&shape.knots[at + 1..]);
        vec![
            Shape {
                knots: shape.knots[..=at].to_vec(),
                spans: shape.spans[..at].to_vec(),
                closed: false,
            },
            Shape {
                knots: tail,
                spans: shape.spans[at..].to_vec(),
                closed: false,
            },
        ]
    };
    let closed = shape.closed;
    finish_shapes(topo, c, c, &shapes, &[], false, |rebuilt| {
        let knots = &rebuilt.written.knots;
        let fresh = if closed {
            knots.last().copied()
        } else {
            knots.get(at + 1).copied()
        };
        let moved = rebuilt.remap.apply(node);
        Picked {
            nodes: moved
                .into_iter()
                .chain(fresh.map(|index| rebuilt.from + index))
                .collect(),
            segments: Vec::new(),
            focus: moved,
        }
    })
}

fn merged_mode(a: &Knot, b: &Knot) -> Mode {
    if !a.mode.linked() || !b.mode.linked() {
        return Mode::Corner;
    }
    if a.mode == Mode::Symmetric && b.mode == Mode::Symmetric {
        Mode::Symmetric
    } else {
        Mode::Smooth
    }
}

fn picked_ends(keys: &[usize]) -> impl FnOnce(&Rebuilt) -> Picked + '_ {
    move |rebuilt| Picked {
        nodes: keys
            .iter()
            .filter_map(|key| rebuilt.remap.apply(*key))
            .collect(),
        segments: Vec::new(),
        focus: keys.first().and_then(|key| rebuilt.remap.apply(*key)),
    }
}

pub fn join_ends(topo: &Topology<'_>, a: usize, b: usize) -> EditResult {
    if a == b || !topo.is_end(a) || !topo.is_end(b) {
        return EditResult::Rejected(EditProblem::TwoEnds);
    }
    let (Some(ca), Some(cb)) = (topo.contour_index(a), topo.contour_index(b)) else {
        return EditResult::Rejected(EditProblem::TwoEnds);
    };
    let (pa, pb) = (topo.point(a), topo.point(b));
    let coincident = pa.x == pb.x && pa.y == pb.y;
    if ca == cb {
        let shape = shape_of(topo, &topo.contours()[ca]);
        let head = shape.knots[0];
        let tail = shape.knots[shape.knots.len() - 1];
        let (closed, ends) = if coincident {
            let mut knots = vec![Knot {
                mode: merged_mode(&head, &tail),
                ..head
            }];
            knots.extend(&shape.knots[1..shape.knots.len() - 1]);
            (
                Shape {
                    knots,
                    spans: shape.spans.clone(),
                    closed: true,
                },
                head.key.into_iter().collect::<Vec<_>>(),
            )
        } else {
            let mut spans = shape.spans.clone();
            spans.push(Span::fresh(Curve::Close));
            (
                Shape {
                    knots: shape.knots.clone(),
                    spans,
                    closed: true,
                },
                head.key.into_iter().chain(tail.key).collect(),
            )
        };
        return finish_shapes(topo, ca, ca, &[closed], &ends, false, picked_ends(&ends));
    }
    let (lo, hi) = (ca.min(cb), ca.max(cb));
    let (first, second) = if ca < cb { (a, b) } else { (b, a) };
    let mut x = shape_of(topo, &topo.contours()[lo]);
    let mut y = shape_of(topo, &topo.contours()[hi]);
    if x.knots[0].key == Some(first) && x.knots.len() > 1 {
        x = reverse_shape(&x);
    }
    if y.knots[y.knots.len() - 1].key == Some(second) && y.knots.len() > 1 {
        y = reverse_shape(&y);
    }
    let mut keys = vec![first, second];
    let joined = if coincident {
        let tail = x.knots[x.knots.len() - 1];
        let head = y.knots[0];
        let mut knots = x.knots[..x.knots.len() - 1].to_vec();
        knots.push(Knot {
            mode: merged_mode(&tail, &head),
            ..tail
        });
        knots.extend(&y.knots[1..]);
        keys.pop();
        Shape {
            knots,
            spans: [x.spans, y.spans].concat(),
            closed: false,
        }
    } else {
        let mut spans = x.spans;
        spans.push(Span::fresh(Curve::Line));
        spans.extend(y.spans);
        Shape {
            knots: [x.knots, y.knots].concat(),
            spans,
            closed: false,
        }
    };
    let mut shapes = vec![joined];
    shapes.extend((lo + 1..hi).map(|c| shape_of(topo, &topo.contours()[c])));
    finish_shapes(topo, lo, hi, &shapes, &keys, false, picked_ends(&keys))
}

pub fn close_contour(topo: &Topology<'_>, contour: usize) -> EditResult {
    let Some(found) = topo
        .contours()
        .get(contour)
        .filter(|found| found.close.is_none())
    else {
        return EditResult::Rejected(EditProblem::ContourClosed);
    };
    if found.last == found.start {
        return EditResult::Rejected(EditProblem::ContourEmpty);
    }
    join_ends(topo, found.start, found.last)
}

pub fn continue_base(topo: &Topology<'_>, node: usize) -> Option<ContinueBase> {
    if !topo.is_end(node) {
        return None;
    }
    let contour = topo.contour_index(node)?;
    let mut shape = shape_of(topo, &topo.contours()[contour]);
    let reversed = shape.knots[0].key == Some(node);
    if reversed {
        shape = reverse_shape(&shape);
    }
    let last = shape.spans.last()?;
    let end = shape.knots.last()?.point;
    let in_handle = match last.curve {
        Curve::Cubic(_, c2) => Some(c2),
        Curve::Quad(q) => Some(Point::new(
            end.x + (q.x - end.x) * 2.0 / 3.0,
            end.y + (q.y - end.y) * 2.0 / 3.0,
        )),
        Curve::Line | Curve::Close => None,
    };
    Some(ContinueBase {
        contour,
        reversed,
        knots: shape
            .knots
            .iter()
            .map(|knot| DraftKnot {
                point: knot.point,
                mode: knot.mode,
            })
            .collect(),
        spans: shape.spans.iter().map(|span| span.curve).collect(),
        in_handle,
    })
}

pub fn continue_handle(base: Point, mode: Mode, in_handle: Option<Point>, next: Point) -> Point {
    let Some(in_handle) = in_handle else {
        return base;
    };
    let (dx, dy) = (base.x - in_handle.x, base.y - in_handle.y);
    match mode {
        Mode::Symmetric => Point::new(base.x + dx, base.y + dy),
        Mode::Smooth => match unit(Vec2::new(dx, dy)) {
            Some(dir) => {
                let length = hypot(next.x - base.x, next.y - base.y) / 3.0;
                Point::new(base.x + dir.x * length, base.y + dir.y * length)
            }
            None => base,
        },
        Mode::Unspecified | Mode::Corner => base,
    }
}

pub fn replace_contour(topo: &Topology<'_>, contour: usize, draft: &DraftShape) -> EditResult {
    let Some(rebuilt) = rebuild(topo, contour, contour, &[draft_shape(draft)]) else {
        return EditResult::Unchanged;
    };
    let settled = Topology::new(&rebuilt.path);
    let mut patch = Patch::new(&settled);
    patch.reconcile(
        rebuilt
            .written
            .knots
            .iter()
            .map(|index| rebuilt.from + index),
    );
    EditResult::Changed(Changed {
        path: patch.build(),
        remap: rebuilt.remap,
        nodes: Vec::new(),
        segments: Vec::new(),
        focus: None,
        fallback: false,
    })
}

pub fn draft_records(draft: &DraftShape) -> Vec<Node> {
    write_shapes(&[draft_shape(draft)]).rows
}
