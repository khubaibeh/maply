mod support;

use std::collections::HashSet;
use std::sync::Arc;
use std::time::Instant;

use kurbo::{Affine, Rect};
use mappd_index::index::{Change, Direction, Edit, GroupMove, Index, Stamp};
use mappd_index::slots::Slot;
use support::Rng;

const WEB: [u32; 61] = [
    613109348, 613109348, 3512617531, 2331903749, 2331903749, 1606223448, 2331903749, 2331903749,
    576349093, 2766189281, 33564627, 2766189281, 576349093, 916811325, 923898711, 917854943,
    1058583669, 917854943, 917854943, 917854943, 917854943, 2129567950, 3612572608, 3612572608,
    3612572608, 3869232916, 3869232916, 3869232916, 608802083, 3699962778, 2042385377, 2042385377,
    1421390091, 1421390091, 3119617862, 3408370827, 122512332, 122512332, 4005630039, 4005630039,
    4005630039, 4005630039, 2718301863, 2718301863, 2718301863, 177908369, 2704103723, 2704103723,
    2704103723, 2704103723, 2704103723, 2704103723, 2704103723, 57526413, 3132921522, 3132921522,
    3132921522, 3132921522, 906302532, 906302532, 906302532,
];

enum Step {
    Move {
        edit: Arc<Edit<u64>>,
        members: Vec<Slot>,
        dx: f64,
        dy: f64,
    },
    Reshape {
        edit: Arc<Edit<u64>>,
        before: Vec<Rect>,
    },
    Remove {
        edit: Arc<Edit<u64>>,
        before: Vec<Rect>,
    },
    Add {
        edit: Arc<Edit<u64>>,
        slot: Slot,
    },
}

struct World {
    rng: Rng,
    boxes: Vec<Option<Rect>>,
    index: Index<u32, u64>,
    queries: Vec<Rect>,
    next_key: u64,
    revision: u64,
    now: Instant,
}

impl World {
    fn fingerprint(&mut self) -> u32 {
        let mut hash: u32 = 2_166_136_261;
        let mut count: u32 = 0;
        let mut hits = Vec::new();
        for &area in &self.queries {
            let boxes = &self.boxes;
            self.index
                .search(area, |slot| boxes[slot.index()], &mut hits);
            for &id in &hits {
                hash ^= id;
                hash = hash.wrapping_mul(16_777_619);
                count += 1;
            }
        }
        hash ^ count
    }

    fn pick(&mut self, k: usize) -> Vec<Slot> {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for _ in 0..k {
            let at = self.rng.below(self.boxes.len());
            if self.boxes[at].is_none() || !seen.insert(at) {
                continue;
            }
            out.push(self.index.table().slot_of(&(at as u32)).expect("live slot"));
        }
        out
    }

    fn key(&mut self) -> u64 {
        self.next_key += 1;
        self.next_key
    }

    fn apply(&mut self, edit: &Arc<Edit<u64>>, direction: Direction) {
        self.revision += 1;
        let boxes = &self.boxes;
        self.index.apply(
            Arc::clone(edit),
            direction,
            self.revision,
            self.now,
            |slot| boxes[slot.index()],
        );
    }
}

#[test]
fn search_order_matches_the_web_index() {
    let mut rng = Rng::new(11);
    let mut boxes = Vec::new();
    for _ in 0..6000 {
        let x = rng.next() * 10_000.0;
        let y = rng.next() * 10_000.0;
        let w = 5.0 + rng.next() * 60.0;
        let h = 5.0 + rng.next() * 60.0;
        boxes.push(Some(Rect::new(x, y, x + w, y + h)));
    }
    let stamp = Stamp {
        generation: 1,
        revision: 0,
    };
    let index = Index::load(
        stamp,
        boxes
            .iter()
            .enumerate()
            .map(|(i, b)| (i as u32, b.expect("box"))),
    );
    let mut queries = Vec::new();
    for _ in 0..8 {
        let x = rng.next() * 10_000.0 - 500.0;
        let y = rng.next() * 10_000.0 - 500.0;
        queries.push(Rect::new(
            x,
            y,
            x + rng.next() * 2500.0,
            y + rng.next() * 2500.0,
        ));
    }
    let mut world = World {
        rng,
        boxes,
        index,
        queries,
        next_key: 0,
        revision: 0,
        now: Instant::now(),
    };
    let mut history: Vec<Step> = Vec::new();
    let mut out = vec![world.fingerprint()];
    for _ in 0..60 {
        let roll = world.rng.next();
        if roll < 0.35 {
            let k = 1 + world.rng.below(400);
            let members = world.pick(k);
            let dx = world.rng.next() * 400.0 - 200.0;
            let dy = world.rng.next() * 400.0 - 200.0;
            for slot in &members {
                let b = world.boxes[slot.index()].as_mut().expect("live");
                *b = Rect::new(b.x0 + dx, b.y0 + dy, b.x1 + dx, b.y1 + dy);
            }
            let key = world.key();
            let edit = Arc::new(Edit {
                key,
                changes: Vec::new(),
                moves: Vec::new(),
                group: Some(GroupMove {
                    origin: key,
                    members: members.clone(),
                    matrix: Affine::translate((dx, dy)),
                    margin: 0.0,
                }),
            });
            world.apply(&edit, Direction::Forward);
            history.push(Step::Move {
                edit,
                members,
                dx,
                dy,
            });
        } else if roll < 0.55 {
            let k = 1 + world.rng.below(30);
            let members = world.pick(k);
            let before: Vec<Rect> = members
                .iter()
                .map(|s| world.boxes[s.index()].expect("live"))
                .collect();
            let grow = world.rng.next() * 50.0;
            for slot in &members {
                let b = world.boxes[slot.index()].as_mut().expect("live");
                b.x1 += grow;
            }
            let edit = Arc::new(Edit {
                key: world.key(),
                changes: members.iter().map(|&s| Change::Reshaped(s)).collect(),
                moves: Vec::new(),
                group: None,
            });
            world.apply(&edit, Direction::Forward);
            history.push(Step::Reshape { edit, before });
        } else if roll < 0.72 {
            let k = if roll < 0.65 {
                1 + world.rng.below(20)
            } else {
                4000
            };
            let members = world.pick(k);
            let before: Vec<Rect> = members
                .iter()
                .map(|s| world.boxes[s.index()].expect("live"))
                .collect();
            for slot in &members {
                world.boxes[slot.index()] = None;
            }
            let edit = Arc::new(Edit {
                key: world.key(),
                changes: members.iter().map(|&s| Change::Removed(s)).collect(),
                moves: Vec::new(),
                group: None,
            });
            world.apply(&edit, Direction::Forward);
            history.push(Step::Remove { edit, before });
        } else if roll < 0.78 {
            let id = world.boxes.len() as u32;
            let x = world.rng.next() * 10_000.0;
            let y = world.rng.next() * 10_000.0;
            world.boxes.push(Some(Rect::new(x, y, x + 40.0, y + 40.0)));
            let slot = world.index.enter(id);
            let edit = Arc::new(Edit {
                key: world.key(),
                changes: vec![Change::Added(slot)],
                moves: Vec::new(),
                group: None,
            });
            world.apply(&edit, Direction::Forward);
            history.push(Step::Add { edit, slot });
        } else if let Some(last) = history.pop() {
            match last {
                Step::Move {
                    edit,
                    members,
                    dx,
                    dy,
                } => {
                    for slot in &members {
                        let b = world.boxes[slot.index()].as_mut().expect("live");
                        *b = Rect::new(b.x0 - dx, b.y0 - dy, b.x1 - dx, b.y1 - dy);
                    }
                    world.apply(&edit, Direction::Backward);
                }
                Step::Reshape { edit, before } | Step::Remove { edit, before } => {
                    for (change, b) in edit.changes.iter().zip(before) {
                        if let Change::Reshaped(slot) | Change::Removed(slot) = *change {
                            world.boxes[slot.index()] = Some(b);
                        }
                    }
                    world.apply(&edit, Direction::Backward);
                }
                Step::Add { edit, slot } => {
                    world.boxes[slot.index()] = None;
                    world.apply(&edit, Direction::Backward);
                }
            }
        }
        out.push(world.fingerprint());
    }
    assert_eq!(out, WEB);
}
