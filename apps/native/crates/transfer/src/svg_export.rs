use std::collections::HashMap;
use std::fmt::Write;

use indexmap::IndexMap;
use kurbo::Point;
use mappd_formats::image_header::read_image_header;
use mappd_formats::xml::{attribute, content, escape_data, has_forbidden};
use mappd_model::doc::{Canvas, Frame, Paint, PathData, Segment, Shape, TextShape};
use mappd_model::wire::json::js_number as n;

use crate::images::{StoredImage, collect_images, encode_base64, mime};
use crate::names::has_name_error;
use crate::path::normalize;
use crate::svg_format::{
    FONT_FAMILY, LINE_STEP, MISSING_FILL, MISSING_STROKE, SVG_FORMAT, SVG_NAMESPACE, clip_id,
    image_id,
};

pub trait TextMeasure {
    fn lines(&self, text: &str, width: f64, font_size: f64) -> Vec<String>;
    fn ascent(&self) -> f64;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SvgBackground {
    Canvas,
    Transparent,
}

#[derive(Clone, Copy, Debug)]
pub struct SvgInput<'a> {
    pub name: &'a str,
    pub canvas: &'a Canvas,
    pub shapes: &'a [Shape],
    pub area: Frame,
    pub background: SvgBackground,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ExportedSvg {
    pub text: String,
    pub missing: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IdProblemName {
    pub name: String,
    pub count: usize,
}

fn rect_box(x: f64, y: f64, width: f64, height: f64) -> String {
    format!("{} {} {} {}", n(x), n(y), n(width), n(height))
}

fn frame_box(frame: &Frame) -> String {
    rect_box(
        frame.origin.x,
        frame.origin.y,
        frame.size.width,
        frame.size.height,
    )
}

fn can_bind(shape: &Shape) -> Option<bool> {
    match shape {
        Shape::Rect(rect) => Some(rect.bindable),
        Shape::Circle(circle) => Some(circle.bindable),
        Shape::Path(path) => Some(path.bindable),
        Shape::Text(_) | Shape::Image(_) => None,
    }
}

fn name_of(shape: &Shape) -> &str {
    shape.base().name.as_deref().unwrap_or("")
}

pub fn is_exported(shape: &Shape) -> bool {
    shape.base().visible || can_bind(shape) == Some(true)
}

fn name_counts<'a>(shapes: &[&'a Shape]) -> HashMap<&'a str, usize> {
    let mut counts = HashMap::new();
    for shape in shapes {
        *counts.entry(name_of(shape)).or_insert(0) += 1;
    }
    counts
}

fn takes_id(shape: &Shape, holders: usize) -> bool {
    let name = name_of(shape);
    can_bind(shape) == Some(true) && holders == 1 && !has_name_error(name) && !has_forbidden(name)
}

fn paint(fill: &Paint, stroke: &Paint, stroke_width: f64) -> String {
    format!(
        " fill=\"{fill}\" stroke=\"{stroke}\" stroke-width=\"{}\"",
        n(stroke_width)
    )
}

fn flags(shape: &Shape) -> String {
    let base = shape.base();
    let mut out = format!(" data-mappd-locked=\"{}\"", base.locked);
    if let Some(bindable) = can_bind(shape) {
        let _ = write!(out, " data-mappd-bindable=\"{bindable}\"");
    }
    if !base.visible {
        out.push_str(" display=\"none\"");
    }
    out
}

fn path_data(path: &PathData) -> String {
    let c = |p: Point| format!("{} {}", n(p.x), n(p.y));
    let parts: Vec<String> = path
        .nodes
        .iter()
        .map(|node| match node.segment {
            Segment::Move => format!("M{}", c(node.points[0])),
            Segment::Line => format!("L{}", c(node.points[0])),
            Segment::Cubic => format!(
                "C{} {} {}",
                c(node.points[0]),
                c(node.points[1]),
                c(node.points[2])
            ),
            Segment::Quad => format!("Q{} {}", c(node.points[0]), c(node.points[1])),
            Segment::Close => "Z".to_owned(),
        })
        .collect();
    parts.join(" ")
}

fn turn_text(rotation: Option<f64>, x: f64, y: f64, width: f64, height: f64) -> String {
    match rotation {
        None => String::new(),
        Some(turn) => format!(
            " transform=\"rotate({} {} {})\"",
            n(turn),
            n(x + width / 2.0),
            n(y + height / 2.0)
        ),
    }
}

struct Writer<'a> {
    measure: &'a dyn TextMeasure,
    images: HashMap<&'a str, &'a StoredImage>,
    counts: HashMap<&'a str, usize>,
    texts: usize,
}

impl Writer<'_> {
    fn identity(&self, shape: &Shape) -> String {
        let name = name_of(shape);
        if takes_id(shape, self.counts.get(name).copied().unwrap_or(0)) {
            format!(" id=\"{}\"", attribute(name))
        } else {
            format!(" data-name=\"{}\"", attribute(&escape_data(name)))
        }
    }

    fn text_body(&self, shape: &TextShape) -> String {
        if shape.text.is_empty() {
            return String::new();
        }
        let (x, y) = (shape.origin.x, shape.origin.y);
        let lines = self
            .measure
            .lines(&shape.text, shape.size.width, shape.font_size);
        let step = shape.font_size * LINE_STEP;
        let lift = shape.font_size * self.measure.ascent();
        let mut out = String::new();
        for (i, line) in lines.iter().enumerate() {
            let at = y + i as f64 * step;
            if at > y + shape.size.height {
                break;
            }
            let _ = write!(
                out,
                "<tspan x=\"{}\" y=\"{}\">{}</tspan>",
                n(x),
                n(at + lift),
                content(line)
            );
        }
        out
    }

    fn shape(&mut self, shape: &Shape) -> String {
        let id = self.identity(shape);
        match shape {
            Shape::Rect(rect) => {
                let (x, y, w, h) = (
                    rect.origin.x,
                    rect.origin.y,
                    rect.size.width,
                    rect.size.height,
                );
                let turn = turn_text(rect.rotation, x, y, w, h);
                let body = format!(
                    "<rect{id} x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"{turn}{}{}/>",
                    n(x),
                    n(y),
                    n(w),
                    n(h),
                    paint(&rect.fill, &rect.stroke, rect.stroke_width),
                    flags(shape)
                );
                let line = rect.stroke != Paint::None
                    && rect.stroke_width > 0.0
                    && (w == 0.0) != (h == 0.0);
                if !line {
                    return body;
                }
                format!(
                    "{body}<line data-mappd-role=\"stroke-line\" x1=\"{}\" y1=\"{}\" x2=\"{}\" y2=\"{}\"{turn} stroke=\"{}\" stroke-width=\"{}\"/>",
                    n(x),
                    n(y),
                    n(x + w),
                    n(y + h),
                    rect.stroke,
                    n(rect.stroke_width)
                )
            }
            Shape::Circle(circle) => format!(
                "<circle{id} cx=\"{}\" cy=\"{}\" r=\"{}\"{}{}/>",
                n(circle.center.x),
                n(circle.center.y),
                n(circle.r),
                paint(&circle.fill, &circle.stroke, circle.stroke_width),
                flags(shape)
            ),
            Shape::Path(path) => {
                let data = normalize(path.path.clone(), path.closed).path();
                let meta: String = data
                    .nodes
                    .iter()
                    .map(|node| format!("{:x}", node.meta))
                    .collect();
                format!(
                    "<path{id} d=\"{}\" transform=\"translate({} {})\" fill-rule=\"evenodd\" stroke-linecap=\"round\" stroke-linejoin=\"round\"{} data-mappd-meta=\"{meta}\"{}/>",
                    path_data(&data),
                    n(path.origin.x),
                    n(path.origin.y),
                    paint(&path.fill, &path.stroke, path.stroke_width),
                    flags(shape)
                )
            }
            Shape::Text(text) => {
                let clip = clip_id(self.texts);
                self.texts += 1;
                let (x, y, w, h) = (
                    text.origin.x,
                    text.origin.y,
                    text.size.width,
                    text.size.height,
                );
                format!(
                    "<text{id}{} clip-path=\"url(#{clip})\" fill=\"{}\" font-size=\"{}\" font-family=\"{FONT_FAMILY}\" xml:space=\"preserve\" data-mappd-box=\"{}\" data-mappd-text=\"{}\"{}>{}</text>",
                    turn_text(text.rotation, x, y, w, h),
                    text.fill,
                    n(text.font_size),
                    rect_box(x, y, w, h),
                    attribute(&escape_data(&text.text)),
                    flags(shape),
                    self.text_body(text)
                )
            }
            Shape::Image(image) => {
                let (x, y, w, h) = (
                    image.origin.x,
                    image.origin.y,
                    image.size.width,
                    image.size.height,
                );
                let turn = turn_text(image.rotation, x, y, w, h);
                let crop = format!(
                    " data-mappd-crop=\"{}\" data-mappd-asset=\"{}\"{}",
                    frame_box(&image.crop),
                    image.asset_id.as_deref().unwrap_or(""),
                    flags(shape)
                );
                let found = image
                    .asset_id
                    .as_deref()
                    .and_then(|id| self.images.get(id))
                    .and_then(|stored| {
                        read_image_header(&stored.bytes).map(|header| (stored, header))
                    });
                let Some((stored, header)) = found else {
                    let (x1, y1) = (n(x + w), n(y + h));
                    return format!(
                        "<g{id}{turn} data-mappd-role=\"missing-image\" data-mappd-box=\"{}\"{crop}><rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{MISSING_FILL}\"/><path d=\"M{} {} L{x1} {y1} M{x1} {} L{} {y1}\" fill=\"none\" stroke=\"{MISSING_STROKE}\" stroke-width=\"1\" vector-effect=\"non-scaling-stroke\"/></g>",
                        rect_box(x, y, w, h),
                        n(x),
                        n(y),
                        n(w),
                        n(h),
                        n(x),
                        n(y),
                        n(y),
                        n(x)
                    );
                };
                let view = rect_box(
                    image.crop.origin.x * header.width,
                    image.crop.origin.y * header.height,
                    f64::max(1.0, image.crop.size.width * header.width),
                    f64::max(1.0, image.crop.size.height * header.height),
                );
                format!(
                    "<svg{id} x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"{turn} viewBox=\"{view}\" preserveAspectRatio=\"none\"{crop}><use href=\"#{}\"/></svg>",
                    n(x),
                    n(y),
                    n(w),
                    n(h),
                    image_id(&stored.hash)
                )
            }
        }
    }
}

fn defs(shapes: &[&Shape], images: &[StoredImage]) -> String {
    let mut out = String::new();
    for image in images {
        let Some(header) = read_image_header(&image.bytes) else {
            continue;
        };
        let _ = write!(
            out,
            "<image id=\"{}\" width=\"{}\" height=\"{}\" href=\"data:{};base64,{}\"/>",
            image_id(&image.hash),
            n(header.width),
            n(header.height),
            mime(image.kind),
            encode_base64(&image.bytes)
        );
    }
    for (i, text) in shapes
        .iter()
        .filter_map(|shape| {
            if let Shape::Text(text) = shape {
                Some(text)
            } else {
                None
            }
        })
        .enumerate()
    {
        let _ = write!(
            out,
            "<clipPath id=\"{}\"><rect x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\"/></clipPath>",
            clip_id(i),
            n(text.origin.x),
            n(text.origin.y),
            n(text.size.width),
            n(text.size.height)
        );
    }
    if out.is_empty() {
        out
    } else {
        format!("<defs>{out}</defs>")
    }
}

pub fn write_svg(
    input: &SvgInput<'_>,
    images: &[StoredImage],
    measure: &dyn TextMeasure,
) -> String {
    let shapes: Vec<&Shape> = input
        .shapes
        .iter()
        .filter(|shape| is_exported(shape))
        .collect();
    let area = input.area;
    let (width, height) = (
        f64::max(1.0, area.size.width),
        f64::max(1.0, area.size.height),
    );
    let canvas = &input.canvas.frame;
    let mut out = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<svg xmlns=\"{SVG_NAMESPACE}\" viewBox=\"{}\" width=\"{}\" height=\"{}\" data-mappd-format=\"{SVG_FORMAT}\" data-mappd-name=\"{}\" data-mappd-canvas=\"{} {}\">",
        rect_box(area.origin.x, area.origin.y, width, height),
        n(width),
        n(height),
        attribute(&escape_data(input.name)),
        frame_box(canvas),
        input.canvas.color
    );
    out.push_str(&defs(&shapes, images));
    if input.background == SvgBackground::Canvas && input.canvas.color != Paint::None {
        let _ = write!(
            out,
            "<rect data-mappd-role=\"background\" x=\"{}\" y=\"{}\" width=\"{}\" height=\"{}\" fill=\"{}\"/>",
            n(canvas.origin.x),
            n(canvas.origin.y),
            n(canvas.size.width),
            n(canvas.size.height),
            input.canvas.color
        );
    }
    let mut writer = Writer {
        measure,
        images: images
            .iter()
            .map(|image| (image.hash.as_str(), image))
            .collect(),
        counts: name_counts(&shapes),
        texts: 0,
    };
    for shape in &shapes {
        out.push_str(&writer.shape(shape));
    }
    out.push_str("</svg>\n");
    out
}

pub fn export_svg(
    input: &SvgInput<'_>,
    read_image: impl FnMut(&str) -> Option<Vec<u8>>,
    measure: &dyn TextMeasure,
) -> ExportedSvg {
    let shown: Vec<&Shape> = input
        .shapes
        .iter()
        .filter(|shape| is_exported(shape))
        .collect();
    let collected = collect_images(&shown, read_image);
    ExportedSvg {
        text: write_svg(input, &collected.images, measure),
        missing: collected.missing,
    }
}

pub fn id_problem_names(shapes: &[Shape]) -> Vec<IdProblemName> {
    let exported: Vec<&Shape> = shapes.iter().filter(|shape| is_exported(shape)).collect();
    let counts = name_counts(&exported);
    let mut out: IndexMap<&str, usize> = IndexMap::new();
    for shape in &exported {
        if can_bind(shape) != Some(true) {
            continue;
        }
        let name = name_of(shape);
        if takes_id(shape, counts.get(name).copied().unwrap_or(0)) {
            continue;
        }
        *out.entry(name).or_insert(0) += 1;
    }
    out.into_iter()
        .map(|(name, count)| IdProblemName {
            name: name.to_owned(),
            count,
        })
        .collect()
}
