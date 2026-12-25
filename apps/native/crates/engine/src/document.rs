use std::cmp::Ordering;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};

use mappd_model::doc::{Canvas, Element, ElementId, Frame, NameGrid, Paint};

use crate::change::{ChangeSet, Direction, ElementChange, Swap, apply_grid};

static NEXT_GENERATION: AtomicU64 = AtomicU64::new(1);

pub(crate) fn next_generation() -> u64 {
    NEXT_GENERATION.fetch_add(1, AtomicOrdering::Relaxed)
}

const BULK_ORDER: usize = 256;

pub fn default_canvas() -> Canvas {
    Canvas {
        frame: Frame::new(0.0, 0.0, 1920.0, 1080.0),
        color: Paint::rgb(0xffffff),
    }
}

pub fn empty_grid() -> NameGrid {
    NameGrid {
        headers: vec!["name".to_owned()],
        rows: Vec::new(),
    }
}

pub fn compare_order(a: &Element, b: &Element) -> Ordering {
    a.order_key.cmp(&b.order_key).then_with(|| a.id.cmp(&b.id))
}

#[derive(Clone, Debug)]
struct Slot {
    element: Arc<Element>,
    seq: u64,
}

#[derive(Clone, Debug)]
pub struct Content {
    pub name: String,
    pub canvas: Canvas,
    pub grid: NameGrid,
    pub elements: Vec<Arc<Element>>,
}

#[derive(Debug)]
pub struct Document {
    by_id: HashMap<ElementId, Slot>,
    order: Vec<ElementId>,
    next_seq: u64,
    name: String,
    canvas: Canvas,
    grid: NameGrid,
    generation: u64,
    revision: u64,
    order_revision: u64,
}

impl Default for Document {
    fn default() -> Document {
        Document {
            by_id: HashMap::new(),
            order: Vec::new(),
            next_seq: 0,
            name: "Untitled".to_owned(),
            canvas: default_canvas(),
            grid: empty_grid(),
            generation: next_generation(),
            revision: 0,
            order_revision: 0,
        }
    }
}

impl Document {
    pub fn get(&self, id: &ElementId) -> Option<&Arc<Element>> {
        self.by_id.get(id).map(|slot| &slot.element)
    }

    pub fn contains(&self, id: &ElementId) -> bool {
        self.by_id.contains_key(id)
    }

    pub fn len(&self) -> usize {
        self.by_id.len()
    }

    pub fn is_empty(&self) -> bool {
        self.by_id.is_empty()
    }

    pub fn order(&self) -> &[ElementId] {
        &self.order
    }

    pub fn elements(&self) -> impl Iterator<Item = &Arc<Element>> {
        self.order.iter().map(|id| &self.by_id[id].element)
    }

    pub fn arrival(&self) -> Vec<&Arc<Element>> {
        let mut slots: Vec<&Slot> = self.by_id.values().collect();
        slots.sort_unstable_by_key(|slot| slot.seq);
        slots.into_iter().map(|slot| &slot.element).collect()
    }

    pub fn position_of(&self, id: &ElementId) -> Option<usize> {
        let element = self.get(id)?;
        let at = self.position(element);
        (self.order.get(at) == Some(id)).then_some(at)
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    pub fn canvas(&self) -> &Canvas {
        &self.canvas
    }

    pub fn grid(&self) -> &NameGrid {
        &self.grid
    }

    pub fn generation(&self) -> u64 {
        self.generation
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn order_revision(&self) -> u64 {
        self.order_revision
    }

    fn position(&self, element: &Element) -> usize {
        self.order
            .partition_point(|id| compare_order(&self.by_id[id].element, element) == Ordering::Less)
    }

    pub(crate) fn swap(&mut self, content: Content, sorted: Vec<ElementId>) {
        self.by_id = content
            .elements
            .into_iter()
            .enumerate()
            .map(|(seq, element)| {
                (
                    element.id.clone(),
                    Slot {
                        element,
                        seq: seq as u64,
                    },
                )
            })
            .collect();
        self.next_seq = self.by_id.len() as u64;
        self.order = sorted;
        self.name = content.name;
        self.canvas = content.canvas;
        self.grid = content.grid;
        self.generation = next_generation();
        self.revision = 0;
        self.order_revision += 1;
    }

    pub(crate) fn apply(&mut self, change_set: &ChangeSet, direction: Direction) {
        let touches = change_set
            .elements
            .iter()
            .filter(|c| match c {
                ElementChange::Update { before, after } => before.order_key != after.order_key,
                _ => true,
            })
            .count();
        let bulk = touches > BULK_ORDER;
        let mut step = |change: &ElementChange| self.apply_change(change, direction, bulk);
        match direction {
            Direction::Forward => change_set.elements.iter().for_each(&mut step),
            Direction::Backward => change_set.elements.iter().rev().for_each(&mut step),
        }
        if bulk {
            self.resort();
        }
        if touches > 0 {
            self.order_revision += 1;
        }
        if let Some(canvas) = &change_set.canvas {
            self.canvas = canvas.side(direction).clone();
        }
        if let Some(name) = &change_set.name {
            self.name = name.side(direction).clone();
        }
        if let Some(grid) = &change_set.grid {
            self.grid = apply_grid(&self.grid, grid, direction);
        }
        self.revision += 1;
    }

    fn resort(&mut self) {
        let by_id = &self.by_id;
        let mut order: Vec<ElementId> = by_id.keys().cloned().collect();
        order.sort_unstable_by(|a, b| compare_order(&by_id[a].element, &by_id[b].element));
        self.order = order;
    }

    fn apply_change(&mut self, change: &ElementChange, direction: Direction, bulk: bool) {
        let forward = direction == Direction::Forward;
        match change {
            ElementChange::Add(e) if forward => self.put(e, bulk),
            ElementChange::Remove(e) if !forward => self.put(e, bulk),
            ElementChange::Add(e) | ElementChange::Remove(e) => self.drop(&e.id, bulk),
            ElementChange::Update { before, after } => {
                let to = if forward { after } else { before };
                let Some(slot) = self.by_id.get_mut(&to.id) else {
                    return;
                };
                if slot.element.order_key == to.order_key {
                    slot.element = Arc::clone(to);
                    return;
                }
                if !bulk {
                    self.unlist(&to.id);
                }
                if let Some(slot) = self.by_id.get_mut(&to.id) {
                    slot.element = Arc::clone(to);
                }
                if !bulk {
                    let at = self.position(to);
                    self.order.insert(at, to.id.clone());
                }
            }
        }
    }

    fn put(&mut self, element: &Arc<Element>, bulk: bool) {
        if self.by_id.contains_key(&element.id) {
            self.drop(&element.id, bulk);
        }
        let seq = self.next_seq;
        self.next_seq += 1;
        self.by_id.insert(
            element.id.clone(),
            Slot {
                element: Arc::clone(element),
                seq,
            },
        );
        if !bulk {
            let at = self.position(element);
            self.order.insert(at, element.id.clone());
        }
    }

    fn unlist(&mut self, id: &ElementId) {
        let Some(element) = self.get(id).cloned() else {
            return;
        };
        let at = self.position(&element);
        if self.order.get(at) == Some(id) {
            self.order.remove(at);
        } else if let Some(at) = self.order.iter().position(|o| o == id) {
            self.order.remove(at);
        }
    }

    fn drop(&mut self, id: &ElementId, bulk: bool) {
        if !self.by_id.contains_key(id) {
            return;
        }
        if !bulk {
            self.unlist(id);
        }
        self.by_id.remove(id);
    }

    pub(crate) fn changes_from(&self, patch: RemotePatch) -> ChangeSet {
        let mut elements: Vec<ElementChange> = patch
            .elements
            .into_iter()
            .filter_map(|after| match self.get(&after.id) {
                None => Some(ElementChange::Add(after)),
                Some(before) if Arc::ptr_eq(before, &after) => None,
                Some(before) => Some(ElementChange::Update {
                    before: Arc::clone(before),
                    after,
                }),
            })
            .collect();
        elements.extend(patch.removed.iter().filter_map(|id| {
            self.get(id)
                .map(|before| ElementChange::Remove(Arc::clone(before)))
        }));
        ChangeSet {
            label: "Remote".to_owned(),
            elements,
            name: patch.name.filter(|n| *n != self.name).map(|after| Swap {
                before: self.name.clone(),
                after,
            }),
            canvas: patch.canvas.map(|after| Swap {
                before: self.canvas.clone(),
                after,
            }),
            grid: patch.grid.map(|after| {
                crate::change::GridChange::Replace(Swap {
                    before: self.grid.clone(),
                    after,
                })
            }),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct RemotePatch {
    pub elements: Vec<Arc<Element>>,
    pub removed: Vec<ElementId>,
    pub name: Option<String>,
    pub canvas: Option<Canvas>,
    pub grid: Option<NameGrid>,
}
