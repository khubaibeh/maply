use std::collections::HashMap;
use std::fmt;

use indexmap::IndexMap;
use mappd_formats::image_header::read_image_header;
use mappd_formats::xml::{XmlElement, XmlFailure, XmlNode, parse_xml, unescape_data};
use mappd_model::doc::{Canvas, Frame, MetaRule, Paint, Shape};
use mappd_model::wire::json::js_number;
use serde_json::{Map, Value, json};

use crate::images::{StoredImage, check_image, decode_base64, is_hash, parse_mime, relink, sha256};
use crate::names::{clean_name, has_name_error, is_js_space};
use crate::project::utf8_text;
use crate::shape::{ModeRepair, ShapeTooBig, oversized, parse_shape, repair};
use crate::svg_format::{
    FONT_FAMILY, MISSING_FILL, MISSING_STROKE, SVG_FORMAT, SVG_NAMESPACE, clip_id, decode_meta,
    image_id, is_old_shape_id,
};

pub const SVG_FILE_BYTES: usize = 268_435_456;
pub const SVG_NODES: usize = 2_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SvgFailure {
    Foreign,
    Changed,
    Newer,
    TooBig,
}

impl SvgFailure {
    pub fn as_str(self) -> &'static str {
        match self {
            SvgFailure::Foreign => "foreign",
            SvgFailure::Changed => "changed",
            SvgFailure::Newer => "newer",
            SvgFailure::TooBig => "too-big",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SvgImportError {
    pub reason: SvgFailure,
    pub detail: String,
}

impl fmt::Display for SvgImportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "svg {}: {}", self.reason.as_str(), self.detail)
    }
}

impl std::error::Error for SvgImportError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SvgReadError {
    Svg(SvgImportError),
    ShapeTooBig(ShapeTooBig),
}

impl fmt::Display for SvgReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SvgReadError::Svg(error) => error.fmt(f),
            SvgReadError::ShapeTooBig(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for SvgReadError {}

#[derive(Clone, Debug, PartialEq)]
pub struct ParsedSvg {
    pub name: String,
    pub canvas: Canvas,
    pub shapes: Vec<Shape>,
    pub images: Vec<StoredImage>,
    pub repaired: usize,
}

struct Changed(String);

type Read<T> = Result<T, Changed>;

fn changed<T>(detail: impl Into<String>) -> Read<T> {
    Err(Changed(detail.into()))
}

fn fail(reason: SvgFailure, detail: impl Into<String>) -> SvgReadError {
    SvgReadError::Svg(SvgImportError {
        reason,
        detail: detail.into(),
    })
}

impl From<Changed> for SvgReadError {
    fn from(error: Changed) -> SvgReadError {
        fail(SvgFailure::Changed, error.0)
    }
}

fn js(value: f64) -> String {
    if value.is_nan() {
        "NaN".to_owned()
    } else if value.is_infinite() {
        if value > 0.0 { "Infinity" } else { "-Infinity" }.to_owned()
    } else {
        js_number(value)
    }
}

fn js_parse(text: &str) -> Option<f64> {
    match text {
        "" => None,
        "Infinity" => Some(f64::INFINITY),
        "-Infinity" => Some(f64::NEG_INFINITY),
        "NaN" => Some(f64::NAN),
        _ => text.parse::<f64>().ok().filter(|value| js(*value) == text),
    }
}

fn num(text: Option<&str>) -> Read<f64> {
    match text.and_then(js_parse) {
        Some(value) => Ok(value),
        None => changed(format!("bad number {}", text.unwrap_or("undefined"))),
    }
}

fn flag(text: Option<&str>) -> Read<bool> {
    match text {
        Some("true") => Ok(true),
        Some("false") => Ok(false),
        other => changed(format!("bad flag {}", other.unwrap_or("undefined"))),
    }
}

#[derive(Clone, Copy)]
struct Box4 {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Box4 {
    fn text(&self) -> String {
        format!(
            "{} {} {} {}",
            js(self.x),
            js(self.y),
            js(self.width),
            js(self.height)
        )
    }

    fn put(&self, record: &mut Map<String, Value>) {
        record.insert("x".into(), json!(self.x));
        record.insert("y".into(), json!(self.y));
        record.insert("width".into(), json!(self.width));
        record.insert("height".into(), json!(self.height));
    }

    fn value(&self) -> Value {
        let mut record = Map::new();
        self.put(&mut record);
        Value::Object(record)
    }
}

fn rect_of(text: Option<&str>) -> Read<Box4> {
    let parts: Vec<&str> = text.unwrap_or("").split(' ').collect();
    if parts.len() != 4 {
        return changed(format!("bad list {}", text.unwrap_or("undefined")));
    }
    Ok(Box4 {
        x: num(Some(parts[0]))?,
        y: num(Some(parts[1]))?,
        width: num(Some(parts[2]))?,
        height: num(Some(parts[3]))?,
    })
}

fn box_attrs(element: &XmlElement) -> Read<Box4> {
    Ok(Box4 {
        x: num(element.attribute("x"))?,
        y: num(element.attribute("y"))?,
        width: num(element.attribute("width"))?,
        height: num(element.attribute("height"))?,
    })
}

fn is_blank(text: &str) -> bool {
    text.chars().all(is_js_space)
}

fn elements(element: &XmlElement) -> Read<Vec<&XmlElement>> {
    let mut out = Vec::new();
    for child in &element.children {
        match child {
            XmlNode::Element(child) => out.push(child),
            XmlNode::Text(text) if is_blank(text) => {}
            XmlNode::Text(_) => return changed(format!("text in {}", element.name)),
        }
    }
    Ok(out)
}

fn attributes(element: &XmlElement, name: &str, required: &[&str], optional: &[&str]) -> Read<()> {
    if element.name != name {
        return changed(format!("expected {name}, found {}", element.name));
    }
    if let Some(key) = required.iter().find(|key| element.attribute(key).is_none()) {
        return changed(format!("{name} has no {key}"));
    }
    if let Some((key, _)) = element
        .attributes
        .iter()
        .find(|(key, _)| !required.contains(&key.as_str()) && !optional.contains(&key.as_str()))
    {
        return changed(format!("{name} has {key}"));
    }
    Ok(())
}

fn exact(element: &XmlElement, name: &str, expected: &[(&str, String)]) -> Read<()> {
    let keys: Vec<&str> = expected.iter().map(|(key, _)| *key).collect();
    attributes(element, name, &keys, &[])?;
    if let Some((key, _)) = expected
        .iter()
        .find(|(key, value)| element.attribute(key) != Some(value.as_str()))
    {
        return changed(format!("{name} {key} differs"));
    }
    if !elements(element)?.is_empty() {
        return changed(format!("{name} has children"));
    }
    Ok(())
}

fn no_children(element: &XmlElement) -> Read<()> {
    if elements(element)?.is_empty() {
        Ok(())
    } else {
        changed(format!("{} has children", element.name))
    }
}

fn paint(value: Option<&str>) -> Read<&str> {
    match value.filter(|text| text.parse::<Paint>().is_ok()) {
        Some(text) => Ok(text),
        None => changed(format!("bad paint {}", value.unwrap_or("undefined"))),
    }
}

fn name_of(element: &XmlElement) -> Read<String> {
    let id = element.attribute("id");
    if let Some(data) = element.attribute("data-name") {
        if id.is_some_and(|id| !is_old_shape_id(id)) {
            return changed("shape has id and data-name");
        }
        return unescape_data(data).ok_or_else(|| Changed("bad name".into()));
    }
    let Some(id) = id else {
        return changed("shape has no name");
    };
    if clean_name(id) != id || has_name_error(id) {
        return changed(format!("bad id {id}"));
    }
    Ok(id.to_owned())
}

fn visible_of(element: &XmlElement) -> Read<bool> {
    match element.attribute("display") {
        None => Ok(true),
        Some("none") => Ok(false),
        Some(other) => changed(format!("bad display {other}")),
    }
}

fn turn_of(element: &XmlElement, shape_box: Box4, record: &mut Map<String, Value>) -> Read<()> {
    let Some(text) = element.attribute("transform") else {
        return Ok(());
    };
    let parts = text
        .strip_prefix("rotate(")
        .and_then(|rest| rest.strip_suffix(')'))
        .map(|inner| inner.split(' ').collect::<Vec<&str>>())
        .filter(|parts| {
            parts.len() == 3
                && parts
                    .iter()
                    .all(|part| !part.is_empty() && !part.chars().any(is_js_space))
        });
    let Some(parts) = parts else {
        return changed("bad transform");
    };
    if parts[1] != js(shape_box.x + shape_box.width / 2.0)
        || parts[2] != js(shape_box.y + shape_box.height / 2.0)
    {
        return changed("bad turn centre");
    }
    record.insert("rotation".into(), json!(num(Some(parts[0]))?));
    Ok(())
}

fn shape_of(mut record: Map<String, Value>, visible: bool) -> Read<Shape> {
    record.insert("visible".into(), Value::Bool(visible));
    let kind = record
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned();
    match parse_shape(&Value::Object(record), MetaRule::Required) {
        Some(shape) => Ok(shape),
        None => changed(format!("bad {kind}")),
    }
}

fn read_path(d: &str) -> Read<(Vec<u8>, Vec<f64>)> {
    let mut tags = Vec::new();
    let mut coords = Vec::new();
    if d.is_empty() {
        return Ok((tags, coords));
    }
    let tokens: Vec<&str> = d.split(' ').collect();
    let mut i = 0;
    while i < tokens.len() {
        let token = tokens[i];
        let (tag, count) = match token.chars().next() {
            Some('M') => (0, 2),
            Some('L') => (1, 2),
            Some('C') => (2, 6),
            Some('Q') => (3, 4),
            Some('Z') => (4, 0),
            _ => return changed(format!("bad path command {token}")),
        };
        if count == 0 && token != "Z" {
            return changed(format!("bad path command {token}"));
        }
        let values: Vec<&str> = if count == 0 {
            Vec::new()
        } else {
            std::iter::once(&token[1..])
                .chain(tokens.iter().skip(i + 1).take(count - 1).copied())
                .collect()
        };
        if values.len() != count {
            return changed("path ends early");
        }
        tags.push(tag);
        for value in &values {
            coords.push(num(Some(value))?);
        }
        coords.extend(std::iter::repeat_n(0.0, 6 - count));
        i += count.max(1);
    }
    Ok((tags, coords))
}

struct Reader<'a> {
    images: HashMap<&'a str, &'a StoredImage>,
    clips: &'a HashMap<String, Box4>,
    texts: usize,
}

const COMMON: &[&str] = &["data-mappd-locked"];
const NAMED: &[&str] = &["id", "data-name"];
const HIDEABLE: &[&str] = &["id", "data-name", "display"];

fn painted(extra: &[&'static str]) -> Vec<&'static str> {
    let mut out = vec![
        "data-mappd-locked",
        "fill",
        "stroke",
        "stroke-width",
        "data-mappd-bindable",
    ];
    out.extend_from_slice(extra);
    out
}

fn with(base: &[&'static str], extra: &[&'static str]) -> Vec<&'static str> {
    base.iter().chain(extra).copied().collect()
}

fn start(kind: &str, element: &XmlElement) -> Read<Map<String, Value>> {
    let mut record = Map::new();
    record.insert("type".into(), json!(kind));
    record.insert("name".into(), json!(name_of(element)?));
    record.insert(
        "locked".into(),
        json!(flag(element.attribute("data-mappd-locked"))?),
    );
    Ok(record)
}

fn put_paint(record: &mut Map<String, Value>, element: &XmlElement) -> Read<()> {
    record.insert("fill".into(), json!(paint(element.attribute("fill"))?));
    record.insert("stroke".into(), json!(paint(element.attribute("stroke"))?));
    record.insert(
        "strokeWidth".into(),
        json!(num(element.attribute("stroke-width"))?),
    );
    record.insert(
        "bindable".into(),
        json!(flag(element.attribute("data-mappd-bindable"))?),
    );
    Ok(())
}

impl Reader<'_> {
    fn rect(&self, element: &XmlElement, next: Option<&XmlElement>) -> Read<(Shape, usize)> {
        attributes(
            element,
            "rect",
            &painted(&["x", "y", "width", "height"]),
            &with(HIDEABLE, &["transform"]),
        )?;
        no_children(element)?;
        let rect_box = box_attrs(element)?;
        let mut record = start("rect", element)?;
        rect_box.put(&mut record);
        turn_of(element, rect_box, &mut record)?;
        put_paint(&mut record, element)?;
        let shape = shape_of(record, visible_of(element)?)?;
        let Shape::Rect(rect) = &shape else {
            return changed("bad rect");
        };
        let (x, y, w, h) = (
            rect.origin.x,
            rect.origin.y,
            rect.size.width,
            rect.size.height,
        );
        let line =
            rect.stroke != Paint::None && rect.stroke_width > 0.0 && (w == 0.0) != (h == 0.0);
        if !line {
            return Ok((shape, 1));
        }
        let Some(next) = next else {
            return changed("rect has no stroke line");
        };
        let mut expected = vec![
            ("data-mappd-role", "stroke-line".to_owned()),
            ("x1", js(x)),
            ("y1", js(y)),
            ("x2", js(x + w)),
            ("y2", js(y + h)),
        ];
        if let Some(turn) = element.attribute("transform") {
            expected.push(("transform", turn.to_owned()));
        }
        expected.push(("stroke", rect.stroke.to_string()));
        expected.push(("stroke-width", js(rect.stroke_width)));
        exact(next, "line", &expected)?;
        Ok((shape, 2))
    }

    fn circle(&self, element: &XmlElement) -> Read<Shape> {
        attributes(element, "circle", &painted(&["cx", "cy", "r"]), HIDEABLE)?;
        no_children(element)?;
        let mut record = start("circle", element)?;
        record.insert("cx".into(), json!(num(element.attribute("cx"))?));
        record.insert("cy".into(), json!(num(element.attribute("cy"))?));
        record.insert("r".into(), json!(num(element.attribute("r"))?));
        put_paint(&mut record, element)?;
        shape_of(record, visible_of(element)?)
    }

    fn path(&self, element: &XmlElement) -> Read<Shape> {
        attributes(
            element,
            "path",
            &painted(&[
                "d",
                "transform",
                "fill-rule",
                "stroke-linecap",
                "stroke-linejoin",
                "data-mappd-meta",
            ]),
            HIDEABLE,
        )?;
        no_children(element)?;
        if element.attribute("fill-rule") != Some("evenodd")
            || element.attribute("stroke-linecap") != Some("round")
            || element.attribute("stroke-linejoin") != Some("round")
        {
            return changed("path style differs");
        }
        let transform = element.attribute("transform").unwrap_or("");
        let parts = transform
            .strip_prefix("translate(")
            .and_then(|rest| rest.strip_suffix(')'))
            .map(|inner| inner.split(' ').collect::<Vec<&str>>())
            .filter(|parts| {
                parts.len() == 2
                    && parts
                        .iter()
                        .all(|part| !part.is_empty() && !part.chars().any(is_js_space))
            });
        let Some(parts) = parts else {
            return changed("bad transform");
        };
        let (tags, coords) = read_path(element.attribute("d").unwrap_or(""))?;
        let Some(meta) = decode_meta(element.attribute("data-mappd-meta").unwrap_or("")) else {
            return changed("bad meta");
        };
        let count = tags.len();
        let closed = tags.last() == Some(&4);
        let mut record = start("path", element)?;
        record.insert("x".into(), json!(num(Some(parts[0]))?));
        record.insert("y".into(), json!(num(Some(parts[1]))?));
        record.insert(
            "path".into(),
            json!({ "tags": tags, "coords": coords, "meta": meta }),
        );
        record.insert("closed".into(), json!(closed));
        put_paint(&mut record, element)?;
        let shape = shape_of(record, visible_of(element)?)?;
        match &shape {
            Shape::Path(path) if path.path.nodes.len() == count => Ok(shape),
            _ => changed("path changed on read"),
        }
    }

    fn text(&mut self, element: &XmlElement) -> Read<Shape> {
        attributes(
            element,
            "text",
            &with(
                COMMON,
                &[
                    "clip-path",
                    "fill",
                    "font-size",
                    "font-family",
                    "xml:space",
                    "data-mappd-box",
                    "data-mappd-text",
                ],
            ),
            &with(NAMED, &["transform"]),
        )?;
        if element.attribute("font-family") != Some(FONT_FAMILY)
            || element.attribute("xml:space") != Some("preserve")
        {
            return changed("text style differs");
        }
        let text_box = rect_of(element.attribute("data-mappd-box"))?;
        let clip = clip_id(self.texts);
        self.texts += 1;
        if element.attribute("clip-path") != Some(format!("url(#{clip})").as_str()) {
            return changed("text clip differs");
        }
        if self
            .clips
            .get(&clip)
            .is_none_or(|held| held.text() != text_box.text())
        {
            return changed("text clip box differs");
        }
        for line in elements(element)? {
            attributes(line, "tspan", &["x", "y"], &[])?;
            if line.attribute("x") != Some(js(text_box.x).as_str()) {
                return changed("tspan moved");
            }
            num(line.attribute("y"))?;
            if line
                .children
                .iter()
                .any(|child| matches!(child, XmlNode::Element(_)))
            {
                return changed("tspan has children");
            }
        }
        let mut record = start("text", element)?;
        text_box.put(&mut record);
        turn_of(element, text_box, &mut record)?;
        let Some(text) = unescape_data(element.attribute("data-mappd-text").unwrap_or("")) else {
            return changed("bad text");
        };
        record.insert("text".into(), json!(text));
        record.insert(
            "fontSize".into(),
            json!(num(element.attribute("font-size"))?),
        );
        record.insert("fill".into(), json!(paint(element.attribute("fill"))?));
        record.insert("bindable".into(), json!(false));
        shape_of(record, true)
    }

    fn image(&self, element: &XmlElement) -> Read<Shape> {
        attributes(
            element,
            "svg",
            &with(
                COMMON,
                &[
                    "x",
                    "y",
                    "width",
                    "height",
                    "viewBox",
                    "preserveAspectRatio",
                    "data-mappd-crop",
                    "data-mappd-asset",
                ],
            ),
            &with(NAMED, &["transform"]),
        )?;
        let asset = element.attribute("data-mappd-asset").unwrap_or("");
        let Some(image) = self.images.get(asset) else {
            return changed("image has no data");
        };
        let Some(header) = read_image_header(&image.bytes) else {
            return changed("image has no data");
        };
        let crop = rect_of(element.attribute("data-mappd-crop"))?;
        let view = Box4 {
            x: crop.x * header.width,
            y: crop.y * header.height,
            width: f64::max(1.0, crop.width * header.width),
            height: f64::max(1.0, crop.height * header.height),
        };
        if element.attribute("preserveAspectRatio") != Some("none")
            || element.attribute("viewBox") != Some(view.text().as_str())
        {
            return changed("image view differs");
        }
        let children = elements(element)?;
        if children.len() != 1 {
            return changed("image wraps more than one node");
        }
        exact(
            children[0],
            "use",
            &[("href", format!("#{}", image_id(asset)))],
        )?;
        let image_box = box_attrs(element)?;
        let mut record = start("image", element)?;
        image_box.put(&mut record);
        turn_of(element, image_box, &mut record)?;
        record.insert("assetId".into(), json!(asset));
        record.insert("crop".into(), crop.value());
        record.insert("bindable".into(), json!(false));
        shape_of(record, true)
    }

    fn missing_image(&self, element: &XmlElement) -> Read<Shape> {
        attributes(
            element,
            "g",
            &with(
                COMMON,
                &[
                    "data-mappd-role",
                    "data-mappd-box",
                    "data-mappd-crop",
                    "data-mappd-asset",
                ],
            ),
            &with(NAMED, &["transform"]),
        )?;
        if element.attribute("data-mappd-role") != Some("missing-image") {
            return changed("unknown group");
        }
        let shape_box = rect_of(element.attribute("data-mappd-box"))?;
        let asset = element.attribute("data-mappd-asset").unwrap_or("");
        if !asset.is_empty() && !is_hash(asset) {
            return changed("bad asset");
        }
        let children = elements(element)?;
        if children.len() != 2 {
            return changed("missing image changed");
        }
        let (x, y) = (js(shape_box.x), js(shape_box.y));
        let x1 = js(shape_box.x + shape_box.width);
        let y1 = js(shape_box.y + shape_box.height);
        exact(
            children[0],
            "rect",
            &[
                ("x", x.clone()),
                ("y", y.clone()),
                ("width", js(shape_box.width)),
                ("height", js(shape_box.height)),
                ("fill", MISSING_FILL.to_owned()),
            ],
        )?;
        exact(
            children[1],
            "path",
            &[
                ("d", format!("M{x} {y} L{x1} {y1} M{x1} {y} L{x} {y1}")),
                ("fill", "none".to_owned()),
                ("stroke", MISSING_STROKE.to_owned()),
                ("stroke-width", "1".to_owned()),
                ("vector-effect", "non-scaling-stroke".to_owned()),
            ],
        )?;
        let mut record = start("image", element)?;
        shape_box.put(&mut record);
        turn_of(element, shape_box, &mut record)?;
        record.insert(
            "assetId".into(),
            if asset.is_empty() {
                Value::Null
            } else {
                json!(asset)
            },
        );
        record.insert(
            "crop".into(),
            rect_of(element.attribute("data-mappd-crop"))?.value(),
        );
        record.insert("bindable".into(), json!(false));
        shape_of(record, true)
    }

    fn shape(&mut self, element: &XmlElement, next: Option<&XmlElement>) -> Read<(Shape, usize)> {
        match element.name.as_str() {
            "rect" => self.rect(element, next),
            "circle" => self.circle(element).map(|shape| (shape, 1)),
            "path" => self.path(element).map(|shape| (shape, 1)),
            "text" => self.text(element).map(|shape| (shape, 1)),
            "svg" => self.image(element).map(|shape| (shape, 1)),
            "g" => self.missing_image(element).map(|shape| (shape, 1)),
            other => changed(format!("unknown element {other}")),
        }
    }
}

fn data_url(href: &str) -> Option<(&str, &str)> {
    let rest = href.strip_prefix("data:")?;
    let (kind, data) = rest.split_once(";base64,")?;
    let known = matches!(
        kind,
        "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/svg+xml"
    );
    let body = data.trim_end_matches('=');
    let padded = data.len() - body.len() <= 2;
    let clean = body
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/');
    (known && padded && clean).then_some((kind, data))
}

struct Defs {
    images: Vec<StoredImage>,
    clips: HashMap<String, Box4>,
}

fn read_defs(defs: Option<&XmlElement>) -> Read<Defs> {
    let mut images: IndexMap<String, StoredImage> = IndexMap::new();
    let mut clips = HashMap::new();
    let Some(defs) = defs else {
        return Ok(Defs {
            images: Vec::new(),
            clips,
        });
    };
    attributes(defs, "defs", &[], &[])?;
    for child in elements(defs)? {
        if child.name == "clipPath" {
            attributes(child, "clipPath", &["id"], &[])?;
            let id = child.attribute("id").unwrap_or("");
            let rects = elements(child)?;
            if rects.len() != 1 || clips.contains_key(id) {
                return changed("bad clip");
            }
            attributes(rects[0], "rect", &["x", "y", "width", "height"], &[])?;
            if !elements(rects[0])?.is_empty() {
                return changed("clip rect has children");
            }
            clips.insert(id.to_owned(), box_attrs(rects[0])?);
            continue;
        }
        attributes(child, "image", &["id", "width", "height", "href"], &[])?;
        if !elements(child)?.is_empty() {
            return changed("image def has children");
        }
        let Some(hash) = child
            .attribute("id")
            .and_then(|id| id.strip_prefix("mappd-img-"))
            .filter(|hash| is_hash(hash))
        else {
            return changed("bad image id");
        };
        let Some((kind, data)) = child.attribute("href").and_then(data_url) else {
            return changed("image is not inline data");
        };
        let Some(kind) = parse_mime(kind).filter(|_| !images.contains_key(hash)) else {
            return changed("bad image def");
        };
        let Some(bytes) = decode_base64(data) else {
            return changed("bad base64");
        };
        let header = read_image_header(&bytes);
        let Some(header) = header.filter(|_| check_image(&bytes, Some(kind)).is_none()) else {
            return changed("bad image data");
        };
        if child.attribute("width") != Some(js(header.width).as_str())
            || child.attribute("height") != Some(js(header.height).as_str())
        {
            return changed("image size differs");
        }
        images.insert(
            hash.to_owned(),
            StoredImage {
                hash: hash.to_owned(),
                kind,
                bytes,
            },
        );
    }
    Ok(Defs {
        images: images.into_values().collect(),
        clips,
    })
}

fn read_root(root: &XmlElement) -> Result<(String, Canvas), SvgReadError> {
    let format = root.attribute("data-mappd-format");
    let Some(format) = format.filter(|_| root.name == "svg") else {
        return Err(fail(SvgFailure::Foreign, "no mappd header"));
    };
    if !format.is_empty()
        && format.bytes().all(|b| b.is_ascii_digit())
        && format
            .parse::<f64>()
            .is_ok_and(|v| v > f64::from(SVG_FORMAT))
    {
        return Err(fail(SvgFailure::Newer, format!("format {format}")));
    }
    Ok(read_header(root, format)?)
}

fn read_header(root: &XmlElement, format: &str) -> Read<(String, Canvas)> {
    attributes(
        root,
        "svg",
        &[
            "xmlns",
            "viewBox",
            "width",
            "height",
            "data-mappd-format",
            "data-mappd-name",
            "data-mappd-canvas",
        ],
        &[],
    )?;
    if format != SVG_FORMAT.to_string() || root.attribute("xmlns") != Some(SVG_NAMESPACE) {
        return changed("bad header");
    }
    let view = rect_of(root.attribute("viewBox"))?;
    if root.attribute("width") != Some(js(view.width).as_str())
        || root.attribute("height") != Some(js(view.height).as_str())
    {
        return changed("bad size");
    }
    let parts: Vec<&str> = root
        .attribute("data-mappd-canvas")
        .unwrap_or("")
        .split(' ')
        .collect();
    if parts.len() != 5 {
        return changed("bad canvas");
    }
    let frame = rect_of(Some(&parts[..4].join(" ")))?;
    let color: Paint = paint(Some(parts[4]))?
        .parse()
        .map_err(|_| Changed(format!("bad paint {}", parts[4])))?;
    if frame.width < 0.0 || frame.height < 0.0 {
        return changed("bad canvas");
    }
    let Some(name) = unescape_data(root.attribute("data-mappd-name").unwrap_or("")) else {
        return changed("bad name");
    };
    Ok((
        name,
        Canvas {
            frame: Frame::new(frame.x, frame.y, frame.width, frame.height),
            color,
        },
    ))
}

pub fn parse_svg(
    bytes: &[u8],
    has_image: impl FnMut(&str) -> bool,
    repairer: &dyn ModeRepair,
) -> Result<ParsedSvg, SvgReadError> {
    if bytes.len() > SVG_FILE_BYTES {
        return Err(fail(SvgFailure::TooBig, format!("{} bytes", bytes.len())));
    }
    let text = utf8_text(bytes).ok_or_else(|| fail(SvgFailure::Foreign, "not UTF-8 text"))?;
    let root = parse_xml(text, SVG_NODES).map_err(|error| {
        let reason = if error.reason == XmlFailure::TooMany {
            SvgFailure::TooBig
        } else {
            SvgFailure::Foreign
        };
        fail(reason, error.detail)
    })?;
    let (name, canvas) = read_root(&root)?;
    let children = elements(&root)?;
    let mut at = 0;
    let defs = match children.first() {
        Some(first) if first.name == "defs" => {
            at = 1;
            Some(*first)
        }
        _ => None,
    };
    let Defs { images, clips } = read_defs(defs)?;
    if images
        .iter()
        .any(|image| sha256(&image.bytes) != image.hash)
    {
        return Err(fail(SvgFailure::Changed, "image hash differs"));
    }
    if let Some(first) = children
        .get(at)
        .filter(|first| first.attribute("data-mappd-role") == Some("background"))
    {
        let frame = &canvas.frame;
        exact(
            first,
            "rect",
            &[
                ("data-mappd-role", "background".to_owned()),
                ("x", js(frame.origin.x)),
                ("y", js(frame.origin.y)),
                ("width", js(frame.size.width)),
                ("height", js(frame.size.height)),
                ("fill", canvas.color.to_string()),
            ],
        )?;
        at += 1;
    }
    let mut reader = Reader {
        images: images
            .iter()
            .map(|image| (image.hash.as_str(), image))
            .collect(),
        clips: &clips,
        texts: 0,
    };
    let mut shapes = Vec::new();
    let mut repaired = 0;
    while at < children.len() {
        let (shape, used) = reader.shape(children[at], children.get(at + 1).copied())?;
        at += used;
        let (shape, fixed) = repair(shape, repairer);
        if let Some(big) = oversized(&shape) {
            return Err(SvgReadError::ShapeTooBig(big));
        }
        repaired += fixed;
        shapes.push(shape);
    }
    if reader.texts != clips.len() {
        return Err(fail(SvgFailure::Changed, "extra clips"));
    }
    relink(&mut shapes, &images, has_image);
    Ok(ParsedSvg {
        name,
        canvas,
        shapes,
        images,
        repaired,
    })
}
