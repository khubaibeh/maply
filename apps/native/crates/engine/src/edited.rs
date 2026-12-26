use std::collections::{HashSet, VecDeque};

use mappd_model::doc::ElementId;
use mappd_model::engine::Edited;

pub const LOG_LIMIT: usize = 1 << 16;

#[derive(Clone, Debug)]
struct Entry {
    revision: u64,
    elements: Vec<ElementId>,
    grid: bool,
}

#[derive(Clone, Debug, Default)]
pub struct EditLog {
    entries: VecDeque<Entry>,
    held: usize,
    floor: u64,
}

impl EditLog {
    pub fn clear(&mut self) {
        *self = EditLog::default();
    }

    pub fn push(&mut self, revision: u64, elements: Vec<ElementId>, grid: bool) {
        if elements.len() > LOG_LIMIT {
            self.entries.clear();
            self.held = 0;
            self.floor = revision;
            return;
        }
        self.held += elements.len();
        self.entries.push_back(Entry {
            revision,
            elements,
            grid,
        });
        while self.held > LOG_LIMIT {
            let Some(old) = self.entries.pop_front() else {
                break;
            };
            self.held -= old.elements.len();
            self.floor = old.revision;
        }
    }

    pub fn since(&self, revision: u64) -> Option<Edited> {
        if revision < self.floor {
            return None;
        }
        let start = self
            .entries
            .partition_point(|entry| entry.revision <= revision);
        let mut seen = HashSet::new();
        let mut edited = Edited::default();
        for entry in self.entries.range(start..) {
            edited.grid |= entry.grid;
            for id in &entry.elements {
                if seen.insert(id) {
                    edited.elements.push(id.clone());
                }
            }
        }
        Some(edited)
    }
}
