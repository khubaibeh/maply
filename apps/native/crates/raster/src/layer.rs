use std::collections::HashSet;
use std::sync::Arc;

use crate::cache::Variant;
use crate::item::{Bounds, ItemId};
use crate::tile::{Camera, LAYER_MAX_PX, Region};

const LAYER_REACH: f64 = 1.0;
const LAYER_PAD: f64 = 64.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Selection {
    pub revision: u64,
    pub ids: Arc<HashSet<ItemId>>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EditMode {
    Shapes,
    Points,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum LayerPlan {
    None,
    All {
        variant: Variant,
    },
    Lift {
        variant: Variant,
        ids: Arc<HashSet<ItemId>>,
    },
}

pub fn plan_layers(selection: &Selection, total: usize, mode: EditMode) -> LayerPlan {
    if selection.ids.is_empty() || mode == EditMode::Points {
        return LayerPlan::None;
    }
    let variant = Variant(selection.revision);
    if selection.ids.len() >= total {
        LayerPlan::All { variant }
    } else {
        LayerPlan::Lift {
            variant,
            ids: selection.ids.clone(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Offset {
    pub dx: f64,
    pub dy: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LayerWindow {
    pub area: Bounds,
    pub scale: f64,
}

impl LayerWindow {
    pub fn key(&self) -> (u64, i64, i64, i64, i64) {
        (
            self.scale.to_bits(),
            js_round(self.area.x0) as i64,
            js_round(self.area.y0) as i64,
            js_round(self.area.x1) as i64,
            js_round(self.area.y1) as i64,
        )
    }

    pub fn region(&self) -> Region {
        Region {
            x: self.area.x0,
            y: self.area.y0,
            scale: self.scale,
            width: (self.area.width() * self.scale).ceil() as u32,
            height: (self.area.height() * self.scale).ceil() as u32,
        }
    }
}

pub fn layer_window(
    selected: Bounds,
    camera: Camera,
    width: f64,
    height: f64,
    scale: f64,
    drag: Option<Offset>,
) -> Option<LayerWindow> {
    let reach_x = width / camera.zoom * LAYER_REACH;
    let reach_y = height / camera.zoom * LAYER_REACH;
    let pad = LAYER_PAD / camera.zoom;
    let (sx, sy) = match drag {
        None => (camera.x, camera.y),
        Some(d) => (
            camera.x - js_round(d.dx / (reach_x / 2.0)) * (reach_x / 2.0),
            camera.y - js_round(d.dy / (reach_y / 2.0)) * (reach_y / 2.0),
        ),
    };
    let x0 = (selected.x0 - pad).max(sx - reach_x);
    let y0 = (selected.y0 - pad).max(sy - reach_y);
    let x1 = (selected.x1 + pad).min(sx + width / camera.zoom + reach_x);
    let y1 = (selected.y1 + pad).min(sy + height / camera.zoom + reach_y);
    if x1 <= x0 || y1 <= y0 {
        return None;
    }
    let side = f64::from(LAYER_MAX_PX);
    let mut s = scale;
    while (x1 - x0) * s > side || (y1 - y0) * s > side {
        s /= 2.0;
    }
    Some(LayerWindow {
        area: Bounds::new(x0, y0, x1, y1),
        scale: s,
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LayerExtent {
    pub x: f64,
    pub y: f64,
    pub scale: f64,
    pub width: u32,
    pub height: u32,
}

pub fn layer_covers(
    layer: LayerExtent,
    window: LayerWindow,
    camera: Camera,
    width: f64,
    height: f64,
    offset: Option<Offset>,
) -> bool {
    if layer.scale != window.scale {
        return false;
    }
    let off = offset.unwrap_or(Offset { dx: 0.0, dy: 0.0 });
    let left = camera.x - off.dx;
    let top = camera.y - off.dy;
    let x0 = window.area.x0.max(left);
    let y0 = window.area.y0.max(top);
    let x1 = window.area.x1.min(left + width / camera.zoom);
    let y1 = window.area.y1.min(top + height / camera.zoom);
    layer.x <= x0
        && layer.y <= y0
        && layer.x + f64::from(layer.width) / layer.scale >= x1
        && layer.y + f64::from(layer.height) / layer.scale >= y1
}

fn js_round(v: f64) -> f64 {
    (v + 0.5).floor()
}
