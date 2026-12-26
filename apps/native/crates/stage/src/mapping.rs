use std::sync::Arc;

use kurbo::Rect;
use mappd_model::doc::{Element, Frame, Paint, PathData, Segment, Shape};
use mappd_raster as raster;
use raster::{AssetId, Color, Ending, Item, ItemId, OrderKey, Stroke};

pub fn color(paint: Paint) -> Option<Color> {
    match paint {
        Paint::None => None,
        Paint::Color(c) => Some(Color::rgba(
            (c.rgb >> 16) as u8,
            (c.rgb >> 8) as u8,
            c.rgb as u8,
            c.alpha.unwrap_or(255),
        )),
    }
}

fn stroke(paint: Paint, width: f64) -> Option<Stroke> {
    color(paint).map(|color| Stroke { color, width })
}

fn rect_of(frame: &Frame) -> raster::Rect {
    raster::Rect {
        x: frame.origin.x,
        y: frame.origin.y,
        width: frame.size.width,
        height: frame.size.height,
    }
}

fn boxed(origin: kurbo::Point, size: kurbo::Size) -> raster::Rect {
    raster::Rect {
        x: origin.x,
        y: origin.y,
        width: size.width,
        height: size.height,
    }
}

pub fn path_data(path: &PathData) -> raster::PathData {
    let at = |i: usize, n: &mappd_model::doc::Node| [n.points[i].x, n.points[i].y];
    raster::PathData::new(
        path.nodes
            .iter()
            .map(|n| match n.segment {
                Segment::Move => raster::Segment::Move(at(0, n)),
                Segment::Line => raster::Segment::Line(at(0, n)),
                Segment::Cubic => raster::Segment::Cubic(at(0, n), at(1, n), at(2, n)),
                Segment::Quad => raster::Segment::Quad(at(0, n), at(1, n)),
                Segment::Close => raster::Segment::Close,
            })
            .collect(),
    )
}

pub fn item_of(element: &Element) -> Option<Item> {
    if !element.shape.base().visible {
        return None;
    }
    let shape = match &element.shape {
        Shape::Rect(s) => raster::Shape::Rect {
            rect: boxed(s.origin, s.size),
            rotation: s.rotation.unwrap_or(0.0),
            fill: color(s.fill),
            stroke: stroke(s.stroke, s.stroke_width),
        },
        Shape::Circle(s) => raster::Shape::Circle {
            cx: s.center.x,
            cy: s.center.y,
            r: s.r,
            fill: color(s.fill),
            stroke: stroke(s.stroke, s.stroke_width),
        },
        Shape::Path(s) => raster::Shape::Path {
            x: s.origin.x,
            y: s.origin.y,
            path: Arc::new(path_data(&s.path)),
            ending: if s.closed {
                Ending::Closed
            } else {
                Ending::Open
            },
            fill: color(s.fill),
            stroke: stroke(s.stroke, s.stroke_width),
        },
        Shape::Text(s) => raster::Shape::Text {
            rect: boxed(s.origin, s.size),
            rotation: s.rotation.unwrap_or(0.0),
            text: Arc::from(s.text.as_str()),
            font_size: s.font_size,
            fill: color(s.fill)?,
        },
        Shape::Image(s) => raster::Shape::Image {
            rect: boxed(s.origin, s.size),
            rotation: s.rotation.unwrap_or(0.0),
            asset: s.asset_id.as_deref().map(AssetId::new),
            crop: rect_of(&s.crop),
        },
    };
    Some(Item {
        id: ItemId::new(&element.id.0),
        order: OrderKey::new(&element.order_key),
        shape,
    })
}

fn outer_box(x: f64, y: f64, width: f64, height: f64, rotation: Option<f64>) -> Rect {
    let degrees = rotation.unwrap_or(0.0);
    if degrees == 0.0 {
        return Rect::new(x, y, x + width, y + height);
    }
    let a = degrees.rem_euclid(360.0);
    let (c, s) = if a == 90.0 || a == 270.0 {
        (0.0, 1.0)
    } else if a == 180.0 {
        (1.0, 0.0)
    } else {
        let r = degrees.to_radians();
        (r.cos().abs(), r.sin().abs())
    };
    let hx = (c * width + s * height) / 2.0;
    let hy = (s * width + c * height) / 2.0;
    let (cx, cy) = (x + width / 2.0, y + height / 2.0);
    Rect::new(cx - hx, cy - hy, cx + hx, cy + hy)
}

pub fn shape_rect(element: &Element) -> Option<Rect> {
    if !element.shape.base().visible {
        return None;
    }
    Some(match &element.shape {
        Shape::Circle(s) => Rect::new(
            s.center.x - s.r,
            s.center.y - s.r,
            s.center.x + s.r,
            s.center.y + s.r,
        ),
        Shape::Path(s) => {
            let b = path_data(&s.path).bounds();
            Rect::new(
                s.origin.x + b.x0,
                s.origin.y + b.y0,
                s.origin.x + b.x1,
                s.origin.y + b.y1,
            )
        }
        Shape::Rect(s) => outer_box(
            s.origin.x,
            s.origin.y,
            s.size.width,
            s.size.height,
            s.rotation,
        ),
        Shape::Text(s) => outer_box(
            s.origin.x,
            s.origin.y,
            s.size.width,
            s.size.height,
            s.rotation,
        ),
        Shape::Image(s) => outer_box(
            s.origin.x,
            s.origin.y,
            s.size.width,
            s.size.height,
            s.rotation,
        ),
    })
}

pub fn path_records(element: &Element) -> usize {
    match &element.shape {
        Shape::Path(s) => s.path.nodes.len(),
        _ => 0,
    }
}
