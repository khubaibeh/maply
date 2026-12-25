use std::collections::HashSet;

use kurbo::{Point, QuadBez, Vec2};
use mappd_geom::bezier::{allowance, auto_tangent, bend_cubic, bend_quad, split_cubic, split_quad};
use mappd_geom::num::hypot;
use mappd_model::doc::{PathData, Segment};
use mappd_model::engine::HandleSide;

use crate::build::node;
use crate::edit::{
    BEND_GAIN_LIMIT, Changed, Coupling, EditProblem, EditResult, Remap, chain, neighbours, patched,
    shift_key, unique,
};
use crate::meta::{ALIAS_BIT, Mode};
use crate::topology::{Patch, PathQuery, Topology, other_side, slot_of, unit};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct HandleRef {
    pub node: usize,
    pub side: HandleSide,
}

fn reject(problem: EditProblem) -> EditResult {
    EditResult::Rejected(problem)
}

fn shared_quads(topo: &Topology<'_>, patch: &mut Patch<'_, '_>, set: &[usize]) -> Vec<usize> {
    let members: HashSet<usize> = set.iter().copied().collect();
    let mut shared = Vec::new();
    for &node in set {
        for segment in [topo.incoming(node), topo.outgoing(node)]
            .into_iter()
            .flatten()
        {
            if topo.tag(segment) != Segment::Quad {
                continue;
            }
            match topo.ends(segment) {
                Some((from, to)) if members.contains(&from) && members.contains(&to) => {
                    shared.push(segment)
                }
                _ => patch.elevate_quad(segment),
            }
        }
    }
    unique(shared)
}

fn map_handles(
    patch: &mut Patch<'_, '_>,
    set: &[usize],
    shared: &[usize],
    map: impl Fn(Point) -> Point,
) {
    for &node in set {
        if let Some(a) = patch
            .incoming(node)
            .filter(|a| patch.tag(*a) == Segment::Cubic)
        {
            let h = patch.control(a, 1);
            patch.set_control(a, 1, map(h));
        }
        if let Some(b) = patch
            .outgoing(node)
            .filter(|b| patch.tag(*b) == Segment::Cubic)
        {
            let h = patch.control(b, 0);
            patch.set_control(b, 0, map(h));
        }
    }
    for &segment in shared {
        let q = patch.control(segment, 0);
        patch.set_control(segment, 0, map(q));
    }
}

pub fn move_nodes(topo: &Topology<'_>, nodes: &[usize], d: Vec2) -> EditResult {
    let set = unique(nodes.iter().copied().filter(|node| topo.is_node(*node)));
    if set.is_empty() || (d.x == 0.0 && d.y == 0.0) {
        return EditResult::Unchanged;
    }
    let mut patch = Patch::new(topo);
    let shared = shared_quads(topo, &mut patch, &set);
    map_handles(&mut patch, &set, &shared, |h| {
        Point::new(h.x + d.x, h.y + d.y)
    });
    for &node in &set {
        patch.move_point(node, d);
    }
    let around = neighbours(&patch, &set);
    patch.reconcile(around);
    patched(patch, set, Vec::new(), None)
}

pub fn transform_nodes(
    topo: &Topology<'_>,
    nodes: &[usize],
    scale: Vec2,
    offset: Vec2,
) -> EditResult {
    let set = unique(nodes.iter().copied().filter(|node| topo.is_node(*node)));
    if set.is_empty() {
        return EditResult::Unchanged;
    }
    let map = |v: Point| Point::new(offset.x + v.x * scale.x, offset.y + v.y * scale.y);
    let mut patch = Patch::new(topo);
    let shared = shared_quads(topo, &mut patch, &set);
    map_handles(&mut patch, &set, &shared, map);
    for &node in &set {
        let p = patch.point(node);
        let q = map(p);
        patch.move_point(node, Vec2::new(q.x - p.x, q.y - p.y));
    }
    let around = neighbours(&patch, &set);
    patch.reconcile(around);
    patched(patch, set, Vec::new(), None)
}

pub fn handle_segment(view: &impl PathQuery, handle: HandleRef) -> Option<usize> {
    match handle.side {
        HandleSide::In => view.incoming(handle.node),
        HandleSide::Out => view.outgoing(handle.node),
    }
}

pub fn handle_at(view: &impl PathQuery, handle: HandleRef) -> Option<Point> {
    view.handle(handle_segment(view, handle)?, handle.side)
}

pub fn set_handle(
    topo: &Topology<'_>,
    handle: HandleRef,
    target: Point,
    coupling: Coupling,
) -> EditResult {
    if !topo.is_node(handle.node) {
        return reject(EditProblem::PointGone);
    }
    let Some(segment) = handle_segment(topo, handle).filter(|segment| topo.curved(*segment)) else {
        return reject(EditProblem::NoHandle);
    };
    if topo
        .handle(segment, handle.side)
        .is_some_and(|current| current.x == target.x && current.y == target.y)
    {
        return EditResult::Unchanged;
    }
    let mut patch = Patch::new(topo);
    let p = patch.point(handle.node);
    let other = HandleRef {
        node: handle.node,
        side: other_side(handle.side),
    };
    let other_segment = handle_segment(&patch, other);
    let mode = patch.mode(handle.node);
    patch.set_handle(segment, handle.side, target);
    if coupling == Coupling::Independent {
        patch.set_mode(handle.node, Mode::Corner);
    } else if mode.linked()
        && let Some(other_segment) = other_segment.filter(|s| patch.curved(*s))
        && let Some(across) = patch.handle(other_segment, other.side)
        && let Some(dir) = unit(Vec2::new(target.x - p.x, target.y - p.y))
    {
        let length = if mode == Mode::Symmetric {
            hypot(target.x - p.x, target.y - p.y)
        } else {
            hypot(across.x - p.x, across.y - p.y)
        };
        patch.set_handle(
            other_segment,
            other.side,
            Point::new(p.x - dir.x * length, p.y - dir.y * length),
        );
    }
    patch.reconcile([handle.node]);
    patched(patch, vec![handle.node], Vec::new(), Some(handle.node))
}

pub fn move_handle(
    topo: &Topology<'_>,
    handle: HandleRef,
    d: Vec2,
    coupling: Coupling,
) -> EditResult {
    let Some(at) = handle_at(topo, handle) else {
        return reject(EditProblem::NoHandle);
    };
    set_handle(topo, handle, Point::new(at.x + d.x, at.y + d.y), coupling)
}

fn side_segment(view: &impl PathQuery, node: usize, side: HandleSide) -> Option<usize> {
    match side {
        HandleSide::In => view.incoming(node),
        HandleSide::Out => view.outgoing(node),
    }
}

fn neighbour_point(view: &impl PathQuery, node: usize, side: HandleSide) -> Option<Point> {
    let (from, to) = view.ends(side_segment(view, node, side)?)?;
    Some(view.point(match side {
        HandleSide::In => from,
        HandleSide::Out => to,
    }))
}

fn chord_to(view: &impl PathQuery, node: usize, side: HandleSide) -> f64 {
    let p = view.point(node);
    neighbour_point(view, node, side).map_or(0.0, |q| hypot(q.x - p.x, q.y - p.y))
}

fn ensure_curve(patch: &mut Patch<'_, '_>, segment: Option<usize>) -> bool {
    let Some(segment) = segment else { return false };
    patch.line_to_curve(segment);
    patch.elevate_quad(segment);
    patch.tag(segment) == Segment::Cubic
}

fn place_handle(patch: &mut Patch<'_, '_>, node: usize, side: HandleSide, dir: Vec2, length: f64) {
    let segment = side_segment(patch, node, side);
    if !ensure_curve(patch, segment) {
        return;
    }
    let Some(segment) = segment else { return };
    let p = patch.point(node);
    let sign = match side {
        HandleSide::In => -1.0,
        HandleSide::Out => 1.0,
    };
    patch.set_control(
        segment,
        slot_of(side),
        Point::new(p.x + dir.x * length * sign, p.y + dir.y * length * sign),
    );
}

fn auto_direction(view: &impl PathQuery, node: usize) -> Option<Vec2> {
    let t = auto_tangent(
        neighbour_point(view, node, HandleSide::In),
        view.point(node),
        neighbour_point(view, node, HandleSide::Out),
    )?;
    unit(t)
}

pub fn pull_handle(topo: &Topology<'_>, node: usize, side: HandleSide) -> EditResult {
    if !topo.is_node(node) {
        return reject(EditProblem::PointGone);
    }
    if side_segment(topo, node, side).is_none_or(|segment| topo.tag(segment) == Segment::Close) {
        return reject(EditProblem::NoSegment);
    }
    let Some(dir) = auto_direction(topo, node) else {
        return reject(EditProblem::NoDirection);
    };
    let mut patch = Patch::new(topo);
    let length = chord_to(&patch, node, side) / 3.0;
    place_handle(&mut patch, node, side, dir, length);
    patch.reconcile([node]);
    patched(patch, vec![node], Vec::new(), Some(node))
}

pub fn retract_handles(topo: &Topology<'_>, nodes: &[usize]) -> EditResult {
    let mut patch = Patch::new(topo);
    for &node in nodes {
        if !topo.is_node(node) {
            continue;
        }
        let p = topo.point(node);
        if let Some(a) = patch.incoming(node).filter(|a| patch.curved(*a)) {
            patch.set_handle(a, HandleSide::In, p);
        }
        if let Some(b) = patch.outgoing(node).filter(|b| patch.curved(*b)) {
            patch.set_handle(b, HandleSide::Out, p);
        }
    }
    patched(patch, nodes.to_vec(), Vec::new(), None)
}

fn bare(view: &impl PathQuery, node: usize) -> bool {
    let p = view.point(node);
    let flat = |h: Option<Point>| h.is_none_or(|h| h.x == p.x && h.y == p.y);
    flat(view.in_handle(node)) && flat(view.out_handle(node))
}

pub fn convert_nodes(
    topo: &Topology<'_>,
    nodes: &[usize],
    mode: Mode,
    focus: Option<HandleRef>,
) -> EditResult {
    let auto: HashSet<usize> = nodes
        .iter()
        .copied()
        .filter(|node| topo.is_node(*node) && bare(topo, *node))
        .collect();
    convert_with(topo, nodes, mode, focus, &auto)
}

fn convert_with(
    topo: &Topology<'_>,
    nodes: &[usize],
    mode: Mode,
    focus: Option<HandleRef>,
    auto: &HashSet<usize>,
) -> EditResult {
    if mode != Mode::Corner {
        let mut edges = Vec::new();
        for &node in nodes {
            if !topo.is_node(node) || topo.mode(node) == mode || !bare(topo, node) {
                continue;
            }
            for segment in [topo.incoming(node), topo.outgoing(node)]
                .into_iter()
                .flatten()
            {
                if topo.tag(segment) == Segment::Close {
                    edges.push(segment);
                }
            }
        }
        let edges = unique(edges);
        if let Some((curved, after)) = curve_closing(topo, &edges) {
            let shift = |key: usize| shift_key(&after, key);
            let moved: HashSet<usize> = auto.iter().map(|node| shift(*node)).collect();
            let next_focus = focus.map(|focus| HandleRef {
                node: shift(focus.node),
                ..focus
            });
            let next_nodes: Vec<usize> = nodes.iter().map(|node| shift(*node)).collect();
            let next_topo = Topology::new(&curved.path);
            let next = convert_with(&next_topo, &next_nodes, mode, next_focus, &moved);
            return match next {
                EditResult::Changed(next) => EditResult::Changed(Changed {
                    remap: curved.remap.then(next.remap),
                    ..next
                }),
                EditResult::Unchanged | EditResult::Rejected(_) => EditResult::Changed(Changed {
                    nodes: nodes.to_vec(),
                    ..curved
                }),
            };
        }
    }
    let mut patch = Patch::new(topo);
    for &node in nodes {
        if !topo.is_node(node) {
            continue;
        }
        if mode == Mode::Corner {
            patch.set_mode(node, Mode::Corner);
            continue;
        }
        if mode.linked() && topo.mode(node) == mode {
            continue;
        }
        let focus_side = focus
            .filter(|focus| focus.node == node)
            .map(|focus| focus.side);
        align_node(&mut patch, node, mode, focus_side, auto.contains(&node));
        patch.set_mode(node, mode);
    }
    patch.reconcile(nodes.iter().copied());
    patched(patch, nodes.to_vec(), Vec::new(), None)
}

fn length_to(h: Option<Point>, p: Point) -> f64 {
    h.map_or(0.0, |h| hypot(h.x - p.x, h.y - p.y))
}

fn align_node(
    patch: &mut Patch<'_, '_>,
    node: usize,
    mode: Mode,
    focus_side: Option<HandleSide>,
    auto: bool,
) {
    let p = patch.point(node);
    let in_segment = patch.incoming(node);
    let out_segment = patch.outgoing(node);
    let a = patch.in_handle(node);
    let b = patch.out_handle(node);
    let la = length_to(a, p);
    let lb = length_to(b, p);
    let (Some(in_segment), Some(out_segment)) = (in_segment, out_segment) else {
        let (side, segment, length) = match in_segment {
            None => (HandleSide::Out, out_segment, lb),
            Some(_) => (HandleSide::In, in_segment, la),
        };
        let Some(segment) = segment else { return };
        if length > 0.0 || patch.tag(segment) == Segment::Close {
            return;
        }
        if let Some(dir) = auto_direction(patch, node) {
            let length = chord_to(patch, node, side) / 3.0;
            place_handle(patch, node, side, dir, length);
        }
        return;
    };
    if auto || (la == 0.0 && lb == 0.0) {
        let Some(dir) = auto_direction(patch, node) else {
            return;
        };
        if patch.tag(in_segment) != Segment::Close {
            let length = chord_to(patch, node, HandleSide::In) / 3.0;
            place_handle(patch, node, HandleSide::In, dir, length);
        }
        if patch.tag(out_segment) != Segment::Close {
            let length = chord_to(patch, node, HandleSide::Out) / 3.0;
            place_handle(patch, node, HandleSide::Out, dir, length);
        }
        if mode == Mode::Symmetric {
            equalize(patch, node);
        }
        return;
    }
    let ua = a
        .filter(|_| la != 0.0)
        .map(|a| Vec2::new((p.x - a.x) / la, (p.y - a.y) / la));
    let ub = b
        .filter(|_| lb != 0.0)
        .map(|b| Vec2::new((b.x - p.x) / lb, (b.y - p.y) / lb));
    let mut dir = match (ua, ub) {
        (Some(ua), Some(ub)) => unit(Vec2::new(ua.x + ub.x, ua.y + ub.y)),
        _ => ua.or(ub),
    };
    if dir.is_none() {
        let focused = match focus_side {
            Some(HandleSide::In) => ua,
            Some(HandleSide::Out) => ub,
            None => None,
        };
        let across = match (
            neighbour_point(patch, node, HandleSide::In),
            neighbour_point(patch, node, HandleSide::Out),
        ) {
            (Some(prev), Some(next)) => unit(Vec2::new(next.x - prev.x, next.y - prev.y)),
            _ => None,
        };
        dir = focused.or(ub).or(across);
    }
    let Some(dir) = dir else { return };
    if a.is_some() && la > 0.0 {
        patch.set_handle(
            in_segment,
            HandleSide::In,
            Point::new(p.x - dir.x * la, p.y - dir.y * la),
        );
    }
    if b.is_some() && lb > 0.0 {
        patch.set_handle(
            out_segment,
            HandleSide::Out,
            Point::new(p.x + dir.x * lb, p.y + dir.y * lb),
        );
    }
    if mode == Mode::Symmetric {
        equalize(patch, node);
    }
}

fn equalize(patch: &mut Patch<'_, '_>, node: usize) {
    let p = patch.point(node);
    let (Some(in_segment), Some(out_segment)) = (patch.incoming(node), patch.outgoing(node)) else {
        return;
    };
    let (Some(a), Some(b)) = (patch.in_handle(node), patch.out_handle(node)) else {
        return;
    };
    let la = hypot(a.x - p.x, a.y - p.y);
    let lb = hypot(b.x - p.x, b.y - p.y);
    let length = (la + lb) / 2.0;
    if length == 0.0 {
        return;
    }
    let dir = if la > 0.0 {
        Vec2::new((p.x - a.x) / la, (p.y - a.y) / la)
    } else {
        Vec2::new((b.x - p.x) / lb, (b.y - p.y) / lb)
    };
    patch.set_handle(
        in_segment,
        HandleSide::In,
        Point::new(p.x - dir.x * length, p.y - dir.y * length),
    );
    patch.set_handle(
        out_segment,
        HandleSide::Out,
        Point::new(p.x + dir.x * length, p.y + dir.y * length),
    );
}

pub fn straighten(topo: &Topology<'_>, segments: &[usize]) -> EditResult {
    let mut patch = Patch::new(topo);
    let mut ends = Vec::new();
    for &segment in segments {
        if !topo.is_segment(segment) || !topo.curved(segment) {
            continue;
        }
        let Some((from, to)) = topo.ends(segment) else {
            continue;
        };
        let end = topo.point(segment);
        patch.set_tag(segment, Segment::Line);
        patch.set_control(segment, 0, end);
        patch.set_control(segment, 1, Point::ZERO);
        patch.set_control(segment, 2, Point::ZERO);
        ends.push(from);
        ends.push(to);
    }
    patch.reconcile(ends);
    patched(patch, Vec::new(), segments.to_vec(), None)
}

fn curve_closing(topo: &Topology<'_>, segments: &[usize]) -> Option<(Changed, Vec<usize>)> {
    match curve_segments(topo, segments) {
        EditResult::Changed(changed) => match &changed.remap {
            Remap::Shift { after } => {
                let after = after.clone();
                Some((changed, after))
            }
            _ => Some((changed, Vec::new())),
        },
        EditResult::Unchanged | EditResult::Rejected(_) => None,
    }
}

pub fn curve_segments(topo: &Topology<'_>, segments: &[usize]) -> EditResult {
    let valid = |tag: Segment| {
        move |segment: &usize| topo.is_segment(*segment) && topo.tag(*segment) == tag
    };
    let closing: Vec<usize> = segments
        .iter()
        .copied()
        .filter(valid(Segment::Close))
        .collect();
    let lines: Vec<usize> = segments
        .iter()
        .copied()
        .filter(valid(Segment::Line))
        .collect();
    if closing.is_empty() && lines.is_empty() {
        return EditResult::Unchanged;
    }
    let mut patch = Patch::new(topo);
    for &segment in &lines {
        patch.line_to_curve(segment);
    }
    let mut path = patch.build();
    if closing.is_empty() {
        return EditResult::Changed(Changed {
            path,
            remap: Remap::Same,
            nodes: Vec::new(),
            segments: segments.to_vec(),
            focus: None,
            fallback: false,
        });
    }
    let mut order = closing.clone();
    order.sort_unstable_by(|a, b| b.cmp(a));
    for z in order {
        let Some(contour) = topo.contour(z) else {
            continue;
        };
        let a = topo.point(contour.last);
        let b = topo.point(contour.start);
        let c1 = Point::new(a.x + (b.x - a.x) / 3.0, a.y + (b.y - a.y) / 3.0);
        let c2 = Point::new(a.x + (b.x - a.x) * 2.0 / 3.0, a.y + (b.y - a.y) * 2.0 / 3.0);
        path.nodes.splice(
            z..z + 1,
            [
                node(Segment::Cubic, &[c1, c2, b], ALIAS_BIT),
                node(Segment::Close, &[], 0),
            ],
        );
    }
    let mut after = closing;
    after.sort_unstable();
    let segments = segments
        .iter()
        .map(|segment| shift_key(&after, *segment))
        .collect();
    EditResult::Changed(Changed {
        path,
        remap: Remap::Shift { after },
        nodes: Vec::new(),
        segments,
        focus: None,
        fallback: false,
    })
}

pub fn bend_allowed(topo: &Topology<'_>, segment: usize, t: f64) -> bool {
    if !topo.is_segment(segment) {
        return false;
    }
    let gain = if topo.tag(segment) == Segment::Quad {
        bend_quad(t, Vec2::new(1.0, 0.0)).gain
    } else {
        bend_cubic(t, Vec2::new(1.0, 0.0)).gain
    };
    gain <= BEND_GAIN_LIMIT
}

pub fn bend_segment(
    topo: &Topology<'_>,
    segment: usize,
    t: f64,
    d: Vec2,
    coupling: Coupling,
) -> EditResult {
    if !topo.is_segment(segment) {
        return reject(EditProblem::SegmentGone);
    }
    if topo.tag(segment) == Segment::Close {
        let curved = match curve_segments(topo, &[segment]) {
            EditResult::Changed(curved) => curved,
            other => return other,
        };
        let next_topo = Topology::new(&curved.path);
        return match bend_segment(&next_topo, segment, t, d, coupling) {
            EditResult::Changed(next) => EditResult::Changed(Changed {
                remap: curved.remap,
                ..next
            }),
            other => other,
        };
    }
    if !bend_allowed(topo, segment, t) {
        return reject(EditProblem::NearEnd);
    }
    let tag = topo.tag(segment);
    if d.x == 0.0 && d.y == 0.0 {
        return EditResult::Unchanged;
    }
    let Some((from, to)) = topo.ends(segment) else {
        return reject(EditProblem::SegmentGone);
    };
    let mut patch = Patch::new(topo);
    if tag == Segment::Quad {
        let solve = bend_quad(t, d);
        let q = patch.control(segment, 0);
        patch.set_control(segment, 0, Point::new(q.x + solve.d.x, q.y + solve.d.y));
    } else {
        if tag == Segment::Line {
            patch.line_to_curve(segment);
        }
        let solve = bend_cubic(t, d);
        let c1 = patch.control(segment, 0);
        let c2 = patch.control(segment, 1);
        patch.set_control(segment, 0, Point::new(c1.x + solve.d1.x, c1.y + solve.d1.y));
        patch.set_control(segment, 1, Point::new(c2.x + solve.d2.x, c2.y + solve.d2.y));
    }
    if coupling == Coupling::Linked {
        couple(&mut patch, from, HandleSide::Out);
        couple(&mut patch, to, HandleSide::In);
    }
    patch.reconcile([from, to]);
    patched(patch, Vec::new(), vec![segment], None)
}

fn couple(patch: &mut Patch<'_, '_>, node: usize, moved: HandleSide) {
    let mode = patch.mode(node);
    if !mode.linked() {
        return;
    }
    let p = patch.point(node);
    let grabbed = match moved {
        HandleSide::In => patch.in_handle(node),
        HandleSide::Out => patch.out_handle(node),
    };
    let side = other_side(moved);
    let Some(grabbed) = grabbed else { return };
    let Some(other_segment) = side_segment(patch, node, side).filter(|s| patch.curved(*s)) else {
        return;
    };
    let Some(other) = patch.handle(other_segment, side) else {
        return;
    };
    let Some(dir) = unit(Vec2::new(grabbed.x - p.x, grabbed.y - p.y)) else {
        return;
    };
    let length = if mode == Mode::Symmetric {
        hypot(grabbed.x - p.x, grabbed.y - p.y)
    } else {
        hypot(other.x - p.x, other.y - p.y)
    };
    patch.set_handle(
        other_segment,
        side,
        Point::new(p.x - dir.x * length, p.y - dir.y * length),
    );
}

pub fn bend_reach(topo: &Topology<'_>, segment: usize, coupling: Coupling) -> Vec<usize> {
    let mut out = vec![segment];
    if coupling == Coupling::Independent || !topo.is_segment(segment) {
        return out;
    }
    let Some((from, to)) = topo.ends(segment) else {
        return out;
    };
    if topo.mode(from).linked()
        && let Some(s) = topo.incoming(from).filter(|s| topo.curved(*s))
    {
        out.push(s);
    }
    if topo.mode(to).linked()
        && let Some(s) = topo.outgoing(to).filter(|s| topo.curved(*s))
    {
        out.push(s);
    }
    unique(out)
}

fn split_rows(
    topo: &Topology<'_>,
    segment: usize,
    t: f64,
    a: Point,
    b: Point,
) -> Option<[mappd_model::doc::Node; 2]> {
    let tail = topo.meta(segment);
    let mode_of = |supported: bool| {
        if supported {
            Mode::Smooth
        } else {
            Mode::Corner
        }
    };
    Some(match topo.tag(segment) {
        Segment::Cubic => {
            let (l, r) = split_cubic(&topo.cubic(segment)?, t);
            let tol = allowance(
                [l.p0, l.p1, l.p2, l.p3, r.p0, r.p1, r.p2, r.p3]
                    .into_iter()
                    .flat_map(|p| [p.x, p.y]),
            );
            let supported = hypot(l.p3.x - l.p2.x, l.p3.y - l.p2.y) > tol
                && hypot(r.p1.x - r.p0.x, r.p1.y - r.p0.y) > tol;
            [
                node(
                    Segment::Cubic,
                    &[l.p1, l.p2, l.p3],
                    mode_of(supported).bits(),
                ),
                node(Segment::Cubic, &[r.p1, r.p2, r.p3], tail),
            ]
        }
        Segment::Quad => {
            let q = topo.control(segment, 0);
            let (l, r) = split_quad(&QuadBez::new(a, q, b), t);
            let tol = allowance(
                [l.p0, l.p1, l.p2, r.p0, r.p1, r.p2]
                    .into_iter()
                    .flat_map(|p| [p.x, p.y]),
            );
            let supported = hypot(l.p2.x - l.p1.x, l.p2.y - l.p1.y) > tol
                && hypot(r.p1.x - r.p0.x, r.p1.y - r.p0.y) > tol;
            [
                node(Segment::Quad, &[l.p1, l.p2], mode_of(supported).bits()),
                node(Segment::Quad, &[r.p1, r.p2], tail),
            ]
        }
        tag => {
            let x = Point::new(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
            let first = node(Segment::Line, &[x], Mode::Corner.bits());
            if tag == Segment::Close {
                [first, node(Segment::Close, &[], 0)]
            } else {
                [first, node(Segment::Line, &[b], tail)]
            }
        }
    })
}

pub fn insert_point(topo: &Topology<'_>, segment: usize, t: f64) -> EditResult {
    if !topo.is_segment(segment) {
        return reject(EditProblem::SegmentGone);
    }
    if !(t > 0.0 && t < 1.0) {
        return reject(EditProblem::OutsideSegment);
    }
    let Some((from, to)) = topo.ends(segment) else {
        return reject(EditProblem::SegmentGone);
    };
    let (a, b) = (topo.point(from), topo.point(to));
    let Some(rows) = split_rows(topo, segment, t, a, b) else {
        return reject(EditProblem::SegmentGone);
    };
    let mut nodes = topo.path().nodes.clone();
    nodes.splice(segment..segment + 1, rows);
    let path = PathData { nodes };
    let remap = Remap::Insert { at: segment };
    let settled = Topology::new(&path);
    let mut patch = Patch::new(&settled);
    patch.reconcile([from, to].into_iter().filter_map(|key| remap.apply(key)));
    let built = patch.build();
    EditResult::Changed(Changed {
        path: built,
        remap,
        nodes: vec![segment],
        segments: Vec::new(),
        focus: Some(segment),
        fallback: false,
    })
}

pub fn pull_pair(topo: &Topology<'_>, node: usize, target: Point) -> EditResult {
    if !topo.is_node(node) {
        return reject(EditProblem::PointGone);
    }
    let incident: Vec<usize> = [topo.incoming(node), topo.outgoing(node)]
        .into_iter()
        .flatten()
        .collect();
    if incident.is_empty() {
        return reject(EditProblem::PointNoSegment);
    }
    let p = topo.point(node);
    if p.x == target.x && p.y == target.y {
        return EditResult::Unchanged;
    }
    let curved = curve_segments(topo, &incident).changed();
    let owned = curved.as_ref().map(|curved| Topology::new(&curved.path));
    let base = owned.as_ref().unwrap_or(topo);
    let at = curved
        .as_ref()
        .and_then(|curved| curved.remap.apply(node))
        .unwrap_or(node);
    let mut patch = Patch::new(base);
    for segment in [patch.incoming(at), patch.outgoing(at)] {
        if segment.is_some() {
            ensure_curve(&mut patch, segment);
        }
    }
    let mirror = Point::new(2.0 * p.x - target.x, 2.0 * p.y - target.y);
    let out = patch.outgoing(at);
    let into = patch.incoming(at);
    if let Some(out) = out {
        patch.set_control(out, 0, target);
    }
    if let Some(into) = into {
        patch.set_control(into, 1, if out.is_some() { mirror } else { target });
    }
    patch.set_mode(at, Mode::Symmetric);
    let around = neighbours(&patch, &[at]);
    patch.reconcile(around);
    let result = patched(patch, vec![at], Vec::new(), Some(at));
    let Some(curved) = curved else { return result };
    match result {
        EditResult::Changed(_) => chain(curved, result),
        EditResult::Unchanged | EditResult::Rejected(_) => EditResult::Changed(Changed {
            nodes: vec![at],
            focus: Some(at),
            ..curved
        }),
    }
}
