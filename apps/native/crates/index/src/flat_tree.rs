use std::ops::ControlFlow;

use kurbo::Rect;

use crate::slots::Slot;

const NODE_SIZE: usize = 16;

#[derive(Debug)]
pub(crate) struct FlatTree {
    revision: u64,
    count: usize,
    boxes: Vec<Rect>,
    entries: Vec<u32>,
    levels: Vec<usize>,
}

impl FlatTree {
    pub(crate) fn empty(revision: u64) -> Self {
        Self {
            revision,
            count: 0,
            boxes: Vec::new(),
            entries: Vec::new(),
            levels: Vec::new(),
        }
    }

    pub(crate) fn build(revision: u64, slots: &[Slot], boxes: &[Rect]) -> Self {
        let count = slots.len();
        if count == 0 {
            return Self::empty(revision);
        }
        let mut levels = vec![count];
        let mut total = count;
        let mut width = count;
        loop {
            width = width.div_ceil(NODE_SIZE);
            total += width;
            levels.push(total);
            if width == 1 {
                break;
            }
        }
        let radix = (count as u64 + 1).next_power_of_two();
        let mut order: Vec<u32> = (0..count as u32).collect();
        let mut keys: Vec<f64> = boxes.iter().map(|b| b.x0 + b.x1).collect();
        sort_by_keys(&mut order, &keys, radix);
        let leaves = count.div_ceil(NODE_SIZE);
        let slice_size = (leaves as f64).sqrt().ceil() as usize * NODE_SIZE;
        for (key, b) in keys.iter_mut().zip(boxes) {
            *key = b.y0 + b.y1;
        }
        for part in order.chunks_mut(slice_size) {
            sort_by_keys(part, &keys, radix);
        }
        let mut out = Vec::with_capacity(total);
        let mut entries = Vec::with_capacity(total);
        for &source in &order {
            out.push(boxes[source as usize]);
            entries.push(slots[source as usize].raw());
        }
        let mut start = 0;
        for &end in &levels[..levels.len() - 1] {
            for child in (start..end).step_by(NODE_SIZE) {
                let last = (child + NODE_SIZE).min(end);
                let union = out[child + 1..last]
                    .iter()
                    .fold(out[child], |acc, b| acc.union(*b));
                out.push(union);
                entries.push(child as u32);
            }
            start = end;
        }
        Self {
            revision,
            count,
            boxes: out,
            entries,
            levels,
        }
    }

    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }

    pub(crate) fn len(&self) -> usize {
        self.count
    }

    pub(crate) fn leaves(&self) -> impl Iterator<Item = (Slot, Rect)> + '_ {
        self.entries[..self.count]
            .iter()
            .zip(&self.boxes)
            .map(|(&slot, &b)| (Slot::from_raw(slot), b))
    }

    pub(crate) fn entry_positions(&self, capacity: usize) -> Vec<Option<u32>> {
        let mut entry_of = vec![None; capacity];
        for (pos, &slot) in self.entries[..self.count].iter().enumerate() {
            entry_of[slot as usize] = Some(pos as u32);
        }
        entry_of
    }

    pub(crate) fn query(
        &self,
        area: Rect,
        stack: &mut Vec<(usize, usize)>,
        mut visit: impl FnMut(usize, Slot) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        if self.count == 0 {
            return ControlFlow::Continue(());
        }
        stack.clear();
        let mut node = self.boxes.len() - 1;
        let mut level = self.levels.len() - 1;
        loop {
            let end = (node + NODE_SIZE).min(self.levels[level]);
            for pos in node..end {
                let b = &self.boxes[pos];
                if area.x1 < b.x0 || area.y1 < b.y0 || area.x0 > b.x1 || area.y0 > b.y1 {
                    continue;
                }
                if node < self.count {
                    visit(pos, Slot::from_raw(self.entries[pos]))?;
                } else {
                    stack.push((self.entries[pos] as usize, level - 1));
                }
            }
            match stack.pop() {
                Some((next, below)) => {
                    node = next;
                    level = below;
                }
                None => return ControlFlow::Continue(()),
            }
        }
    }
}

fn sort_by_keys(order: &mut [u32], keys: &[f64], radix: u64) {
    if order.len() < 2 {
        return;
    }
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &index in order.iter() {
        let key = keys[index as usize];
        if key < min {
            min = key;
        }
        if key > max {
            max = key;
        }
    }
    let top = ((1u64 << 52) / radix - 1) as f64;
    let scale = if max > min { top / (max - min) } else { 0.0 };
    let mut packed: Vec<u64> = order
        .iter()
        .map(|&index| {
            ((keys[index as usize] - min) * scale).floor() as u64 * radix + u64::from(index)
        })
        .collect();
    packed.sort_unstable();
    for (slot, key) in order.iter_mut().zip(packed) {
        *slot = (key % radix) as u32;
    }
}
