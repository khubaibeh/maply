use kurbo::{BezPath, CubicBez, Line, PathEl, Point, QuadBez, Rect};

use crate::bezier::{cubic_box, empty_box, include, quad_box};

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Span {
    Move(Point),
    Line(Line),
    Quad(QuadBez),
    Cubic(CubicBez),
    Close(Line),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Ends {
    AsWritten,
    Closed,
}

pub struct Spans<I> {
    els: I,
    ends: Ends,
    at: Point,
    start: Point,
    current: bool,
    last_closed: bool,
    pending: Option<Span>,
}

pub fn spans<I: IntoIterator<Item = PathEl>>(els: I, ends: Ends) -> Spans<I::IntoIter> {
    Spans {
        els: els.into_iter(),
        ends,
        at: Point::ZERO,
        start: Point::ZERO,
        current: false,
        last_closed: false,
        pending: None,
    }
}

impl<I> Spans<I> {
    fn begin(&mut self, p: Point) -> Span {
        self.at = p;
        self.start = p;
        self.current = true;
        Span::Move(p)
    }

    fn curve(&mut self, first: Point, end: Point, make: impl FnOnce(Point) -> Span) -> Span {
        let out = if self.current {
            make(self.at)
        } else {
            self.pending = Some(make(first));
            self.begin(first)
        };
        self.at = end;
        out
    }
}

impl<I: Iterator<Item = PathEl>> Iterator for Spans<I> {
    type Item = Span;

    fn next(&mut self) -> Option<Span> {
        if let Some(span) = self.pending.take() {
            return Some(span);
        }
        loop {
            let Some(el) = self.els.next() else {
                if self.ends == Ends::Closed && self.current && !self.last_closed {
                    self.last_closed = true;
                    return Some(Span::Close(Line::new(self.at, self.start)));
                }
                return None;
            };
            self.last_closed = matches!(el, PathEl::ClosePath);
            match el {
                PathEl::MoveTo(p) => return Some(self.begin(p)),
                PathEl::LineTo(p) => {
                    if !self.current {
                        return Some(self.begin(p));
                    }
                    let line = Line::new(self.at, p);
                    self.at = p;
                    return Some(Span::Line(line));
                }
                PathEl::QuadTo(p1, p2) => {
                    return Some(self.curve(p1, p2, |from| Span::Quad(QuadBez::new(from, p1, p2))));
                }
                PathEl::CurveTo(p1, p2, p3) => {
                    return Some(
                        self.curve(p1, p3, |from| Span::Cubic(CubicBez::new(from, p1, p2, p3))),
                    );
                }
                PathEl::ClosePath => {
                    if !self.current {
                        continue;
                    }
                    let line = Line::new(self.at, self.start);
                    self.at = self.start;
                    return Some(Span::Close(line));
                }
            }
        }
    }
}

pub fn path_bounds(els: impl IntoIterator<Item = PathEl>) -> Rect {
    let mut b = empty_box();
    let mut anchors = empty_box();
    let mut any_span = false;
    for span in spans(els, Ends::AsWritten) {
        match span {
            Span::Move(p) => anchors = include(anchors, p),
            Span::Line(line) => {
                any_span = true;
                b = include(include(b, line.p0), line.p1);
                anchors = include(anchors, line.p1);
            }
            Span::Quad(q) => {
                any_span = true;
                b = quad_box(&q, b);
                anchors = include(anchors, q.p2);
            }
            Span::Cubic(c) => {
                any_span = true;
                b = cubic_box(&c, b);
                anchors = include(anchors, c.p3);
            }
            Span::Close(_) => {}
        }
    }
    if !any_span {
        b = anchors;
    }
    if b.x0 == f64::INFINITY { Rect::ZERO } else { b }
}

pub fn map_points(path: &BezPath, f: impl Fn(Point) -> Point) -> BezPath {
    path.iter()
        .map(|el| match el {
            PathEl::MoveTo(p) => PathEl::MoveTo(f(p)),
            PathEl::LineTo(p) => PathEl::LineTo(f(p)),
            PathEl::QuadTo(p1, p2) => PathEl::QuadTo(f(p1), f(p2)),
            PathEl::CurveTo(p1, p2, p3) => PathEl::CurveTo(f(p1), f(p2), f(p3)),
            PathEl::ClosePath => PathEl::ClosePath,
        })
        .collect()
}
