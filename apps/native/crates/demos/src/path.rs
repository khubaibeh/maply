use kurbo::Point;
use mappd_model::doc::{Node, PathData, Segment};

const CORNER: u8 = 1;
const SMOOTH: u8 = 2;
const ALIAS: u8 = 4;

#[derive(Default)]
struct Builder {
    nodes: Vec<Node>,
}

impl Builder {
    fn push(&mut self, segment: Segment, points: [Point; 3], meta: u8) -> &mut Builder {
        self.nodes.push(Node {
            segment,
            points,
            meta,
        });
        self
    }

    fn move_to(&mut self, at: Point, meta: u8) -> &mut Builder {
        self.push(Segment::Move, [at, Point::ZERO, Point::ZERO], meta)
    }

    fn line_to(&mut self, at: Point) -> &mut Builder {
        self.push(Segment::Line, [at, Point::ZERO, Point::ZERO], CORNER)
    }

    fn cubic_to(&mut self, first: Point, second: Point, at: Point, meta: u8) -> &mut Builder {
        self.push(Segment::Cubic, [first, second, at], meta)
    }

    fn quad_to(&mut self, control: Point, at: Point) -> &mut Builder {
        self.push(Segment::Quad, [control, at, Point::ZERO], CORNER)
    }

    fn close(&mut self) -> &mut Builder {
        self.push(Segment::Close, [Point::ZERO; 3], 0)
    }

    fn build(&mut self) -> PathData {
        PathData {
            nodes: std::mem::take(&mut self.nodes),
        }
    }
}

pub fn polyline(at: &[Point]) -> PathData {
    let mut builder = Builder::default();
    builder.move_to(at[0], CORNER);
    for point in &at[1..] {
        builder.line_to(*point);
    }
    builder.build()
}

pub fn smooth_curve(at: &[Point], closed: bool) -> PathData {
    let n = at.len();
    let tangent = |i: usize| {
        let prev = if closed {
            at[(i + n - 1) % n]
        } else {
            at[i.saturating_sub(1)]
        };
        let next = if closed {
            at[(i + 1) % n]
        } else {
            at[(i + 1).min(n - 1)]
        };
        Point::new((next.x - prev.x) / 6.0, (next.y - prev.y) / 6.0)
    };
    let t: Vec<Point> = (0..n).map(tangent).collect();
    let inner = |i: usize| {
        if closed || (i > 0 && i < n - 1) {
            SMOOTH
        } else {
            CORNER
        }
    };
    let mut builder = Builder::default();
    builder.move_to(at[0], inner(0));
    let spans = if closed { n } else { n - 1 };
    for i in 0..spans {
        let a = at[i];
        let j = (i + 1) % n;
        let b = at[j];
        let first = Point::new(a.x + t[i].x, a.y + t[i].y);
        let second = Point::new(b.x - t[j].x, b.y - t[j].y);
        if closed && j == 0 {
            builder.cubic_to(first, second, b, ALIAS);
        } else if !closed && j == n - 1 && n > 2 {
            builder.quad_to(Point::new(a.x + t[i].x * 1.5, a.y + t[i].y * 1.5), b);
        } else {
            builder.cubic_to(first, second, b, inner(j));
        }
    }
    if closed {
        builder.close();
    }
    builder.build()
}
