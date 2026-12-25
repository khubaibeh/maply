use std::cmp::Ordering;
use std::collections::VecDeque;
use std::hash::Hash;
use std::mem;
use std::ops::ControlFlow;
use std::sync::Arc;
use std::time::{Duration, Instant};

use kurbo::{Affine, Point, Rect};

use crate::flat_tree::FlatTree;
use crate::order::JsOrder;
use crate::slots::{Slot, SlotTable};
use crate::spatial::Spatial;

const BULK_FLOOR: usize = 2048;
const REPLAY_WEIGHT: u64 = 512;
const LOG_ENTRIES: usize = 4096;
const QUIET: Duration = Duration::from_millis(60);
const REBUILD_WITHIN: Duration = Duration::from_millis(300 - 50);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Stamp {
    pub generation: u64,
    pub revision: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Direction {
    Forward,
    Backward,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Added(Slot),
    Removed(Slot),
    Reshaped(Slot),
    Restyled(Slot),
}

#[derive(Clone, Debug)]
pub struct GroupMove<K> {
    pub origin: K,
    pub members: Vec<Slot>,
    pub matrix: Affine,
    pub margin: f64,
}

#[derive(Clone, Debug)]
pub struct Edit<K> {
    pub key: K,
    pub changes: Vec<Change>,
    pub moves: Vec<Vec<Slot>>,
    pub group: Option<GroupMove<K>>,
}

impl<K> Edit<K> {
    fn touches(&self) -> usize {
        self.changes.len() + self.moves.iter().map(Vec::len).sum::<usize>()
    }

    fn weight(&self) -> u64 {
        let units = match &self.group {
            Some(group) => group.members.len().div_ceil(64),
            None => self.touches(),
        };
        units as u64 + 1
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Install {
    Installed,
    OverCap,
    Stale,
}

#[derive(Debug)]
pub struct IndexInput {
    stamp: Stamp,
    slots: Vec<Slot>,
    boxes: Vec<Rect>,
    capacity: usize,
}

impl IndexInput {
    pub fn build(self) -> BuiltIndex {
        let tree = FlatTree::build(self.stamp.revision, &self.slots, &self.boxes);
        BuiltIndex {
            stamp: self.stamp,
            entry_of: tree.entry_positions(self.capacity),
            tree,
        }
    }
}

#[derive(Debug)]
pub struct BuiltIndex {
    stamp: Stamp,
    tree: FlatTree,
    entry_of: Vec<Option<u32>>,
}

impl BuiltIndex {
    pub fn stamp(&self) -> Stamp {
        self.stamp
    }
}

#[derive(Debug)]
struct Logged<K> {
    revision: u64,
    edit: Arc<Edit<K>>,
    direction: Direction,
    cumulative: u64,
}

#[derive(Debug)]
struct Replay<K> {
    revision: u64,
    spatial: Spatial<K>,
    batch: Vec<Slot>,
    cursor: u64,
}

#[derive(Debug)]
pub struct Index<Id, K> {
    table: SlotTable<Id>,
    spatial: Spatial<K>,
    log: VecDeque<Logged<K>>,
    log_start: u64,
    log_floor: u64,
    unfolded_since: Option<Instant>,
    last_commit_at: Option<Instant>,
    requested: Option<u64>,
    drops: u32,
    pending: Option<Replay<K>>,
    batch: Vec<Slot>,
    added: Vec<Slot>,
    removed: Vec<Slot>,
}

impl<Id: Hash + Eq + Clone, K: Hash + Eq + Clone> Default for Index<Id, K> {
    fn default() -> Self {
        Self::new(
            SlotTable::default(),
            BuiltIndex {
                stamp: Stamp {
                    generation: 0,
                    revision: 0,
                },
                tree: FlatTree::empty(0),
                entry_of: Vec::new(),
            },
        )
    }
}

impl<Id: Hash + Eq + Clone, K: Hash + Eq + Clone> Index<Id, K> {
    pub fn new(table: SlotTable<Id>, built: BuiltIndex) -> Self {
        let spatial = adopt(built, table.len());
        Self {
            table,
            spatial,
            log: VecDeque::new(),
            log_start: 0,
            log_floor: 0,
            unfolded_since: None,
            last_commit_at: None,
            requested: None,
            drops: 0,
            pending: None,
            batch: Vec::new(),
            added: Vec::new(),
            removed: Vec::new(),
        }
    }

    pub fn load(stamp: Stamp, items: impl IntoIterator<Item = (Id, Rect)>) -> Self {
        let mut table = SlotTable::default();
        let (slots, boxes) = items
            .into_iter()
            .map(|(id, b)| (table.enter(id), b))
            .unzip();
        let input = IndexInput {
            stamp,
            slots,
            boxes,
            capacity: table.len(),
        };
        Self::new(table, input.build())
    }

    pub fn table(&self) -> &SlotTable<Id> {
        &self.table
    }

    pub fn enter(&mut self, id: Id) -> Slot {
        self.table.enter(id)
    }

    pub fn base_revision(&self) -> u64 {
        self.spatial.revision()
    }

    pub fn forest_len(&self) -> usize {
        self.spatial.forest_len()
    }

    pub fn group_count(&self) -> usize {
        self.spatial.group_count()
    }

    pub fn has_pending(&self) -> bool {
        self.pending.is_some()
    }

    pub fn replay_cost(&self) -> u64 {
        self.cost_since(self.spatial.revision())
    }

    pub fn apply(
        &mut self,
        edit: Arc<Edit<K>>,
        direction: Direction,
        revision: u64,
        now: Instant,
        mut bounds: impl FnMut(Slot) -> Option<Rect>,
    ) {
        let mut batch = mem::take(&mut self.batch);
        let mut added = mem::take(&mut self.added);
        let mut removed = mem::take(&mut self.removed);
        batch.clear();
        added.clear();
        removed.clear();
        let grouped = edit.group.is_some();
        let mut sort = |change: &Change| match (*change, direction) {
            (Change::Added(slot), Direction::Forward)
            | (Change::Removed(slot), Direction::Backward) => added.push(slot),
            (Change::Removed(slot), Direction::Forward)
            | (Change::Added(slot), Direction::Backward) => removed.push(slot),
            (Change::Reshaped(slot), _) if !grouped => batch.push(slot),
            _ => {}
        };
        match direction {
            Direction::Forward => edit.changes.iter().for_each(&mut sort),
            Direction::Backward => edit.changes.iter().rev().for_each(&mut sort),
        }
        let spatial = &mut self.spatial;
        spatial.ensure(self.table.len());
        if added.len() >= BULK_FLOOR {
            spatial.revive(&edit.key, &added, &mut batch);
        } else {
            batch.extend_from_slice(&added);
        }
        if removed.len() >= BULK_FLOOR {
            spatial.retire(edit.key.clone(), &removed);
        } else {
            for &slot in &removed {
                spatial.kill(slot);
            }
        }
        match (&edit.group, direction) {
            (Some(group), Direction::Forward) => spatial.transform(
                group.origin.clone(),
                &group.members,
                group.matrix,
                group.margin,
                &mut batch,
            ),
            (Some(group), Direction::Backward) => {
                if !spatial.restore(&group.origin, &group.members, &mut batch) {
                    batch.extend_from_slice(&group.members);
                }
            }
            (None, _) => {
                for members in &edit.moves {
                    batch.extend_from_slice(members);
                }
            }
        }
        spatial.put_forest(&batch, &mut bounds);
        self.batch = batch;
        self.added = added;
        self.removed = removed;
        self.record(edit, direction, revision, now);
    }

    fn record(&mut self, edit: Arc<Edit<K>>, direction: Direction, revision: u64, now: Instant) {
        if edit.touches() == 0 {
            return;
        }
        let cumulative = self.log.back().map_or(0, |last| last.cumulative) + edit.weight();
        self.log.push_back(Logged {
            revision,
            edit,
            direction,
            cumulative,
        });
        while self.log.len() > LOG_ENTRIES {
            if let Some(dropped) = self.log.pop_front() {
                self.log_start += 1;
                self.log_floor = dropped.revision;
            }
        }
        self.last_commit_at = Some(now);
        self.unfolded_since.get_or_insert(now);
    }

    fn first_after(&self, revision: u64) -> usize {
        self.log.partition_point(|entry| entry.revision <= revision)
    }

    fn cost_since(&self, revision: u64) -> u64 {
        let at = self.first_after(revision);
        let Some(last) = self.log.back() else {
            return 0;
        };
        if at >= self.log.len() {
            return 0;
        }
        let before = at.checked_sub(1).map_or(0, |i| self.log[i].cumulative);
        last.cumulative - before
    }

    pub fn search(
        &mut self,
        area: Rect,
        bounds: impl FnMut(Slot) -> Option<Rect>,
        into: &mut Vec<Id>,
    ) -> usize {
        self.search_capped(area, usize::MAX, bounds, into)
    }

    pub fn search_capped(
        &mut self,
        area: Rect,
        limit: usize,
        mut bounds: impl FnMut(Slot) -> Option<Rect>,
        into: &mut Vec<Id>,
    ) -> usize {
        into.clear();
        let table = &self.table;
        let _ = self.spatial.each(area, |slot| {
            let Some(b) = bounds(slot) else {
                return ControlFlow::Continue(());
            };
            if b.x0 > area.x1 || b.x1 < area.x0 || b.y0 > area.y1 || b.y1 < area.y0 {
                return ControlFlow::Continue(());
            }
            into.push(table.id(slot).clone());
            if into.len() >= limit {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        });
        into.len()
    }

    pub fn pick<O: JsOrder>(
        &mut self,
        point: Point,
        tolerance: f64,
        mut rank: impl FnMut(Slot) -> Option<O>,
        mut hits: impl FnMut(Slot) -> bool,
    ) -> Option<Id>
    where
        Id: JsOrder,
    {
        let reach = tolerance + 1.0;
        let area = Rect::new(
            point.x - reach,
            point.y - reach,
            point.x + reach,
            point.y + reach,
        );
        let table = &self.table;
        let mut best: Option<(O, Slot)> = None;
        let _ = self.spatial.each(area, |slot| {
            let Some(order) = rank(slot) else {
                return ControlFlow::Continue(());
            };
            if let Some((top, top_slot)) = &best {
                let below = order
                    .js_cmp(top)
                    .then_with(|| table.id(slot).js_cmp(table.id(*top_slot)));
                if below == Ordering::Less {
                    return ControlFlow::Continue(());
                }
            }
            if hits(slot) {
                best = Some((order, slot));
            }
            ControlFlow::Continue(())
        });
        best.map(|(_, slot)| self.table.id(slot).clone())
    }

    pub fn index_due(&mut self, now: Instant, revision: u64) -> bool {
        let (Some(unfolded_since), Some(last_commit_at)) =
            (self.unfolded_since, self.last_commit_at)
        else {
            return false;
        };
        if self.pending.is_some()
            || self
                .requested
                .is_some_and(|requested| requested >= revision)
        {
            return false;
        }
        if now.saturating_duration_since(last_commit_at) < QUIET
            && now.saturating_duration_since(unfolded_since) < REBUILD_WITHIN
        {
            return false;
        }
        self.requested = Some(revision);
        true
    }

    pub fn input(&self, stamp: Stamp, mut bounds: impl FnMut(Slot) -> Option<Rect>) -> IndexInput {
        let (slots, boxes) = self
            .table
            .iter()
            .filter_map(|(slot, _)| bounds(slot).map(|b| (slot, b)))
            .unzip();
        IndexInput {
            stamp,
            slots,
            boxes,
            capacity: self.table.len(),
        }
    }

    pub fn install(
        &mut self,
        built: BuiltIndex,
        current: Stamp,
        mut bounds: impl FnMut(Slot) -> Option<Rect>,
    ) -> Install {
        let revision = built.stamp.revision;
        if built.stamp.generation != current.generation
            || revision > current.revision
            || revision < self.spatial.revision()
            || self
                .pending
                .as_ref()
                .is_some_and(|pending| pending.revision >= revision)
            || revision < self.log_floor
        {
            return Install::Stale;
        }
        let start = self.first_after(revision);
        let mut replay = Replay {
            revision,
            spatial: adopt(built, self.table.len()),
            batch: Vec::new(),
            cursor: self.log_start + start as u64,
        };
        if self.cost_since(revision) > REPLAY_WEIGHT {
            self.drops += 1;
            if self.drops >= 2 {
                self.pending = Some(replay);
            }
            return Install::OverCap;
        }
        for entry in self.log.range(start..) {
            replay_entry(&mut replay, entry, self.table.len(), &mut bounds);
        }
        self.finish(replay, &mut bounds);
        Install::Installed
    }

    pub fn replay(
        &mut self,
        budget: Duration,
        mut clock: impl FnMut() -> Instant,
        mut bounds: impl FnMut(Slot) -> Option<Rect>,
    ) -> bool {
        let Some(mut replay) = self.pending.take() else {
            return false;
        };
        if replay.cursor < self.log_start {
            return true;
        }
        let end = clock() + budget;
        let log_end = self.log_start + self.log.len() as u64;
        while replay.cursor < log_end {
            let entry = &self.log[(replay.cursor - self.log_start) as usize];
            replay_entry(&mut replay, entry, self.table.len(), &mut bounds);
            replay.cursor += 1;
            if clock() >= end {
                break;
            }
        }
        if replay.cursor < log_end {
            self.pending = Some(replay);
        } else {
            self.finish(replay, &mut bounds);
        }
        true
    }

    fn finish(&mut self, mut replay: Replay<K>, bounds: impl FnMut(Slot) -> Option<Rect>) {
        replay.spatial.put_forest(&replay.batch, bounds);
        self.spatial = replay.spatial;
        let folded = self.first_after(replay.revision);
        self.log.drain(..folded);
        self.log_start += folded as u64;
        self.unfolded_since = if self.log.is_empty() {
            None
        } else {
            self.last_commit_at
        };
        self.pending = None;
        self.drops = 0;
    }
}

fn adopt<K: Hash + Eq>(built: BuiltIndex, capacity: usize) -> Spatial<K> {
    let mut entry_of = built.entry_of;
    if entry_of.len() < capacity {
        entry_of.resize(capacity, None);
    }
    Spatial::new(built.tree, entry_of)
}

fn replay_entry<K: Hash + Eq + Clone>(
    replay: &mut Replay<K>,
    entry: &Logged<K>,
    capacity: usize,
    bounds: &mut impl FnMut(Slot) -> Option<Rect>,
) {
    let Replay { spatial, batch, .. } = replay;
    spatial.ensure(capacity);
    let mut queue = |spatial: &mut Spatial<K>, slot: Slot| {
        spatial.kill(slot);
        if bounds(slot).is_some() {
            batch.push(slot);
        }
    };
    let edit = &entry.edit;
    let grouped = edit.group.is_some();
    for change in &edit.changes {
        match *change {
            Change::Added(slot) | Change::Removed(slot) => queue(spatial, slot),
            Change::Reshaped(slot) if !grouped => queue(spatial, slot),
            Change::Reshaped(_) | Change::Restyled(_) => {}
        }
    }
    match (&edit.group, entry.direction) {
        (None, _) => {
            for &slot in edit.moves.iter().flatten() {
                queue(spatial, slot);
            }
        }
        (Some(group), Direction::Forward) => {
            let mut overflow = Vec::new();
            spatial.transform(
                edit.key.clone(),
                &group.members,
                group.matrix,
                group.margin,
                &mut overflow,
            );
            for slot in overflow {
                queue(spatial, slot);
            }
        }
        (Some(group), Direction::Backward) => {
            for &slot in &group.members {
                queue(spatial, slot);
            }
        }
    }
}
