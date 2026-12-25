use kurbo::{Point, Size};
use serde::{Serialize, Serializer};

use super::path::{PathData, PathOut};
use super::{Frame, Paint};

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Base {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub locked: bool,
    pub visible: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RectShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten)]
    pub origin: Point,
    #[serde(flatten)]
    pub size: Size,
    pub fill: Paint,
    pub stroke: Paint,
    pub stroke_width: f64,
    pub bindable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten, with = "center")]
    pub center: Point,
    pub r: f64,
    pub fill: Paint,
    pub stroke: Paint,
    pub stroke_width: f64,
    pub bindable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten)]
    pub origin: Point,
    #[serde(serialize_with = "path_out")]
    pub path: PathData,
    pub closed: bool,
    pub fill: Paint,
    pub stroke: Paint,
    pub stroke_width: f64,
    pub bindable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten)]
    pub origin: Point,
    #[serde(flatten)]
    pub size: Size,
    pub text: String,
    pub font_size: f64,
    pub fill: Paint,
    pub bindable: NotBindable,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten)]
    pub origin: Point,
    #[serde(flatten)]
    pub size: Size,
    pub asset_id: Option<String>,
    pub crop: Frame,
    pub bindable: NotBindable,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct NotBindable;

impl Serialize for NotBindable {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_bool(false)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Shape {
    Rect(RectShape),
    Circle(CircleShape),
    Path(PathShape),
    Text(TextShape),
    Image(ImageShape),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ShapeKind {
    Rect,
    Circle,
    Path,
    Text,
    Image,
}

impl Shape {
    pub fn kind(&self) -> ShapeKind {
        match self {
            Shape::Rect(_) => ShapeKind::Rect,
            Shape::Circle(_) => ShapeKind::Circle,
            Shape::Path(_) => ShapeKind::Path,
            Shape::Text(_) => ShapeKind::Text,
            Shape::Image(_) => ShapeKind::Image,
        }
    }

    pub fn base(&self) -> &Base {
        match self {
            Shape::Rect(s) => &s.base,
            Shape::Circle(s) => &s.base,
            Shape::Path(s) => &s.base,
            Shape::Text(s) => &s.base,
            Shape::Image(s) => &s.base,
        }
    }

    pub fn base_mut(&mut self) -> &mut Base {
        match self {
            Shape::Rect(s) => &mut s.base,
            Shape::Circle(s) => &mut s.base,
            Shape::Path(s) => &mut s.base,
            Shape::Text(s) => &mut s.base,
            Shape::Image(s) => &mut s.base,
        }
    }

    pub fn rotation(&self) -> Option<f64> {
        match self {
            Shape::Rect(s) => s.rotation,
            Shape::Text(s) => s.rotation,
            Shape::Image(s) => s.rotation,
            Shape::Circle(_) | Shape::Path(_) => None,
        }
    }

    pub fn is_turned(&self) -> bool {
        self.rotation().is_some()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MetaRule {
    Required,
    Ignored,
}

pub fn normalize_angle(degrees: f64) -> f64 {
    if !degrees.is_finite() {
        return 0.0;
    }
    let mut a = degrees % 360.0;
    if a <= -180.0 {
        a += 360.0;
    } else if a > 180.0 {
        a -= 360.0;
    }
    for exact in [0.0, 90.0, -90.0, 180.0, -180.0] {
        if (a - exact).abs() <= 0.005 {
            a = exact;
        }
    }
    a = (a * 100.0 + 0.5).floor() / 100.0;
    if a <= -180.0 {
        a += 360.0;
    }
    if a == 0.0 { 0.0 } else { a }
}

fn path_out<S: Serializer>(path: &PathData, s: S) -> Result<S::Ok, S::Error> {
    PathOut::from(path).serialize(s)
}

mod center {
    use kurbo::Point;
    use serde::{Serialize, Serializer};

    #[derive(Serialize)]
    struct Center {
        cx: f64,
        cy: f64,
    }

    pub fn serialize<S: Serializer>(p: &Point, s: S) -> Result<S::Ok, S::Error> {
        Center { cx: p.x, cy: p.y }.serialize(s)
    }
}
