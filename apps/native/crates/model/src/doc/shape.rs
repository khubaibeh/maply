use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};
use serde_json::Value;

use super::path::{PathData, PathError, PathWire};
use kurbo::{Point, Size};

use super::{Frame, Paint, is_size};

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Base {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "lenient_name"
    )]
    pub name: Option<String>,
    pub locked: bool,
    pub visible: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathShape {
    #[serde(flatten)]
    pub base: Base,
    #[serde(flatten)]
    pub origin: Point,
    #[serde(serialize_with = "path_out", deserialize_with = "path_in")]
    pub path: PathData,
    pub closed: bool,
    pub fill: Paint,
    pub stroke: Paint,
    pub stroke_width: f64,
    pub bindable: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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
    #[serde(skip_deserializing)]
    pub bindable: NotBindable,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<f64>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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
    #[serde(skip_deserializing)]
    pub bindable: NotBindable,
    #[serde(default, skip_serializing_if = "Option::is_none")]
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

#[derive(Debug)]
pub enum ShapeError {
    Malformed(serde_json::Error),
    Path(PathError),
    Turned(ShapeKind),
    OutOfRange(&'static str),
}

impl fmt::Display for ShapeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ShapeError::Malformed(e) => write!(f, "shape is malformed: {e}"),
            ShapeError::Path(e) => write!(f, "{e}"),
            ShapeError::Turned(kind) => write!(f, "{kind:?} shapes cannot turn"),
            ShapeError::OutOfRange(field) => write!(f, "{field} is out of range"),
        }
    }
}

impl std::error::Error for ShapeError {}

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

    pub fn from_value(value: Value, meta: MetaRule) -> Result<Shape, ShapeError> {
        let kind = value.get("type").and_then(Value::as_str).map(str::to_owned);
        let turned = value.get("rotation").is_some();
        let has_meta = value.get("path").and_then(|p| p.get("meta")).is_some();
        let mut shape = match kind.as_deref() {
            Some("rect") => {
                Shape::Rect(serde_json::from_value(value).map_err(ShapeError::Malformed)?)
            }
            Some("circle") => {
                Shape::Circle(serde_json::from_value(value).map_err(ShapeError::Malformed)?)
            }
            Some("path") => {
                if meta == MetaRule::Required && !has_meta {
                    return Err(ShapeError::Path(PathError::MissingMeta));
                }
                let mut value = value;
                if meta == MetaRule::Ignored
                    && let Some(path) = value.get_mut("path").and_then(Value::as_object_mut)
                {
                    path.remove("meta");
                }
                Shape::Path(serde_json::from_value(value).map_err(ShapeError::Malformed)?)
            }
            Some("text") => {
                Shape::Text(serde_json::from_value(value).map_err(ShapeError::Malformed)?)
            }
            Some("image") => {
                Shape::Image(serde_json::from_value(value).map_err(ShapeError::Malformed)?)
            }
            _ => {
                return Err(ShapeError::Malformed(serde::de::Error::custom(
                    "unknown shape type",
                )));
            }
        };
        if turned && matches!(shape.kind(), ShapeKind::Circle | ShapeKind::Path) {
            return Err(ShapeError::Turned(shape.kind()));
        }
        shape.check()?;
        shape.normalize_rotation();
        Ok(shape)
    }

    fn check(&self) -> Result<(), ShapeError> {
        let need = |ok: bool, field: &'static str| {
            if ok {
                Ok(())
            } else {
                Err(ShapeError::OutOfRange(field))
            }
        };
        let sized = |s: Size| is_size(s.width) && is_size(s.height);
        let turn = |r: Option<f64>| r.is_none_or(f64::is_finite);
        match self {
            Shape::Rect(s) => {
                need(s.origin.is_finite(), "position")?;
                need(sized(s.size), "size")?;
                need(is_size(s.stroke_width), "strokeWidth")?;
                need(turn(s.rotation), "rotation")
            }
            Shape::Circle(s) => {
                need(s.center.is_finite(), "center")?;
                need(is_size(s.r), "r")?;
                need(is_size(s.stroke_width), "strokeWidth")
            }
            Shape::Path(s) => {
                need(s.origin.is_finite(), "position")?;
                need(is_size(s.stroke_width), "strokeWidth")?;
                need(
                    s.path
                        .nodes
                        .iter()
                        .all(|n| n.points.iter().all(|p| p.is_finite())),
                    "coords",
                )
            }
            Shape::Text(s) => {
                need(s.origin.is_finite(), "position")?;
                need(sized(s.size), "size")?;
                need(s.font_size.is_finite() && s.font_size > 0.0, "fontSize")?;
                need(turn(s.rotation), "rotation")
            }
            Shape::Image(s) => {
                need(s.origin.is_finite(), "position")?;
                need(sized(s.size), "size")?;
                need(s.crop.is_unit(), "crop")?;
                need(turn(s.rotation), "rotation")
            }
        }
    }

    fn normalize_rotation(&mut self) {
        let slot = match self {
            Shape::Rect(s) => &mut s.rotation,
            Shape::Text(s) => &mut s.rotation,
            Shape::Image(s) => &mut s.rotation,
            Shape::Circle(_) | Shape::Path(_) => return,
        };
        *slot = slot.map(normalize_angle).filter(|a| *a != 0.0);
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MetaRule {
    Required,
    Ignored,
}

impl<'de> Deserialize<'de> for Shape {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Shape, D::Error> {
        Shape::from_value(Value::deserialize(d)?, MetaRule::Required)
            .map_err(serde::de::Error::custom)
    }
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

fn lenient_name<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match Value::deserialize(d)? {
        Value::String(s) => Some(s),
        _ => None,
    })
}

fn path_out<S: Serializer>(path: &PathData, s: S) -> Result<S::Ok, S::Error> {
    PathWire::from(path).serialize(s)
}

fn path_in<'de, D: Deserializer<'de>>(d: D) -> Result<PathData, D::Error> {
    let wire = PathWire::deserialize(d)?;
    PathData::try_from(wire).map_err(serde::de::Error::custom)
}

mod center {
    use kurbo::Point;
    use serde::{Deserialize, Deserializer, Serialize, Serializer};

    #[derive(Serialize, Deserialize)]
    struct Center {
        cx: f64,
        cy: f64,
    }

    pub fn serialize<S: Serializer>(p: &Point, s: S) -> Result<S::Ok, S::Error> {
        Center { cx: p.x, cy: p.y }.serialize(s)
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Point, D::Error> {
        let c = Center::deserialize(d)?;
        Ok(Point::new(c.cx, c.cy))
    }
}
