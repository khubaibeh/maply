use tiny_skia::Pixmap;

use crate::assets::Assets;
use crate::draw::{Filter, Frame, View, draw_area};
use crate::item::Bounds;
use crate::scene::Index;
use crate::text::Typesetter;

pub const TILE_PX: u32 = 512;
pub const TILE_BYTES: usize = TILE_PX as usize * TILE_PX as usize * 4;
pub const LAYER_MAX_PX: u32 = 4096;
pub const OVERVIEW_PX: u32 = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Scale(i32);

impl Scale {
    pub fn for_zoom(zoom: f64, dpr: f64) -> Self {
        Self(((zoom * dpr).log2() * 2.0 - 1e-9).ceil() as i32)
    }

    pub fn from_step(step: i32) -> Self {
        Self(step)
    }

    pub fn step(self) -> i32 {
        self.0
    }

    pub fn value(self) -> f64 {
        2f64.powf(f64::from(self.0) / 2.0)
    }

    pub fn tile_world(self) -> f64 {
        f64::from(TILE_PX) / self.value()
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TileSpec {
    pub scale: Scale,
    pub col: i32,
    pub row: i32,
}

impl TileSpec {
    pub fn world(&self) -> Bounds {
        let w = self.scale.tile_world();
        let x0 = f64::from(self.col) * w;
        let y0 = f64::from(self.row) * w;
        Bounds::new(x0, y0, x0 + w, y0 + w)
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VisibleRange {
    pub scale: Scale,
    pub c0: i32,
    pub c1: i32,
    pub r0: i32,
    pub r1: i32,
    pub view: Bounds,
}

impl VisibleRange {
    pub fn of(camera: Camera, width: f64, height: f64, dpr: f64) -> Self {
        Self::at_scale(camera, width, height, Scale::for_zoom(camera.zoom, dpr))
    }

    pub fn at_scale(camera: Camera, width: f64, height: f64, scale: Scale) -> Self {
        let world = scale.tile_world();
        let x1 = camera.x + width / camera.zoom;
        let y1 = camera.y + height / camera.zoom;
        Self {
            scale,
            c0: (camera.x / world).floor() as i32,
            c1: (x1 / world).floor() as i32,
            r0: (camera.y / world).floor() as i32,
            r1: (y1 / world).floor() as i32,
            view: Bounds::new(camera.x, camera.y, x1, y1),
        }
    }

    pub fn world(&self) -> f64 {
        self.scale.tile_world()
    }

    pub fn tiles(&self) -> impl Iterator<Item = TileSpec> + '_ {
        (self.r0..=self.r1).flat_map(move |row| {
            (self.c0..=self.c1).map(move |col| TileSpec {
                scale: self.scale,
                col,
                row,
            })
        })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Bitmap {
    width: u32,
    height: u32,
    rgba: Vec<u8>,
}

impl Bitmap {
    fn from_pixmap(pixmap: &Pixmap) -> Self {
        let mut rgba = Vec::with_capacity(pixmap.data().len());
        for px in pixmap.pixels() {
            let c = px.demultiply();
            rgba.extend_from_slice(&[c.red(), c.green(), c.blue(), c.alpha()]);
        }
        Self {
            width: pixmap.width(),
            height: pixmap.height(),
            rgba,
        }
    }

    pub fn width(&self) -> u32 {
        self.width
    }

    pub fn height(&self) -> u32 {
        self.height
    }

    pub fn rgba(&self) -> &[u8] {
        &self.rgba
    }

    pub fn into_rgba(self) -> Vec<u8> {
        self.rgba
    }

    pub fn byte_len(&self) -> usize {
        self.rgba.len()
    }
}

pub struct Layers<'a> {
    pub index: &'a Index,
    pub assets: &'a Assets,
    pub filter: &'a Filter,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub width: u32,
    pub height: u32,
}

fn render(source: &Layers<'_>, region: Region, text: &mut Typesetter) -> Bitmap {
    let width = region.width.clamp(1, LAYER_MAX_PX);
    let height = region.height.clamp(1, LAYER_MAX_PX);
    let mut pixmap = Pixmap::new(width, height).expect("region size is clamped to a valid pixmap");
    let area = Bounds::new(
        region.x,
        region.y,
        region.x + f64::from(width) / region.scale,
        region.y + f64::from(height) / region.scale,
    );
    let frame = Frame {
        index: source.index,
        assets: source.assets,
        filter: source.filter,
    };
    let view = View {
        x: region.x,
        y: region.y,
        scale: region.scale,
    };
    draw_area(pixmap.as_mut(), &frame, view, area, text);
    Bitmap::from_pixmap(&pixmap)
}

pub fn render_tile(source: &Layers<'_>, spec: TileSpec, text: &mut Typesetter) -> Bitmap {
    let world = spec.world();
    render(
        source,
        Region {
            x: world.x0,
            y: world.y0,
            scale: spec.scale.value(),
            width: TILE_PX,
            height: TILE_PX,
        },
        text,
    )
}

pub fn render_region(source: &Layers<'_>, region: Region, text: &mut Typesetter) -> Bitmap {
    render(source, region, text)
}

#[derive(Clone, Debug, PartialEq)]
pub struct Overview {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub bitmap: Bitmap,
}

pub fn render_overview(source: &Layers<'_>, px: u32, text: &mut Typesetter) -> Option<Overview> {
    let bounds = source.index.bounds()?;
    let (w, h) = (bounds.width(), bounds.height());
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    let scale = f64::from(px) / w.max(h);
    let region = Region {
        x: bounds.x0,
        y: bounds.y0,
        scale,
        width: (w * scale).ceil().max(1.0) as u32,
        height: (h * scale).ceil().max(1.0) as u32,
    };
    Some(Overview {
        x: bounds.x0,
        y: bounds.y0,
        scale,
        bitmap: render(source, region, text),
    })
}
