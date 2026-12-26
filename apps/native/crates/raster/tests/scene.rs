mod support;

use std::sync::Arc;

use mappd_raster::{
    Bounds, Color, Ending, Item, ItemId, PathData, Rect, Scene, Segment, Shape, Stroke,
};
use support::item;

fn random(seed: u32) -> impl FnMut() -> f64 {
    let mut state = if seed == 0 { 1 } else { seed };
    move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        f64::from(state) / 4_294_967_296.0
    }
}

fn make_items(count: usize, seed: u32) -> Vec<Item> {
    let mut rand = random(seed);
    let span = 10_000.0;
    let margin = 120.0;
    (0..count)
        .map(|i| {
            let kind = rand();
            let x = margin + rand() * (span - 2.0 * margin);
            let y = margin + rand() * (span - 2.0 * margin);
            let w = 20.0 + rand() * 200.0;
            let h = 20.0 + rand() * 200.0;
            let color = Color::rgb((rand() * 16_777_215.0) as u32);
            let shape = if kind < 0.55 {
                Shape::Rect {
                    rect: Rect {
                        x,
                        y,
                        width: w,
                        height: h,
                    },
                    rotation: if i % 5 == 0 { 30.0 } else { 0.0 },
                    fill: Some(color),
                    stroke: Some(Stroke { color, width: 2.0 }),
                }
            } else if kind < 0.75 {
                Shape::Circle {
                    cx: x,
                    cy: y,
                    r: w / 2.0,
                    fill: Some(color),
                    stroke: None,
                }
            } else if kind < 0.9 {
                Shape::Path {
                    x,
                    y,
                    path: Arc::new(PathData::new(vec![
                        Segment::Move([0.0, 0.0]),
                        Segment::Cubic([w, -h], [w * 2.0, h], [w * 3.0, 0.0]),
                    ])),
                    ending: Ending::Open,
                    fill: None,
                    stroke: Some(Stroke { color, width: 3.0 }),
                }
            } else {
                Shape::Text {
                    rect: Rect {
                        x,
                        y,
                        width: w,
                        height: h,
                    },
                    rotation: 0.0,
                    text: Arc::from("note"),
                    font_size: 16.0,
                    fill: color,
                }
            };
            item(i, shape)
        })
        .collect()
}

fn scene_of<'a>(items: impl IntoIterator<Item = &'a Item>) -> Scene {
    let mut scene = Scene::new();
    for item in items {
        scene.put(item.clone());
    }
    scene
}

const AREAS: [[f64; 4]; 6] = [
    [-1e6, -1e6, 1e6, 1e6],
    [0.0, 0.0, 512.0, 512.0],
    [1000.0, 2000.0, 1800.0, 2600.0],
    [4096.0, 4096.0, 4097.0, 4097.0],
    [-50.0, 9000.0, 3000.0, 12_000.0],
    [7777.0, 123.0, 9999.0, 5000.0],
];

fn ids_in(scene: &mut Scene, area: [f64; 4]) -> Vec<ItemId> {
    let index = scene.snapshot();
    index
        .query(&Bounds::new(area[0], area[1], area[2], area[3]))
        .into_iter()
        .map(|i| index.item(i).id.clone())
        .collect()
}

fn expect_same_as_fresh(scene: &mut Scene) {
    let items: Vec<Item> = scene.items().cloned().collect();
    let mut fresh = scene_of(&items);
    for area in AREAS {
        assert_eq!(ids_in(scene, area), ids_in(&mut fresh, area));
    }
    let index = scene.snapshot();
    let want = fresh.snapshot();
    assert_eq!(index.len(), want.len());
    for i in 0..index.len() {
        assert_eq!(index.item(i), want.item(i));
    }
    assert_eq!(index.bounds(), want.bounds());
}

#[test]
fn moves_a_block_and_undoes_it_without_a_rebuild() {
    let items = make_items(4000, 7);
    let mut scene = scene_of(&items);
    expect_same_as_fresh(&mut scene);
    let block: Vec<ItemId> = items[..1500].iter().map(|i| i.id.clone()).collect();
    let rebuilds = scene.stats().rebuilds;
    scene.translate(&block, 37.25, -812.5);
    expect_same_as_fresh(&mut scene);
    scene.translate(&block, -37.25, 812.5);
    expect_same_as_fresh(&mut scene);
    assert_eq!(scene.stats().rebuilds, rebuilds);
    assert_eq!(scene.stats().patches, 2);
}

#[test]
fn rebuilds_when_most_items_change() {
    let items = make_items(1000, 3);
    let mut scene = scene_of(&items);
    scene.snapshot();
    let all: Vec<ItemId> = items.iter().map(|i| i.id.clone()).collect();
    scene.translate(&all, 5.0, 5.0);
    expect_same_as_fresh(&mut scene);
    assert_eq!(scene.stats().patches, 0);
}

#[test]
fn order_key_changes_and_removals_rebuild() {
    let items = make_items(200, 11);
    let mut scene = scene_of(&items);
    scene.snapshot();
    let before = scene.stats().rebuilds;
    let mut moved = items[3].clone();
    moved.order = mappd_raster::OrderKey::new("zzz");
    scene.put(moved);
    let index = scene.snapshot();
    assert_eq!(index.item(index.len() - 1).id, items[3].id);
    scene.remove(&items[4].id);
    assert_eq!(scene.snapshot().len(), 199);
    assert_eq!(scene.stats().rebuilds, before + 2);
}

#[test]
fn path_bounds_follow_the_curve_not_its_handles() {
    let path = PathData::new(vec![
        Segment::Move([0.0, 0.0]),
        Segment::Cubic([30.0, -60.0], [90.0, -60.0], [120.0, 0.0]),
    ]);
    let b = path.bounds();
    assert_eq!((b.x0, b.x1, b.y1), (0.0, 120.0, 0.0));
    assert!((b.y0 + 45.0).abs() < 1e-9);
}
