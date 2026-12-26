use std::collections::HashMap;

use crate::cache::{Entry, TileCache, TileKey, Variant};
use crate::tile::{Camera, Scale, TileSpec, VisibleRange};

const COVER_CAP: i64 = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CellBox {
    pub x0: i64,
    pub y0: i64,
    pub x1: i64,
    pub y1: i64,
}

impl CellBox {
    fn meet(&self, other: &CellBox) -> Option<CellBox> {
        let x0 = self.x0.max(other.x0);
        let y0 = self.y0.max(other.y0);
        let x1 = self.x1.min(other.x1);
        let y1 = self.y1.min(other.y1);
        (x1 > x0 && y1 > y0).then_some(CellBox { x0, y0, x1, y1 })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Placement {
    pub camera: Camera,
    pub k: f64,
    pub ox: i64,
    pub oy: i64,
}

impl Placement {
    fn cell(&self, x0: f64, y0: f64, x1: f64, y1: f64) -> CellBox {
        let px = |v: f64, at: f64| ((v - at) * self.k + 0.5).floor() as i64;
        CellBox {
            x0: px(x0, self.camera.x) + self.ox,
            y0: px(y0, self.camera.y) + self.oy,
            x1: px(x1, self.camera.x) + self.ox,
            y1: px(y1, self.camera.y) + self.oy,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Backdrop {
    pub revision: u64,
    pub x: f64,
    pub y: f64,
    pub scale: f64,
}

#[derive(Debug)]
pub struct Placed<'a, T> {
    pub entry: &'a Entry<T>,
    pub at: CellBox,
}

#[derive(Debug)]
pub enum PaintOp<'a, T> {
    Tile(Placed<'a, T>),
    Patch {
        cell: CellBox,
        tiles: Vec<Placed<'a, T>>,
    },
    Backdrop {
        cells: Vec<CellBox>,
        holes: Vec<CellBox>,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Coverage {
    Full,
    Partial { gaps: usize },
}

#[derive(Debug)]
pub struct PaintPlan<'a, T> {
    pub revision: u64,
    pub ops: Vec<PaintOp<'a, T>>,
    pub coverage: Coverage,
}

struct Lookup<'a, T> {
    cache: &'a TileCache<T>,
    variant: Variant,
    revision: u64,
    place: Placement,
}

impl<'a, T> Lookup<'a, T> {
    fn entry(&self, spec: TileSpec) -> Option<&'a Entry<T>> {
        self.cache.at(
            &TileKey {
                variant: self.variant,
                spec,
            },
            self.revision,
        )
    }

    fn covering(
        &self,
        scale: Scale,
        x0: f64,
        y0: f64,
        x1: f64,
        y1: f64,
        out: &mut Vec<Placed<'a, T>>,
    ) -> bool {
        let world = scale.tile_world();
        let c0 = (x0 / world).floor() as i64;
        let c1 = (x1 / world).ceil() as i64 - 1;
        let r0 = (y0 / world).floor() as i64;
        let r1 = (y1 / world).ceil() as i64 - 1;
        if (c1 - c0 + 1) * (r1 - r0 + 1) > COVER_CAP {
            return false;
        }
        let mut whole = true;
        for row in r0..=r1 {
            for col in c0..=c1 {
                let spec = TileSpec {
                    scale,
                    col: col as i32,
                    row: row as i32,
                };
                let Some(entry) = self.entry(spec) else {
                    whole = false;
                    continue;
                };
                let (cx, cy) = (col as f64 * world, row as f64 * world);
                out.push(Placed {
                    entry,
                    at: self.place.cell(cx, cy, cx + world, cy + world),
                });
            }
        }
        whole
    }
}

pub fn plan_paint<'a, T>(
    cache: &'a TileCache<T>,
    backdrop: Option<Backdrop>,
    range: &VisibleRange,
    variant: Variant,
    revision: u64,
    place: Placement,
) -> PaintPlan<'a, T> {
    let lookup = Lookup {
        cache,
        variant,
        revision,
        place,
    };
    let world = range.world();
    let mut ops = Vec::new();
    let mut open = Vec::new();
    for spec in range.tiles() {
        let (x, y) = (f64::from(spec.col) * world, f64::from(spec.row) * world);
        let at = place.cell(x, y, x + world, y + world);
        match lookup.entry(spec) {
            Some(entry) => ops.push(PaintOp::Tile(Placed { entry, at })),
            None => open.push((spec, at)),
        }
    }
    if open.is_empty() {
        return PaintPlan {
            revision,
            ops,
            coverage: Coverage::Full,
        };
    }
    let mut others: Vec<Scale> = cache
        .scales(variant)
        .into_iter()
        .filter(|&s| s != range.scale)
        .collect();
    others.sort_by_key(|s| (s.step() - range.scale.step()).abs());
    let mut left = Vec::new();
    let mut late: Vec<(CellBox, Vec<Placed<'a, T>>)> = Vec::new();
    let seen = range.view;
    for (spec, cell) in open {
        let (cx, cy) = (f64::from(spec.col) * world, f64::from(spec.row) * world);
        let x0 = cx.max(seen.x0);
        let y0 = cy.max(seen.y0);
        let x1 = (cx + world).min(seen.x1);
        let y1 = (cy + world).min(seen.y1);
        let mut partial: Vec<Placed<'a, T>> = Vec::new();
        let mut patched = false;
        for &scale in &others {
            let mut tiles = Vec::new();
            if lookup.covering(scale, x0, y0, x1, y1, &mut tiles) {
                ops.push(PaintOp::Patch { cell, tiles });
                patched = true;
                break;
            }
            if partial.is_empty() {
                partial = tiles;
            }
        }
        if patched {
            continue;
        }
        if !partial.is_empty() {
            late.push((cell, partial));
        }
        left.push(cell);
    }
    if left.is_empty() {
        return PaintPlan {
            revision,
            ops,
            coverage: Coverage::Partial { gaps: 0 },
        };
    }
    let holes: Vec<CellBox> = late
        .iter()
        .flat_map(|(cell, tiles)| tiles.iter().filter_map(|t| cell.meet(&t.at)))
        .collect();
    for (cell, tiles) in late {
        ops.push(PaintOp::Patch { cell, tiles });
    }
    if variant == Variant::BASE && backdrop.is_some_and(|b| b.revision == revision) {
        ops.push(PaintOp::Backdrop { cells: left, holes });
        return PaintPlan {
            revision,
            ops,
            coverage: Coverage::Partial { gaps: 0 },
        };
    }
    PaintPlan {
        revision,
        ops,
        coverage: Coverage::Partial { gaps: left.len() },
    }
}

pub fn missing_tiles<T>(
    cache: &TileCache<T>,
    range: &VisibleRange,
    variant: Variant,
    revision: u64,
    requested: &HashMap<TileKey, u64>,
) -> Vec<TileSpec> {
    let cx = f64::from(range.c0 + range.c1) / 2.0;
    let cy = f64::from(range.r0 + range.r1) / 2.0;
    let mut wanted: Vec<TileSpec> = range
        .tiles()
        .filter(|&spec| {
            let key = TileKey { variant, spec };
            !cache.current(&key, revision) && requested.get(&key) != Some(&revision)
        })
        .collect();
    let distance = |s: &TileSpec| (f64::from(s.col) - cx).hypot(f64::from(s.row) - cy);
    wanted.sort_by(|a, b| distance(a).total_cmp(&distance(b)));
    wanted
}
