use std::collections::BTreeMap;

use kurbo::Size;
use mappd_model::doc::{Element, Shape, ShapeKind};
use mappd_model::engine::KindCounts;

use crate::change::{ChangeSet, Direction, ElementChange};
use crate::geometry::size_of;

fn same_size(a: &Shape, b: &Shape) -> bool {
    match (a, b) {
        (Shape::Rect(x), Shape::Rect(y)) => x.size == y.size && x.rotation == y.rotation,
        (Shape::Text(x), Shape::Text(y)) => x.size == y.size && x.rotation == y.rotation,
        (Shape::Image(x), Shape::Image(y)) => x.size == y.size && x.rotation == y.rotation,
        (Shape::Circle(x), Shape::Circle(y)) => x.r == y.r,
        (Shape::Path(x), Shape::Path(y)) => x.path == y.path,
        _ => false,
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
        self.0
            .keys()
            .next_back()
            .map_or(0.0, |bits| f64::from_bits(*bits))
    }
}

#[derive(Debug, Default)]
pub(crate) struct Stats {
    kinds: KindCounts,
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
        self.kinds.add(element.shape.kind());
        let size = size_of(&element.shape);
        self.widths.add(size.width);
        self.heights.add(size.height);
    }

    fn remove(&mut self, element: &Element) {
        let slot = match element.shape.kind() {
            ShapeKind::Rect => &mut self.kinds.rect,
            ShapeKind::Circle => &mut self.kinds.circle,
            ShapeKind::Path => &mut self.kinds.path,
            ShapeKind::Text => &mut self.kinds.text,
            ShapeKind::Image => &mut self.kinds.image,
        };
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
                && same_size(&before.shape, &after.shape)
            {
                continue;
            }
            gone.inspect(|e| self.remove(e));
            came.inspect(|e| self.add(e));
        }
    }

    pub(crate) fn kinds(&self) -> KindCounts {
        self.kinds
    }

    pub(crate) fn min_size(&self) -> Size {
        Size::new(self.widths.max(), self.heights.max())
    }
}
