use std::path::PathBuf;

use kurbo::Point;
use mappd_model::doc::{
    Base, CircleShape, Document, Element, ElementId, MetaRule, Node, Paint, PathData, PathShape,
    RectShape, Segment, Shape,
};
use mappd_model::wire::demo::Demo;
use mappd_transfer::shape::parse_shape;
use mappd_transfer::svg_export::TextMeasure;
use serde_json::Value;
use sha2::{Digest, Sha256};

pub fn data_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("data")
        .join(name)
}

pub fn data(name: &str) -> Vec<u8> {
    std::fs::read(data_path(name)).expect("fixture exists")
}

pub fn text(name: &str) -> String {
    String::from_utf8(data(name)).expect("fixture is utf-8")
}

pub fn fixture(name: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../fixtures")
        .join(name);
    std::fs::read(path).expect("model fixture exists")
}

pub fn shape(value: Value) -> Shape {
    parse_shape(&value, MetaRule::Required).expect("test shape is valid")
}

pub fn shapes_of(lines: &str) -> Vec<Shape> {
    lines
        .lines()
        .map(|line| shape(serde_json::from_str(line).expect("fixture line is json")))
        .collect()
}

pub fn elements(shapes: Vec<Shape>) -> Vec<Element> {
    shapes
        .into_iter()
        .map(|shape| Element {
            id: ElementId("x".to_owned()),
            order_key: "a0".to_owned(),
            shape,
        })
        .collect()
}

pub fn png(width: u8, height: u8) -> Vec<u8> {
    let mut bytes = vec![0; 33];
    bytes[..24].copy_from_slice(&[
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0,
        0, width, 0, 0, 0, height,
    ]);
    bytes
}

pub fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub struct SplitLines;

impl TextMeasure for SplitLines {
    fn lines(&self, text: &str, _width: f64, _font_size: f64) -> Vec<String> {
        text.split('\n').map(str::to_owned).collect()
    }

    fn ascent(&self) -> f64 {
        0.8
    }
}

fn base(name: String) -> Base {
    Base {
        name: Some(name),
        locked: false,
        visible: true,
    }
}

fn smooth_curve(at: &[Point]) -> PathData {
    let n = at.len();
    let tangent = |i: usize| {
        let prev = at[i.saturating_sub(1)];
        let next = at[(i + 1).min(n - 1)];
        Point::new((next.x - prev.x) / 6.0, (next.y - prev.y) / 6.0)
    };
    let t: Vec<Point> = (0..n).map(tangent).collect();
    let inner = |i: usize| if i > 0 && i < n - 1 { 2 } else { 1 };
    let mut nodes = vec![Node {
        segment: Segment::Move,
        points: [at[0], Point::ZERO, Point::ZERO],
        meta: inner(0),
    }];
    for i in 0..n - 1 {
        let (a, b, j) = (at[i], at[i + 1], i + 1);
        if j == n - 1 && n > 2 {
            let control = Point::new(a.x + t[i].x * 1.5, a.y + t[i].y * 1.5);
            nodes.push(Node {
                segment: Segment::Quad,
                points: [control, b, Point::ZERO],
                meta: 1,
            });
        } else {
            let first = Point::new(a.x + t[i].x, a.y + t[i].y);
            let second = Point::new(b.x - t[j].x, b.y - t[j].y);
            nodes.push(Node {
                segment: Segment::Cubic,
                points: [first, second, b],
                meta: inner(j),
            });
        }
    }
    PathData { nodes }
}

pub fn starry() -> Document {
    let packed = std::fs::read(
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../theme/assets/starry-night.bin"),
    )
    .expect("demo asset exists");
    let demo = Demo::parse(&packed).expect("demo parses");
    let (cell, width, height) = (
        f64::from(demo.cell),
        f64::from(demo.width),
        f64::from(demo.height),
    );
    let mut shapes = Vec::with_capacity(demo.rects + demo.marks);
    for i in 0..demo.rects {
        let (row, col) = (i / demo.cols, i % demo.cols);
        let (x, y) = (col as f64 * cell, row as f64 * cell);
        let w = cell.min(width - x) + if x + cell < width { 0.6 } else { 0.0 };
        let h = cell.min(height - y) + if y + cell < height { 0.6 } else { 0.0 };
        shapes.push(Shape::Rect(RectShape {
            base: base(format!("base_r{row}_c{col}")),
            origin: Point::new(x, y),
            size: kurbo::Size::new(w, h),
            fill: demo.base_fill(i),
            stroke: Paint::None,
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
                stroke: Paint::None,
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
            fill: Paint::None,
            stroke: mark.fill,
            stroke_width: mark.radius * 2.0,
            bindable: true,
        }));
    }
    Document {
        name: "starry-night".to_owned(),
        canvas: mappd_model::doc::Canvas {
            frame: mappd_model::doc::Frame::new(0.0, 0.0, width, height),
            color: demo.background,
        },
        grid: mappd_model::doc::NameGrid {
            headers: vec!["name".to_owned()],
            rows: Vec::new(),
        },
        elements: elements(shapes),
    }
}
