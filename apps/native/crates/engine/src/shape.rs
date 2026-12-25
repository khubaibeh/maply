use kurbo::{BezPath, PathEl, Point, Rect, Size};
use mappd_geom::frame::Frame;
use mappd_geom::path::Ends;
use mappd_geom::shape::{Body, Fill, Paint as GeomPaint, Shape as Geom};
use mappd_model::doc::{Node, Paint, PathData, Segment, Shape};

fn paint(fill: Paint, stroke: Paint, stroke_width: f64) -> GeomPaint {
    GeomPaint {
        fill: if fill == Paint::None {
            Fill::Empty
        } else {
            Fill::Filled
        },
        stroke: (stroke != Paint::None).then_some(stroke_width),
    }
}

fn body(origin: Point, size: Size, rotation: Option<f64>) -> Body {
    Body {
        frame: Frame::new(origin.x, origin.y, size.width, size.height),
        rotation,
    }
}

fn bez(path: &PathData) -> BezPath {
    path.nodes
        .iter()
        .map(|node| {
            let [a, b, c] = node.points;
            match node.segment {
                Segment::Move => PathEl::MoveTo(a),
                Segment::Line => PathEl::LineTo(a),
                Segment::Quad => PathEl::QuadTo(a, b),
                Segment::Cubic => PathEl::CurveTo(a, b, c),
                Segment::Close => PathEl::ClosePath,
            }
        })
        .collect()
}

fn nodes_from(path: &PathData, mapped: &BezPath) -> PathData {
    let nodes = path
        .nodes
        .iter()
        .zip(mapped.elements())
        .map(|(node, el)| {
            let mut points = node.points;
            match *el {
                PathEl::MoveTo(a) | PathEl::LineTo(a) => points[0] = a,
                PathEl::QuadTo(a, b) => [points[0], points[1]] = [a, b],
                PathEl::CurveTo(a, b, c) => points = [a, b, c],
                PathEl::ClosePath => {}
            }
            Node { points, ..*node }
        })
        .collect();
    PathData { nodes }
}

pub fn geom_of(shape: &Shape) -> Geom {
    match shape {
        Shape::Rect(s) => Geom::Rect {
            body: body(s.origin, s.size, s.rotation),
            paint: paint(s.fill, s.stroke, s.stroke_width),
        },
        Shape::Circle(s) => Geom::Circle {
            centre: s.center,
            r: s.r,
            paint: paint(s.fill, s.stroke, s.stroke_width),
        },
        Shape::Path(s) => Geom::Path {
            origin: s.origin,
            path: bez(&s.path),
            ends: if s.closed {
                Ends::Closed
            } else {
                Ends::AsWritten
            },
            paint: paint(s.fill, s.stroke, s.stroke_width),
        },
        Shape::Text(s) => Geom::Text {
            body: body(s.origin, s.size, s.rotation),
            font_size: s.font_size,
        },
        Shape::Image(s) => Geom::Image {
            body: body(s.origin, s.size, s.rotation),
        },
    }
}

fn place(origin: &mut Point, size: &mut Size, rotation: &mut Option<f64>, body: Body) {
    *origin = Point::new(body.frame.x, body.frame.y);
    *size = body.frame.size();
    *rotation = body.rotation;
}

pub fn with_geom(shape: &Shape, geom: &Geom) -> Shape {
    let mut next = shape.clone();
    match (&mut next, geom) {
        (Shape::Rect(s), Geom::Rect { body, .. }) => {
            place(&mut s.origin, &mut s.size, &mut s.rotation, *body);
        }
        (Shape::Text(s), Geom::Text { body, .. }) => {
            place(&mut s.origin, &mut s.size, &mut s.rotation, *body);
        }
        (Shape::Image(s), Geom::Image { body }) => {
            place(&mut s.origin, &mut s.size, &mut s.rotation, *body);
        }
        (Shape::Circle(s), Geom::Circle { centre, r, .. }) => {
            s.center = *centre;
            s.r = *r;
        }
        (Shape::Path(s), Geom::Path { origin, path, .. }) => {
            s.origin = *origin;
            s.path = nodes_from(&s.path, path);
        }
        _ => {}
    }
    next
}

pub fn shape_rect(shape: &Shape) -> Rect {
    geom_of(shape).shape_rect().edges()
}

pub fn size_of(shape: &Shape) -> Size {
    geom_of(shape).size()
}

pub fn geometry_changed(a: &Shape, b: &Shape) -> bool {
    match (a, b) {
        (Shape::Rect(x), Shape::Rect(y)) => {
            x.origin != y.origin
                || x.size != y.size
                || x.rotation != y.rotation
                || x.stroke_width != y.stroke_width
                || (x.stroke == Paint::None) != (y.stroke == Paint::None)
        }
        (Shape::Circle(x), Shape::Circle(y)) => {
            x.center != y.center
                || x.r != y.r
                || x.stroke_width != y.stroke_width
                || (x.stroke == Paint::None) != (y.stroke == Paint::None)
        }
        (Shape::Path(x), Shape::Path(y)) => {
            x.origin != y.origin
                || x.path != y.path
                || x.stroke_width != y.stroke_width
                || (x.stroke == Paint::None) != (y.stroke == Paint::None)
        }
        (Shape::Text(x), Shape::Text(y)) => {
            x.origin != y.origin
                || x.size != y.size
                || x.font_size != y.font_size
                || x.rotation != y.rotation
        }
        (Shape::Image(x), Shape::Image(y)) => {
            x.origin != y.origin || x.size != y.size || x.rotation != y.rotation
        }
        _ => true,
    }
}
