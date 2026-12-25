mod support;

use std::sync::Arc;
use std::time::{Duration, Instant};

use kurbo::{Affine, Point, Rect};
use mappd_index::index::{Change, Direction, Edit, GroupMove, Index, Install, Stamp};
use mappd_index::slots::Slot;
use support::Rng;

const WIDTH: f64 = 3200.0;
const HEIGHT: f64 = 2528.0;
const CELL: f64 = 32.0;
const MARKS: usize = 192_100;

fn starry_night_boxes() -> Vec<Rect> {
    let mut rng = Rng::new(42);
    let cols = (WIDTH / CELL).ceil() as usize;
    let rows = (HEIGHT / CELL).ceil() as usize;
    let mut out = Vec::with_capacity(cols * rows + MARKS);
    for row in 0..rows {
        for col in 0..cols {
            let (x, y) = (col as f64 * CELL, row as f64 * CELL);
            out.push(Rect::new(
                x,
                y,
                (x + CELL + 0.6).min(WIDTH),
                (y + CELL + 0.6).min(HEIGHT),
            ));
        }
    }
    for _ in 0..MARKS {
        let x = rng.next() * WIDTH;
        let y = rng.next() * HEIGHT;
        let r = (rng.next() * 256.0).floor() / 8.0;
        if rng.next() < 0.6 {
            out.push(Rect::new(x - r, y - r, x + r, y + r));
        } else {
            let dx = rng.next() * 120.0 - 60.0;
            let dy = rng.next() * 120.0 - 60.0;
            out.push(Rect::new(
                x.min(x + dx) - r,
                y.min(y + dy) - r,
                x.max(x + dx) + r,
                y.max(y + dy) + r,
            ));
        }
    }
    out
}

fn limit(debug_ms: u64, release_ms: u64) -> Duration {
    Duration::from_millis(if cfg!(debug_assertions) {
        debug_ms
    } else {
        release_ms
    })
}

fn report(label: &str, spent: Duration, runs: usize) {
    eprintln!(
        "{label}: total {:.2} ms, per run {:.3} us",
        spent.as_secs_f64() * 1e3,
        spent.as_secs_f64() * 1e6 / runs as f64
    );
}

#[test]
fn starry_night_scale_timings() {
    let mut boxes: Vec<Option<Rect>> = starry_night_boxes().into_iter().map(Some).collect();
    let count = boxes.len();
    assert_eq!(count, 200_000);
    let mut stamp = Stamp {
        generation: 1,
        revision: 0,
    };

    let started = Instant::now();
    let mut index: Index<u32, u64> = Index::load(
        stamp,
        boxes
            .iter()
            .enumerate()
            .filter_map(|(i, b)| b.map(|b| (i as u32, b))),
    );
    let load = started.elapsed();
    report("bulk load 200k", load, 1);

    let mut rng = Rng::new(9);
    let mut into = Vec::new();
    let queries = 1000;
    let started = Instant::now();
    let mut found = 0;
    for _ in 0..queries {
        let (x, y) = (rng.next() * (WIDTH - 800.0), rng.next() * (HEIGHT - 600.0));
        let area = Rect::new(x, y, x + 800.0, y + 600.0);
        found += index.search(area, |slot| boxes[slot.index()], &mut into);
    }
    let region = started.elapsed();
    report("region query 800x600", region, queries);
    assert!(found > 0);

    let picks = 10_000;
    let started = Instant::now();
    let mut hits = 0;
    for _ in 0..picks {
        let p = Point::new(rng.next() * WIDTH, rng.next() * HEIGHT);
        let picked = index.pick(
            p,
            2.0,
            |slot| Some(slot.index()),
            |slot| boxes[slot.index()].is_some_and(|b| b.inflate(2.0, 2.0).contains(p)),
        );
        hits += usize::from(picked.is_some());
    }
    let hit = started.elapsed();
    report("hit query", hit, picks);
    assert!(hits > 0);

    let edits = 200;
    let mut now = Instant::now();
    let started = Instant::now();
    for step in 0..edits {
        let members: Vec<Slot> = (0..if step % 2 == 0 { 1000 } else { 30 })
            .map(|_| {
                index
                    .table()
                    .slot_of(&(rng.below(count) as u32))
                    .expect("slot")
            })
            .collect();
        stamp.revision += 1;
        now += Duration::from_millis(5);
        let edit = if step % 2 == 0 {
            let (dx, dy) = (rng.next() * 40.0 - 20.0, rng.next() * 40.0 - 20.0);
            for slot in &members {
                if let Some(b) = boxes[slot.index()].as_mut() {
                    *b = *b + kurbo::Vec2::new(dx, dy);
                }
            }
            Edit {
                key: step as u64,
                changes: Vec::new(),
                moves: vec![members.clone()],
                group: Some(GroupMove {
                    origin: step as u64,
                    members,
                    matrix: Affine::translate((dx, dy)),
                    margin: 0.0,
                }),
            }
        } else {
            for slot in &members {
                if let Some(b) = boxes[slot.index()].as_mut() {
                    b.x1 += 3.0;
                }
            }
            Edit {
                key: step as u64,
                changes: members.iter().map(|&s| Change::Reshaped(s)).collect(),
                moves: Vec::new(),
                group: None,
            }
        };
        index.apply(
            Arc::new(edit),
            Direction::Forward,
            stamp.revision,
            now,
            |slot| boxes[slot.index()],
        );
    }
    let incremental = started.elapsed();
    report(
        "incremental edit (1000-member move or 30 reshapes)",
        incremental,
        edits,
    );

    let started = Instant::now();
    let built = index.input(stamp, |slot| boxes[slot.index()]).build();
    let outcome = index.install(built, stamp, |slot| boxes[slot.index()]);
    let rebuild = started.elapsed();
    report("rebuild and install", rebuild, 1);
    assert_eq!(outcome, Install::Installed);

    boxes[0] = None;
    let area = Rect::new(-1e6, -1e6, 1e6, 1e6);
    let n = index.search(area, |slot| boxes[slot.index()], &mut into);
    assert_eq!(n, count - 1);

    assert!(load < limit(3_000, 400), "bulk load {load:?}");
    assert!(region < limit(16_000, 6_000), "region queries {region:?}");
    assert!(hit < limit(1_000, 300), "hit queries {hit:?}");
    assert!(
        incremental < limit(15_000, 2_500),
        "incremental edits {incremental:?}"
    );
    assert!(rebuild < limit(2_000, 250), "rebuild {rebuild:?}");
}
