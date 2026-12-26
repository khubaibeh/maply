use std::collections::HashMap;

use mappd_raster::{
    Backdrop, Camera, Coverage, PaintOp, Placement, Scale, TileCache, TileKey, TileSpec, Variant,
    VisibleRange, missing_tiles, plan_paint,
};

const CAMERA: Camera = Camera {
    x: 0.0,
    y: 0.0,
    zoom: 1.0,
};

fn place() -> Placement {
    Placement {
        camera: CAMERA,
        k: 1.0,
        ox: 0,
        oy: 0,
    }
}

fn key(step: i32, col: i32, row: i32) -> TileKey {
    TileKey {
        variant: Variant::BASE,
        spec: TileSpec {
            scale: Scale::from_step(step),
            col,
            row,
        },
    }
}

#[test]
fn picks_the_bucket_in_square_root_two_steps() {
    assert_eq!(Scale::for_zoom(1.0, 1.0).step(), 0);
    assert_eq!(Scale::for_zoom(1.2, 1.0).step(), 1);
    assert_eq!(Scale::for_zoom(1.0, 2.0).step(), 2);
    assert_eq!(Scale::for_zoom(0.02, 1.0).step(), -11);
    assert!((Scale::from_step(1).value() - std::f64::consts::SQRT_2).abs() < 1e-12);
    assert_eq!(Scale::from_step(-2).tile_world(), 1024.0);
}

#[test]
fn covers_the_view_with_exact_tiles() {
    let range = VisibleRange::of(CAMERA, 1000.0, 600.0, 1.0);
    assert_eq!((range.c0, range.c1, range.r0, range.r1), (0, 1, 0, 1));
    let mut cache = TileCache::new();
    cache.reset(1, 1);
    for spec in range.tiles() {
        cache.put(
            TileKey {
                variant: Variant::BASE,
                spec,
            },
            1,
            1,
            (),
        );
    }
    let plan = plan_paint(&cache, None, &range, Variant::BASE, 1, place());
    assert_eq!(plan.coverage, Coverage::Full);
    assert_eq!(plan.ops.len(), 4);
}

#[test]
fn patches_missing_tiles_from_another_scale() {
    let range = VisibleRange::of(CAMERA, 1000.0, 600.0, 1.0);
    let mut cache = TileCache::new();
    cache.reset(1, 1);
    cache.put(key(-2, 0, 0), 1, 1, ());
    let plan = plan_paint(&cache, None, &range, Variant::BASE, 1, place());
    assert_eq!(plan.coverage, Coverage::Partial { gaps: 0 });
    assert_eq!(
        plan.ops
            .iter()
            .filter(|op| matches!(op, PaintOp::Patch { .. }))
            .count(),
        4
    );
}

#[test]
fn falls_back_to_the_backdrop_where_nothing_covers() {
    let range = VisibleRange::of(CAMERA, 1000.0, 600.0, 1.0);
    let mut cache: TileCache<()> = TileCache::new();
    cache.reset(1, 1);
    let backdrop = Backdrop {
        revision: 1,
        x: 0.0,
        y: 0.0,
        scale: 0.25,
    };
    let plan = plan_paint(&cache, Some(backdrop), &range, Variant::BASE, 1, place());
    assert!(matches!(plan.ops.last(), Some(PaintOp::Backdrop { cells, .. }) if cells.len() == 4));
    let bare = plan_paint(&cache, None, &range, Variant::BASE, 1, place());
    assert_eq!(bare.coverage, Coverage::Partial { gaps: 4 });
}

#[test]
fn asks_for_missing_tiles_nearest_the_center_first() {
    let range = VisibleRange::of(
        Camera {
            x: 0.0,
            y: 0.0,
            zoom: 1.0,
        },
        2500.0,
        512.0,
        1.0,
    );
    let mut cache = TileCache::new();
    cache.reset(1, 1);
    cache.put(key(0, 2, 0), 1, 1, ());
    let mut requested = HashMap::new();
    requested.insert(key(0, 3, 0), 1);
    let wanted = missing_tiles(&cache, &range, Variant::BASE, 1, &requested);
    let cols: Vec<i32> = wanted
        .iter()
        .filter(|s| s.row == 0)
        .map(|s| s.col)
        .collect();
    assert_eq!(cols, [1, 0, 4]);
    assert!(!cols.contains(&2) && !cols.contains(&3));
}
