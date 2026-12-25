use kurbo::{CubicBez, Point, QuadBez, Vec2};
use mappd_geom::bezier::{allowance, cubic_at, elevate, line_cubic, quad_at};
use mappd_geom::num::hypot;
use mappd_model::doc::{Node, PathData, Segment};
use mappd_model::engine::HandleSide;

use crate::meta::{ALIAS_BIT, MODE_BITS, Mode, end_slot, is_span};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Contour {
    pub start: usize,
    pub last: usize,
    pub close: Option<usize>,
    pub alias: bool,
}

impl Contour {
    pub const fn end(&self) -> usize {
        match self.close {
            Some(close) => close + 1,
            None => self.last + 1,
        }
    }

    const fn single(&self) -> bool {
        self.last == self.start
    }
}

pub(crate) const fn slot_of(side: HandleSide) -> usize {
    match side {
        HandleSide::In => 1,
        HandleSide::Out => 0,
    }
}

pub(crate) const fn other_side(side: HandleSide) -> HandleSide {
    match side {
        HandleSide::In => HandleSide::Out,
        HandleSide::Out => HandleSide::In,
    }
}

pub fn unit(v: Vec2) -> Option<Vec2> {
    let length = hypot(v.x, v.y);
    (length > 0.0 && length.is_finite()).then(|| Vec2::new(v.x / length, v.y / length))
}

pub fn mode_for(mode: Mode, p: Point, a: Point, b: Point) -> Mode {
    if !mode.linked() {
        return mode;
    }
    let (ax, ay) = (a.x - p.x, a.y - p.y);
    let (bx, by) = (b.x - p.x, b.y - p.y);
    let tol = allowance([p.x, p.y, a.x, a.y, b.x, b.y]);
    let la = hypot(ax, ay);
    let lb = hypot(bx, by);
    let opposite = la <= tol
        || lb <= tol
        || ((ax * by - ay * bx).abs() <= tol * (la + lb) && ax * bx + ay * by < 0.0);
    if !opposite {
        return Mode::Corner;
    }
    if mode == Mode::Symmetric && (la - lb).abs() > tol {
        return Mode::Smooth;
    }
    mode
}

pub trait PathQuery {
    fn records(&self) -> &[Node];

    fn contours(&self) -> &[Contour];

    fn contour_index(&self, key: usize) -> Option<usize>;

    fn count(&self) -> usize {
        self.records().len()
    }

    fn tag(&self, key: usize) -> Segment {
        self.records()[key].segment
    }

    fn meta(&self, key: usize) -> u8 {
        self.records()[key].meta
    }

    fn mode(&self, node: usize) -> Mode {
        Mode::of(self.meta(node))
    }

    fn contour(&self, key: usize) -> Option<&Contour> {
        self.contour_index(key).map(|at| &self.contours()[at])
    }

    fn point(&self, key: usize) -> Point {
        let record = &self.records()[key];
        record.points[end_slot(record.segment)]
    }

    fn control(&self, key: usize, slot: usize) -> Point {
        self.records()[key].points[slot]
    }

    fn is_node(&self, key: usize) -> bool {
        let Some(contour) = self.contour(key) else {
            return false;
        };
        match self.tag(key) {
            Segment::Move => key == contour.start,
            tag => is_span(tag) && !(contour.alias && key == contour.last),
        }
    }

    fn is_segment(&self, key: usize) -> bool {
        let Some(contour) = self.contour(key) else {
            return false;
        };
        if contour.single() {
            return false;
        }
        let tag = self.tag(key);
        is_span(tag) || (tag == Segment::Close && !contour.alias)
    }

    fn nodes_of(&self, contour: &Contour) -> Vec<usize> {
        let end = if contour.alias {
            contour.last - 1
        } else {
            contour.last
        };
        std::iter::once(contour.start)
            .chain(contour.start + 1..=end)
            .collect()
    }

    fn segments_of(&self, contour: &Contour) -> Vec<usize> {
        let mut out: Vec<usize> = (contour.start + 1..=contour.last).collect();
        if let Some(close) = contour.close
            && !contour.alias
            && contour.last > contour.start
        {
            out.push(close);
        }
        out
    }

    fn all_nodes(&self) -> Vec<usize> {
        self.contours()
            .iter()
            .flat_map(|contour| self.nodes_of(contour))
            .collect()
    }

    fn all_segments(&self) -> Vec<usize> {
        self.contours()
            .iter()
            .flat_map(|contour| self.segments_of(contour))
            .collect()
    }

    fn ends(&self, segment: usize) -> Option<(usize, usize)> {
        let contour = self.contour(segment)?;
        if self.tag(segment) == Segment::Move {
            return None;
        }
        Some(if self.tag(segment) == Segment::Close {
            (contour.last, contour.start)
        } else if contour.alias && segment == contour.last {
            (segment - 1, contour.start)
        } else {
            (segment - 1, segment)
        })
    }

    fn incoming(&self, node: usize) -> Option<usize> {
        let contour = self.contour(node)?;
        if node != contour.start {
            return Some(node);
        }
        let close = contour.close?;
        if contour.single() {
            return None;
        }
        Some(if contour.alias { contour.last } else { close })
    }

    fn outgoing(&self, node: usize) -> Option<usize> {
        let contour = self.contour(node)?;
        if node == contour.start {
            return (contour.last > contour.start).then_some(contour.start + 1);
        }
        if node < contour.last {
            return Some(node + 1);
        }
        contour.close.filter(|_| !contour.alias)
    }

    fn is_end(&self, node: usize) -> bool {
        let Some(contour) = self.contour(node) else {
            return false;
        };
        if contour.close.is_some() || contour.single() {
            return false;
        }
        node == contour.start || node == contour.last
    }

    fn curved(&self, segment: usize) -> bool {
        matches!(self.tag(segment), Segment::Cubic | Segment::Quad)
    }

    fn handle(&self, segment: usize, side: HandleSide) -> Option<Point> {
        match self.tag(segment) {
            Segment::Cubic => Some(self.control(segment, slot_of(side))),
            Segment::Quad => {
                let q = self.control(segment, 0);
                let (from, to) = self.ends(segment)?;
                let end = self.point(match side {
                    HandleSide::Out => from,
                    HandleSide::In => to,
                });
                Some(Point::new(
                    end.x + (q.x - end.x) * 2.0 / 3.0,
                    end.y + (q.y - end.y) * 2.0 / 3.0,
                ))
            }
            Segment::Move | Segment::Line | Segment::Close => None,
        }
    }

    fn in_handle(&self, node: usize) -> Option<Point> {
        self.handle(self.incoming(node)?, HandleSide::In)
    }

    fn out_handle(&self, node: usize) -> Option<Point> {
        self.handle(self.outgoing(node)?, HandleSide::Out)
    }

    fn cubic(&self, segment: usize) -> Option<CubicBez> {
        let (from, to) = self.ends(segment)?;
        let (a, b) = (self.point(from), self.point(to));
        Some(match self.tag(segment) {
            Segment::Cubic => {
                CubicBez::new(a, self.control(segment, 0), self.control(segment, 1), b)
            }
            Segment::Quad => elevate(&QuadBez::new(a, self.control(segment, 0), b)),
            Segment::Move | Segment::Line | Segment::Close => line_cubic(a, b),
        })
    }

    fn evaluate(&self, segment: usize, t: f64) -> Option<Point> {
        if self.tag(segment) == Segment::Quad {
            let (from, to) = self.ends(segment)?;
            return Some(quad_at(
                &QuadBez::new(self.point(from), self.control(segment, 0), self.point(to)),
                t,
            ));
        }
        Some(cubic_at(&self.cubic(segment)?, t))
    }

    fn fitted_mode(&self, node: usize) -> Mode {
        let mode = self.mode(node);
        if !mode.linked() {
            return mode;
        }
        match (self.in_handle(node), self.out_handle(node)) {
            (Some(a), Some(b)) => mode_for(mode, self.point(node), a, b),
            _ => mode,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Topology<'a> {
    path: &'a PathData,
    contours: Vec<Contour>,
    contour_of: Vec<Option<usize>>,
}

impl<'a> Topology<'a> {
    pub fn new(path: &'a PathData) -> Self {
        let records = &path.nodes;
        let n = records.len();
        let mut contours = Vec::new();
        let mut contour_of = vec![None; n];
        let mut i = 0;
        while i < n {
            if records[i].segment != Segment::Move {
                i += 1;
                continue;
            }
            let start = i;
            let mut j = i + 1;
            while j < n && is_span(records[j].segment) {
                j += 1;
            }
            let last = j - 1;
            let mut close = None;
            if j < n && records[j].segment == Segment::Close {
                close = Some(j);
                j += 1;
            }
            let alias = close.is_some() && last > start && records[last].meta & ALIAS_BIT != 0;
            for slot in &mut contour_of[start..j] {
                *slot = Some(contours.len());
            }
            contours.push(Contour {
                start,
                last,
                close,
                alias,
            });
            i = j;
        }
        Self {
            path,
            contours,
            contour_of,
        }
    }

    pub fn path(&self) -> &'a PathData {
        self.path
    }
}

impl PathQuery for Topology<'_> {
    fn records(&self) -> &[Node] {
        &self.path.nodes
    }

    fn contours(&self) -> &[Contour] {
        &self.contours
    }

    fn contour_index(&self, key: usize) -> Option<usize> {
        self.contour_of.get(key).copied().flatten()
    }
}

pub(crate) struct Patch<'t, 'a> {
    base: &'t Topology<'a>,
    nodes: Vec<Node>,
}

impl PathQuery for Patch<'_, '_> {
    fn records(&self) -> &[Node] {
        &self.nodes
    }

    fn contours(&self) -> &[Contour] {
        &self.base.contours
    }

    fn contour_index(&self, key: usize) -> Option<usize> {
        self.base.contour_index(key)
    }
}

impl<'t, 'a> Patch<'t, 'a> {
    pub(crate) fn new(base: &'t Topology<'a>) -> Self {
        Self {
            base,
            nodes: base.path.nodes.clone(),
        }
    }

    pub(crate) fn base(&self) -> &'t Topology<'a> {
        self.base
    }

    pub(crate) fn set_control(&mut self, key: usize, slot: usize, p: Point) {
        self.nodes[key].points[slot] = p;
    }

    pub(crate) fn set_tag(&mut self, key: usize, segment: Segment) {
        self.nodes[key].segment = segment;
    }

    pub(crate) fn set_mode(&mut self, node: usize, mode: Mode) {
        let record = &mut self.nodes[node];
        record.meta = (record.meta & !MODE_BITS) | mode.bits();
    }

    pub(crate) fn move_point(&mut self, node: usize, d: Vec2) {
        let p = self.point(node);
        self.set_control(
            node,
            end_slot(self.tag(node)),
            Point::new(p.x + d.x, p.y + d.y),
        );
        if let Some(contour) = self.contour(node).copied()
            && node == contour.start
            && contour.alias
        {
            let q = self.point(contour.last);
            self.set_control(
                contour.last,
                end_slot(self.tag(contour.last)),
                Point::new(q.x + d.x, q.y + d.y),
            );
        }
    }

    fn rewrite_as_cubic(&mut self, segment: usize) {
        let Some(c) = self.cubic(segment) else { return };
        self.set_tag(segment, Segment::Cubic);
        self.set_control(segment, 0, c.p1);
        self.set_control(segment, 1, c.p2);
        self.set_control(segment, 2, c.p3);
    }

    pub(crate) fn elevate_quad(&mut self, segment: usize) {
        if self.tag(segment) == Segment::Quad {
            self.rewrite_as_cubic(segment);
        }
    }

    pub(crate) fn line_to_curve(&mut self, segment: usize) {
        if self.tag(segment) == Segment::Line {
            self.rewrite_as_cubic(segment);
        }
    }

    pub(crate) fn set_handle(&mut self, segment: usize, side: HandleSide, p: Point) {
        self.elevate_quad(segment);
        if self.tag(segment) == Segment::Cubic {
            self.set_control(segment, slot_of(side), p);
        }
    }

    pub(crate) fn reconcile(&mut self, nodes: impl IntoIterator<Item = usize>) {
        for node in nodes {
            if !self.is_node(node) {
                continue;
            }
            let mode = self.fitted_mode(node);
            if mode != self.mode(node) {
                self.set_mode(node, mode);
            }
        }
    }

    pub(crate) fn build(self) -> PathData {
        PathData { nodes: self.nodes }
    }
}
