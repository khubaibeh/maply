use std::collections::HashMap;
use std::hash::Hash;

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct Slot(u32);

impl Slot {
    pub(crate) fn from_raw(raw: u32) -> Self {
        Self(raw)
    }

    pub(crate) fn raw(self) -> u32 {
        self.0
    }

    pub fn index(self) -> usize {
        self.0 as usize
    }
}

#[derive(Debug, Clone)]
pub struct SlotTable<Id> {
    slot_of: HashMap<Id, Slot>,
    ids: Vec<Id>,
    reentered: bool,
}

impl<Id> Default for SlotTable<Id> {
    fn default() -> Self {
        Self {
            slot_of: HashMap::new(),
            ids: Vec::new(),
            reentered: false,
        }
    }
}

impl<Id: Hash + Eq + Clone> SlotTable<Id> {
    pub fn enter(&mut self, id: Id) -> Slot {
        if let Some(&slot) = self.slot_of.get(&id) {
            self.reentered = true;
            return slot;
        }
        let slot = Slot(self.ids.len() as u32);
        self.slot_of.insert(id.clone(), slot);
        self.ids.push(id);
        slot
    }

    pub fn slot_of(&self, id: &Id) -> Option<Slot> {
        self.slot_of.get(id).copied()
    }

    pub fn id(&self, slot: Slot) -> &Id {
        &self.ids[slot.index()]
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn in_entry_order(&self) -> bool {
        !self.reentered
    }

    pub fn iter(&self) -> impl Iterator<Item = (Slot, &Id)> {
        self.ids
            .iter()
            .enumerate()
            .map(|(i, id)| (Slot(i as u32), id))
    }
}

impl<Id: Hash + Eq + Clone> FromIterator<Id> for SlotTable<Id> {
    fn from_iter<T: IntoIterator<Item = Id>>(iter: T) -> Self {
        let mut table = Self::default();
        for id in iter {
            table.enter(id);
        }
        table
    }
}
