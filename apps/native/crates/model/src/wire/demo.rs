use std::fmt;
use std::io::Read;

use flate2::read::GzDecoder;
use kurbo::Point;

use crate::doc::Paint;

pub const MAGIC: [u8; 4] = *b"MPDS";
pub const VERSION: u8 = 1;
pub const HEAD_BYTES: usize = 17;
pub const SEAM: f64 = 0.6;

#[derive(Debug, PartialEq, Eq)]
pub enum DemoError {
    NotGzip(String),
    Broken(String),
}

impl fmt::Display for DemoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DemoError::NotGzip(d) => write!(f, "not gzip: {d}"),
            DemoError::Broken(d) => write!(f, "demo is broken: {d}"),
        }
    }
}

impl std::error::Error for DemoError {}

fn broken(detail: impl Into<String>) -> DemoError {
    DemoError::Broken(detail.into())
}

#[derive(Clone, Debug, PartialEq)]
pub struct Demo {
    data: Vec<u8>,
    pub cell: u8,
    pub width: u16,
    pub height: u16,
    pub background: Paint,
    pub cols: usize,
    pub rects: usize,
    pub marks: usize,
    heads: usize,
    radii: usize,
    colors: usize,
    xs: usize,
    ys: usize,
    dxs: usize,
    dys: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub layer: u8,
    pub radius: f64,
    pub fill: Paint,
    pub start: Point,
    pub knots: Vec<Point>,
}

fn rgb(r: u8, g: u8, b: u8) -> Paint {
    Paint::rgb(u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b))
}

impl Demo {
    pub fn parse(packed: &[u8]) -> Result<Demo, DemoError> {
        let mut data = Vec::new();
        GzDecoder::new(packed)
            .read_to_end(&mut data)
            .map_err(|e| DemoError::NotGzip(e.to_string()))?;
        Demo::from_raw(data)
    }

    pub fn from_raw(data: Vec<u8>) -> Result<Demo, DemoError> {
        if data.len() < HEAD_BYTES {
            return Err(broken("too short"));
        }
        if data[..4] != MAGIC {
            return Err(broken("not a demo file"));
        }
        if data[4] != VERSION {
            return Err(broken(format!("version {}", data[4])));
        }
        let u16_at = |at: usize| u16::from_le_bytes([data[at], data[at + 1]]);
        let cell = data[5];
        let width = u16_at(9);
        let height = u16_at(11);
        let marks = u32::from_le_bytes([data[13], data[14], data[15], data[16]]) as usize;
        if cell == 0 || width == 0 || height == 0 {
            return Err(broken("empty canvas"));
        }
        let cols = usize::from(width).div_ceil(usize::from(cell));
        let rects = cols * usize::from(height).div_ceil(usize::from(cell));
        let heads = HEAD_BYTES + rects * 3;
        if heads + marks > data.len() {
            return Err(broken("too short"));
        }
        let mut steps = 0;
        for (i, &head) in data[heads..heads + marks].iter().enumerate() {
            let knots = usize::from(head & 7);
            if knots == 0 || head >> 3 == 0 {
                return Err(broken(format!("mark {} is not valid", i + 1)));
            }
            steps += knots - 1;
        }
        let radii = heads + marks;
        let colors = radii + marks;
        let xs = colors + marks * 3;
        let ys = xs + marks * 2;
        let dxs = ys + marks * 2;
        let dys = dxs + steps;
        if dys + steps != data.len() {
            return Err(broken(format!(
                "{} bytes, layout needs {}",
                data.len(),
                dys + steps
            )));
        }
        let background = rgb(data[6], data[7], data[8]);
        Ok(Demo {
            data,
            cell,
            width,
            height,
            background,
            cols,
            rects,
            marks,
            heads,
            radii,
            colors,
            xs,
            ys,
            dxs,
            dys,
        })
    }

    pub fn base_fill(&self, index: usize) -> Paint {
        let at = HEAD_BYTES;
        let d = &self.data;
        rgb(
            d[at + index],
            d[at + self.rects + index],
            d[at + self.rects * 2 + index],
        )
    }

    pub fn marks(&self) -> impl Iterator<Item = Mark> + '_ {
        let d = &self.data;
        let u16_at = move |at: usize| f64::from(u16::from_le_bytes([d[at], d[at + 1]]));
        let mut step = 0;
        (0..self.marks).map(move |i| {
            let head = d[self.heads + i];
            let knot_count = usize::from(head & 7);
            let mut at = Point::ZERO;
            let knots = (1..knot_count)
                .map(|_| {
                    at.x += f64::from(d[self.dxs + step] as i8) / 2.0;
                    at.y += f64::from(d[self.dys + step] as i8) / 2.0;
                    step += 1;
                    at
                })
                .collect();
            Mark {
                layer: head >> 3,
                radius: f64::from(d[self.radii + i]) / 8.0,
                fill: rgb(
                    d[self.colors + i],
                    d[self.colors + self.marks + i],
                    d[self.colors + self.marks * 2 + i],
                ),
                start: Point::new(u16_at(self.xs + i * 2) / 2.0, u16_at(self.ys + i * 2) / 2.0),
                knots,
            }
        })
    }
}
