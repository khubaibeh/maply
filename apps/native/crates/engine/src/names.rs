use std::collections::{HashMap, HashSet};

use mappd_model::doc::{Element, ElementId, NameGrid, Shape};
use mappd_model::engine::RowStatus;
use mappd_names::names::{NameIssues, TakenNames};

pub fn bindable(element: &Element) -> bool {
    match &element.shape {
        Shape::Rect(s) => s.bindable,
        Shape::Circle(s) => s.bindable,
        Shape::Path(s) => s.bindable,
        Shape::Text(_) | Shape::Image(_) => false,
    }
}

pub fn name_of(element: &Element) -> &str {
    &element.shape.base().name
}

pub fn status_of(holders: usize) -> RowStatus {
    match holders {
        0 => RowStatus::Missing,
        1 => RowStatus::Bound,
        _ => RowStatus::Conflict,
    }
}

#[derive(Debug, Default)]
pub struct Names {
    holders: HashMap<String, Vec<ElementId>>,
    bound: HashMap<String, usize>,
    rows: HashMap<String, usize>,
    revision: u64,
}

impl Names {
    pub fn of<'a>(elements: impl IntoIterator<Item = &'a Element>, grid: &NameGrid) -> Names {
        let mut names = Names::default();
        for element in elements {
            names.add(element);
        }
        names.set_grid(grid);
        names
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn add(&mut self, element: &Element) {
        let name = name_of(element);
        self.holders
            .entry(name.to_owned())
            .or_default()
            .push(element.id.clone());
        if bindable(element) {
            self.revision += 1;
            if !name.is_empty() {
                *self.bound.entry(name.to_owned()).or_default() += 1;
            }
        }
    }

    pub fn remove(&mut self, element: &Element) {
        let name = name_of(element);
        if let Some(holders) = self.holders.get_mut(name) {
            holders.retain(|id| *id != element.id);
            if holders.is_empty() {
                self.holders.remove(name);
            }
        }
        if bindable(element) {
            self.revision += 1;
            if let Some(count) = self.bound.get_mut(name) {
                *count -= 1;
                if *count == 0 {
                    self.bound.remove(name);
                }
            }
        }
    }

    pub fn replace(&mut self, before: &Element, after: &Element) {
        if name_of(before) != name_of(after) || bindable(before) != bindable(after) {
            self.remove(before);
            self.add(after);
        }
    }

    pub fn set_grid(&mut self, grid: &NameGrid) {
        self.revision += 1;
        self.rows.clear();
        for row in &grid.rows {
            let key = row.first().map_or("", String::as_str);
            *self.rows.entry(key.to_owned()).or_default() += 1;
        }
    }

    pub fn holders(&self, name: &str) -> &[ElementId] {
        self.holders.get(name).map_or(&[], Vec::as_slice)
    }

    pub fn has(&self, name: &str) -> bool {
        self.holders.contains_key(name)
    }

    pub fn bound(&self, key: &str) -> usize {
        self.bound.get(key).copied().unwrap_or(0)
    }

    pub fn rows(&self, key: &str) -> usize {
        self.rows.get(key).copied().unwrap_or(0)
    }

    pub fn row_status(&self, key: &str) -> RowStatus {
        if key.is_empty() {
            RowStatus::Missing
        } else {
            status_of(self.bound(key))
        }
    }

    pub fn row_has_error(&self, key: &str) -> bool {
        key.is_empty() || self.rows(key) >= 2 || NameIssues::of(key).has_error()
    }

    pub fn besides<'a>(&'a self, own: &'a HashSet<ElementId>) -> Besides<'a> {
        Besides { names: self, own }
    }
}

impl TakenNames for Names {
    fn has(&self, name: &str) -> bool {
        Names::has(self, name)
    }
}

pub struct Besides<'a> {
    names: &'a Names,
    own: &'a HashSet<ElementId>,
}

impl TakenNames for Besides<'_> {
    fn has(&self, name: &str) -> bool {
        self.names
            .holders(name)
            .iter()
            .any(|id| !self.own.contains(id))
    }
}
