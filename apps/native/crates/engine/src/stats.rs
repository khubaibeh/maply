use std::collections::BTreeMap;

use kurbo::Size;
use mappd_model::doc::{Element, ShapeKind};

use crate::change::{ChangeSet, Direction, ElementChange};
use crate::geometry::size_of;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct TypeCounts {
    pub rect: usize,
    pub circle: usize,
    pub path: usize,
    pub text: usize,
    pub image: usize,
}

impl TypeCounts {
    fn slot(&mut self, kind: ShapeKind) -> &mut usize {
        match kind {
            ShapeKind::Rect => &mut self.rect,
            ShapeKind::Circle => &mut self.circle,
            ShapeKind::Path => &mut self.path,
            ShapeKind::Text => &mut self.text,
            ShapeKind::Image => &mut self.image,
        }
    }
}

#[derive(Debug, Default)]
struct Extent(BTreeMap<u64, usize>);

impl Extent {
    fn key(value: f64) -> u64 {
        value.max(0.0).to_bits()
    }

    fn add(&mut self, value: f64) {
        *self.0.entry(Self::key(value)).or_default() += 1;
    }

    fn remove(&mut self, value: f64) {
        let key = Self::key(value);
        if let Some(count) = self.0.get_mut(&key) {
            *count -= 1;
            if *count == 0 {
                self.0.remove(&key);
            }
        }
    }

    fn max(&self) -> f64 {
        self.0.keys().next_back().map_or(0.0, |bits| f64::from_bits(*bits))
    }
}

#[derive(Debug, Default)]
pub(crate) struct Stats {
    types: TypeCounts,
    widths: Extent,
    heights: Extent,
}

impl Stats {
    pub(crate) fn of<'a>(elements: impl IntoIterator<Item = &'a Element>) -> Stats {
        let mut stats = Stats::default();
        elements.into_iter().for_each(|e| stats.add(e));
        stats
    }

    fn add(&mut self, element: &Element) {
        *self.types.slot(element.shape.kind()) += 1;
        let size = size_of(&element.shape);
        self.widths.add(size.width);
        self.heights.add(size.height);
    }

    fn remove(&mut self, element: &Element) {
        let slot = self.types.slot(element.shape.kind());
        *slot = slot.saturating_sub(1);
        let size = size_of(&element.shape);
        self.widths.remove(size.width);
        self.heights.remove(size.height);
    }

    pub(crate) fn apply(&mut self, change_set: &ChangeSet, direction: Direction) {
        for change in &change_set.elements {
            let (gone, came) = match direction {
                Direction::Forward => (change.before(), change.after()),
                Direction::Backward => (change.after(), change.before()),
            };
            if let ElementChange::Update { before, after } = change
                && before.shape.kind() == after.shape.kind()
                && size_of(&before.shape) == size_of(&after.shape)
            {
                continue;
            }
            gone.inspect(|e| self.remove(e));
            came.inspect(|e| self.add(e));
        }
    }

    pub(crate) fn types(&self) -> TypeCounts {
        self.types
    }

    pub(crate) fn min_size(&self) -> Size {
        Size::new(self.widths.max(), self.heights.max())
    }
}
