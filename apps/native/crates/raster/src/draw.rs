use std::collections::HashSet;
use std::sync::Arc;

use tiny_skia::{
    FillRule, FilterQuality, LineCap, LineJoin, Mask, Paint, PathBuilder, Pattern, Pixmap,
    PixmapMut, PixmapPaint, SpreadMode, Transform,
};

use crate::assets::Assets;
use crate::item::{Bounds, Color, Ending, Item, ItemId, OrderKey, Rect, Segment, Shape, cos_sin};
use crate::scene::Index;
use crate::text::Typesetter;

const TINY_PX: f64 = 2.0;
const TINY_TEXT_PX: f64 = 3.0;
const TINY_TEXT_ALPHA: f32 = 0.18;
const MITER_LIMIT: f32 = 10.0;
const MISSING_FILL: Color = Color::rgb(0xd8dbe2);
const MISSING_LINE: Color = Color::rgb(0x9aa0ac);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Split {
    pub order: OrderKey,
    pub id: ItemId,
}

impl Split {
    fn below(&self, item: &Item) -> bool {
        item.id != self.id && !self.above(item)
    }

    fn above(&self, item: &Item) -> bool {
        item.order
            .cmp(&self.order)
            .then_with(|| item.id.cmp(&self.id))
            == std::cmp::Ordering::Greater
    }
}

#[derive(Clone, Debug)]
pub enum Filter {
    All,
    Nothing,
    Only(Arc<HashSet<ItemId>>),
    Except(Arc<HashSet<ItemId>>),
    Above(Split),
    Below(Split),
}

impl Filter {
    fn admits(&self, item: &Item) -> bool {
        match self {
            Filter::All => true,
            Filter::Nothing => false,
            Filter::Only(ids) => ids.contains(&item.id),
            Filter::Except(ids) => !ids.contains(&item.id),
            Filter::Above(split) => item.id != split.id && split.above(item),
            Filter::Below(split) => split.below(item),
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct View {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}

#[derive(Clone, Copy)]
struct Affine {
    a: f64,
    b: f64,
    c: f64,
    d: f64,
    e: f64,
    f: f64,
}

impl Affine {
    fn then(self, inner: Affine) -> Affine {
        Affine {
            a: self.a * inner.a + self.c * inner.b,
            b: self.b * inner.a + self.d * inner.b,
            c: self.a * inner.c + self.c * inner.d,
            d: self.b * inner.c + self.d * inner.d,
            e: self.a * inner.e + self.c * inner.f + self.e,
            f: self.b * inner.e + self.d * inner.f + self.f,
        }
    }

    fn map(self, x: f64, y: f64) -> (f64, f64) {
        (
            self.a * x + self.c * y + self.e,
            self.b * x + self.d * y + self.f,
        )
    }

    fn skia(self) -> Transform {
        Transform::from_row(
            self.a as f32,
            self.b as f32,
            self.c as f32,
            self.d as f32,
            self.e as f32,
            self.f as f32,
        )
    }
}

struct Pen<'a, 'p> {
    pixmap: PixmapMut<'p>,
    view: View,
    assets: &'a Assets,
    text: &'a mut Typesetter,
}

fn paint(color: Color, alpha: f32) -> Paint<'static> {
    let mut paint = Paint::default();
    paint.set_color(tiny_skia::Color::from_rgba8(
        color.r,
        color.g,
        color.b,
        (f32::from(color.a) * alpha).round() as u8,
    ));
    paint.anti_alias = true;
    paint
}

fn stroke_style(width: f64, ending: LineCap, join: LineJoin) -> tiny_skia::Stroke {
    tiny_skia::Stroke {
        width: width as f32,
        miter_limit: MITER_LIMIT,
        line_cap: ending,
        line_join: join,
        dash: None,
    }
}

fn sharp(width: f64) -> tiny_skia::Stroke {
    stroke_style(width, LineCap::Butt, LineJoin::Miter)
}

fn round(width: f64) -> tiny_skia::Stroke {
    stroke_style(width, LineCap::Round, LineJoin::Round)
}

fn box_rect(width: f64, height: f64) -> Option<tiny_skia::Rect> {
    tiny_skia::Rect::from_ltrb(
        width.min(0.0) as f32,
        height.min(0.0) as f32,
        width.max(0.0) as f32,
        height.max(0.0) as f32,
    )
}

fn box_path(x: f64, y: f64, width: f64, height: f64) -> Option<tiny_skia::Path> {
    let mut builder = PathBuilder::new();
    builder.move_to(x as f32, y as f32);
    builder.line_to((x + width) as f32, y as f32);
    builder.line_to((x + width) as f32, (y + height) as f32);
    builder.line_to(x as f32, (y + height) as f32);
    builder.close();
    builder.finish()
}

fn trace(segments: &[Segment], ending: Ending) -> Option<tiny_skia::Path> {
    let mut builder = PathBuilder::new();
    let mut open = false;
    let p = |v: f64| v as f32;
    for segment in segments {
        match *segment {
            Segment::Move(a) => {
                builder.move_to(p(a[0]), p(a[1]));
                open = true;
            }
            Segment::Line(a) if !open => {
                builder.move_to(p(a[0]), p(a[1]));
                open = true;
            }
            Segment::Line(a) => builder.line_to(p(a[0]), p(a[1])),
            Segment::Cubic(a, b, c) => {
                if !open {
                    builder.move_to(p(a[0]), p(a[1]));
                    open = true;
                }
                builder.cubic_to(p(a[0]), p(a[1]), p(b[0]), p(b[1]), p(c[0]), p(c[1]));
            }
            Segment::Quad(a, b) => {
                if !open {
                    builder.move_to(p(a[0]), p(a[1]));
                    open = true;
                }
                builder.quad_to(p(a[0]), p(a[1]), p(b[0]), p(b[1]));
            }
            Segment::Close => {
                if open {
                    builder.close();
                }
            }
        }
    }
    if ending == Ending::Closed && open {
        builder.close();
    }
    builder.finish()
}

impl Pen<'_, '_> {
    fn at(&self, x: f64, y: f64) -> Affine {
        let s = self.view.scale;
        Affine {
            a: s,
            b: 0.0,
            c: 0.0,
            d: s,
            e: (x - self.view.x) * s,
            f: (y - self.view.y) * s,
        }
    }

    fn turned(&self, rect: &Rect, degrees: f64) -> Affine {
        let base = self.at(rect.x, rect.y);
        if degrees == 0.0 {
            return base;
        }
        let (c, s) = cos_sin(degrees);
        let (cx, cy) = (rect.width / 2.0, rect.height / 2.0);
        base.then(Affine {
            a: c,
            b: s,
            c: -s,
            d: c,
            e: cx - c * cx + s * cy,
            f: cy - s * cx - c * cy,
        })
    }

    fn fill_box(&mut self, at: Affine, area: Rect, color: Color, alpha: f32) {
        let Rect {
            x,
            y,
            width,
            height,
        } = area;
        let Some(rect) = box_rect(width, height) else {
            return;
        };
        let at = at.then(Affine {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            e: x,
            f: y,
        });
        self.pixmap
            .fill_rect(rect, &paint(color, alpha), at.skia(), None);
    }

    fn draw(&mut self, item: &Item) {
        match &item.shape {
            Shape::Rect {
                rect,
                rotation,
                fill,
                stroke,
            } => {
                let at = self.turned(rect, *rotation);
                if let Some(fill) = fill {
                    self.fill_box(
                        at,
                        Rect {
                            x: 0.0,
                            y: 0.0,
                            ..*rect
                        },
                        *fill,
                        1.0,
                    );
                }
                if let Some(stroke) = stroke.filter(|s| s.width > 0.0)
                    && let Some(path) = box_path(0.0, 0.0, rect.width, rect.height)
                {
                    self.pixmap.stroke_path(
                        &path,
                        &paint(stroke.color, 1.0),
                        &sharp(stroke.width),
                        at.skia(),
                        None,
                    );
                }
            }
            Shape::Circle {
                cx,
                cy,
                r,
                fill,
                stroke,
            } => {
                let Some(path) = PathBuilder::from_circle(0.0, 0.0, *r as f32) else {
                    return;
                };
                let at = self.at(*cx, *cy).skia();
                if let Some(fill) = fill {
                    self.pixmap
                        .fill_path(&path, &paint(*fill, 1.0), FillRule::Winding, at, None);
                }
                if let Some(stroke) = stroke.filter(|s| s.width > 0.0) {
                    self.pixmap.stroke_path(
                        &path,
                        &paint(stroke.color, 1.0),
                        &sharp(stroke.width),
                        at,
                        None,
                    );
                }
            }
            Shape::Path {
                x,
                y,
                path,
                ending,
                fill,
                stroke,
            } => {
                let Some(traced) = trace(path.segments(), *ending) else {
                    return;
                };
                let at = self.at(*x, *y).skia();
                if let Some(fill) = fill {
                    self.pixmap
                        .fill_path(&traced, &paint(*fill, 1.0), FillRule::EvenOdd, at, None);
                }
                if let Some(stroke) = stroke.filter(|s| s.width > 0.0) {
                    self.pixmap.stroke_path(
                        &traced,
                        &paint(stroke.color, 1.0),
                        &round(stroke.width),
                        at,
                        None,
                    );
                }
            }
            Shape::Text {
                rect,
                rotation,
                text,
                font_size,
                fill,
            } => {
                if text.is_empty() {
                    return;
                }
                let at = self.turned(rect, *rotation);
                if font_size * self.view.scale < TINY_TEXT_PX {
                    let height = rect.height.min(font_size * 0.55);
                    self.fill_box(
                        at,
                        Rect {
                            x: 0.0,
                            y: font_size * 0.3,
                            width: rect.width,
                            height,
                        },
                        *fill,
                        TINY_TEXT_ALPHA,
                    );
                    return;
                }
                self.draw_text(at, rect, text, *font_size, *fill);
            }
            Shape::Image {
                rect,
                rotation,
                asset,
                crop,
            } => {
                let at = self.turned(rect, *rotation);
                match asset.as_ref().and_then(|id| self.assets.get(id)) {
                    Some(image) => {
                        let quality = if *rotation == 0.0 {
                            FilterQuality::Bilinear
                        } else {
                            FilterQuality::Bicubic
                        };
                        let (iw, ih) = (f64::from(image.width()), f64::from(image.height()));
                        let sx = crop.x * iw;
                        let sy = crop.y * ih;
                        let sw = (crop.width * iw).max(1.0);
                        let sh = (crop.height * ih).max(1.0);
                        let kx = rect.width / sw;
                        let ky = rect.height / sh;
                        let mut fill = Paint {
                            shader: Pattern::new(
                                image.pixmap().as_ref(),
                                SpreadMode::Pad,
                                quality,
                                1.0,
                                Transform::from_row(
                                    kx as f32,
                                    0.0,
                                    0.0,
                                    ky as f32,
                                    (-sx * kx) as f32,
                                    (-sy * ky) as f32,
                                ),
                            ),
                            ..Paint::default()
                        };
                        fill.anti_alias = true;
                        if let Some(r) = box_rect(rect.width, rect.height) {
                            self.pixmap.fill_rect(r, &fill, at.skia(), None);
                        }
                    }
                    None => {
                        self.fill_box(
                            at,
                            Rect {
                                x: 0.0,
                                y: 0.0,
                                ..*rect
                            },
                            MISSING_FILL,
                            1.0,
                        );
                        let mut builder = PathBuilder::new();
                        builder.move_to(0.0, 0.0);
                        builder.line_to(rect.width as f32, rect.height as f32);
                        builder.move_to(rect.width as f32, 0.0);
                        builder.line_to(0.0, rect.height as f32);
                        if let Some(cross) = builder.finish() {
                            self.pixmap.stroke_path(
                                &cross,
                                &paint(MISSING_LINE, 1.0),
                                &sharp(1.0 / self.view.scale),
                                at.skia(),
                                None,
                            );
                        }
                    }
                }
            }
        }
    }

    fn draw_text(&mut self, at: Affine, rect: &Rect, text: &Arc<str>, font_size: f64, fill: Color) {
        let Some(clip_path) = box_path(0.0, 0.0, rect.width, rect.height) else {
            return;
        };
        let corners = [
            (0.0, 0.0),
            (rect.width, 0.0),
            (0.0, rect.height),
            (rect.width, rect.height),
        ]
        .map(|(x, y)| at.map(x, y));
        let x0 = corners
            .iter()
            .map(|c| c.0)
            .fold(f64::INFINITY, f64::min)
            .floor()
            .max(0.0);
        let y0 = corners
            .iter()
            .map(|c| c.1)
            .fold(f64::INFINITY, f64::min)
            .floor()
            .max(0.0);
        let x1 = corners
            .iter()
            .map(|c| c.0)
            .fold(f64::NEG_INFINITY, f64::max)
            .ceil()
            .min(f64::from(self.pixmap.width()));
        let y1 = corners
            .iter()
            .map(|c| c.1)
            .fold(f64::NEG_INFINITY, f64::max)
            .ceil()
            .min(f64::from(self.pixmap.height()));
        if x1 <= x0 || y1 <= y0 {
            return;
        }
        let (w, h) = ((x1 - x0) as u32, (y1 - y0) as u32);
        let (Some(mut clip), Some(mut patch)) = (Mask::new(w, h), Pixmap::new(w, h)) else {
            return;
        };
        let shift = Affine {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            e: -x0,
            f: -y0,
        };
        let at = shift.then(at);
        clip.fill_path(&clip_path, FillRule::Winding, true, at.skia());
        let lines = self.text.wrap(text, rect.width, font_size);
        let step = font_size * 1.25;
        let color = paint(fill, 1.0);
        for (i, line) in lines.iter().enumerate() {
            let y = i as f64 * step;
            if y > rect.height {
                break;
            }
            let shaped = self.text.line(line, font_size);
            let Some(path) = shaped.path.as_ref() else {
                continue;
            };
            let place = at.then(Affine {
                a: 1.0,
                b: 0.0,
                c: 0.0,
                d: 1.0,
                e: 0.0,
                f: y,
            });
            patch.fill_path(path, &color, FillRule::Winding, place.skia(), Some(&clip));
        }
        self.pixmap.draw_pixmap(
            x0 as i32,
            y0 as i32,
            patch.as_ref(),
            &PixmapPaint::default(),
            Transform::identity(),
            None,
        );
    }
}

pub(crate) struct Frame<'a> {
    pub index: &'a Index,
    pub assets: &'a Assets,
    pub filter: &'a Filter,
}

pub(crate) fn draw_area(
    pixmap: PixmapMut<'_>,
    frame: &Frame<'_>,
    view: View,
    area: Bounds,
    text: &mut Typesetter,
) {
    let tiny = TINY_PX / view.scale;
    let mut pen = Pen {
        pixmap,
        view,
        assets: frame.assets,
        text,
    };
    for i in frame.index.query(&area) {
        let item = frame.index.item(i);
        if !frame.filter.admits(item) {
            continue;
        }
        let b = frame.index.paint_bounds(i);
        let is_image = matches!(item.shape, Shape::Image { .. });
        if b.width() < tiny && b.height() < tiny && !is_image {
            if let Some(color) = item.tiny_color() {
                let at = pen.at(b.x0, b.y0);
                pen.fill_box(
                    at,
                    Rect {
                        x: 0.0,
                        y: 0.0,
                        width: b.width(),
                        height: b.height(),
                    },
                    color,
                    1.0,
                );
            }
            continue;
        }
        pen.draw(item);
    }
}
