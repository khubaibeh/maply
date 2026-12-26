#![allow(dead_code)]

use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;

use mappd_raster::{
    AssetId, Assets, Bitmap, Color, Ending, Image, Item, ItemId, OrderKey, PathData, Rect, Segment,
    Shape, Stroke,
};
use serde::Deserialize;

pub fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

pub fn web_dir() -> PathBuf {
    crate_dir().join("../../../web")
}

pub fn item(i: usize, shape: Shape) -> Item {
    Item {
        id: ItemId::new(&format!("e{i:06}")),
        order: OrderKey::new(&format!("k{i:06}")),
        shape,
    }
}

pub fn parse_color(value: &str) -> Option<Color> {
    let hex = value.strip_prefix('#')?;
    let n = u32::from_str_radix(hex, 16).ok()?;
    match hex.len() {
        6 => Some(Color::rgb(n)),
        8 => Some(Color::rgba(
            (n >> 24) as u8,
            (n >> 16) as u8,
            (n >> 8) as u8,
            n as u8,
        )),
        _ => None,
    }
}

fn stroke_of(color: &str, width: f64) -> Option<Stroke> {
    parse_color(color).map(|color| Stroke { color, width })
}

#[derive(Deserialize)]
pub struct Fixture {
    pub tiles: Vec<(i32, i32, i32)>,
    #[serde(default)]
    pub images: HashMap<String, Size>,
    #[serde(default)]
    pub grid: Option<Grid>,
    #[serde(default)]
    pub elements: Vec<Spec>,
    #[serde(default)]
    pub demo: Option<String>,
}

#[derive(Deserialize)]
pub struct Size {
    pub width: u32,
    pub height: u32,
}

#[derive(Deserialize)]
pub struct Grid {
    pub cols: usize,
    pub rows: usize,
    pub step: f64,
}

#[derive(Deserialize)]
pub struct CropSpec {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Spec {
    #[serde(rename_all = "camelCase")]
    Rect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        rotation: f64,
        fill: String,
        stroke: String,
        stroke_width: f64,
    },
    #[serde(rename_all = "camelCase")]
    Circle {
        cx: f64,
        cy: f64,
        r: f64,
        fill: String,
        stroke: String,
        stroke_width: f64,
    },
    #[serde(rename_all = "camelCase")]
    Path {
        x: f64,
        y: f64,
        closed: bool,
        fill: String,
        stroke: String,
        stroke_width: f64,
        segments: Vec<Vec<serde_json::Value>>,
    },
    #[serde(rename_all = "camelCase")]
    Text {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        rotation: f64,
        text: String,
        font_size: f64,
        fill: String,
    },
    #[serde(rename_all = "camelCase")]
    Image {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        #[serde(default)]
        rotation: f64,
        asset_id: Option<String>,
        crop: CropSpec,
    },
}

fn segment(raw: &[serde_json::Value]) -> Segment {
    let tag = raw[0].as_str().expect("segment tag");
    let v: Vec<f64> = raw[1..]
        .iter()
        .map(|n| n.as_f64().expect("segment number"))
        .collect();
    match tag {
        "M" => Segment::Move([v[0], v[1]]),
        "L" => Segment::Line([v[0], v[1]]),
        "C" => Segment::Cubic([v[0], v[1]], [v[2], v[3]], [v[4], v[5]]),
        "Q" => Segment::Quad([v[0], v[1]], [v[2], v[3]]),
        _ => Segment::Close,
    }
}

impl Spec {
    pub fn shape(&self) -> Shape {
        match self {
            Spec::Rect {
                x,
                y,
                width,
                height,
                rotation,
                fill,
                stroke,
                stroke_width,
            } => Shape::Rect {
                rect: Rect {
                    x: *x,
                    y: *y,
                    width: *width,
                    height: *height,
                },
                rotation: *rotation,
                fill: parse_color(fill),
                stroke: stroke_of(stroke, *stroke_width),
            },
            Spec::Circle {
                cx,
                cy,
                r,
                fill,
                stroke,
                stroke_width,
            } => Shape::Circle {
                cx: *cx,
                cy: *cy,
                r: *r,
                fill: parse_color(fill),
                stroke: stroke_of(stroke, *stroke_width),
            },
            Spec::Path {
                x,
                y,
                closed,
                fill,
                stroke,
                stroke_width,
                segments,
            } => Shape::Path {
                x: *x,
                y: *y,
                path: Arc::new(PathData::new(segments.iter().map(|s| segment(s)).collect())),
                ending: if *closed {
                    Ending::Closed
                } else {
                    Ending::Open
                },
                fill: parse_color(fill),
                stroke: stroke_of(stroke, *stroke_width),
            },
            Spec::Text {
                x,
                y,
                width,
                height,
                rotation,
                text,
                font_size,
                fill,
            } => Shape::Text {
                rect: Rect {
                    x: *x,
                    y: *y,
                    width: *width,
                    height: *height,
                },
                rotation: *rotation,
                text: Arc::from(text.as_str()),
                font_size: *font_size,
                fill: parse_color(fill).expect("text fill"),
            },
            Spec::Image {
                x,
                y,
                width,
                height,
                rotation,
                asset_id,
                crop,
            } => Shape::Image {
                rect: Rect {
                    x: *x,
                    y: *y,
                    width: *width,
                    height: *height,
                },
                rotation: *rotation,
                asset: asset_id.as_deref().map(AssetId::new),
                crop: Rect {
                    x: crop.x,
                    y: crop.y,
                    width: crop.width,
                    height: crop.height,
                },
            },
        }
    }
}

fn grid_shapes(grid: &Grid) -> Vec<Shape> {
    let mut out = Vec::new();
    for r in 0..grid.rows {
        for c in 0..grid.cols {
            let i = r * grid.cols + c;
            let (x, y) = (c as f64 * grid.step, r as f64 * grid.step);
            let color = Color::rgb(
                (((i * 97) % 256) << 16 | ((i * 57) % 256) << 8 | ((i * 31) % 256)) as u32,
            );
            out.push(match i % 3 {
                0 => Shape::Rect {
                    rect: Rect {
                        x,
                        y,
                        width: 40.0,
                        height: 30.0,
                    },
                    rotation: 0.0,
                    fill: Some(color),
                    stroke: None,
                },
                1 => Shape::Circle {
                    cx: x + 20.0,
                    cy: y + 20.0,
                    r: 20.0,
                    fill: None,
                    stroke: Some(Stroke { color, width: 4.0 }),
                },
                _ => Shape::Path {
                    x,
                    y,
                    path: Arc::new(PathData::new(vec![
                        Segment::Move([0.0, 0.0]),
                        Segment::Line([30.0, 20.0]),
                    ])),
                    ending: Ending::Open,
                    fill: None,
                    stroke: Some(Stroke { color, width: 6.0 }),
                },
            });
        }
    }
    out
}

pub fn pattern_image(size: &Size) -> Image {
    let mut rgba = Vec::new();
    for y in 0..size.height {
        for x in 0..size.width {
            rgba.extend_from_slice(&[
                (x * 32) as u8,
                (y * 40) as u8,
                (128 + ((x + y) % 2) * 100) as u8,
                255,
            ]);
        }
    }
    Image::from_rgba(size.width, size.height, &rgba).expect("pattern image")
}

pub struct Loaded {
    pub tiles: Vec<(i32, i32, i32)>,
    pub items: Vec<Item>,
    pub assets: Assets,
}

pub fn load_fixture(name: &str) -> Loaded {
    let path = crate_dir()
        .join("tests/fixtures")
        .join(format!("{name}.json"));
    let fixture: Fixture =
        serde_json::from_str(&std::fs::read_to_string(path).expect("read fixture"))
            .expect("parse fixture");
    let shapes: Vec<Shape> = match fixture.demo.as_deref() {
        Some("starry-night") => starry_night().shapes,
        _ => fixture
            .grid
            .as_ref()
            .map(grid_shapes)
            .unwrap_or_default()
            .into_iter()
            .chain(fixture.elements.iter().map(Spec::shape))
            .collect(),
    };
    let mut assets = Assets::new();
    for (id, size) in &fixture.images {
        assets.put(AssetId::new(id), pattern_image(size));
    }
    Loaded {
        tiles: fixture.tiles,
        items: shapes
            .into_iter()
            .enumerate()
            .map(|(i, s)| item(i, s))
            .collect(),
        assets,
    }
}

pub struct Demo {
    pub width: f64,
    pub height: f64,
    pub shapes: Vec<Shape>,
}

fn smooth_curve(at: &[[f64; 2]]) -> PathData {
    let n = at.len();
    let tangent = |i: usize| {
        let prev = at[i.saturating_sub(1)];
        let next = at[(i + 1).min(n - 1)];
        [(next[0] - prev[0]) / 6.0, (next[1] - prev[1]) / 6.0]
    };
    let t: Vec<[f64; 2]> = (0..n).map(tangent).collect();
    let mut segments = vec![Segment::Move(at[0])];
    for i in 0..n - 1 {
        let (a, j) = (at[i], i + 1);
        let b = at[j];
        if j == n - 1 && n > 2 {
            segments.push(Segment::Quad(
                [a[0] + t[i][0] * 1.5, a[1] + t[i][1] * 1.5],
                b,
            ));
        } else {
            segments.push(Segment::Cubic(
                [a[0] + t[i][0], a[1] + t[i][1]],
                [b[0] - t[j][0], b[1] - t[j][1]],
                b,
            ));
        }
    }
    PathData::new(segments)
}

pub fn starry_night() -> Demo {
    let packed = std::fs::read(web_dir().join("src/demos/starry-night.bin"))
        .expect("read starry night demo");
    let mut data = Vec::new();
    flate2::read::GzDecoder::new(packed.as_slice())
        .read_to_end(&mut data)
        .expect("gunzip starry night demo");
    let u8_at = |o: usize| data[o];
    let i8_at = |o: usize| data[o] as i8;
    let u16_at = |o: usize| u16::from_le_bytes([data[o], data[o + 1]]);
    let u32_at = |o: usize| u32::from_le_bytes([data[o], data[o + 1], data[o + 2], data[o + 3]]);
    assert_eq!(&data[0..4], b"MPDS");
    let cell = usize::from(u8_at(5));
    let width = usize::from(u16_at(9));
    let height = usize::from(u16_at(11));
    let marks = u32_at(13) as usize;
    let cols = width.div_ceil(cell);
    let rects = cols * height.div_ceil(cell);
    let heads = 17 + rects * 3;
    let steps: usize = (0..marks)
        .map(|i| usize::from(u8_at(heads + i) & 7) - 1)
        .sum();
    let radii = heads + marks;
    let colors = radii + marks;
    let xs = colors + marks * 3;
    let ys = xs + marks * 2;
    let dxs = ys + marks * 2;
    let dys = dxs + steps;
    let rgb = |r: u8, g: u8, b: u8| Color::rgba(r, g, b, 255);
    let mut shapes = Vec::with_capacity(rects + marks);
    for i in 0..rects {
        let (x, y) = ((i % cols) * cell, (i / cols) * cell);
        let w = cell.min(width - x) as f64 + if x + cell < width { 0.6 } else { 0.0 };
        let h = cell.min(height - y) as f64 + if y + cell < height { 0.6 } else { 0.0 };
        shapes.push(Shape::Rect {
            rect: Rect {
                x: x as f64,
                y: y as f64,
                width: w,
                height: h,
            },
            rotation: 0.0,
            fill: Some(rgb(
                u8_at(17 + i),
                u8_at(17 + rects + i),
                u8_at(17 + rects * 2 + i),
            )),
            stroke: None,
        });
    }
    let mut step = 0;
    for i in 0..marks {
        let knots = usize::from(u8_at(heads + i) & 7);
        let r = f64::from(u8_at(radii + i)) / 8.0;
        let color = rgb(
            u8_at(colors + i),
            u8_at(colors + marks + i),
            u8_at(colors + marks * 2 + i),
        );
        let x = f64::from(u16_at(xs + i * 2)) / 2.0;
        let y = f64::from(u16_at(ys + i * 2)) / 2.0;
        if knots == 1 {
            shapes.push(Shape::Circle {
                cx: x,
                cy: y,
                r,
                fill: Some(color),
                stroke: None,
            });
            continue;
        }
        let mut points = vec![[0.0, 0.0]];
        let (mut px, mut py) = (0.0, 0.0);
        for _ in 1..knots {
            px += f64::from(i8_at(dxs + step)) / 2.0;
            py += f64::from(i8_at(dys + step)) / 2.0;
            step += 1;
            points.push([px, py]);
        }
        shapes.push(Shape::Path {
            x,
            y,
            path: Arc::new(smooth_curve(&points)),
            ending: Ending::Open,
            fill: None,
            stroke: Some(Stroke {
                color,
                width: r * 2.0,
            }),
        });
    }
    Demo {
        width: width as f64,
        height: height as f64,
        shapes,
    }
}

pub struct Diff {
    pub max: u8,
    pub mean: f64,
    pub over: f64,
}

pub fn premultiplied(bitmap: &Bitmap) -> Vec<u8> {
    premultiply(bitmap.rgba())
}

pub fn premultiply(rgba: &[u8]) -> Vec<u8> {
    rgba.as_chunks::<4>()
        .0
        .iter()
        .flat_map(|p| {
            let a = u16::from(p[3]);
            let m = |c: u8| ((u16::from(c) * a + 127) / 255) as u8;
            [m(p[0]), m(p[1]), m(p[2]), p[3]]
        })
        .collect()
}

pub fn diff(actual: &[u8], expected: &[u8], threshold: u8) -> Diff {
    assert_eq!(actual.len(), expected.len());
    let mut max = 0u8;
    let mut sum = 0u64;
    let mut over = 0usize;
    for (a, e) in actual
        .as_chunks::<4>()
        .0
        .iter()
        .zip(expected.as_chunks::<4>().0)
    {
        let d = a
            .iter()
            .zip(e)
            .map(|(x, y)| x.abs_diff(*y))
            .max()
            .unwrap_or(0);
        max = max.max(d);
        sum += u64::from(d);
        if d > threshold {
            over += 1;
        }
    }
    let n = (actual.len() / 4) as f64;
    Diff {
        max,
        mean: sum as f64 / n,
        over: over as f64 / n,
    }
}
