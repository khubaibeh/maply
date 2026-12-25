use std::collections::HashMap;
use std::time::{Duration, Instant};

use crate::error::SaveProblem;
use crate::ids::ProjectId;
use crate::records::{Meta, RecordKey, Source, View};

pub const SAVE_IDLE: Duration = Duration::from_millis(300);
pub const SAVE_MAX_DELAY: Duration = Duration::from_millis(2000);
pub const SAVE_TICK: Duration = Duration::from_millis(100);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Owner,
    Fenced,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gesture {
    Idle,
    Active,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Saved {
    pub seq: u64,
    pub written: usize,
    pub removed: usize,
}

#[derive(Debug)]
pub struct Batch {
    pub(crate) project: ProjectId,
    pub(crate) epoch: i64,
    pub(crate) generation: u64,
    pub(crate) records: Vec<(RecordKey, Option<Vec<u8>>)>,
    pub(crate) meta: Option<Meta>,
}

#[derive(Debug)]
pub struct Written {
    pub(crate) project: ProjectId,
    pub(crate) generation: u64,
    pub(crate) view: Option<View>,
    pub(crate) result: Result<Saved, SaveProblem>,
}

#[derive(Debug)]
pub enum Flush {
    Clean(u64),
    Write(Batch),
    NotOwner,
}

#[derive(Debug)]
pub struct Closing {
    pub(crate) project: Project,
    pub(crate) batch: Option<Batch>,
}

#[derive(Debug, Default)]
struct Dirty {
    generation: u64,
    keys: HashMap<RecordKey, u64>,
    meta: u64,
    oldest: Option<Instant>,
    last: Option<Instant>,
}

impl Dirty {
    fn touch(&mut self, now: Instant) -> u64 {
        self.last = Some(now);
        self.oldest.get_or_insert(now);
        self.generation += 1;
        self.generation
    }

    fn any(&self) -> bool {
        self.meta > 0 || !self.keys.is_empty()
    }

    fn ack(&mut self, generation: u64) {
        self.keys.retain(|_, mark| *mark > generation);
        if self.meta <= generation {
            self.meta = 0;
        }
        if !self.any() {
            self.oldest = None;
        }
    }
}

#[derive(Debug)]
pub struct Project {
    pub(crate) id: ProjectId,
    pub(crate) epoch: i64,
    pub(crate) seq: u64,
    pub(crate) role: Role,
    saved_view: View,
    in_flight: usize,
    dirty: Dirty,
}

impl Project {
    pub(crate) fn new(id: ProjectId, epoch: i64, seq: u64, saved_view: View) -> Self {
        Self {
            id,
            epoch,
            seq,
            role: Role::Owner,
            saved_view,
            in_flight: 0,
            dirty: Dirty::default(),
        }
    }

    pub fn id(&self) -> &ProjectId {
        &self.id
    }

    pub fn seq(&self) -> u64 {
        self.seq
    }

    pub fn role(&self) -> Role {
        self.role
    }

    pub fn is_dirty(&self) -> bool {
        self.dirty.any()
    }

    pub fn is_saving(&self) -> bool {
        self.in_flight > 0
    }

    pub fn mark(&mut self, key: RecordKey, now: Instant) {
        let generation = self.dirty.touch(now);
        self.dirty.keys.insert(key, generation);
    }

    pub fn mark_many(&mut self, keys: impl IntoIterator<Item = RecordKey>, now: Instant) {
        let generation = self.dirty.touch(now);
        self.dirty
            .keys
            .extend(keys.into_iter().map(|key| (key, generation)));
    }

    pub fn mark_meta(&mut self, now: Instant) {
        self.dirty.meta = self.dirty.touch(now);
    }

    pub fn due(&self, now: Instant, gesture: Gesture) -> bool {
        if self.role != Role::Owner || gesture == Gesture::Active || self.is_saving() {
            return false;
        }
        let (Some(oldest), Some(last)) = (self.dirty.oldest, self.dirty.last) else {
            return false;
        };
        now.saturating_duration_since(last) >= SAVE_IDLE
            || now.saturating_duration_since(oldest) >= SAVE_MAX_DELAY
    }

    pub fn freeze(&mut self, source: &impl Source) -> Option<Batch> {
        if self.role != Role::Owner || !self.dirty.any() {
            return None;
        }
        let records = self
            .dirty
            .keys
            .keys()
            .map(|key| {
                (
                    key.clone(),
                    source.record(key).map(|data| data.into_owned()),
                )
            })
            .collect();
        let meta = (self.dirty.meta > 0).then(|| source.meta());
        self.in_flight += 1;
        Some(Batch {
            project: self.id.clone(),
            epoch: self.epoch,
            generation: self.dirty.generation,
            records,
            meta,
        })
    }

    pub fn flush(&mut self, source: &impl Source, view: View, now: Instant) -> Flush {
        if self.role != Role::Owner {
            return Flush::NotOwner;
        }
        if self.saved_view != view {
            self.dirty.meta = self.dirty.touch(now);
        }
        match self.freeze(source) {
            Some(batch) => Flush::Write(batch),
            None => Flush::Clean(self.seq),
        }
    }

    pub fn closing(mut self, source: &impl Source, view: View, now: Instant) -> Closing {
        let batch = match self.flush(source, view, now) {
            Flush::Write(batch) => Some(batch),
            Flush::Clean(_) | Flush::NotOwner => None,
        };
        Closing {
            project: self,
            batch,
        }
    }

    pub fn settle(&mut self, written: Written) -> Result<Saved, SaveProblem> {
        self.in_flight = self.in_flight.saturating_sub(1);
        if written.project != self.id {
            return written.result;
        }
        match &written.result {
            Ok(saved) => {
                self.seq = self.seq.max(saved.seq);
                self.dirty.ack(written.generation);
                if let Some(view) = written.view {
                    self.saved_view = view;
                }
            }
            Err(SaveProblem::Fenced) => self.role = Role::Fenced,
            Err(SaveProblem::NotOwner | SaveProblem::Io(_)) => {}
        }
        written.result
    }

    pub(crate) fn reset_in_flight(&mut self) {
        self.in_flight = 0;
    }
}
