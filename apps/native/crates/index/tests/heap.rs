mod support;

use std::collections::HashMap;

use mappd_index::heap::MaxHeap;
use mappd_index::slots::{Slot, SlotTable};
use support::Rng;

fn slots(n: u32) -> Vec<Slot> {
    let table: SlotTable<u32> = (0..n).collect();
    (0..n).map(|id| table.slot_of(&id).expect("slot")).collect()
}

#[test]
fn empty_heap_has_no_peak() {
    let mut heap = MaxHeap::default();
    assert_eq!(heap.peek(), None);
    let slot = slots(1)[0];
    heap.set(slot, 4.0);
    heap.remove(slot);
    assert_eq!(heap.peek(), None);
    assert!(heap.is_empty());
}

#[test]
fn set_replaces_the_value_of_a_slot() {
    let all = slots(3);
    let mut heap = MaxHeap::default();
    heap.set(all[0], 10.0);
    heap.set(all[1], 5.0);
    heap.set(all[0], 1.0);
    assert_eq!(heap.peek(), Some(5.0));
    assert_eq!(heap.len(), 2);
}

#[test]
fn appends_heapify_on_first_peek() {
    let all = slots(4);
    let mut heap = MaxHeap::default();
    for (slot, value) in all.iter().zip([3.0, 9.0, 2.0, 7.0]) {
        heap.append(*slot, value);
    }
    assert_eq!(heap.peek(), Some(9.0));
    heap.remove(all[1]);
    assert_eq!(heap.peek(), Some(7.0));
    heap.clear();
    assert_eq!(heap.peek(), None);
}

#[test]
fn tracks_the_max_through_random_churn() {
    let all = slots(500);
    let mut rng = Rng::new(5);
    let mut heap = MaxHeap::default();
    let mut model: HashMap<Slot, f64> = HashMap::new();
    for step in 0..20_000 {
        let slot = all[rng.below(all.len())];
        let roll = rng.next();
        if roll < 0.45 {
            let value = (rng.next() * 1000.0).floor();
            heap.set(slot, value);
            model.insert(slot, value);
        } else if roll < 0.5 && step < 500 {
            let value = (rng.next() * 1000.0).floor();
            heap.append(slot, value);
            model.insert(slot, value);
        } else {
            heap.remove(slot);
            model.remove(&slot);
        }
        let want = model.values().copied().fold(None, |best: Option<f64>, v| {
            Some(best.map_or(v, |b| b.max(v)))
        });
        assert_eq!(heap.peek(), want);
        assert_eq!(heap.len(), model.len());
    }
}
