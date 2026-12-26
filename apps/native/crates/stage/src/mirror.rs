use std::collections::{HashMap, HashSet, VecDeque};

use kurbo::Rect;
use mappd_model::doc::{Canvas, Element};
use mappd_model::engine::Engine;
use mappd_raster::{
    Apply, AssetId, BOX_LIMIT, Bounds, Change, Chunk, Damage, Edit, Item, ItemId, Shape, Translate,
};

use crate::bounds::ContentBounds;
use crate::mapping::{item_of, shape_rect};
use crate::port::Port;

pub const PUT_CHUNK: usize = 2000;
pub const ID_CHUNK: usize = 20_000;

#[derive(Clone, Debug, PartialEq)]
struct Entry {
    item: Option<Item>,
    rect: Option<Rect>,
}

impl Entry {
    fn of(element: &Element) -> Entry {
        Entry {
            item: item_of(element),
            rect: shape_rect(element),
        }
    }
}

#[derive(Debug)]
enum Op {
    Put(Item),
    Remove(ItemId),
}

#[derive(Debug)]
enum Work {
    Reset {
        target: u64,
        items: Vec<Item>,
        at: usize,
        started: bool,
    },
    Change {
        target: u64,
        ops: Vec<Op>,
        at: usize,
    },
    Shift {
        target: u64,
        ids: Vec<ItemId>,
        dx: f64,
        dy: f64,
        at: usize,
    },
}

#[derive(Debug, PartialEq)]
pub enum Synced {
    Same,
    Change(Change),
}

#[derive(Debug, Default)]
pub struct Mirror {
    generation: Option<u64>,
    canvas: Option<Canvas>,
    revision: u64,
    sent: u64,
    entries: HashMap<String, Entry>,
    order: Vec<String>,
    bounds: ContentBounds,
    assets: Vec<AssetId>,
    queue: VecDeque<Work>,
}

fn shift_of(before: &Item, after: &Item) -> Option<(f64, f64)> {
    let (dx, dy) = match (&before.shape, &after.shape) {
        (Shape::Rect { rect: a, .. }, Shape::Rect { rect: b, .. })
        | (Shape::Text { rect: a, .. }, Shape::Text { rect: b, .. })
        | (Shape::Image { rect: a, .. }, Shape::Image { rect: b, .. }) => (b.x - a.x, b.y - a.y),
        (Shape::Circle { cx: ax, cy: ay, .. }, Shape::Circle { cx: bx, cy: by, .. })
        | (Shape::Path { x: ax, y: ay, .. }, Shape::Path { x: bx, y: by, .. }) => {
            (bx - ax, by - ay)
        }
        _ => return None,
    };
    (before.translated(dx, dy) == *after).then_some((dx, dy))
}

fn assets_of<'a>(entries: impl Iterator<Item = &'a Entry>) -> Vec<AssetId> {
    let mut seen = HashSet::new();
    entries
        .filter_map(|e| match &e.item {
            Some(Item {
                shape: Shape::Image {
                    asset: Some(id), ..
                },
                ..
            }) => Some(id.clone()),
            _ => None,
        })
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

impl Mirror {
    pub fn new() -> Mirror {
        Mirror::default()
    }

    pub fn generation(&self) -> Option<u64> {
        self.generation
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn is_idle(&self) -> bool {
        self.queue.is_empty()
    }

    pub fn pending(&self) -> usize {
        self.queue.len()
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn content(&self) -> Option<Rect> {
        self.bounds.rect()
    }

    pub fn assets(&self) -> &[AssetId] {
        &self.assets
    }

    pub fn item(&self, id: &str) -> Option<&Item> {
        self.entries.get(id).and_then(|e| e.item.as_ref())
    }

    pub fn sync(&mut self, engine: &dyn Engine) -> Synced {
        let doc = engine.doc();
        let generation = doc.generation;
        let revision = engine.stamp().revision;
        let canvas_changed = self.canvas.as_ref() != Some(&doc.canvas);
        self.canvas = Some(doc.canvas);
        let mut next = HashMap::with_capacity(self.entries.len());
        let mut order = Vec::with_capacity(self.entries.len());
        engine.paint_order(&mut |element| {
            order.push(element.id.0.clone());
            next.insert(element.id.0.clone(), Entry::of(element));
        });
        if self.generation != Some(generation) {
            self.generation = Some(generation);
            self.entries = next;
            self.order = order;
            self.revision = revision;
            self.snapshot();
            return Synced::Change(Change::Load { generation });
        }
        let mut pairs: Vec<(Option<Entry>, Option<&Entry>)> = Vec::new();
        let mut ids = Vec::new();
        for id in &order {
            let after = &next[id];
            match self.entries.get(id) {
                Some(before) if before == after => {}
                before => {
                    ids.push(ItemId::new(id));
                    pairs.push((before.cloned(), Some(after)));
                }
            }
        }
        let mut gone: Vec<&String> = self
            .entries
            .keys()
            .filter(|id| !next.contains_key(*id))
            .collect();
        gone.sort();
        for id in gone {
            ids.push(ItemId::new(id));
            pairs.push((self.entries.get(id).cloned(), None));
        }
        if pairs.is_empty() {
            self.entries = next;
            self.order = order;
            return Synced::Same;
        }
        self.revision = revision;
        let target = revision;
        let shift = self.shift(&pairs);
        let mut rescan = shift.is_some();
        for (before, after) in &pairs {
            if rescan {
                break;
            }
            rescan = !self.bounds.place(
                before.as_ref().and_then(|e| e.rect),
                after.and_then(|e| e.rect),
            );
        }
        let damage = match shift {
            Some((dx, dy)) => {
                let boxed = !canvas_changed && ids.len() > BOX_LIMIT;
                let moved = pairs
                    .iter()
                    .filter_map(|(_, after)| after.and_then(|e| e.item.as_ref()))
                    .map(Item::paint_bounds)
                    .reduce(|a, b| a.union(&b))
                    .unwrap_or(Bounds::new(0.0, 0.0, 0.0, 0.0));
                self.queue.push_back(Work::Shift {
                    target,
                    ids: ids.clone(),
                    dx,
                    dy,
                    at: 0,
                });
                if boxed {
                    Damage::shifted(moved, 0.0, 0.0, dx, dy)
                } else {
                    Damage::of_changes(pairs.iter().map(|(b, a)| {
                        (
                            b.as_ref().and_then(|e| e.item.as_ref()),
                            a.and_then(|e| e.item.as_ref()),
                        )
                    }))
                }
            }
            None => {
                let damage = Damage::of_changes(pairs.iter().map(|(b, a)| {
                    (
                        b.as_ref().and_then(|e| e.item.as_ref()),
                        a.and_then(|e| e.item.as_ref()),
                    )
                }));
                let ops = pairs
                    .iter()
                    .filter_map(|(before, after)| match after.and_then(|e| e.item.clone()) {
                        Some(item) => Some(Op::Put(item)),
                        None => before
                            .as_ref()
                            .and_then(|e| e.item.as_ref())
                            .map(|item| Op::Remove(item.id.clone())),
                    })
                    .collect();
                self.queue.push_back(Work::Change { target, ops, at: 0 });
                damage
            }
        };
        self.entries = next;
        self.order = order;
        if rescan {
            self.bounds = ContentBounds::scan(self.entries.values().filter_map(|e| e.rect));
        }
        self.assets = assets_of(self.entries.values());
        Synced::Change(Change::Edit(Edit {
            revision: target,
            damage,
            ids,
        }))
    }

    fn shift(&self, pairs: &[(Option<Entry>, Option<&Entry>)]) -> Option<(f64, f64)> {
        let mut found = None;
        for (before, after) in pairs {
            let (Some(Some(b)), Some(Some(a))) = (
                before.as_ref().map(|e| e.item.as_ref()),
                after.map(|e| e.item.as_ref()),
            ) else {
                return None;
            };
            let d = shift_of(b, a)?;
            if found.is_some_and(|f| f != d) {
                return None;
            }
            found = Some(d);
        }
        found
    }

    pub fn snapshot(&mut self) {
        self.sent = 0;
        self.queue.clear();
        self.bounds = ContentBounds::scan(self.entries.values().filter_map(|e| e.rect));
        self.assets = assets_of(self.entries.values());
        let items = self
            .order
            .iter()
            .filter_map(|id| self.entries.get(id).and_then(|e| e.item.clone()))
            .collect();
        self.queue.push_back(Work::Reset {
            target: self.revision,
            items,
            at: 0,
            started: false,
        });
    }

    pub fn pump(&mut self, port: &mut Port, more: &mut dyn FnMut() -> bool) -> bool {
        let Some(generation) = self.generation else {
            return false;
        };
        let mut sent = false;
        while more() {
            let Some(work) = self.queue.front_mut() else {
                break;
            };
            let base = self.sent;
            let (apply, done) = match work {
                Work::Reset {
                    target,
                    items,
                    at,
                    started,
                } => {
                    if !*started {
                        port.reset(generation, 0);
                        *started = true;
                    }
                    let end = items.len().min(*at + PUT_CHUNK);
                    let put = items[*at..end].to_vec();
                    *at = end;
                    let done = end >= items.len();
                    (
                        Apply {
                            generation,
                            revision: if done { *target } else { 0 },
                            chunk: if done { Chunk::Last } else { Chunk::More },
                            put,
                            remove: Vec::new(),
                            translate: None,
                        },
                        done.then_some(*target),
                    )
                }
                Work::Change { target, ops, at } => {
                    let end = ops.len().min(*at + PUT_CHUNK);
                    let mut put = Vec::new();
                    let mut remove = Vec::new();
                    for op in &ops[*at..end] {
                        match op {
                            Op::Put(item) => put.push(item.clone()),
                            Op::Remove(id) => remove.push(id.clone()),
                        }
                    }
                    *at = end;
                    let done = end >= ops.len();
                    (
                        Apply {
                            generation,
                            revision: if done { *target } else { base },
                            chunk: if done { Chunk::Last } else { Chunk::More },
                            put,
                            remove,
                            translate: None,
                        },
                        done.then_some(*target),
                    )
                }
                Work::Shift {
                    target,
                    ids,
                    dx,
                    dy,
                    at,
                } => {
                    let end = ids.len().min(*at + ID_CHUNK);
                    let chunk = ids[*at..end].to_vec();
                    *at = end;
                    let done = end >= ids.len();
                    (
                        Apply {
                            generation,
                            revision: if done { *target } else { base },
                            chunk: if done { Chunk::Last } else { Chunk::More },
                            put: Vec::new(),
                            remove: Vec::new(),
                            translate: Some(Translate {
                                ids: chunk,
                                dx: *dx,
                                dy: *dy,
                            }),
                        },
                        done.then_some(*target),
                    )
                }
            };
            port.apply(apply);
            sent = true;
            if let Some(target) = done {
                self.sent = target;
                self.queue.pop_front();
            }
        }
        sent
    }
}
