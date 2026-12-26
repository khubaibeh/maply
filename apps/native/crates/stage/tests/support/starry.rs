use kurbo::{Point, Size};
use mappd_model::doc::{
    Base, Canvas, CircleShape, Document, Element, ElementId, Frame, NameGrid, Node, PathData,
    PathShape, RectShape, Segment, Shape,
};
use mappd_model::wire::demo::{Demo, SEAM};
use mappd_theme::STARRY_NIGHT_DEMO;

fn base(name: String) -> Base {
    Base {
        name,
        locked: false,
        visible: true,
    }
}

fn node(segment: Segment, points: [Point; 3]) -> Node {
    Node {
        segment,
        points,
        meta: 0,
    }
}

pub fn smooth_curve(at: &[Point]) -> PathData {
    let n = at.len();
    let tangent = |i: usize| {
        let prev = at[i.saturating_sub(1)];
        let next = at[(i + 1).min(n - 1)];
        Point::new((next.x - prev.x) / 6.0, (next.y - prev.y) / 6.0)
    };
    let t: Vec<Point> = (0..n).map(tangent).collect();
    let mut nodes = vec![node(Segment::Move, [at[0], Point::ZERO, Point::ZERO])];
    for i in 0..n - 1 {
        let (a, j) = (at[i], i + 1);
        let b = at[j];
        if j == n - 1 && n > 2 {
            let c = Point::new(a.x + t[i].x * 1.5, a.y + t[i].y * 1.5);
            nodes.push(node(Segment::Quad, [c, b, Point::ZERO]));
        } else {
            let c1 = Point::new(a.x + t[i].x, a.y + t[i].y);
            let c2 = Point::new(b.x - t[j].x, b.y - t[j].y);
            nodes.push(node(Segment::Cubic, [c1, c2, b]));
        }
    }
    PathData { nodes }
}

pub fn starry_night() -> Document {
    let demo = Demo::parse(STARRY_NIGHT_DEMO).expect("starry night demo parses");
    let cell = usize::from(demo.cell);
    let (width, height) = (usize::from(demo.width), usize::from(demo.height));
    let mut shapes = Vec::with_capacity(demo.rects + demo.marks);
    for i in 0..demo.rects {
        let (row, col) = (i / demo.cols, i % demo.cols);
        let (x, y) = (col * cell, row * cell);
        let w = cell.min(width - x) as f64 + if x + cell < width { SEAM } else { 0.0 };
        let h = cell.min(height - y) as f64 + if y + cell < height { SEAM } else { 0.0 };
        shapes.push(Shape::Rect(RectShape {
            base: base(format!("base_r{row}_c{col}")),
            origin: Point::new(x as f64, y as f64),
            size: Size::new(w, h),
            fill: demo.base_fill(i),
            stroke: mappd_model::doc::Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }));
    }
    let mut dabs = [0usize; 32];
    let mut strokes = [0usize; 32];
    for mark in demo.marks() {
        let layer = usize::from(mark.layer);
        if mark.knots.is_empty() {
            dabs[layer] += 1;
            shapes.push(Shape::Circle(CircleShape {
                base: base(format!("dab_l{layer}_{}", dabs[layer])),
                center: mark.start,
                r: mark.radius,
                fill: mark.fill,
                stroke: mappd_model::doc::Paint::None,
                stroke_width: 0.0,
                bindable: true,
            }));
            continue;
        }
        strokes[layer] += 1;
        let points: Vec<Point> = std::iter::once(Point::ZERO)
            .chain(mark.knots.iter().copied())
            .collect();
        shapes.push(Shape::Path(PathShape {
            base: base(format!("stroke_l{layer}_{}", strokes[layer])),
            origin: mark.start,
            path: smooth_curve(&points),
            closed: false,
            fill: mappd_model::doc::Paint::None,
            stroke: mark.fill,
            stroke_width: mark.radius * 2.0,
            bindable: true,
        }));
    }
    Document {
        name: "starry-night".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, width as f64, height as f64),
            color: demo.background,
        },
        grid: NameGrid::default(),
        elements: shapes
            .into_iter()
            .enumerate()
            .map(|(i, shape)| Element {
                id: ElementId(format!("e{i}")),
                order_key: format!("{i:08}"),
                shape,
            })
            .collect(),
    }
}
