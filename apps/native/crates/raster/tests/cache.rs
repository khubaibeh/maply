use std::collections::HashSet;

use mappd_raster::{
    BOX_LIMIT, Bounds, Change, Damage, Edit, ItemId, Put, Scale, TileCache, TileKey, TileSpec,
    Variant,
};

const SPAN: i32 = 10;
const WORLD: f64 = 1024.0;

fn key(col: i32, row: i32) -> TileKey {
    TileKey {
        variant: Variant::BASE,
        spec: TileSpec {
            scale: Scale::from_step(-2),
            col,
            row,
        },
    }
}

fn filled(revision: u64) -> TileCache<()> {
    let mut tiles = TileCache::new();
    tiles.reset(1, revision);
    for row in 0..SPAN {
        for col in 0..SPAN {
            assert_eq!(tiles.put(key(col, row), 1, revision, ()), Put::Stored);
        }
    }
    tiles
}

fn stale(tiles: &TileCache<()>) -> HashSet<(i32, i32)> {
    tiles
        .entries()
        .filter(|e| e.revision() != tiles.revision())
        .map(|e| (e.key().spec.col, e.key().spec.row))
        .collect()
}

fn touching(boxes: &[Bounds]) -> HashSet<(i32, i32)> {
    let mut out = HashSet::new();
    for b in boxes {
        for row in (b.y0 / WORLD).floor() as i32..=(b.y1 / WORLD).floor() as i32 {
            for col in (b.x0 / WORLD).floor() as i32..=(b.x1 / WORLD).floor() as i32 {
                if (0..SPAN).contains(&row) && (0..SPAN).contains(&col) {
                    out.insert((col, row));
                }
            }
        }
    }
    out
}

fn block_ids() -> Vec<ItemId> {
    (0..BOX_LIMIT + 10)
        .map(|i| ItemId::new(&format!("e{i}")))
        .collect()
}

#[test]
fn marks_only_tiles_under_the_old_and_new_box_for_a_move_and_its_undo() {
    let mut tiles = filled(1);
    let pad = 4.0;
    let home = Bounds::new(1500.0, 1700.0, 2400.0, 2000.0);
    let away = Bounds::new(
        home.x0 + 3000.0,
        home.y0 + 2200.0,
        home.x1 + 3000.0,
        home.y1 + 2200.0,
    );
    let padded = |b: Bounds| Bounds::new(b.x0 - pad, b.y0 - pad, b.x1 + pad, b.y1 + pad);
    tiles.invalidate(Change::Edit(Edit {
        revision: 2,
        damage: Damage::shifted(away, pad, 0.0, 3000.0, 2200.0),
        ids: block_ids(),
    }));
    tiles.process(None, Variant::BASE);
    let want = touching(&[padded(home), padded(away)]);
    assert_eq!(stale(&tiles), want);
    assert!(want.len() < (SPAN * SPAN / 4) as usize);
    for row in 0..SPAN {
        for col in 0..SPAN {
            tiles.put(key(col, row), 1, 2, ());
        }
    }
    tiles.invalidate(Change::Edit(Edit {
        revision: 3,
        damage: Damage::shifted(home, pad, 0.0, -3000.0, -2200.0),
        ids: block_ids(),
    }));
    tiles.process(None, Variant::BASE);
    assert_eq!(stale(&tiles), want);
}

#[test]
fn counts_a_trim_as_a_change_only_when_it_deletes_a_tile() {
    let mut tiles = TileCache::new();
    tiles.reset(1, 1);
    for col in 0..200 {
        tiles.put(key(col, 0), 1, 1, ());
    }
    let edits = tiles.edits();
    let all: HashSet<TileKey> = tiles.entries().map(|e| e.key()).collect();
    tiles.trim(&all);
    assert_eq!(tiles.len(), 200);
    assert_eq!(tiles.edits(), edits);
    tiles.trim(&HashSet::new());
    assert!(tiles.len() < 200);
    assert_ne!(tiles.edits(), edits);
}

#[test]
fn keeps_the_old_tile_readable_at_its_revision_until_trim() {
    let mut tiles = filled(1);
    tiles.invalidate(Change::Edit(Edit {
        revision: 2,
        damage: Damage::Everything,
        ids: vec![],
    }));
    tiles.process(None, Variant::BASE);
    tiles.put(key(0, 0), 1, 2, ());
    assert!(tiles.at(&key(0, 0), 1).is_some());
    assert!(tiles.at(&key(0, 0), 2).is_some());
    assert!(tiles.at(&key(1, 0), 2).is_none());
    assert_eq!(tiles.put(key(0, 0), 2, 3, ()), Put::Refused);
    assert_eq!(tiles.put(key(0, 0), 1, 1, ()), Put::Refused);
}

#[test]
fn lift_only_edits_keep_the_lift_variant_current() {
    let lift = Variant(9);
    let mut tiles = TileCache::new();
    tiles.reset(1, 1);
    let lifted_key = TileKey {
        variant: lift,
        ..key(0, 0)
    };
    tiles.put(lifted_key, 1, 1, ());
    tiles.put(key(0, 0), 1, 1, ());
    let ids: HashSet<ItemId> = [ItemId::new("a")].into_iter().collect();
    tiles.invalidate(Change::Edit(Edit {
        revision: 2,
        damage: Damage::Everything,
        ids: vec![ItemId::new("a")],
    }));
    tiles.process(Some(&ids), lift);
    assert!(tiles.current(&lifted_key, 2));
    assert!(!tiles.current(&key(0, 0), 2));
}

fn at_step(step: i32, col: i32) -> TileKey {
    TileKey {
        variant: Variant::BASE,
        spec: TileSpec {
            scale: Scale::from_step(step),
            col,
            row: 0,
        },
    }
}

#[test]
fn lists_scales_in_insertion_order_like_a_web_map() {
    let mut tiles = TileCache::new();
    tiles.reset(1, 0);
    for step in [2, -2, 0] {
        assert_eq!(tiles.put(at_step(step, 0), 1, 0, ()), Put::Stored);
    }
    assert_eq!(tiles.put(at_step(2, 0), 1, 0, ()), Put::Stored);
    let steps: Vec<i32> = tiles
        .scales(Variant::BASE)
        .iter()
        .map(|s| s.step())
        .collect();
    assert_eq!(steps, vec![2, -2, 0]);
}

#[test]
fn trims_ties_oldest_first() {
    let mut tiles = TileCache::new();
    tiles.reset(1, 0);
    for col in 0..130 {
        assert_eq!(tiles.put(at_step(0, col), 1, 0, ()), Put::Stored);
    }
    tiles.trim(&HashSet::new());
    let mut left: Vec<i32> = tiles.entries().map(|e| e.key().spec.col).collect();
    left.sort_unstable();
    assert_eq!(left, (18..130).collect::<Vec<i32>>());
}
