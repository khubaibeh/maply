use std::collections::HashMap;
use std::hash::Hash;
use std::num::NonZeroU64;
use std::ops::ControlFlow;

use kurbo::{Affine, Rect};

use crate::flat_tree::FlatTree;
use crate::slots::Slot;

pub(crate) const GROUP_LIMIT: usize = 16;
pub(crate) const FOREST_LIMIT: usize = 4;
const GROUP_SLOTS: usize = GROUP_LIMIT + 1;

type Membership = Option<u8>;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Group {
    matrix: Affine,
    inverse: Affine,
    margin: f64,
    size: u32,
}

impl Group {
    fn new(matrix: Affine, margin: f64) -> Self {
        Self {
            matrix,
            inverse: invert(matrix),
            margin,
            size: 0,
        }
    }
}

type Groups = [Option<Group>; GROUP_SLOTS];

#[derive(Debug)]
enum Before {
    Same(Membership),
    Each(Vec<Membership>),
}

impl Before {
    fn at(&self, i: usize) -> Membership {
        match self {
            Self::Same(g) => *g,
            Self::Each(all) => all[i],
        }
    }
}

#[derive(Debug)]
struct GroupRecord {
    groups: Groups,
    before: Before,
}

#[derive(Debug)]
struct RetireRecord {
    groups: Groups,
    slots: Vec<Slot>,
    before: Vec<Membership>,
}

#[derive(Debug)]
struct Delta {
    id: u64,
    tree: FlatTree,
    stamps: Vec<Option<NonZeroU64>>,
    live: usize,
}

#[derive(Debug)]
pub(crate) struct Spatial<K> {
    base: FlatTree,
    entry_of: Vec<Option<u32>>,
    group_of: Vec<Membership>,
    groups: Groups,
    active_groups: usize,
    forest: Vec<Delta>,
    slot_stamp: Vec<Option<NonZeroU64>>,
    tree_of: Vec<u64>,
    seen: Vec<bool>,
    next_stamp: NonZeroU64,
    next_tree: u64,
    records: HashMap<K, GroupRecord>,
    retired: HashMap<K, RetireRecord>,
    stack: Vec<(usize, usize)>,
}

impl<K: Hash + Eq> Spatial<K> {
    pub(crate) fn new(base: FlatTree, entry_of: Vec<Option<u32>>) -> Self {
        let capacity = entry_of.len();
        Self {
            group_of: vec![Some(0); base.len()],
            base,
            entry_of,
            groups: [None; GROUP_SLOTS],
            active_groups: 0,
            forest: Vec::new(),
            slot_stamp: vec![None; capacity],
            tree_of: vec![0; capacity],
            seen: vec![false; capacity],
            next_stamp: NonZeroU64::MIN,
            next_tree: 1,
            records: HashMap::new(),
            retired: HashMap::new(),
            stack: Vec::new(),
        }
    }

    pub(crate) fn revision(&self) -> u64 {
        self.base.revision()
    }

    pub(crate) fn forest_len(&self) -> usize {
        self.forest.len()
    }

    pub(crate) fn group_count(&self) -> usize {
        self.groups.iter().flatten().count()
    }

    pub(crate) fn ensure(&mut self, capacity: usize) {
        if self.entry_of.len() >= capacity {
            return;
        }
        self.entry_of.resize(capacity, None);
        self.slot_stamp.resize(capacity, None);
        self.tree_of.resize(capacity, 0);
        self.seen.resize(capacity, false);
    }

    fn group_at(&self, slot: Slot) -> Membership {
        self.entry_of
            .get(slot.index())
            .copied()
            .flatten()
            .and_then(|entry| self.group_of[entry as usize])
    }

    fn resize(&mut self, g: usize, delta: i64) {
        let Some(group) = self.groups[g].as_mut() else {
            return;
        };
        group.size = (i64::from(group.size) + delta) as u32;
        if group.size == 0 {
            self.groups[g] = None;
            self.active_groups -= 1;
        }
    }

    fn apply_shifts(&mut self, shifts: &[i64; GROUP_SLOTS]) {
        for (g, &shift) in shifts.iter().enumerate().skip(1) {
            if shift != 0 {
                self.resize(g, shift);
            }
        }
    }

    fn drop_forest(&mut self, slot: Slot) {
        if self.slot_stamp[slot.index()].take().is_none() {
            return;
        }
        let id = self.tree_of[slot.index()];
        if let Some(tree) = self.forest.iter_mut().find(|tree| tree.id == id) {
            tree.live -= 1;
        }
    }

    pub(crate) fn kill(&mut self, slot: Slot) {
        self.ensure(slot.index() + 1);
        if let Some(entry) = self.entry_of[slot.index()]
            && let Some(g) = self.group_of[entry as usize].take()
            && g > 0
        {
            self.resize(usize::from(g), -1);
        }
        self.drop_forest(slot);
    }

    pub(crate) fn retire(&mut self, key: K, slots: &[Slot]) {
        if let Some(top) = slots.iter().max() {
            self.ensure(top.index() + 1);
        }
        let groups = self.groups;
        let mut shifts = [0i64; GROUP_SLOTS];
        let mut before = Vec::with_capacity(slots.len());
        for &slot in slots {
            let entry = self.entry_of[slot.index()];
            let g = entry.and_then(|entry| self.group_of[entry as usize]);
            before.push(if self.slot_stamp[slot.index()].is_none() {
                g
            } else {
                None
            });
            if let (Some(entry), Some(g)) = (entry, g) {
                self.group_of[entry as usize] = None;
                if g > 0 {
                    shifts[usize::from(g)] -= 1;
                }
            }
            self.drop_forest(slot);
        }
        self.apply_shifts(&shifts);
        self.retired.insert(
            key,
            RetireRecord {
                groups,
                slots: slots.to_vec(),
                before,
            },
        );
    }

    pub(crate) fn revive(&mut self, key: &K, slots: &[Slot], refill: &mut Vec<Slot>) {
        let matches = self
            .retired
            .get(key)
            .is_some_and(|record| same_slots(&record.slots, slots));
        let Some(record) = matches.then(|| self.retired.remove(key)).flatten() else {
            refill.extend_from_slice(slots);
            return;
        };
        if let Some(top) = slots.iter().max() {
            self.ensure(top.index() + 1);
        }
        let mut usable = [false; GROUP_SLOTS];
        for (g, usable_g) in usable.iter_mut().enumerate().skip(1) {
            let Some(then) = record.groups[g] else {
                continue;
            };
            match self.groups[g] {
                None => {
                    self.groups[g] = Some(Group { size: 0, ..then });
                    self.active_groups += 1;
                    *usable_g = true;
                }
                Some(now) if now.matrix == then.matrix && now.margin == then.margin => {
                    *usable_g = true
                }
                Some(_) => {}
            }
        }
        let mut shifts = [0i64; GROUP_SLOTS];
        for (&slot, &before) in record.slots.iter().zip(&record.before) {
            let entry = self.entry_of[slot.index()];
            match (before, entry) {
                (Some(g), Some(entry))
                    if self.slot_stamp[slot.index()].is_none()
                        && self.group_of[entry as usize].is_none()
                        && (g == 0 || usable[usize::from(g)]) =>
                {
                    self.group_of[entry as usize] = Some(g);
                    if g > 0 {
                        shifts[usize::from(g)] += 1;
                    }
                }
                _ => refill.push(slot),
            }
        }
        for g in 1..GROUP_SLOTS {
            if shifts[g] != 0 {
                self.resize(g, shifts[g]);
            } else if usable[g] && self.groups[g].is_some_and(|group| group.size == 0) {
                self.groups[g] = None;
                self.active_groups -= 1;
            }
        }
    }

    pub(crate) fn put_forest(
        &mut self,
        slots: &[Slot],
        mut bounds: impl FnMut(Slot) -> Option<Rect>,
    ) {
        if let Some(top) = slots.iter().max() {
            self.ensure(top.index() + 1);
        }
        let mut batch_slots = Vec::new();
        let mut batch_boxes = Vec::new();
        for &slot in slots {
            if std::mem::replace(&mut self.seen[slot.index()], true) {
                continue;
            }
            self.kill(slot);
            let Some(b) = bounds(slot) else {
                continue;
            };
            self.slot_stamp[slot.index()] = Some(self.next_stamp);
            self.next_stamp = self.next_stamp.saturating_add(1);
            batch_slots.push(slot);
            batch_boxes.push(b);
        }
        for &slot in slots {
            self.seen[slot.index()] = false;
        }
        let fresh = batch_slots.len();
        if fresh == 0 {
            return;
        }
        let slot_stamp = &self.slot_stamp;
        let mut absorb = |tree: &Delta| {
            for ((slot, b), stamp) in tree.tree.leaves().zip(&tree.stamps) {
                if *stamp == slot_stamp[slot.index()] {
                    batch_slots.push(slot);
                    batch_boxes.push(b);
                }
            }
        };
        let mut keep = Vec::with_capacity(FOREST_LIMIT);
        for tree in std::mem::take(&mut self.forest) {
            if tree.live == 0 {
                continue;
            }
            if tree.live <= fresh {
                absorb(&tree);
            } else {
                keep.push(tree);
            }
        }
        if keep.len() >= FOREST_LIMIT {
            let smallest =
                keep.iter().enumerate().fold(
                    0,
                    |best, (i, tree)| if tree.live < keep[best].live { i } else { best },
                );
            absorb(&keep.remove(smallest));
        }
        let tree = FlatTree::build(self.base.revision(), &batch_slots, &batch_boxes);
        let id = self.next_tree;
        self.next_tree += 1;
        let stamps = tree
            .leaves()
            .map(|(slot, _)| {
                self.tree_of[slot.index()] = id;
                self.slot_stamp[slot.index()]
            })
            .collect();
        keep.push(Delta {
            id,
            live: tree.len(),
            tree,
            stamps,
        });
        self.forest = keep;
    }

    fn free_group(&self) -> Option<usize> {
        (1..GROUP_SLOTS).find(|&g| self.groups[g].is_none())
    }

    fn recount(&mut self) {
        let mut sizes = [0u32; GROUP_SLOTS];
        for g in self.group_of.iter().flatten() {
            if *g > 0 {
                sizes[usize::from(*g)] += 1;
            }
        }
        for (g, &size) in sizes.iter().enumerate().skip(1) {
            if let Some(group) = self.groups[g].as_mut() {
                if size == 0 {
                    self.groups[g] = None;
                } else {
                    group.size = size;
                }
            }
        }
        self.active_groups = self.group_count();
    }

    pub(crate) fn transform(
        &mut self,
        key: K,
        members: &[Slot],
        matrix: Affine,
        margin: f64,
        overflow: &mut Vec<Slot>,
    ) {
        let mut counts = [0u32; GROUP_SLOTS];
        let first = members.first().and_then(|&slot| self.group_at(slot));
        let mut mixed: Option<Vec<Membership>> = None;
        for (i, &slot) in members.iter().enumerate() {
            let g = self.group_at(slot);
            if mixed.is_none() && g != first {
                let mut all = Vec::with_capacity(members.len());
                all.resize(i, first);
                mixed = Some(all);
            }
            if let Some(all) = mixed.as_mut() {
                all.push(g);
            }
            if let Some(g) = g {
                counts[usize::from(g)] += 1;
            }
        }
        let before = match mixed {
            Some(all) => Before::Each(all),
            None => Before::Same(first),
        };
        let snapshot = self.groups;
        if self.active_groups >= GROUP_LIMIT {
            self.recount();
        }
        let mut targets: [Option<u8>; GROUP_SLOTS] = [None; GROUP_SLOTS];
        let mut reserved = Vec::new();
        for g in 0..GROUP_SLOTS {
            if counts[g] == 0 {
                continue;
            }
            let source = if g == 0 { None } else { self.groups[g] };
            if let Some(source) = source.filter(|source| counts[g] == source.size) {
                self.groups[g] = Some(Group {
                    size: source.size,
                    ..Group::new(matrix * source.matrix, source.margin + margin)
                });
                targets[g] = Some(g as u8);
                continue;
            }
            let Some(id) = self.free_group() else {
                continue;
            };
            let (next, base_margin) = match source {
                Some(source) => (matrix * source.matrix, source.margin),
                None => (matrix, 0.0),
            };
            self.groups[id] = Some(Group::new(next, base_margin + margin));
            self.active_groups += 1;
            reserved.push(id);
            targets[g] = Some(id as u8);
        }
        let mut shifts = [0i64; GROUP_SLOTS];
        for (i, &slot) in members.iter().enumerate() {
            let Some(g) = before.at(i) else {
                overflow.push(slot);
                continue;
            };
            let Some(target) = targets[usize::from(g)] else {
                overflow.push(slot);
                continue;
            };
            if target == g {
                continue;
            }
            if let Some(entry) = self.entry_of[slot.index()] {
                self.group_of[entry as usize] = Some(target);
            }
            shifts[usize::from(g)] -= 1;
            shifts[usize::from(target)] += 1;
        }
        self.apply_shifts(&shifts);
        for id in reserved {
            if self.groups[id].is_some_and(|group| group.size == 0) {
                self.groups[id] = None;
                self.active_groups -= 1;
            }
        }
        for (g, &target) in targets.iter().enumerate().skip(1) {
            if target != Some(g as u8) {
                continue;
            }
            let Some(group) = self.groups[g] else {
                continue;
            };
            if group.matrix != Affine::IDENTITY || group.margin != 0.0 {
                continue;
            }
            for (i, &slot) in members.iter().enumerate() {
                if before.at(i) == Some(g as u8)
                    && let Some(entry) = self.entry_of[slot.index()]
                {
                    self.group_of[entry as usize] = Some(0);
                }
            }
            self.groups[g] = None;
            self.active_groups -= 1;
        }
        self.records.insert(
            key,
            GroupRecord {
                groups: snapshot,
                before,
            },
        );
    }

    pub(crate) fn restore(&mut self, key: &K, members: &[Slot], refill: &mut Vec<Slot>) -> bool {
        let Some(record) = self.records.remove(key) else {
            return false;
        };
        self.groups = record.groups;
        self.active_groups = self.group_count();
        for (i, &slot) in members.iter().enumerate() {
            let Some(g) = record.before.at(i) else {
                refill.push(slot);
                continue;
            };
            self.drop_forest(slot);
            if let Some(entry) = self.entry_of[slot.index()] {
                self.group_of[entry as usize] = Some(g);
            }
        }
        true
    }

    pub(crate) fn each(
        &mut self,
        area: Rect,
        mut visit: impl FnMut(Slot) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        let Self {
            base,
            group_of,
            groups,
            active_groups,
            forest,
            slot_stamp,
            stack,
            ..
        } = self;
        if base.len() > 0 {
            base.query(area, stack, |pos, slot| {
                if group_of[pos] == Some(0) {
                    visit(slot)
                } else {
                    ControlFlow::Continue(())
                }
            })?;
            if *active_groups > 0 {
                for (g, group) in groups.iter().enumerate().skip(1) {
                    let Some(group) = group else {
                        continue;
                    };
                    let grown = Rect::new(
                        area.x0 - group.margin,
                        area.y0 - group.margin,
                        area.x1 + group.margin,
                        area.y1 + group.margin,
                    );
                    let tag = Some(g as u8);
                    base.query(map_box(group.inverse, grown), stack, |pos, slot| {
                        if group_of[pos] == tag {
                            visit(slot)
                        } else {
                            ControlFlow::Continue(())
                        }
                    })?;
                }
            }
        }
        for tree in forest.iter().filter(|tree| tree.live > 0) {
            tree.tree.query(area, stack, |pos, slot| {
                if tree.stamps[pos] == slot_stamp[slot.index()] {
                    visit(slot)
                } else {
                    ControlFlow::Continue(())
                }
            })?;
        }
        ControlFlow::Continue(())
    }
}

fn same_slots(kept: &[Slot], slots: &[Slot]) -> bool {
    kept.len() == slots.len() && (kept == slots || kept.iter().eq(slots.iter().rev()))
}

fn invert(m: Affine) -> Affine {
    let [a, b, c, d, e, f] = m.as_coeffs();
    let det = a * d - b * c;
    Affine::new([
        d / det,
        -b / det,
        -c / det,
        a / det,
        (c * f - d * e) / det,
        (b * e - a * f) / det,
    ])
}

fn ulp(value: f64) -> f64 {
    value.abs() * 1e-12 + 1e-9
}

fn map_box(m: Affine, b: Rect) -> Rect {
    let [a, bb, c, d, e, f] = m.as_coeffs();
    let (ax0, ax1) = (a * b.x0, a * b.x1);
    let (cy0, cy1) = (c * b.y0, c * b.y1);
    let (bx0, bx1) = (bb * b.x0, bb * b.x1);
    let (dy0, dy1) = (d * b.y0, d * b.y1);
    let min_x = ax0.min(ax1) + cy0.min(cy1) + e;
    let max_x = ax0.max(ax1) + cy0.max(cy1) + e;
    let min_y = bx0.min(bx1) + dy0.min(dy1) + f;
    let max_y = bx0.max(bx1) + dy0.max(dy1) + f;
    Rect::new(
        min_x - ulp(min_x),
        min_y - ulp(min_y),
        max_x + ulp(max_x),
        max_y + ulp(max_y),
    )
}
