use std::collections::HashSet;
use std::time::{Duration, Instant};

use crate::ids::ProjectId;
use crate::records::RecordKey;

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

#[derive(Debug, Default)]
pub(crate) struct Dirty {
    pub(crate) keys: HashSet<RecordKey>,
    pub(crate) meta: bool,
    oldest: Option<Instant>,
    last: Option<Instant>,
}

impl Dirty {
    fn touch(&mut self, now: Instant) {
        self.last = Some(now);
        self.oldest.get_or_insert(now);
    }

    fn any(&self) -> bool {
        self.meta || !self.keys.is_empty()
    }

    pub(crate) fn clear(&mut self) {
        self.keys.clear();
        self.meta = false;
        self.oldest = None;
    }
}

#[derive(Debug)]
pub struct Project {
    pub(crate) id: ProjectId,
    pub(crate) epoch: i64,
    pub(crate) seq: u64,
    pub(crate) role: Role,
    pub(crate) dirty: Dirty,
}

impl Project {
    pub(crate) fn new(id: ProjectId, epoch: i64, seq: u64) -> Self {
        Self {
            id,
            epoch,
            seq,
            role: Role::Owner,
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

    pub fn mark(&mut self, key: RecordKey, now: Instant) {
        self.dirty.touch(now);
        self.dirty.keys.insert(key);
    }

    pub fn mark_many(&mut self, keys: impl IntoIterator<Item = RecordKey>, now: Instant) {
        self.dirty.touch(now);
        self.dirty.keys.extend(keys);
    }

    pub fn mark_meta(&mut self, now: Instant) {
        self.dirty.touch(now);
        self.dirty.meta = true;
    }

    pub fn due(&self, now: Instant, gesture: Gesture) -> bool {
        if self.role != Role::Owner || gesture == Gesture::Active || !self.dirty.any() {
            return false;
        }
        let (Some(oldest), Some(last)) = (self.dirty.oldest, self.dirty.last) else {
            return false;
        };
        now.saturating_duration_since(last) >= SAVE_IDLE
            || now.saturating_duration_since(oldest) >= SAVE_MAX_DELAY
    }
}
