use std::cell::Cell;
use std::collections::{HashMap, HashSet};

use crate::item::{Bounds, Item, ItemId};
use crate::tile::{Scale, TILE_BYTES, TileSpec};

pub const BUDGET_BYTES: usize = 134_217_728;
pub const IN_FLIGHT: usize = 2;
pub const PER_JOB: usize = 4;
pub const BOX_LIMIT: usize = 1500;
pub const ZOOM_WAIT_MS: u64 = 150;
pub const EXACT_WITHIN_MS: u64 = 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Default)]
pub struct Variant(pub u64);

impl Variant {
    pub const BASE: Variant = Variant(0);
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct TileKey {
    pub variant: Variant,
    pub spec: TileSpec,
}

#[derive(Debug)]
pub struct Entry<T> {
    key: TileKey,
    from: u64,
    revision: u64,
    bitmap: T,
    used: Cell<u64>,
    dirty: bool,
    born: u64,
}

impl<T> Entry<T> {
    pub fn key(&self) -> TileKey {
        self.key
    }

    pub fn bitmap(&self) -> &T {
        &self.bitmap
    }

    pub fn from(&self) -> u64 {
        self.from
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty
    }

    pub fn valid_at(&self, revision: u64) -> bool {
        self.from <= revision && revision <= self.revision
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Damage {
    Everything,
    Boxes(Vec<Bounds>),
}

impl Damage {
    pub fn of_changes<'a>(
        changes: impl ExactSizeIterator<Item = (Option<&'a Item>, Option<&'a Item>)>,
    ) -> Self {
        if changes.len() > BOX_LIMIT {
            return Damage::Everything;
        }
        Damage::Boxes(
            changes
                .flat_map(|(before, after)| [before, after])
                .flatten()
                .map(Item::paint_bounds)
                .collect(),
        )
    }

    pub fn shifted(moved: Bounds, pad: f64, margin: f64, dx: f64, dy: f64) -> Self {
        let reach =
            moved.x0.abs() + moved.y0.abs() + moved.width() + moved.height() + dx.abs() + dy.abs();
        let p = pad + margin + reach * 1e-12 + 1e-9;
        let after = Bounds::new(moved.x0 - p, moved.y0 - p, moved.x1 + p, moved.y1 + p);
        let before = Bounds::new(after.x0 - dx, after.y0 - dy, after.x1 - dx, after.y1 - dy);
        Damage::Boxes(vec![before, after])
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Edit {
    pub revision: u64,
    pub damage: Damage,
    pub ids: Vec<ItemId>,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Change {
    Load { generation: u64 },
    Edit(Edit),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Put {
    Stored,
    Refused,
}

#[derive(Debug)]
pub struct TileCache<T> {
    entries: HashMap<TileKey, Entry<T>>,
    previous: HashMap<TileKey, Entry<T>>,
    changes: Vec<Change>,
    generation: u64,
    revision: u64,
    frame: u64,
    edits: u64,
    born: u64,
}

impl<T> Default for TileCache<T> {
    fn default() -> Self {
        Self::new()
    }
}

impl<T> TileCache<T> {
    pub fn new() -> Self {
        Self {
            entries: HashMap::new(),
            previous: HashMap::new(),
            changes: Vec::new(),
            generation: 0,
            revision: 0,
            frame: 0,
            edits: 0,
            born: 0,
        }
    }

    pub fn bytes(&self) -> usize {
        (self.entries.len() + self.previous.len()) * TILE_BYTES
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn is_settled(&self) -> bool {
        self.changes.is_empty()
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn edits(&self) -> u64 {
        self.edits
    }

    pub fn next_frame(&mut self) {
        self.frame += 1;
    }

    pub fn entries(&self) -> impl Iterator<Item = &Entry<T>> {
        self.entries.values()
    }

    pub fn reset(&mut self, generation: u64, revision: u64) {
        self.entries.clear();
        self.previous.clear();
        self.edits += 1;
        self.changes.clear();
        self.generation = generation;
        self.revision = revision;
    }

    pub fn invalidate(&mut self, change: Change) {
        self.changes.push(change);
    }

    pub fn stale_all(&mut self) {
        self.edits += 1;
        for entry in self.entries.values_mut() {
            entry.dirty = true;
        }
    }

    pub fn get(&self, key: &TileKey) -> Option<&Entry<T>> {
        let entry = self.entries.get(key)?;
        entry.used.set(self.frame);
        Some(entry)
    }

    pub fn at(&self, key: &TileKey, revision: u64) -> Option<&Entry<T>> {
        if let Some(entry) = self.entries.get(key).filter(|e| e.valid_at(revision)) {
            entry.used.set(self.frame);
            return Some(entry);
        }
        self.previous.get(key).filter(|e| e.valid_at(revision))
    }

    pub fn current(&self, key: &TileKey, revision: u64) -> bool {
        self.entries
            .get(key)
            .is_some_and(|e| e.revision == revision && !e.dirty)
    }

    fn born_order(map: &HashMap<TileKey, Entry<T>>) -> Vec<&Entry<T>> {
        let mut order: Vec<&Entry<T>> = map.values().collect();
        order.sort_by_key(|e| e.born);
        order
    }

    fn next_born(&mut self) -> u64 {
        self.born += 1;
        self.born
    }

    pub fn scales(&self, variant: Variant) -> Vec<Scale> {
        let mut seen = Vec::new();
        for entry in Self::born_order(&self.entries)
            .into_iter()
            .chain(Self::born_order(&self.previous))
        {
            let scale = entry.key.spec.scale;
            if entry.key.variant == variant && !seen.contains(&scale) {
                seen.push(scale);
            }
        }
        seen
    }

    pub fn put(&mut self, key: TileKey, generation: u64, revision: u64, bitmap: T) -> Put {
        if generation != self.generation {
            return Put::Refused;
        }
        let mut born = None;
        if let Some(mut old) = self.entries.remove(&key) {
            if old.revision > revision {
                self.entries.insert(key, old);
                return Put::Refused;
            }
            born = Some(old.born);
            if old.from < revision && !old.dirty {
                old.born = match self.previous.get(&key) {
                    Some(p) => p.born,
                    None => self.next_born(),
                };
                self.previous.insert(key, old);
            }
        }
        let born = match born {
            Some(b) => b,
            None => self.next_born(),
        };
        self.edits += 1;
        self.entries.insert(
            key,
            Entry {
                key,
                from: revision,
                revision,
                bitmap,
                used: Cell::new(self.frame),
                dirty: false,
                born,
            },
        );
        Put::Stored
    }

    pub fn drop_previous(&mut self) {
        self.previous.clear();
    }

    pub fn drop_previous_of(&mut self, variant: Variant) {
        self.previous.retain(|key, _| key.variant != variant);
    }

    pub fn drop_variant(&mut self, variant: Variant) {
        self.edits += 1;
        self.drop_previous_of(variant);
        self.entries.retain(|key, _| key.variant != variant);
    }

    pub fn promote(&mut self, from: Variant, to: Variant) {
        self.edits += 1;
        self.drop_previous_of(from);
        self.drop_previous_of(to);
        let moved: Vec<TileKey> = Self::born_order(&self.entries)
            .into_iter()
            .filter(|e| e.key.variant == from)
            .map(|e| e.key)
            .collect();
        for key in moved {
            if let Some(mut entry) = self.entries.remove(&key) {
                let target = TileKey { variant: to, ..key };
                entry.key = target;
                entry.born = match self.entries.get(&target) {
                    Some(e) => e.born,
                    None => self.next_born(),
                };
                self.entries.insert(target, entry);
            }
        }
    }

    pub fn process(&mut self, lifted: Option<&HashSet<ItemId>>, lift_variant: Variant) {
        for change in std::mem::take(&mut self.changes) {
            self.edits += 1;
            let edit = match change {
                Change::Load { generation } => {
                    self.reset(generation, 0);
                    continue;
                }
                Change::Edit(edit) => edit,
            };
            let base = self.revision;
            let target = edit.revision;
            self.revision = target;
            let lift_only = lifted.is_some_and(|ids| edit.ids.iter().all(|id| ids.contains(id)));
            for entry in self.entries.values_mut() {
                if entry.revision != base {
                    continue;
                }
                if entry.key.variant != Variant::BASE
                    && entry.key.variant == lift_variant
                    && lift_only
                {
                    entry.revision = target;
                    continue;
                }
                let Damage::Boxes(boxes) = &edit.damage else {
                    continue;
                };
                let world = entry.key.spec.world();
                if !boxes.iter().any(|b| b.meets(&world)) {
                    entry.revision = target;
                }
            }
        }
    }

    pub fn trim(&mut self, keep: &HashSet<TileKey>) {
        let limit = BUDGET_BYTES / TILE_BYTES - 16;
        if self.entries.len() + self.previous.len() <= limit {
            return;
        }
        self.drop_previous();
        if self.entries.len() <= limit {
            return;
        }
        let mut order: Vec<(u64, u64, TileKey)> = self
            .entries
            .values()
            .map(|e| (e.used.get(), e.born, e.key))
            .collect();
        order.sort_unstable_by_key(|&(used, born, _)| (used, born));
        for (_, _, key) in order {
            if self.entries.len() <= limit {
                break;
            }
            if keep.contains(&key) {
                continue;
            }
            self.entries.remove(&key);
            self.edits += 1;
        }
    }

    pub fn free(&mut self) {
        self.edits += 1;
        self.entries.clear();
        self.previous.clear();
    }
}
