mod support;

use std::collections::HashSet;
use std::num::NonZeroUsize;
use std::sync::Arc;
use std::time::{Duration, Instant};

use mappd_raster::{
    Apply, AssetId, Bitmap, Chunk, Color, FRAME_BYTES, Job, Output, Rect, Region, Renderer, Scale,
    Shape, TILE_BYTES, TileSpec, Variant,
};
use support::{Size, item, pattern_image};

fn renderer() -> Renderer {
    Renderer::spawn(NonZeroUsize::new(2).expect("two workers"))
}

fn rect(i: usize, x: f64, color: u32) -> mappd_raster::Item {
    item(
        i,
        Shape::Rect {
            rect: Rect {
                x,
                y: 0.0,
                width: 100.0,
                height: 100.0,
            },
            rotation: 0.0,
            fill: Some(Color::rgb(color)),
            stroke: None,
        },
    )
}

fn image(i: usize) -> mappd_raster::Item {
    item(
        i,
        Shape::Image {
            rect: Rect {
                x: 0.0,
                y: 0.0,
                width: 512.0,
                height: 512.0,
            },
            rotation: 0.0,
            asset: Some(AssetId::new("a")),
            crop: Rect {
                x: 0.0,
                y: 0.0,
                width: 1.0,
                height: 1.0,
            },
        },
    )
}

fn apply(generation: u64, revision: u64, put: Vec<mappd_raster::Item>) -> Apply {
    Apply {
        generation,
        revision,
        chunk: Chunk::Last,
        put,
        remove: vec![],
        translate: None,
    }
}

fn spec(col: i32, row: i32) -> TileSpec {
    TileSpec {
        scale: Scale::from_step(0),
        col,
        row,
    }
}

fn next(renderer: &mut Renderer) -> Output {
    renderer
        .recv_timeout(Duration::from_secs(30))
        .expect("renderer output")
}

fn pixel(bitmap: &Bitmap, x: u32, y: u32) -> [u8; 4] {
    let o = ((y * bitmap.width() + x) * 4) as usize;
    bitmap.rgba()[o..o + 4].try_into().expect("pixel")
}

fn tile_bitmap(output: Output) -> Bitmap {
    match output {
        Output::Tile { bitmap, .. } => bitmap,
        other => panic!("expected a tile, got {other:?}"),
    }
}

#[test]
fn renders_tiles_with_their_stamp_and_frees_job_slots() {
    let mut r = renderer();
    r.reset(1, 0);
    r.apply(apply(1, 4, vec![rect(0, 10.0, 0xff0000)]));
    r.tiles(Job(7), Variant::BASE, vec![spec(0, 0), spec(1, 0)]);
    assert_eq!(r.in_flight(), 1);
    let mut seen = HashSet::new();
    for _ in 0..2 {
        match next(&mut r) {
            Output::Tile {
                stamp,
                spec,
                bitmap,
                ..
            } => {
                assert_eq!(
                    (stamp.job, stamp.generation, stamp.revision),
                    (Job(7), 1, 4)
                );
                assert_eq!(bitmap.byte_len(), TILE_BYTES);
                if spec.col == 0 {
                    assert_eq!(pixel(&bitmap, 50, 50), [255, 0, 0, 255]);
                    assert_eq!(pixel(&bitmap, 200, 50), [0, 0, 0, 0]);
                }
                seen.insert(spec.col);
            }
            other => panic!("expected a tile, got {other:?}"),
        }
    }
    assert_eq!(seen.len(), 2);
    assert_eq!(r.in_flight(), 0);
}

#[test]
fn drops_images_on_reset_and_draws_them_again_after() {
    let mut r = renderer();
    r.reset(1, 0);
    r.put_asset(
        AssetId::new("a"),
        pattern_image(&Size {
            width: 8,
            height: 6,
        }),
    );
    r.apply(apply(1, 1, vec![image(0)]));
    r.tiles(Job(1), Variant::BASE, vec![spec(0, 0)]);
    let drawn = tile_bitmap(next(&mut r));
    assert_eq!(pixel(&drawn, 16, 16), [0, 0, 128, 255]);
    r.reset(2, 0);
    r.apply(apply(2, 1, vec![image(0)]));
    r.tiles(Job(2), Variant::BASE, vec![spec(0, 0)]);
    let missing = tile_bitmap(next(&mut r));
    assert_eq!(pixel(&missing, 100, 30), [0xd8, 0xdb, 0xe2, 255]);
    r.put_asset(
        AssetId::new("a"),
        pattern_image(&Size {
            width: 8,
            height: 6,
        }),
    );
    r.tiles(Job(3), Variant::BASE, vec![spec(0, 0)]);
    assert_eq!(pixel(&tile_bitmap(next(&mut r)), 16, 16), [0, 0, 128, 255]);
}

#[test]
fn asks_for_a_resync_on_a_stale_generation() {
    let mut r = renderer();
    r.reset(3, 0);
    r.apply(apply(2, 1, vec![rect(0, 0.0, 0x00ff00)]));
    match next(&mut r) {
        Output::Resync { generation } => assert_eq!(generation, 3),
        other => panic!("expected a resync, got {other:?}"),
    }
}

#[test]
fn paces_finished_tiles_across_frames() {
    let mut r = renderer();
    r.reset(1, 0);
    r.apply(apply(1, 1, vec![rect(0, 0.0, 0x0000ff)]));
    let specs: Vec<TileSpec> = (0..12).map(|col| spec(col, 0)).collect();
    r.tiles(Job(1), Variant::BASE, specs);
    let start = Instant::now();
    let mut total = 0;
    let mut largest = 0;
    while total < 12 && start.elapsed() < Duration::from_secs(30) {
        std::thread::sleep(Duration::from_millis(20));
        let batch = r.deliver();
        largest = largest.max(batch.len());
        total += batch.len();
    }
    assert_eq!(total, 12);
    assert!(largest <= FRAME_BYTES / TILE_BYTES);
}

#[test]
fn splits_a_lifted_selection_out_of_the_tiles_into_its_layer() {
    let mut r = renderer();
    r.reset(1, 0);
    r.apply(apply(
        1,
        1,
        vec![rect(0, 0.0, 0xff0000), rect(1, 200.0, 0x00ff00)],
    ));
    let lift = Variant(5);
    let ids: HashSet<_> = [support::item(
        1,
        Shape::Circle {
            cx: 0.0,
            cy: 0.0,
            r: 1.0,
            fill: None,
            stroke: None,
        },
    )
    .id]
    .into_iter()
    .collect();
    r.lift(lift, Arc::new(ids));
    r.tiles(Job(1), lift, vec![spec(0, 0)]);
    let below = tile_bitmap(next(&mut r));
    assert_eq!(pixel(&below, 50, 50), [255, 0, 0, 255]);
    assert_eq!(pixel(&below, 250, 50), [0, 0, 0, 0]);
    let region = Region {
        x: 0.0,
        y: 0.0,
        scale: 1.0,
        width: 400,
        height: 200,
    };
    r.layer(Job(2), lift, region);
    match next(&mut r) {
        Output::Layer {
            bitmap,
            region: got,
            ..
        } => {
            assert_eq!(got, region);
            assert_eq!((bitmap.width(), bitmap.height()), (400, 200));
            assert_eq!(pixel(&bitmap, 50, 50), [0, 0, 0, 0]);
            assert_eq!(pixel(&bitmap, 250, 50), [0, 255, 0, 255]);
        }
        other => panic!("expected a layer, got {other:?}"),
    }
    assert_eq!(r.in_flight(), 0);
}

#[test]
fn renders_an_overview_of_the_scene_bounds() {
    let mut r = renderer();
    r.reset(1, 0);
    r.overview(Job(1), 1024);
    match next(&mut r) {
        Output::Overview { overview, .. } => assert!(overview.is_none()),
        other => panic!("expected an overview, got {other:?}"),
    }
    r.apply(apply(
        1,
        1,
        vec![rect(0, 0.0, 0xff0000), rect(1, 1900.0, 0x00ff00)],
    ));
    r.overview(Job(2), 1024);
    match next(&mut r) {
        Output::Overview {
            overview: Some(o), ..
        } => {
            assert_eq!((o.bitmap.width(), o.bitmap.height()), (1024, 52));
            assert!((o.scale - 1024.0 / 2000.0).abs() < 1e-12);
        }
        other => panic!("expected an overview, got {other:?}"),
    }
}
