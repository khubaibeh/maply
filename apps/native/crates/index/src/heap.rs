use std::num::NonZeroU64;

use crate::slots::Slot;

const COMPACT_FLOOR: usize = 64;

#[derive(Clone, Copy, Debug)]
struct Entry {
    value: f64,
    slot: Slot,
    stamp: NonZeroU64,
}

#[derive(Debug, Clone)]
pub struct MaxHeap {
    entries: Vec<Entry>,
    current: Vec<Option<NonZeroU64>>,
    next_stamp: NonZeroU64,
    heaped: bool,
    live: usize,
    stale: usize,
}

impl Default for MaxHeap {
    fn default() -> Self {
        Self {
            entries: Vec::new(),
            current: Vec::new(),
            next_stamp: NonZeroU64::MIN,
            heaped: true,
            live: 0,
            stale: 0,
        }
    }
}

impl MaxHeap {
    pub fn append(&mut self, slot: Slot, value: f64) {
        self.push(slot, value);
        self.heaped = false;
    }

    pub fn set(&mut self, slot: Slot, value: f64) {
        let at = self.push(slot, value);
        if self.heaped {
            self.up(at);
        } else {
            self.heapify();
        }
        self.compact_if_stale();
    }

    pub fn remove(&mut self, slot: Slot) {
        let Some(stamp) = self.current.get_mut(slot.index()) else {
            return;
        };
        if stamp.take().is_none() {
            return;
        }
        self.live -= 1;
        self.stale += 1;
        self.compact_if_stale();
    }

    pub fn peek(&mut self) -> Option<f64> {
        if !self.heaped {
            self.heapify();
        }
        while let Some(top) = self.entries.first() {
            if self.is_live(top) {
                return Some(top.value);
            }
            self.stale -= 1;
            self.entries.swap_remove(0);
            self.down(0);
        }
        None
    }

    pub fn clear(&mut self) {
        self.entries.clear();
        self.live = 0;
        self.stale = 0;
        self.heaped = true;
        self.current.fill(None);
    }

    pub fn len(&self) -> usize {
        self.live
    }

    pub fn is_empty(&self) -> bool {
        self.live == 0
    }

    fn push(&mut self, slot: Slot, value: f64) -> usize {
        if slot.index() >= self.current.len() {
            let grown = (slot.index() + 1).max(self.current.len() * 2);
            self.current.resize(grown, None);
        }
        let stamp = self.next_stamp;
        self.next_stamp = stamp.saturating_add(1);
        match self.current[slot.index()].replace(stamp) {
            Some(_) => self.stale += 1,
            None => self.live += 1,
        }
        self.entries.push(Entry { value, slot, stamp });
        self.entries.len() - 1
    }

    fn is_live(&self, entry: &Entry) -> bool {
        self.current[entry.slot.index()] == Some(entry.stamp)
    }

    fn up(&mut self, mut at: usize) {
        while at > 0 {
            let parent = (at - 1) / 2;
            if self.entries[parent].value >= self.entries[at].value {
                return;
            }
            self.entries.swap(at, parent);
            at = parent;
        }
    }

    fn down(&mut self, mut at: usize) {
        let size = self.entries.len();
        loop {
            let left = at * 2 + 1;
            let right = left + 1;
            let mut best = at;
            if left < size && self.entries[left].value > self.entries[best].value {
                best = left;
            }
            if right < size && self.entries[right].value > self.entries[best].value {
                best = right;
            }
            if best == at {
                return;
            }
            self.entries.swap(at, best);
            at = best;
        }
    }

    fn heapify(&mut self) {
        for at in (0..self.entries.len() / 2).rev() {
            self.down(at);
        }
        self.heaped = true;
    }

    fn compact_if_stale(&mut self) {
        if self.stale <= self.live || self.stale < COMPACT_FLOOR {
            return;
        }
        let current = &self.current;
        self.entries
            .retain(|entry| current[entry.slot.index()] == Some(entry.stamp));
        self.stale = 0;
        self.heapify();
    }
}
