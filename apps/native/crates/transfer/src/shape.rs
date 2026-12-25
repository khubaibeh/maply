use std::fmt;

use kurbo::{Point, Size};
use mappd_model::doc::{
    Base, CircleShape, Frame, ImageShape, MetaRule, Node, NotBindable, Paint, PathData, PathShape,
    RectShape, Segment, Shape, TextShape, normalize_angle,
};
use mappd_model::wire::json::to_js_string;
use serde_json::{Map, Value};

use crate::names::{clean_name, default_name, utf16_len};
use crate::path::{SEGMENT_BYTES, contour_ends, is_sound, normalize};

pub const PAYLOAD_LIMIT: usize = 33_554_432;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ShapeTooBig {
    pub name: String,
    pub bytes: usize,
    pub limit: usize,
}

impl fmt::Display for ShapeTooBig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} holds {} bytes, over the {} byte limit",
            self.name, self.bytes, self.limit
        )
    }
}

impl std::error::Error for ShapeTooBig {}

pub trait ModeRepair {
    fn repair_modes(&self, path: &PathData) -> Option<(PathData, usize)>;
}

pub struct KeepModes;

impl ModeRepair for KeepModes {
    fn repair_modes(&self, _path: &PathData) -> Option<(PathData, usize)> {
        None
    }
}

pub(crate) fn repair(shape: Shape, repair: &dyn ModeRepair) -> (Shape, usize) {
    match shape {
        Shape::Path(mut path) => match repair.repair_modes(&path.path) {
            Some((fixed, count)) if count > 0 => {
                path.path = fixed;
                (Shape::Path(path), count)
            }
            _ => (Shape::Path(path), 0),
        },
        other => (other, 0),
    }
}

pub(crate) fn payload_size(shape: &Shape) -> usize {
    match shape {
        Shape::Path(path) => path.path.nodes.len() * SEGMENT_BYTES,
        Shape::Text(text) => utf16_len(&text.text) * 2,
        _ => 0,
    }
}

pub(crate) fn oversized(shape: &Shape) -> Option<ShapeTooBig> {
    let bytes = payload_size(shape);
    (bytes > PAYLOAD_LIMIT).then(|| ShapeTooBig {
        name: shape.base().name.clone(),
        bytes,
        limit: PAYLOAD_LIMIT,
    })
}

pub fn normalized(shape: &Shape) -> Shape {
    match shape {
        Shape::Path(path) => {
            let mut path = path.clone();
            path.path = normalize(path.path, path.closed).path();
            path.closed = contour_ends(&path.path);
            Shape::Path(path)
        }
        other => other.clone(),
    }
}

pub fn encode_shape(shape: &Shape) -> String {
    to_js_string(&normalized(shape)).expect("shapes serialize")
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64).filter(|v| v.is_finite())
}

fn size(value: Option<&Value>) -> Option<f64> {
    number(value).filter(|v| *v >= 0.0)
}

fn fraction(value: Option<&Value>) -> Option<f64> {
    number(value).filter(|v| (0.0..=1.0).contains(v))
}

fn flag(value: Option<&Value>) -> Option<bool> {
    value.and_then(Value::as_bool)
}

fn paint(value: Option<&Value>) -> Option<Paint> {
    value
        .and_then(Value::as_str)
        .and_then(|text| text.parse().ok())
}

fn whole(value: &Value, top: f64) -> Option<u8> {
    value
        .as_f64()
        .filter(|v| v.fract() == 0.0 && (0.0..=top).contains(v))
        .map(|v| v as u8)
}

fn parse_path(value: Option<&Value>, rule: MetaRule) -> Option<PathData> {
    let record = value?.as_object()?;
    let tags: Vec<u8> = record
        .get("tags")?
        .as_array()?
        .iter()
        .map(|tag| whole(tag, 4.0))
        .collect::<Option<_>>()?;
    let coords: Vec<f64> = record
        .get("coords")?
        .as_array()?
        .iter()
        .map(|v| number(Some(v)))
        .collect::<Option<_>>()?;
    if coords.len() != tags.len() * 6 {
        return None;
    }
    let meta: Vec<u8> = match rule {
        MetaRule::Ignored => vec![0; tags.len()],
        MetaRule::Required => record
            .get("meta")?
            .as_array()?
            .iter()
            .map(|byte| whole(byte, 255.0))
            .collect::<Option<_>>()?,
    };
    if meta.len() != tags.len() {
        return None;
    }
    let nodes = tags
        .iter()
        .zip(coords.as_chunks::<6>().0)
        .zip(&meta)
        .map(|((&tag, c), &meta)| Node {
            segment: Segment::from_code(tag).expect("tags are checked"),
            points: [
                Point::new(c[0], c[1]),
                Point::new(c[2], c[3]),
                Point::new(c[4], c[5]),
            ],
            meta,
        })
        .collect();
    let path = PathData { nodes };
    (rule == MetaRule::Ignored || is_sound(&path)).then_some(path)
}

fn parse_fields(record: &Map<String, Value>, rule: MetaRule) -> Option<Shape> {
    let base = Base {
        name: String::new(),
        locked: flag(record.get("locked"))?,
        visible: flag(record.get("visible"))?,
    };
    let field = |key: &str| record.get(key);
    let painted = || {
        Some((
            paint(field("fill"))?,
            paint(field("stroke"))?,
            size(field("strokeWidth"))?,
            flag(field("bindable"))?,
        ))
    };
    let boxed = || {
        Some((
            Point::new(number(field("x"))?, number(field("y"))?),
            Size::new(size(field("width"))?, size(field("height"))?),
        ))
    };
    match field("type")?.as_str()? {
        "rect" => {
            let (fill, stroke, stroke_width, bindable) = painted()?;
            let (origin, size) = boxed()?;
            Some(Shape::Rect(RectShape {
                base,
                origin,
                size,
                fill,
                stroke,
                stroke_width,
                bindable,
                rotation: None,
            }))
        }
        "circle" => {
            let (fill, stroke, stroke_width, bindable) = painted()?;
            let center = Point::new(number(field("cx"))?, number(field("cy"))?);
            let r = size(field("r"))?;
            Some(Shape::Circle(CircleShape {
                base,
                center,
                r,
                fill,
                stroke,
                stroke_width,
                bindable,
            }))
        }
        "text" => {
            let (origin, size) = boxed()?;
            let text = field("text")?.as_str()?.to_owned();
            let font_size = number(field("fontSize")).filter(|v| *v > 0.0)?;
            let fill = paint(field("fill"))?;
            Some(Shape::Text(TextShape {
                base,
                origin,
                size,
                text,
                font_size,
                fill,
                bindable: NotBindable,
                rotation: None,
            }))
        }
        "image" => {
            let (origin, size) = boxed()?;
            let asset_id = match field("assetId")? {
                Value::Null => None,
                Value::String(id) => Some(id.clone()),
                _ => return None,
            };
            let crop = field("crop")?.as_object()?;
            let part = |key: &str| fraction(crop.get(key));
            let crop = Frame::new(part("x")?, part("y")?, part("width")?, part("height")?);
            Some(Shape::Image(ImageShape {
                base,
                origin,
                size,
                asset_id,
                crop,
                bindable: NotBindable,
                rotation: None,
            }))
        }
        "path" => {
            let (fill, stroke, stroke_width, bindable) = painted()?;
            let origin = Point::new(number(field("x"))?, number(field("y"))?);
            let closed = flag(field("closed"))?;
            let path = normalize(parse_path(field("path"), rule)?, closed).path();
            let closed = contour_ends(&path);
            Some(Shape::Path(PathShape {
                base,
                origin,
                path,
                closed,
                fill,
                stroke,
                stroke_width,
                bindable,
            }))
        }
        _ => None,
    }
}

pub fn parse_shape(value: &Value, rule: MetaRule) -> Option<Shape> {
    parse_draft(value, rule).map(Draft::load)
}

pub(crate) struct Draft {
    pub(crate) name: Option<String>,
    pub(crate) shape: Shape,
}

impl Draft {
    pub(crate) fn named(mut self, name: String) -> Shape {
        self.shape.base_mut().name = name;
        self.shape
    }

    pub(crate) fn load(mut self) -> Shape {
        let name = self
            .name
            .take()
            .unwrap_or_else(|| default_name(self.shape.kind()));
        self.named(name)
    }
}

pub(crate) fn parse_draft(value: &Value, rule: MetaRule) -> Option<Draft> {
    let record = value.as_object()?;
    let name = record.get("name").and_then(Value::as_str).map(clean_name);
    let shape = turned(record, parse_fields(record, rule)?)?;
    Some(Draft { name, shape })
}

fn turned(record: &Map<String, Value>, mut shape: Shape) -> Option<Shape> {
    let Some(turn) = record.get("rotation") else {
        return Some(shape);
    };
    let rotation = number(Some(turn))?;
    let slot = match &mut shape {
        Shape::Rect(s) => &mut s.rotation,
        Shape::Text(s) => &mut s.rotation,
        Shape::Image(s) => &mut s.rotation,
        Shape::Circle(_) | Shape::Path(_) => return None,
    };
    let angle = normalize_angle(rotation);
    *slot = (angle != 0.0).then_some(angle);
    Some(shape)
}
