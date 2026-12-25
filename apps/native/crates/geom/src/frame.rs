use kurbo::{Point, Rect, Size, Vec2};

use crate::num::{max, min};

pub const SLACK: f64 = 1e-6;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Aspect {
    Free,
    Uniform,
}

impl Frame {
    pub const fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    pub fn from_corners(a: Point, b: Point) -> Self {
        Self::new(
            min(a.x, b.x),
            min(a.y, b.y),
            (b.x - a.x).abs(),
            (b.y - a.y).abs(),
        )
    }

    pub fn edges(self) -> Rect {
        Rect::new(self.x, self.y, self.x + self.width, self.y + self.height)
    }

    pub fn size(self) -> Size {
        Size::new(self.width, self.height)
    }

    pub fn union(self, other: Frame) -> Frame {
        let x0 = min(self.x, other.x);
        let y0 = min(self.y, other.y);
        let x1 = max(self.x + self.width, other.x + other.width);
        let y1 = max(self.y + self.height, other.y + other.height);
        Frame::new(x0, y0, x1 - x0, y1 - y0)
    }

    pub fn contains_edges(self, e: Rect) -> bool {
        e.x0 >= self.x
            && e.y0 >= self.y
            && e.x1 <= self.x + self.width
            && e.y1 <= self.y + self.height
    }

    pub fn meets_edges(self, e: Rect) -> bool {
        e.x0 <= self.x + self.width
            && e.x1 >= self.x
            && e.y0 <= self.y + self.height
            && e.y1 >= self.y
    }

    pub fn holds_edges(self, e: Rect) -> bool {
        e.x0 >= self.x - SLACK
            && e.y0 >= self.y - SLACK
            && e.x1 <= self.x + self.width + SLACK
            && e.y1 <= self.y + self.height + SLACK
    }

    pub fn holds(self, inner: Frame) -> bool {
        self.holds_edges(inner.edges())
    }

    pub fn translate(self, d: Vec2) -> Frame {
        Frame::new(self.x + d.x, self.y + d.y, self.width, self.height)
    }
}

pub fn union_of(frames: impl IntoIterator<Item = Frame>) -> Option<Frame> {
    frames.into_iter().reduce(Frame::union)
}

pub fn limits_for(canvas: Frame, held: Frame) -> Frame {
    canvas.union(held)
}

fn clamp(value: f64, lo: f64, hi: f64) -> f64 {
    if hi < lo { lo } else { min(hi, max(lo, value)) }
}

pub fn clamp_shift(b: Frame, limits: Frame, d: Vec2) -> Vec2 {
    Vec2::new(
        clamp(d.x, limits.x - b.x, limits.x + limits.width - b.x - b.width),
        clamp(
            d.y,
            limits.y - b.y,
            limits.y + limits.height - b.y - b.height,
        ),
    )
}

pub fn reach(lo: f64, hi: f64, anchor: f64, min_edge: f64, max_edge: f64) -> f64 {
    let t = [lo, hi].into_iter().fold(1.0, |mut t, value| {
        let d = value - anchor;
        if value > max_edge + SLACK && d > 0.0 {
            t = min(t, (max_edge - anchor) / d);
        }
        if value < min_edge - SLACK && d < 0.0 {
            t = min(t, (min_edge - anchor) / d);
        }
        t
    });
    max(0.0, t)
}

pub fn scale_into(edges: Rect, limits: Frame, anchor: Point, aspect: Aspect) -> Rect {
    let tx = reach(
        edges.x0,
        edges.x1,
        anchor.x,
        limits.x,
        limits.x + limits.width,
    );
    let ty = reach(
        edges.y0,
        edges.y1,
        anchor.y,
        limits.y,
        limits.y + limits.height,
    );
    let (sx, sy) = match aspect {
        Aspect::Free => (tx, ty),
        Aspect::Uniform => (min(tx, ty), min(tx, ty)),
    };
    if sx >= 1.0 && sy >= 1.0 {
        return edges;
    }
    Rect::new(
        anchor.x + (edges.x0 - anchor.x) * sx,
        anchor.y + (edges.y0 - anchor.y) * sy,
        anchor.x + (edges.x1 - anchor.x) * sx,
        anchor.y + (edges.y1 - anchor.y) * sy,
    )
}

pub fn clamp_edges(edges: Rect, limits: Frame) -> Rect {
    Rect::new(
        clamp(edges.x0, limits.x, limits.x + limits.width),
        clamp(edges.y0, limits.y, limits.y + limits.height),
        clamp(edges.x1, limits.x, limits.x + limits.width),
        clamp(edges.y1, limits.y, limits.y + limits.height),
    )
}

pub fn fit_scale(size: Size, room: Size) -> f64 {
    let sx = if size.width > 0.0 {
        room.width / size.width
    } else {
        f64::INFINITY
    };
    let sy = if size.height > 0.0 {
        room.height / size.height
    } else {
        f64::INFINITY
    };
    min(min(1.0, sx), sy)
}

pub fn frame_around(frame: Frame, held: Option<Frame>, minimum: f64) -> Frame {
    let mut x0 = frame.x;
    let mut y0 = frame.y;
    let mut x1 = frame.x + max(minimum, frame.width);
    let mut y1 = frame.y + max(minimum, frame.height);
    if let Some(held) = held {
        x0 = min(x0, held.x.floor());
        y0 = min(y0, held.y.floor());
        x1 = max(x1, (held.x + held.width).ceil());
        y1 = max(y1, (held.y + held.height).ceil());
    }
    Frame::new(x0, y0, x1 - x0, y1 - y0)
}
