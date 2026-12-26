mod paint;
mod path;
mod shape;

pub use paint::{Paint, PaintError, Rgba};
pub use path::{Node, PathData, Segment};
pub use shape::{
    Base, CircleShape, ImageShape, MetaRule, NotBindable, PathShape, RectShape, Shape, ShapeKind,
    TextShape, normalize_angle,
};

use std::cmp::Ordering;

use kurbo::{Point, Size};
use mappd_index::order::JsOrder;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Frame {
    #[serde(flatten)]
    pub origin: Point,
    #[serde(flatten)]
    pub size: Size,
}

impl Frame {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Frame {
        Frame {
            origin: Point::new(x, y),
            size: Size::new(width, height),
        }
    }

    pub fn rect(&self) -> kurbo::Rect {
        kurbo::Rect::from_origin_size(self.origin, self.size)
    }

    pub fn is_valid(&self) -> bool {
        self.origin.is_finite() && is_size(self.size.width) && is_size(self.size.height)
    }

    pub fn is_unit(&self) -> bool {
        [
            self.origin.x,
            self.origin.y,
            self.size.width,
            self.size.height,
        ]
        .iter()
        .all(|v| (0.0..=1.0).contains(v))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Canvas {
    #[serde(flatten)]
    pub frame: Frame,
    pub color: Paint,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Camera {
    #[serde(flatten)]
    pub pan: Point,
    pub zoom: f64,
}

impl Camera {
    pub fn is_valid(&self) -> bool {
        self.pan.is_finite() && self.zoom.is_finite() && self.zoom > 0.0
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct NameGrid {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ImageType {
    #[serde(rename = "image/png")]
    Png,
    #[serde(rename = "image/jpeg")]
    Jpeg,
    #[serde(rename = "image/gif")]
    Gif,
    #[serde(rename = "image/webp")]
    Webp,
    #[serde(rename = "image/svg+xml")]
    Svg,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(transparent)]
pub struct ElementId(pub String);

impl JsOrder for ElementId {
    fn js_cmp(&self, other: &Self) -> Ordering {
        self.0.js_cmp(&other.0)
    }
}

impl std::fmt::Display for ElementId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    pub id: ElementId,
    pub order_key: String,
    pub shape: Shape,
}

pub(crate) fn is_size(v: f64) -> bool {
    v.is_finite() && v >= 0.0
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Document {
    pub name: String,
    pub canvas: Canvas,
    pub grid: NameGrid,
    pub elements: Vec<Element>,
}

pub const UNTITLED: &str = "Untitled";

impl Canvas {
    pub fn standard() -> Canvas {
        Canvas {
            frame: Frame::new(0.0, 0.0, 1920.0, 1080.0),
            color: Paint::rgb(0xffffff),
        }
    }
}

impl NameGrid {
    pub fn standard() -> NameGrid {
        NameGrid {
            headers: vec!["name".to_owned()],
            rows: Vec::new(),
        }
    }
}

impl Document {
    pub fn new_untitled() -> Document {
        Document {
            name: UNTITLED.to_owned(),
            canvas: Canvas::standard(),
            grid: NameGrid::standard(),
            elements: Vec::new(),
        }
    }
}
