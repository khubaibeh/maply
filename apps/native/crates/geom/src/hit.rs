use kurbo::{CubicBez, PathEl, Point};

use crate::bezier::{
    Budget, elevate, flatness, hull_box, nearest_on_cubic, segment_nearest, split_cubic,
};
use crate::frame::Frame;
use crate::num::{hypot, max};
use crate::path::{Ends, Span, spans};
use crate::rotation::{corners_of, polygons_meet, turn_point};
use crate::shape::{Fill, Paint, Shape};

pub const PICK_BUDGET: u32 = 20_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PathPick {
    Hit,
    Miss,
    Unresolved,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Marquee {
    Inside,
    Touch,
}

struct Pick {
    p: Point,
    reach: f64,
    fill_reach: f64,
    tolerance: f64,
    stroke: bool,
    fill: bool,
    hit: bool,
    crossings: u64,
    budget: Budget,
    unresolved: bool,
    subpath: Point,
    last: Point,
    open: bool,
}

impl Pick {
    fn cross_line(&mut self, a: Point, b: Point) {
        let ly = self.p.y;
        if (a.y > ly) != (b.y > ly) && self.p.x < ((b.x - a.x) * (ly - a.y)) / (b.y - a.y) + a.x {
            self.crossings += 1;
        }
    }

    fn edge_line(&mut self, a: Point, b: Point, stroked: bool) {
        let d = segment_nearest(self.p, a, b).distance;
        if stroked && self.stroke && d <= self.reach {
            self.hit = true;
        }
        if self.fill && d <= self.fill_reach {
            self.hit = true;
        }
    }

    fn cross_cubic(&mut self, c: CubicBez) {
        let mut stack = vec![c];
        let limit = self.tolerance / 4.0;
        let ly = self.p.y;
        while let Some(item) = stack.pop() {
            if !self.budget.spend() {
                self.unresolved = true;
                return;
            }
            let hull = hull_box(&item);
            if ly < hull.y0 || ly > hull.y1 || hull.x1 <= self.p.x {
                continue;
            }
            if hull.x0 > self.p.x {
                if (item.p0.y > ly) != (item.p3.y > ly) {
                    self.crossings += 1;
                }
                continue;
            }
            if flatness(&item) <= limit || hull.x1 - hull.x0 < 1e-12 {
                self.cross_line(item.p0, item.p3);
                continue;
            }
            let (left, right) = split_cubic(&item, 0.5);
            stack.extend([right, left]);
        }
    }

    fn edge_cubic(&mut self, c: CubicBez) {
        let reach = max(
            if self.stroke { self.reach } else { 0.0 },
            if self.fill { self.fill_reach } else { 0.0 },
        );
        let hull = hull_box(&c);
        let p = self.p;
        if p.x < hull.x0 - reach
            || p.x > hull.x1 + reach
            || p.y < hull.y0 - reach
            || p.y > hull.y1 + reach
        {
            return;
        }
        let near = nearest_on_cubic(&c, p, reach, self.tolerance, &mut self.budget);
        if !near.resolved {
            self.unresolved = true;
        }
        if self.stroke && near.distance <= self.reach {
            self.hit = true;
        }
        if self.fill && near.distance <= self.fill_reach {
            self.hit = true;
        }
    }

    fn curve(&mut self, c: CubicBez) {
        if self.fill {
            self.cross_cubic(c);
        }
        self.edge_cubic(c);
        self.last = c.p3;
    }

    fn close_fill(&mut self) {
        if !self.open {
            return;
        }
        if self.fill && self.last != self.subpath {
            self.cross_line(self.last, self.subpath);
            self.edge_line(self.last, self.subpath, false);
        }
        self.open = false;
    }

    fn visit(&mut self, span: Span) {
        match span {
            Span::Move(p) => {
                self.close_fill();
                self.subpath = p;
                self.last = p;
                self.open = true;
            }
            Span::Line(line) | Span::Close(line) => {
                if self.fill {
                    self.cross_line(line.p0, line.p1);
                }
                self.edge_line(line.p0, line.p1, true);
                self.last = line.p1;
                if matches!(span, Span::Close(_)) {
                    self.open = true;
                    self.last = self.subpath;
                }
            }
            Span::Quad(q) => self.curve(elevate(&q)),
            Span::Cubic(c) => self.curve(c),
        }
    }
}

pub fn pick_path(
    path: impl IntoIterator<Item = PathEl>,
    ends: Ends,
    paint: Paint,
    p: Point,
    tolerance: f64,
    budget: u32,
) -> PathPick {
    let stroke = paint.stroke.is_some_and(|width| width > 0.0);
    let fill = paint.fill == Fill::Filled;
    if !stroke && !fill {
        return PathPick::Miss;
    }
    let mut pick = Pick {
        p,
        reach: tolerance + if stroke { paint.half_stroke() } else { 0.0 },
        fill_reach: tolerance,
        tolerance,
        stroke,
        fill,
        hit: false,
        crossings: 0,
        budget: Budget::new(budget),
        unresolved: false,
        subpath: Point::ZERO,
        last: Point::ZERO,
        open: false,
    };
    for span in spans(path, ends) {
        pick.visit(span);
        if pick.hit {
            return PathPick::Hit;
        }
    }
    pick.close_fill();
    if pick.hit {
        return PathPick::Hit;
    }
    match (fill && pick.crossings % 2 == 1, pick.unresolved) {
        (_, true) => PathPick::Unresolved,
        (true, false) => PathPick::Hit,
        (false, false) => PathPick::Miss,
    }
}

fn in_box(frame: Frame, p: Point, pad: f64) -> bool {
    p.x >= frame.x - pad
        && p.x <= frame.x + frame.width + pad
        && p.y >= frame.y - pad
        && p.y <= frame.y + frame.height + pad
}

pub fn hit_shape(shape: &Shape, world: Point, tolerance: f64) -> bool {
    let p = match shape.body() {
        Some(body) => match body.rotation {
            Some(angle) => turn_point(-angle, body.centre(), world),
            None => world,
        },
        None => world,
    };
    match shape {
        Shape::Rect { body, paint } => {
            let f = body.frame;
            let s = paint.half_stroke() + tolerance;
            if !in_box(f, p, s) {
                return false;
            }
            if paint.fill == Fill::Filled {
                return true;
            }
            let ix = p.x >= f.x + s && p.x <= f.x + f.width - s;
            let iy = p.y >= f.y + s && p.y <= f.y + f.height - s;
            !(ix && iy)
        }
        Shape::Circle { centre, r, paint } => {
            let s = paint.half_stroke() + tolerance;
            let d = hypot(p.x - centre.x, p.y - centre.y);
            if d > r + s {
                return false;
            }
            paint.fill == Fill::Filled || d >= r - s
        }
        Shape::Path {
            origin,
            path,
            ends,
            paint,
        } => {
            let local = Point::new(p.x - origin.x, p.y - origin.y);
            pick_path(path.iter(), *ends, *paint, local, tolerance, PICK_BUDGET) == PathPick::Hit
        }
        Shape::Text { body, .. } | Shape::Image { body } => in_box(body.frame, p, tolerance),
    }
}

pub fn marquee_hit(shape: &Shape, rect: Frame, mode: Marquee) -> bool {
    match mode {
        Marquee::Inside => rect.contains_edges(shape.shape_rect().edges()),
        Marquee::Touch => match shape.body() {
            Some(body) => match body.rotation {
                Some(angle) => {
                    polygons_meet(&corners_of(body.frame, angle), &corners_of(rect, 0.0))
                }
                None => true,
            },
            None => true,
        },
    }
}
