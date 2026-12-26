use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Bounds {
    pub fn new(x0: f64, y0: f64, x1: f64, y1: f64) -> Self {
        Self { x0, y0, x1, y1 }
    }

    pub fn width(&self) -> f64 {
        self.x1 - self.x0
    }

    pub fn height(&self) -> f64 {
        self.y1 - self.y0
    }

    pub fn meets(&self, other: &Bounds) -> bool {
        self.x0 <= other.x1 && self.x1 >= other.x0 && self.y0 <= other.y1 && self.y1 >= other.y0
    }

    pub fn union(&self, other: &Bounds) -> Bounds {
        Bounds {
            x0: self.x0.min(other.x0),
            y0: self.y0.min(other.y0),
            x1: self.x1.max(other.x1),
            y1: self.y1.max(other.y1),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Color {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

impl Color {
    pub const fn rgb(rgb: u32) -> Self {
        Self {
            r: (rgb >> 16) as u8,
            g: (rgb >> 8) as u8,
            b: rgb as u8,
            a: 255,
        }
    }

    pub const fn rgba(r: u8, g: u8, b: u8, a: u8) -> Self {
        Self { r, g, b, a }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Stroke {
    pub color: Color,
    pub width: f64,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct ItemId(Arc<str>);

impl ItemId {
    pub fn new(id: &str) -> Self {
        Self(Arc::from(id))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct OrderKey(Arc<str>);

impl OrderKey {
    pub fn new(key: &str) -> Self {
        Self(Arc::from(key))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct AssetId(Arc<str>);

impl AssetId {
    pub fn new(id: &str) -> Self {
        Self(Arc::from(id))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Segment {
    Move([f64; 2]),
    Line([f64; 2]),
    Cubic([f64; 2], [f64; 2], [f64; 2]),
    Quad([f64; 2], [f64; 2]),
    Close,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ending {
    Open,
    Closed,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PathData {
    segments: Vec<Segment>,
    bounds: Bounds,
}

impl PathData {
    pub fn new(segments: Vec<Segment>) -> Self {
        let bounds = curve_bounds(&segments);
        Self { segments, bounds }
    }

    pub fn segments(&self) -> &[Segment] {
        &self.segments
    }

    pub fn bounds(&self) -> Bounds {
        self.bounds
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Shape {
    Rect {
        rect: Rect,
        rotation: f64,
        fill: Option<Color>,
        stroke: Option<Stroke>,
    },
    Circle {
        cx: f64,
        cy: f64,
        r: f64,
        fill: Option<Color>,
        stroke: Option<Stroke>,
    },
    Path {
        x: f64,
        y: f64,
        path: Arc<PathData>,
        ending: Ending,
        fill: Option<Color>,
        stroke: Option<Stroke>,
    },
    Text {
        rect: Rect,
        rotation: f64,
        text: Arc<str>,
        font_size: f64,
        fill: Color,
    },
    Image {
        rect: Rect,
        rotation: f64,
        asset: Option<AssetId>,
        crop: Rect,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Item {
    pub id: ItemId,
    pub order: OrderKey,
    pub shape: Shape,
}

const RASTER_PAD: f64 = 1.0;

pub(crate) fn text_overhang(font_size: f64) -> f64 {
    (font_size * 0.3).max(2.0)
}

pub(crate) fn cos_sin(degrees: f64) -> (f64, f64) {
    let a = ((degrees % 360.0) + 360.0) % 360.0;
    if a == 0.0 {
        (1.0, 0.0)
    } else if a == 90.0 {
        (0.0, 1.0)
    } else if a == 180.0 {
        (-1.0, 0.0)
    } else if a == 270.0 {
        (0.0, -1.0)
    } else {
        let r = degrees.to_radians();
        (r.cos(), r.sin())
    }
}

fn turned_box(x: f64, y: f64, width: f64, height: f64, degrees: f64) -> Bounds {
    if degrees == 0.0 {
        return Bounds::new(x, y, x + width, y + height);
    }
    let (c, s) = cos_sin(degrees);
    let hx = (c.abs() * width + s.abs() * height) / 2.0;
    let hy = (s.abs() * width + c.abs() * height) / 2.0;
    let cx = x + width / 2.0;
    let cy = y + height / 2.0;
    Bounds::new(cx - hx, cy - hy, cx + hx, cy + hy)
}

fn stroke_pad(stroke: &Option<Stroke>) -> f64 {
    stroke.map_or(0.0, |s| s.width / 2.0)
}

impl Item {
    pub fn paint_bounds(&self) -> Bounds {
        match &self.shape {
            Shape::Rect {
                rect,
                rotation,
                stroke,
                ..
            } => {
                let s = stroke_pad(stroke);
                turned_box(
                    rect.x - s,
                    rect.y - s,
                    rect.width + 2.0 * s,
                    rect.height + 2.0 * s,
                    *rotation,
                )
            }
            Shape::Circle {
                cx, cy, r, stroke, ..
            } => {
                let r = r + stroke_pad(stroke);
                Bounds::new(cx - r, cy - r, cx + r, cy + r)
            }
            Shape::Path {
                x, y, path, stroke, ..
            } => {
                let s = stroke_pad(stroke) + RASTER_PAD;
                let b = path.bounds();
                Bounds::new(x + b.x0 - s, y + b.y0 - s, x + b.x1 + s, y + b.y1 + s)
            }
            Shape::Text {
                rect,
                rotation,
                font_size,
                ..
            } => {
                let o = text_overhang(*font_size);
                turned_box(
                    rect.x - o,
                    rect.y - o,
                    rect.width + 2.0 * o,
                    rect.height + 2.0 * o,
                    *rotation,
                )
            }
            Shape::Image { rect, rotation, .. } => {
                turned_box(rect.x, rect.y, rect.width, rect.height, *rotation)
            }
        }
    }

    pub fn translated(&self, dx: f64, dy: f64) -> Item {
        let moved = |r: &Rect| Rect {
            x: r.x + dx,
            y: r.y + dy,
            ..*r
        };
        let shape = match &self.shape {
            Shape::Rect {
                rect,
                rotation,
                fill,
                stroke,
            } => Shape::Rect {
                rect: moved(rect),
                rotation: *rotation,
                fill: *fill,
                stroke: *stroke,
            },
            Shape::Circle {
                cx,
                cy,
                r,
                fill,
                stroke,
            } => Shape::Circle {
                cx: cx + dx,
                cy: cy + dy,
                r: *r,
                fill: *fill,
                stroke: *stroke,
            },
            Shape::Path {
                x,
                y,
                path,
                ending,
                fill,
                stroke,
            } => Shape::Path {
                x: x + dx,
                y: y + dy,
                path: path.clone(),
                ending: *ending,
                fill: *fill,
                stroke: *stroke,
            },
            Shape::Text {
                rect,
                rotation,
                text,
                font_size,
                fill,
            } => Shape::Text {
                rect: moved(rect),
                rotation: *rotation,
                text: text.clone(),
                font_size: *font_size,
                fill: *fill,
            },
            Shape::Image {
                rect,
                rotation,
                asset,
                crop,
            } => Shape::Image {
                rect: moved(rect),
                rotation: *rotation,
                asset: asset.clone(),
                crop: *crop,
            },
        };
        Item {
            id: self.id.clone(),
            order: self.order.clone(),
            shape,
        }
    }

    pub(crate) fn tiny_color(&self) -> Option<Color> {
        let (fill, stroke) = match &self.shape {
            Shape::Image { .. } => return None,
            Shape::Text { fill, .. } => return Some(*fill),
            Shape::Rect { fill, stroke, .. }
            | Shape::Circle { fill, stroke, .. }
            | Shape::Path { fill, stroke, .. } => (fill, stroke),
        };
        fill.or(stroke.filter(|s| s.width > 0.0).map(|s| s.color))
    }
}

struct BoxAcc {
    box_: Bounds,
    anchors: Bounds,
    spans: usize,
}

const EMPTY: Bounds = Bounds {
    x0: f64::INFINITY,
    y0: f64::INFINITY,
    x1: f64::NEG_INFINITY,
    y1: f64::NEG_INFINITY,
};

fn include(b: &mut Bounds, x: f64, y: f64) {
    b.x0 = b.x0.min(x);
    b.y0 = b.y0.min(y);
    b.x1 = b.x1.max(x);
    b.y1 = b.y1.max(y);
}

fn include_axis(b: &mut Bounds, axis: usize, v: f64) {
    if axis == 0 {
        b.x0 = b.x0.min(v);
        b.x1 = b.x1.max(v);
    } else {
        b.y0 = b.y0.min(v);
        b.y1 = b.y1.max(v);
    }
}

fn cubic_extrema(p0: f64, p1: f64, p2: f64, p3: f64) -> impl Iterator<Item = f64> {
    let a = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
    let b = 2.0 * (p0 - 2.0 * p1 + p2);
    let c = p1 - p0;
    let roots: [Option<f64>; 2] = if a.abs() < 1e-12 {
        [(b.abs() >= 1e-12).then(|| -c / b), None]
    } else {
        let d = b * b - 4.0 * a * c;
        if d < 0.0 {
            [None, None]
        } else {
            let q = d.sqrt();
            [Some((-b + q) / (2.0 * a)), Some((-b - q) / (2.0 * a))]
        }
    };
    roots
        .into_iter()
        .flatten()
        .filter(|t| *t > 0.0 && *t < 1.0)
        .map(move |t| {
            let u = 1.0 - t;
            u * u * u * p0 + 3.0 * u * u * t * p1 + 3.0 * u * t * t * p2 + t * t * t * p3
        })
}

fn quad_extremum(p0: f64, p1: f64, p2: f64) -> Option<f64> {
    let d = p0 - 2.0 * p1 + p2;
    if d.abs() < 1e-12 {
        return None;
    }
    let t = (p0 - p1) / d;
    (t > 0.0 && t < 1.0).then(|| {
        let u = 1.0 - t;
        u * u * p0 + 2.0 * u * t * p1 + t * t * p2
    })
}

fn curve_bounds(segments: &[Segment]) -> Bounds {
    let mut acc = BoxAcc {
        box_: EMPTY,
        anchors: EMPTY,
        spans: 0,
    };
    let mut current: Option<([f64; 2], [f64; 2])> = None;
    for segment in segments {
        let start = |acc: &mut BoxAcc, p: [f64; 2]| {
            include(&mut acc.anchors, p[0], p[1]);
            (p, p)
        };
        match *segment {
            Segment::Move(p) => current = Some(start(&mut acc, p)),
            Segment::Line(p) => match current {
                None => current = Some(start(&mut acc, p)),
                Some((at, home)) => {
                    acc.spans += 1;
                    include(&mut acc.box_, at[0], at[1]);
                    include(&mut acc.box_, p[0], p[1]);
                    include(&mut acc.anchors, p[0], p[1]);
                    current = Some((p, home));
                }
            },
            Segment::Cubic(c1, c2, p) => {
                let (at, home) = current.unwrap_or_else(|| start(&mut acc, c1));
                acc.spans += 1;
                include(&mut acc.box_, at[0], at[1]);
                include(&mut acc.box_, p[0], p[1]);
                for axis in 0..2 {
                    let (p0, p1, p2, p3) = (at[axis], c1[axis], c2[axis], p[axis]);
                    let (lo, hi) = (p0.min(p3), p0.max(p3));
                    if (lo..=hi).contains(&p1) && (lo..=hi).contains(&p2) {
                        continue;
                    }
                    for v in cubic_extrema(p0, p1, p2, p3) {
                        include_axis(&mut acc.box_, axis, v);
                    }
                }
                include(&mut acc.anchors, p[0], p[1]);
                current = Some((p, home));
            }
            Segment::Quad(c1, p) => {
                let (at, home) = current.unwrap_or_else(|| start(&mut acc, c1));
                acc.spans += 1;
                include(&mut acc.box_, at[0], at[1]);
                include(&mut acc.box_, p[0], p[1]);
                for axis in 0..2 {
                    if let Some(v) = quad_extremum(at[axis], c1[axis], p[axis]) {
                        include_axis(&mut acc.box_, axis, v);
                    }
                }
                include(&mut acc.anchors, p[0], p[1]);
                current = Some((p, home));
            }
            Segment::Close => {
                if let Some((_, home)) = current {
                    current = Some((home, home));
                }
            }
        }
    }
    let out = if acc.spans == 0 {
        acc.anchors
    } else {
        acc.box_
    };
    if out.x0 == f64::INFINITY {
        Bounds::new(0.0, 0.0, 0.0, 0.0)
    } else {
        out
    }
}
