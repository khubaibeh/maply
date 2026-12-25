use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use crate::item::{Bounds, Item, ItemId};

const CELL: f64 = 512.0;
const BIG_CELLS: i64 = 64;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Stats {
    pub rebuilds: u64,
    pub patches: u64,
}

#[derive(Clone, Debug, Default)]
pub struct Index {
    items: Vec<Arc<Item>>,
    boxes: Vec<Bounds>,
    cells: HashMap<(i64, i64), Vec<u32>>,
    big: Vec<u32>,
    bounds: Option<Bounds>,
}

enum Pending {
    Rebuild,
    Patch(HashSet<ItemId>),
}

pub struct Scene {
    items: HashMap<ItemId, Arc<Item>>,
    index: Arc<Index>,
    pending: Pending,
    stats: Stats,
}

impl Default for Scene {
    fn default() -> Self {
        Self::new()
    }
}

fn order(a: &Item, b: &Item) -> Ordering {
    a.order.cmp(&b.order).then_with(|| a.id.cmp(&b.id))
}

struct CellSpan {
    c0: i64,
    c1: i64,
    r0: i64,
    r1: i64,
}

impl CellSpan {
    fn of(b: &Bounds) -> Self {
        Self {
            c0: (b.x0 / CELL).floor() as i64,
            c1: (b.x1 / CELL).floor() as i64,
            r0: (b.y0 / CELL).floor() as i64,
            r1: (b.y1 / CELL).floor() as i64,
        }
    }

    fn count(&self) -> i64 {
        (self.c1 - self.c0 + 1) * (self.r1 - self.r0 + 1)
    }

    fn is_big(&self) -> bool {
        self.count() > BIG_CELLS
    }

    fn keys(&self) -> impl Iterator<Item = (i64, i64)> + '_ {
        (self.r0..=self.r1).flat_map(move |r| (self.c0..=self.c1).map(move |c| (r, c)))
    }
}

impl Scene {
    pub fn new() -> Self {
        Self {
            items: HashMap::new(),
            index: Arc::new(Index::default()),
            pending: Pending::Rebuild,
            stats: Stats::default(),
        }
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn stats(&self) -> Stats {
        self.stats
    }

    pub fn items(&self) -> impl Iterator<Item = &Item> {
        self.items.values().map(|item| item.as_ref())
    }

    pub fn clear(&mut self) {
        self.items.clear();
        self.pending = Pending::Rebuild;
    }

    pub fn put(&mut self, item: Item) {
        let id = item.id.clone();
        let order = item.order.clone();
        let before = self.items.insert(id.clone(), Arc::new(item));
        if let Pending::Patch(patched) = &mut self.pending {
            match before {
                Some(old) if old.order == order => {
                    patched.insert(id);
                }
                _ => self.pending = Pending::Rebuild,
            }
        }
    }

    pub fn remove(&mut self, id: &ItemId) {
        if self.items.remove(id).is_some() {
            self.pending = Pending::Rebuild;
        }
    }

    pub fn translate(&mut self, ids: &[ItemId], dx: f64, dy: f64) {
        for id in ids {
            let Some(item) = self.items.get_mut(id) else {
                continue;
            };
            *item = Arc::new(item.translated(dx, dy));
            if let Pending::Patch(patched) = &mut self.pending {
                patched.insert(id.clone());
            }
        }
    }

    pub fn snapshot(&mut self) -> Arc<Index> {
        let pending = std::mem::replace(&mut self.pending, Pending::Patch(HashSet::new()));
        match pending {
            Pending::Rebuild => self.rebuild(),
            Pending::Patch(patched) if patched.len() * 2 > self.index.items.len() => self.rebuild(),
            Pending::Patch(patched) if !patched.is_empty() => {
                self.stats.patches += 1;
                Arc::make_mut(&mut self.index).patch(&self.items, &patched);
            }
            Pending::Patch(_) => {}
        }
        self.index.clone()
    }

    fn rebuild(&mut self) {
        self.stats.rebuilds += 1;
        let mut items: Vec<Arc<Item>> = self.items.values().cloned().collect();
        items.sort_by(|a, b| order(a, b));
        let mut index = Index {
            boxes: items.iter().map(|item| item.paint_bounds()).collect(),
            items,
            cells: HashMap::new(),
            big: Vec::new(),
            bounds: None,
        };
        for i in 0..index.items.len() {
            index.enter(i);
        }
        index.scan_bounds();
        self.index = Arc::new(index);
    }
}

impl Index {
    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn item(&self, at: usize) -> &Item {
        &self.items[at]
    }

    pub fn paint_bounds(&self, at: usize) -> Bounds {
        self.boxes[at]
    }

    pub fn bounds(&self) -> Option<Bounds> {
        self.bounds
    }

    pub fn query(&self, area: &Bounds) -> Vec<usize> {
        let span = CellSpan::of(area);
        let mut out: Vec<usize> = if span.count() > self.cells.len() as i64 {
            (0..self.items.len()).filter(|&i| self.boxes[i].meets(area)).collect()
        } else {
            span.keys()
                .filter_map(|key| self.cells.get(&key))
                .flatten()
                .chain(self.big.iter())
                .map(|&i| i as usize)
                .filter(|&i| self.boxes[i].meets(area))
                .collect()
        };
        out.sort_unstable();
        out.dedup();
        out
    }

    fn enter(&mut self, i: usize) {
        let span = CellSpan::of(&self.boxes[i]);
        if span.is_big() {
            self.big.push(i as u32);
            return;
        }
        for key in span.keys() {
            self.cells.entry(key).or_default().push(i as u32);
        }
    }

    fn scan_bounds(&mut self) {
        self.bounds = self.boxes.iter().copied().reduce(|a, b| a.union(&b));
    }

    fn position(&self, item: &Item) -> usize {
        self.items.partition_point(|at| order(at, item) == Ordering::Less)
    }

    fn patch(&mut self, items: &HashMap<ItemId, Arc<Item>>, patched: &HashSet<ItemId>) {
        let changed: Vec<usize> = patched.iter().map(|id| self.position(&items[id])).collect();
        let marked: HashSet<u32> = changed.iter().map(|&i| i as u32).collect();
        let mut touched: HashSet<(i64, i64)> = HashSet::new();
        let mut big_touched = false;
        let mut edge = false;
        for &i in &changed {
            let b = self.boxes[i];
            if let Some(bounds) = self.bounds
                && (b.x0 <= bounds.x0 || b.y0 <= bounds.y0 || b.x1 >= bounds.x1 || b.y1 >= bounds.y1)
            {
                edge = true;
            }
            let span = CellSpan::of(&b);
            if span.is_big() {
                big_touched = true;
                continue;
            }
            touched.extend(span.keys());
        }
        for key in touched {
            if let Some(list) = self.cells.get_mut(&key) {
                list.retain(|i| !marked.contains(i));
                if list.is_empty() {
                    self.cells.remove(&key);
                }
            }
        }
        if big_touched {
            self.big.retain(|i| !marked.contains(i));
        }
        for &i in &changed {
            let item = items[&self.items[i].id].clone();
            self.boxes[i] = item.paint_bounds();
            self.items[i] = item;
            self.enter(i);
            if !edge {
                let b = self.boxes[i];
                self.bounds = Some(self.bounds.map_or(b, |bounds| bounds.union(&b)));
            }
        }
        if edge {
            self.scan_bounds();
        }
    }
}
