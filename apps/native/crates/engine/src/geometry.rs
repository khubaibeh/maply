use kurbo::{CubicBez, ParamCurveExtrema, Point, QuadBez, Rect, Size};
use mappd_model::doc::{PathData, Segment, Shape};

fn cos_sin(degrees: f64) -> (f64, f64) {
    match degrees.rem_euclid(360.0) {
        0.0 => (1.0, 0.0),
        90.0 => (0.0, 1.0),
        180.0 => (-1.0, 0.0),
        270.0 => (0.0, -1.0),
        _ => {
            let r = degrees.to_radians();
            (r.cos(), r.sin())
        }
    }
}

fn outer_box(origin: Point, size: Size, rotation: Option<f64>) -> Rect {
    let plain = Rect::from_origin_size(origin, size);
    let Some(degrees) = rotation.filter(|d| *d != 0.0) else {
        return plain;
    };
    let (c, s) = cos_sin(degrees);
    let hx = (c.abs() * size.width + s.abs() * size.height) / 2.0;
    let hy = (s.abs() * size.width + c.abs() * size.height) / 2.0;
    let center = plain.center();
    Rect::new(center.x - hx, center.y - hy, center.x + hx, center.y + hy)
}

fn grow(into: &mut Option<Rect>, rect: Rect) {
    *into = Some(into.map_or(rect, |r| r.union(rect)));
}

fn grow_point(into: &mut Option<Rect>, p: Point) {
    grow(into, Rect::from_points(p, p));
}

pub(crate) fn path_bounds(path: &PathData) -> Rect {
    let mut spans: Option<Rect> = None;
    let mut anchors: Option<Rect> = None;
    let mut cursor: Option<Point> = None;
    let mut start = Point::ZERO;
    for node in &path.nodes {
        let [a, b, c] = node.points;
        let from = match (node.segment, cursor) {
            (Segment::Close, None) => continue,
            (Segment::Close, Some(_)) => {
                cursor = Some(start);
                continue;
            }
            (Segment::Move, _) | (Segment::Line, None) => {
                start = a;
                cursor = Some(a);
                grow_point(&mut anchors, a);
                continue;
            }
            (_, Some(from)) => from,
            (_, None) => {
                start = a;
                grow_point(&mut anchors, a);
                a
            }
        };
        let (end, rect) = match node.segment {
            Segment::Line => (a, Rect::from_points(from, a)),
            Segment::Quad => (b, QuadBez::new(from, a, b).bounding_box()),
            _ => (c, CubicBez::new(from, a, b, c).bounding_box()),
        };
        grow(&mut spans, rect);
        grow_point(&mut anchors, end);
        cursor = Some(end);
    }
    spans.or(anchors).unwrap_or(Rect::ZERO)
}

pub fn shape_rect(shape: &Shape) -> Rect {
    match shape {
        Shape::Circle(s) => Rect::new(
            s.center.x - s.r,
            s.center.y - s.r,
            s.center.x + s.r,
            s.center.y + s.r,
        ),
        Shape::Path(s) => path_bounds(&s.path) + s.origin.to_vec2(),
        Shape::Rect(s) => outer_box(s.origin, s.size, s.rotation),
        Shape::Text(s) => outer_box(s.origin, s.size, s.rotation),
        Shape::Image(s) => outer_box(s.origin, s.size, s.rotation),
    }
}

pub fn size_of(shape: &Shape) -> Size {
    match shape {
        Shape::Circle(s) => Size::new(s.r * 2.0, s.r * 2.0),
        _ => shape_rect(shape).size(),
    }
}
