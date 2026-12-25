mod support;

use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};

use kurbo::{Affine, Point, Rect};
use mappd_index::index::{
    BuiltIndex, Change, Direction, Edit, GroupMove, Index, IndexInput, Install, Stamp,
};
use mappd_index::slots::Slot;
use support::Rng;

#[derive(Clone, Copy, Debug)]
struct Shape {
    cx: f64,
    cy: f64,
    w: f64,
    h: f64,
    angle: f64,
    order: u64,
    locked: bool,
    visible: bool,
}

impl Shape {
    fn bounds(&self) -> Rect {
        let (sin, cos) = self.angle.to_radians().sin_cos();
        let ex = (cos.abs() * self.w + sin.abs() * self.h) / 2.0;
        let ey = (sin.abs() * self.w + cos.abs() * self.h) / 2.0;
        Rect::new(self.cx - ex, self.cy - ey, self.cx + ex, self.cy + ey)
    }

    fn hits(&self, p: Point, tolerance: f64) -> bool {
        let (sin, cos) = self.angle.to_radians().sin_cos();
        let (dx, dy) = (p.x - self.cx, p.y - self.cy);
        let lx = dx * cos + dy * sin;
        let ly = -dx * sin + dy * cos;
        lx.abs() <= self.w / 2.0 + tolerance && ly.abs() <= self.h / 2.0 + tolerance
    }

    fn shifted(self, dx: f64, dy: f64) -> Self {
        Self {
            cx: self.cx + dx,
            cy: self.cy + dy,
            ..self
        }
    }
}

struct Entry {
    edit: Arc<Edit<u64>>,
    before: Vec<(Slot, Option<Shape>)>,
    after: Vec<(Slot, Option<Shape>)>,
}

struct Doc {
    shapes: Vec<Option<Shape>>,
    index: Index<u32, u64>,
    history: Vec<Entry>,
    redo: Vec<Entry>,
    generation: u64,
    revision: u64,
    next_key: u64,
    next_order: u64,
    now: Instant,
}

impl Doc {
    fn load(shapes: Vec<Shape>) -> Self {
        let next_order = shapes.len() as u64;
        let stamp = Stamp {
            generation: 1,
            revision: 0,
        };
        let index = Index::load(
            stamp,
            shapes
                .iter()
                .enumerate()
                .map(|(i, s)| (i as u32, s.bounds())),
        );
        Self {
            shapes: shapes.into_iter().map(Some).collect(),
            index,
            history: Vec::new(),
            redo: Vec::new(),
            generation: 1,
            revision: 0,
            next_key: 0,
            next_order,
            now: Instant::now(),
        }
    }

    fn stamp(&self) -> Stamp {
        Stamp {
            generation: self.generation,
            revision: self.revision,
        }
    }

    fn key(&mut self) -> u64 {
        self.next_key += 1;
        self.next_key
    }

    fn put(&mut self, slot: Slot, shape: Option<Shape>) {
        if self.shapes.len() <= slot.index() {
            self.shapes.resize(slot.index() + 1, None);
        }
        self.shapes[slot.index()] = shape;
    }

    fn run(&mut self, edit: Arc<Edit<u64>>, direction: Direction) {
        self.revision += 1;
        self.now += Duration::from_millis(7);
        let shapes = &self.shapes;
        self.index
            .apply(edit, direction, self.revision, self.now, |slot| {
                shapes[slot.index()].map(|s| s.bounds())
            });
    }

    fn commit(&mut self, edit: Edit<u64>, after: Vec<(Slot, Option<Shape>)>) {
        let before = after
            .iter()
            .map(|&(slot, _)| (slot, self.shapes.get(slot.index()).copied().flatten()))
            .collect();
        for &(slot, shape) in &after {
            self.put(slot, shape);
        }
        let edit = Arc::new(edit);
        self.run(Arc::clone(&edit), Direction::Forward);
        self.history.push(Entry {
            edit,
            before,
            after,
        });
        self.redo.clear();
    }

    fn undo(&mut self) {
        let Some(entry) = self.history.pop() else {
            return;
        };
        for &(slot, shape) in &entry.before {
            self.put(slot, shape);
        }
        self.run(Arc::clone(&entry.edit), Direction::Backward);
        self.redo.push(entry);
    }

    fn redo(&mut self) {
        let Some(entry) = self.redo.pop() else {
            return;
        };
        for &(slot, shape) in &entry.after {
            self.put(slot, shape);
        }
        self.run(Arc::clone(&entry.edit), Direction::Forward);
        self.history.push(entry);
    }

    fn live(&self, slot: Slot) -> Option<Shape> {
        self.shapes[slot.index()]
    }

    fn pick_some(&self, rng: &mut Rng, max: usize) -> Vec<Slot> {
        let n = 1 + rng.below(max);
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for _ in 0..n {
            let at = rng.below(self.shapes.len());
            if self.shapes[at].is_some_and(|s| !s.locked) && seen.insert(at) {
                out.push(self.index.table().slot_of(&(at as u32)).expect("slot"));
            }
        }
        out
    }

    fn move_by(&mut self, members: Vec<Slot>, dx: f64, dy: f64, origin: Option<u64>) -> u64 {
        let key = self.key();
        let after = members
            .iter()
            .map(|&slot| (slot, self.live(slot).map(|s| s.shifted(dx, dy))))
            .collect();
        let compact = members.len() >= 500;
        let edit = Edit {
            key,
            changes: if compact {
                Vec::new()
            } else {
                members.iter().map(|&s| Change::Reshaped(s)).collect()
            },
            moves: if compact {
                vec![members.clone()]
            } else {
                Vec::new()
            },
            group: Some(GroupMove {
                origin: origin.unwrap_or(key),
                members,
                matrix: Affine::translate((dx, dy)),
                margin: 0.0,
            }),
        };
        self.commit(edit, after);
        key
    }

    fn reshape(&mut self, members: Vec<Slot>, change: impl Fn(Shape) -> Shape) {
        let after = members
            .iter()
            .map(|&slot| (slot, self.live(slot).map(&change)))
            .collect();
        let edit = Edit {
            key: self.key(),
            changes: members.iter().map(|&s| Change::Reshaped(s)).collect(),
            moves: Vec::new(),
            group: None,
        };
        self.commit(edit, after);
    }

    fn reorder(&mut self, members: Vec<Slot>, rng: &mut Rng) {
        let after = members
            .iter()
            .map(|&slot| {
                (
                    slot,
                    self.live(slot).map(|s| Shape {
                        order: rng.below(40) as u64 * 100,
                        ..s
                    }),
                )
            })
            .collect();
        let edit = Edit {
            key: self.key(),
            changes: members.iter().map(|&s| Change::Restyled(s)).collect(),
            moves: Vec::new(),
            group: None,
        };
        self.commit(edit, after);
    }

    fn add(&mut self, rng: &mut Rng) {
        let id = self.index.table().len() as u32;
        let slot = self.index.enter(id);
        self.next_order += 1;
        let shape = Shape {
            cx: rng.next() * 10_000.0,
            cy: rng.next() * 10_000.0,
            w: 40.0,
            h: 40.0,
            angle: 0.0,
            order: self.next_order,
            locked: false,
            visible: true,
        };
        let edit = Edit {
            key: self.key(),
            changes: vec![Change::Added(slot)],
            moves: Vec::new(),
            group: None,
        };
        self.commit(edit, vec![(slot, Some(shape))]);
    }

    fn remove(&mut self, members: Vec<Slot>) {
        let after = members.iter().map(|&slot| (slot, None)).collect();
        let edit = Edit {
            key: self.key(),
            changes: members.iter().map(|&s| Change::Removed(s)).collect(),
            moves: Vec::new(),
            group: None,
        };
        self.commit(edit, after);
    }

    fn gesture(&mut self, members: Vec<Slot>) {
        let first = self.move_by(members.clone(), 30.0, -12.0, None);
        self.move_by(members.clone(), 25.0, -8.0, None);
        let second = self.history.pop().expect("second");
        let first_entry = self.history.pop().expect("first");
        let merged = Edit {
            key: self.key(),
            changes: first_entry.edit.changes.clone(),
            moves: first_entry.edit.moves.clone(),
            group: Some(GroupMove {
                origin: first,
                members,
                matrix: Affine::translate((25.0, -8.0)) * Affine::translate((30.0, -12.0)),
                margin: 0.0,
            }),
        };
        self.history.push(Entry {
            edit: Arc::new(merged),
            before: first_entry.before,
            after: second.after,
        });
    }

    fn input(&self) -> IndexInput {
        let shapes = &self.shapes;
        self.index.input(self.stamp(), |slot| {
            shapes[slot.index()].map(|s| s.bounds())
        })
    }

    fn install(&mut self, built: BuiltIndex) -> Install {
        let stamp = self.stamp();
        let shapes = &self.shapes;
        let outcome = self.index.install(built, stamp, |slot| {
            shapes[slot.index()].map(|s| s.bounds())
        });
        let start = self.now;
        let mut tick = start;
        self.index.replay(
            Duration::from_millis(1),
            || {
                tick += Duration::from_micros(300);
                tick
            },
            |slot| shapes[slot.index()].map(|s| s.bounds()),
        );
        outcome
    }

    fn brute_search(&self, area: Rect) -> Vec<u32> {
        let mut out: Vec<u32> = self
            .shapes
            .iter()
            .enumerate()
            .filter_map(|(i, s)| s.map(|s| (i, s.bounds())))
            .filter(|(_, b)| {
                !(b.x0 > area.x1 || b.x1 < area.x0 || b.y0 > area.y1 || b.y1 < area.y0)
            })
            .map(|(i, _)| *self.index.table().id(self.slot(i)))
            .collect();
        out.sort_unstable();
        out
    }

    fn slot(&self, at: usize) -> Slot {
        self.index.table().slot_of(&(at as u32)).expect("slot")
    }

    fn brute_pick(&self, p: Point, tolerance: f64) -> Option<u32> {
        self.shapes
            .iter()
            .enumerate()
            .filter_map(|(i, s)| s.map(|s| (i as u32, s)))
            .filter(|(_, s)| s.visible && !s.locked && s.hits(p, tolerance))
            .max_by_key(|&(id, s)| (s.order, id))
            .map(|(id, _)| id)
    }

    fn check(&mut self, rng: &mut Rng, rounds: usize) {
        let mut into = Vec::new();
        for _ in 0..rounds {
            let x = rng.next() * 10_000.0 - 500.0;
            let y = rng.next() * 10_000.0 - 500.0;
            let area = Rect::new(x, y, x + rng.next() * 1500.0, y + rng.next() * 1500.0);
            let shapes = &self.shapes;
            self.index.search(
                area,
                |slot| shapes[slot.index()].map(|s| s.bounds()),
                &mut into,
            );
            into.sort_unstable();
            assert_eq!(into, self.brute_search(area));
        }
        for _ in 0..rounds {
            let p = Point::new(rng.next() * 10_000.0, rng.next() * 10_000.0);
            let shapes = &self.shapes;
            let picked = self.index.pick(
                p,
                2.0,
                |slot| {
                    shapes[slot.index()]
                        .filter(|s| s.visible && !s.locked)
                        .map(|s| s.order)
                },
                |slot| shapes[slot.index()].is_some_and(|s| s.hits(p, 2.0)),
            );
            assert_eq!(picked, self.brute_pick(p, 2.0));
        }
    }
}

fn make_shapes(count: usize, seed: u32) -> Vec<Shape> {
    let mut rng = Rng::new(seed);
    (0..count)
        .map(|i| Shape {
            cx: 120.0 + rng.next() * 9760.0,
            cy: 120.0 + rng.next() * 9760.0,
            w: 5.0 + rng.next() * 60.0,
            h: 5.0 + rng.next() * 60.0,
            angle: 0.0,
            order: i as u64,
            locked: i % 97 == 0,
            visible: i % 89 != 0,
        })
        .collect()
}

#[test]
fn match_a_brute_force_scan_through_groups_forest_undo_and_installs() {
    let mut rng = Rng::new(7);
    let mut doc = Doc::load(make_shapes(3000, 3));
    let mut pending: Option<IndexInput> = None;
    let mut outcomes = Vec::new();
    doc.check(&mut rng, 12);
    for _ in 0..400 {
        let roll = rng.next();
        if roll < 0.3 {
            let max = if rng.next() < 0.2 { 2000 } else { 50 };
            let members = doc.pick_some(&mut rng, max);
            let (dx, dy) = (rng.next() * 400.0 - 200.0, rng.next() * 400.0 - 200.0);
            doc.move_by(members, dx, dy, None);
        } else if roll < 0.4 {
            let members = doc.pick_some(&mut rng, 30);
            let w = 10.0 + rng.next() * 50.0;
            doc.reshape(members, |s| Shape { w, ..s });
        } else if roll < 0.45 {
            doc.add(&mut rng);
        } else if roll < 0.49 {
            let members = doc.pick_some(&mut rng, 20);
            doc.remove(members);
        } else if roll < 0.51 {
            let members = doc.pick_some(&mut rng, 5000);
            doc.remove(members);
        } else if roll < 0.54 {
            let members = doc.pick_some(&mut rng, 10);
            doc.reorder(members, &mut rng);
        } else if roll < 0.72 {
            doc.undo();
        } else if roll < 0.82 {
            doc.redo();
        } else if roll < 0.9 {
            if pending.is_none() {
                pending = Some(doc.input());
            }
        } else if let Some(input) = pending.take() {
            outcomes.push(doc.install(input.build()));
        } else {
            let members = doc.pick_some(&mut rng, 40);
            doc.gesture(members);
        }
        doc.check(&mut rng, 4);
        assert!(doc.index.forest_len() <= 4);
        assert!(doc.index.group_count() <= 16);
    }
    assert!(outcomes.contains(&Install::Installed));
}

#[test]
fn match_a_brute_force_scan_with_turned_shapes_through_turns_moves_and_undo() {
    let mut rng = Rng::new(17);
    let shapes = make_shapes(3000, 3)
        .into_iter()
        .enumerate()
        .map(|(i, s)| {
            if i % 2 == 0 {
                Shape {
                    angle: (i % 170) as f64 + 5.0,
                    ..s
                }
            } else {
                s
            }
        })
        .collect();
    let mut doc = Doc::load(shapes);
    doc.check(&mut rng, 12);
    for _ in 0..200 {
        let roll = rng.next();
        let max = if rng.next() < 0.1 { 2500 } else { 30 };
        let members = doc.pick_some(&mut rng, max);
        if roll < 0.3 {
            let by = rng.next() * 360.0 - 180.0;
            doc.reshape(members, |s| Shape {
                angle: s.angle + by,
                ..s
            });
        } else if roll < 0.45 {
            let to = if rng.next() < 0.3 {
                0.0
            } else {
                rng.next() * 360.0 - 180.0
            };
            doc.reshape(members, |s| Shape { angle: to, ..s });
        } else if roll < 0.6 {
            let (dx, dy) = (rng.next() * 400.0 - 200.0, rng.next() * 400.0 - 200.0);
            doc.move_by(members, dx, dy, None);
        } else if roll < 0.7 {
            let w = 10.0 + rng.next() * 50.0;
            doc.reshape(members, |s| Shape { w, ..s });
        } else if roll < 0.85 {
            doc.undo();
        } else {
            doc.redo();
        }
        doc.check(&mut rng, 4);
    }
}

#[test]
fn search_capped_stops_at_the_limit() {
    let mut doc = Doc::load(make_shapes(3000, 5));
    let area = Rect::new(0.0, 0.0, 10_000.0, 10_000.0);
    let shapes = &doc.shapes;
    let mut into = Vec::new();
    let count = doc.index.search_capped(
        area,
        25,
        |slot| shapes[slot.index()].map(|s| s.bounds()),
        &mut into,
    );
    assert_eq!(count, 25);
    assert_eq!(into.len(), 25);
}

#[test]
fn pick_breaks_order_ties_by_the_larger_id() {
    let shape = Shape {
        cx: 50.0,
        cy: 50.0,
        w: 20.0,
        h: 20.0,
        angle: 0.0,
        order: 7,
        locked: false,
        visible: true,
    };
    let mut doc = Doc::load(vec![shape, shape, Shape { order: 3, ..shape }]);
    let shapes = &doc.shapes;
    let picked = doc.index.pick(
        Point::new(50.0, 50.0),
        0.0,
        |slot| shapes[slot.index()].map(|s| s.order),
        |slot| shapes[slot.index()].is_some_and(|s| s.hits(Point::new(50.0, 50.0), 0.0)),
    );
    assert_eq!(picked, Some(1));
}

#[test]
fn install_rejects_builds_from_another_generation_or_the_future() {
    let mut doc = Doc::load(make_shapes(200, 9));
    let input = doc.input();
    let stamp = Stamp {
        generation: 2,
        revision: 0,
    };
    let shapes = &doc.shapes;
    let bounds = |slot: Slot| shapes[slot.index()].map(|s| s.bounds());
    assert_eq!(
        doc.index.install(input.build(), stamp, bounds),
        Install::Stale
    );
}

#[test]
fn heavy_logs_defer_installs_to_a_budgeted_replay() {
    let mut rng = Rng::new(23);
    let mut doc = Doc::load(make_shapes(3000, 11));
    let first = doc.input();
    let second = doc.input();
    let members = (0..2600)
        .map(|at| doc.slot(at))
        .filter(|&slot| doc.live(slot).is_some_and(|s| !s.locked))
        .collect();
    doc.remove(members);
    let members = doc.pick_some(&mut rng, 200);
    doc.move_by(members, 40.0, 40.0, None);
    assert!(doc.index.replay_cost() > 512);
    assert_eq!(doc.install(first.build()), Install::OverCap);
    assert!(!doc.index.has_pending());
    let stamp = doc.stamp();
    let shapes = &doc.shapes;
    let bounds = |slot: Slot| shapes[slot.index()].map(|s| s.bounds());
    assert_eq!(
        doc.index.install(second.build(), stamp, bounds),
        Install::OverCap
    );
    assert!(doc.index.has_pending());
    let mut tick = doc.now;
    while doc.index.has_pending() {
        doc.index.replay(
            Duration::from_millis(1),
            || {
                tick += Duration::from_micros(600);
                tick
            },
            bounds,
        );
    }
    doc.check(&mut rng, 40);
}

#[test]
fn pick_breaks_ties_by_utf16_order_as_js_does() {
    let astral = "shape_\u{1F600}".to_owned();
    let high = "shape_\u{FF61}".to_owned();
    assert!(astral > high);
    let area = Rect::new(0.0, 0.0, 20.0, 20.0);
    let stamp = Stamp {
        generation: 1,
        revision: 0,
    };
    for ids in [
        vec![astral.clone(), high.clone()],
        vec![high.clone(), astral.clone()],
    ] {
        let mut index: Index<String, u64> =
            Index::load(stamp, ids.iter().map(|id| (id.clone(), area)));
        let picked = index.pick(
            Point::new(10.0, 10.0),
            0.0,
            |_| Some("a0".to_owned()),
            |_| true,
        );
        assert_eq!(picked.as_ref(), Some(&high));
    }
}

#[test]
fn js_order_compares_utf16_code_units() {
    use mappd_index::order::JsOrder;
    use std::cmp::Ordering;
    assert_eq!("\u{1F600}".js_cmp("\u{FF61}"), Ordering::Less);
    assert_eq!("\u{FF61}".js_cmp("\u{1F600}"), Ordering::Greater);
    assert_eq!("abc".js_cmp("abd"), Ordering::Less);
    assert_eq!("ab".js_cmp("abc"), Ordering::Less);
    assert_eq!("é".js_cmp("é"), Ordering::Equal);
}

fn everything() -> Rect {
    Rect::new(-1.0e6, -1.0e6, 1.0e6, 1.0e6)
}

#[test]
fn search_capped_holds_the_limit_across_forest_trees() {
    let mut doc = Doc::load(make_shapes(400, 31));
    for (from, to) in [(0, 120), (120, 180), (180, 210)] {
        let members = (from..to).map(|at| doc.slot(at)).collect();
        doc.reshape(members, |s| Shape { w: s.w + 3.0, ..s });
    }
    assert!(doc.index.forest_len() >= 3);
    let shapes = &doc.shapes;
    let bounds = |slot: Slot| shapes[slot.index()].map(|s| s.bounds());
    let mut all = Vec::new();
    let total = doc.index.search(everything(), bounds, &mut all);
    assert_eq!(total, 400);
    let mut into = Vec::new();
    for limit in 1..=total {
        let count = doc
            .index
            .search_capped(everything(), limit, bounds, &mut into);
        assert_eq!(count, limit);
        assert_eq!(into, all[..limit]);
    }
}

#[test]
fn edits_after_a_halted_capped_search_stay_in_the_index() {
    let mut rng = Rng::new(37);
    let mut doc = Doc::load(make_shapes(400, 33));
    let first = (0..50).map(|at| doc.slot(at)).collect();
    doc.reshape(first, |s| Shape { w: s.w + 5.0, ..s });
    let shapes = &doc.shapes;
    let mut into = Vec::new();
    let count = doc.index.search_capped(
        everything(),
        1,
        |slot| shapes[slot.index()].map(|s| s.bounds()),
        &mut into,
    );
    assert_eq!(count, 1);
    let moved: Vec<Slot> = (50..80).map(|at| doc.slot(at)).collect();
    doc.reshape(moved.clone(), |s| s.shifted(2500.0, 1500.0));
    let shapes = &doc.shapes;
    for slot in moved {
        let area = doc.live(slot).expect("live").bounds();
        doc.index.search(
            area,
            |slot| shapes[slot.index()].map(|s| s.bounds()),
            &mut into,
        );
        assert!(into.contains(doc.index.table().id(slot)));
    }
    doc.check(&mut rng, 40);
}

#[test]
fn a_slot_twice_in_one_edit_keeps_older_forest_trees_whole() {
    let mut rng = Rng::new(41);
    let mut doc = Doc::load(make_shapes(400, 35));
    let (a, b) = (doc.slot(0), doc.slot(1));
    doc.reshape(vec![a, b], |s| s.shifted(500.0, 500.0));
    let after = vec![(a, doc.live(a).map(|s| s.shifted(40.0, 0.0)))];
    let edit = Edit {
        key: doc.key(),
        changes: vec![Change::Reshaped(a), Change::Reshaped(a)],
        moves: vec![vec![a]],
        group: None,
    };
    doc.commit(edit, after);
    let area = doc.live(a).expect("live").bounds();
    let shapes = &doc.shapes;
    let mut hits = Vec::new();
    doc.index.search(
        area,
        |slot| shapes[slot.index()].map(|s| s.bounds()),
        &mut hits,
    );
    let unique: HashSet<_> = hits.iter().collect();
    assert!(hits.contains(doc.index.table().id(a)));
    assert_eq!(unique.len(), hits.len());
    let b_id = *doc.index.table().id(b);
    let found = |doc: &mut Doc| {
        let area = doc.live(b).expect("live").bounds();
        let shapes = &doc.shapes;
        let mut into = Vec::new();
        doc.index.search(
            area,
            |slot| shapes[slot.index()].map(|s| s.bounds()),
            &mut into,
        );
        into.contains(&b_id)
    };
    assert!(found(&mut doc));
    let other = vec![doc.slot(5)];
    doc.reshape(other, |s| Shape { h: s.h + 2.0, ..s });
    assert!(found(&mut doc));
    doc.undo();
    doc.undo();
    assert!(found(&mut doc));
    doc.check(&mut rng, 40);
}

#[test]
fn a_log_trim_drops_a_pending_replay_and_keeps_results_right() {
    let mut rng = Rng::new(43);
    let mut doc = Doc::load(make_shapes(3000, 13));
    let first = doc.input();
    let second = doc.input();
    let members = (0..2600)
        .map(|at| doc.slot(at))
        .filter(|&slot| doc.live(slot).is_some_and(|s| !s.locked))
        .collect();
    doc.remove(members);
    assert!(doc.index.replay_cost() > 512);
    assert_eq!(doc.install(first.build()), Install::OverCap);
    let stamp = doc.stamp();
    let shapes = &doc.shapes;
    assert_eq!(
        doc.index
            .install(second.build(), stamp, |slot| shapes[slot.index()]
                .map(|s| s.bounds())),
        Install::OverCap
    );
    assert!(doc.index.has_pending());
    let busy = doc.slot(2900);
    for step in 0..4200 {
        let dx = if step % 2 == 0 { 3.0 } else { -3.0 };
        doc.reshape(vec![busy], |s| s.shifted(dx, 0.0));
    }
    let shapes = &doc.shapes;
    let bounds = |slot: Slot| shapes[slot.index()].map(|s| s.bounds());
    let mut tick = doc.now;
    assert!(doc.index.replay(
        Duration::from_millis(1),
        || {
            tick += Duration::from_micros(300);
            tick
        },
        bounds,
    ));
    assert!(!doc.index.has_pending());
    doc.check(&mut rng, 40);
    let fresh = doc.input();
    let stamp = doc.stamp();
    let shapes = &doc.shapes;
    assert_eq!(
        doc.index
            .install(fresh.build(), stamp, |slot| shapes[slot.index()]
                .map(|s| s.bounds())),
        Install::Installed
    );
    doc.check(&mut rng, 40);
}
