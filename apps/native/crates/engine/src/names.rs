use std::collections::{HashMap, HashSet};

use mappd_model::doc::{Element, ElementId, NameGrid, Shape, ShapeKind};
use mappd_model::engine::{BindStatus, RowBind, RowStatus, RowTotals};
use mappd_names::names::{
    ElementKind, NameIssues, TakenNames, clean_name, next_free_name, sanitize_name,
};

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

pub fn element_kind(kind: ShapeKind) -> ElementKind {
    match kind {
        ShapeKind::Rect => ElementKind::Rect,
        ShapeKind::Circle => ElementKind::Circle,
        ShapeKind::Path => ElementKind::Path,
        ShapeKind::Text => ElementKind::Text,
        ShapeKind::Image => ElementKind::Image,
    }
}

pub fn fixed_name(element: &Element) -> String {
    sanitize_name(
        name_of(element),
        &element_kind(element.shape.kind()).default_name(),
    )
}

pub fn can_bind(kind: ShapeKind) -> bool {
    matches!(kind, ShapeKind::Rect | ShapeKind::Circle | ShapeKind::Path)
}

pub fn key_has_error(key: &str, rows: usize) -> bool {
    key.is_empty() || rows >= 2 || NameIssues::of(key).has_error()
}

pub fn key_issues(key: &str, rows: usize) -> Vec<String> {
    if key.is_empty() {
        return vec!["blank-key".to_owned()];
    }
    let own = NameIssues::of(key);
    let mut out = Vec::new();
    if rows >= 2 {
        out.push("duplicate-key".to_owned());
    }
    if !own.is_empty() {
        out.push(
            if own.has_error() {
                "key-error"
            } else {
                "key-note"
            }
            .to_owned(),
        );
    }
    out
}

fn flagged_of(name: &str, holders: usize) -> usize {
    if (holders > 1 && !name.is_empty()) || NameIssues::of(name).has_error() {
        holders
    } else {
        0
    }
}

fn total_of(totals: &mut RowTotals, status: RowStatus) -> &mut usize {
    match status {
        RowStatus::Missing => &mut totals.missing,
        RowStatus::Bound => &mut totals.bound,
        RowStatus::Conflict => &mut totals.conflict,
    }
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
    first: HashMap<String, usize>,
    totals: RowTotals,
    bindable: usize,
    unbound: usize,
    flagged: usize,
    revision: u64,
    version: u64,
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

    pub fn version(&self) -> u64 {
        self.version
    }

    fn reflag(&mut self, name: &str, before: usize, after: usize) {
        self.flagged = self.flagged + flagged_of(name, after) - flagged_of(name, before);
    }

    fn rebind(&mut self, name: &str, before: usize, after: usize) {
        let rows = self.rows(name);
        if rows > 0 {
            *total_of(&mut self.totals, status_of(before)) -= rows;
            *total_of(&mut self.totals, status_of(after)) += rows;
        }
    }

    pub fn add(&mut self, element: &Element) {
        self.version += 1;
        let name = name_of(element);
        let holders = self.holders.entry(name.to_owned()).or_default();
        holders.push(element.id.clone());
        let count = holders.len();
        self.reflag(name, count - 1, count);
        if bindable(element) {
            self.revision += 1;
            self.bindable += 1;
            if name.is_empty() || self.rows(name) == 0 {
                self.unbound += 1;
            }
            if !name.is_empty() {
                let bound = self.bound.entry(name.to_owned()).or_default();
                *bound += 1;
                let after = *bound;
                self.rebind(name, after - 1, after);
            }
        }
    }

    pub fn remove(&mut self, element: &Element) {
        self.version += 1;
        let name = name_of(element);
        if let Some(holders) = self.holders.get_mut(name) {
            let before = holders.len();
            holders.retain(|id| *id != element.id);
            let after = holders.len();
            if after == 0 {
                self.holders.remove(name);
            }
            self.reflag(name, before, after);
        }
        if bindable(element) {
            self.revision += 1;
            self.bindable -= 1;
            if name.is_empty() || self.rows(name) == 0 {
                self.unbound -= 1;
            }
            if let Some(count) = self.bound.get_mut(name) {
                *count -= 1;
                let after = *count;
                if after == 0 {
                    self.bound.remove(name);
                }
                self.rebind(name, after + 1, after);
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
        self.version += 1;
        self.rows.clear();
        self.first.clear();
        for (at, row) in grid.rows.iter().enumerate() {
            let key = row.first().map_or("", String::as_str);
            *self.rows.entry(key.to_owned()).or_default() += 1;
            if !key.is_empty() {
                self.first.entry(key.to_owned()).or_insert(at);
            }
        }
        let mut totals = RowTotals::default();
        for (key, &rows) in &self.rows {
            *total_of(&mut totals, self.row_status(key)) += rows;
            if key_has_error(key, rows) {
                totals.issues += rows;
            }
        }
        self.totals = totals;
        let held: usize = self
            .bound
            .iter()
            .filter(|(name, _)| self.rows.contains_key(name.as_str()))
            .map(|(_, count)| count)
            .sum();
        self.unbound = self.bindable - held;
    }

    pub fn totals(&self) -> RowTotals {
        self.totals
    }

    pub fn bindable_count(&self) -> usize {
        self.bindable
    }

    pub fn unbound_count(&self) -> usize {
        self.unbound
    }

    pub fn flagged_count(&self) -> usize {
        self.flagged
    }

    pub fn first_row(&self, key: &str) -> Option<usize> {
        self.first.get(key).copied()
    }

    pub fn row_issues(&self, key: &str) -> Vec<String> {
        key_issues(key, self.rows(key))
    }

    pub fn issues_of(&self, element: &Element) -> NameIssues {
        let name = name_of(element);
        let own = NameIssues::of(name);
        if !name.is_empty() && self.holders(name).len() > 1 {
            own.with_duplicate()
        } else {
            own
        }
    }

    pub fn flagged(&self, element: &Element) -> bool {
        let name = name_of(element);
        flagged_of(name, self.holders(name).len()) > 0
    }

    pub fn bind_status(&self, element: &Element) -> BindStatus {
        if !bindable(element) {
            return BindStatus::Off;
        }
        let name = name_of(element);
        if !name.is_empty() && self.rows(name) > 0 {
            BindStatus::Bound
        } else {
            BindStatus::Unbound
        }
    }

    pub fn row_bind(&self, element: &Element) -> RowBind {
        if !can_bind(element.shape.kind()) {
            return RowBind::None;
        }
        match self.bind_status(element) {
            BindStatus::Bound => RowBind::Bound,
            BindStatus::Unbound => RowBind::Unbound,
            BindStatus::Off => RowBind::Off,
        }
    }

    pub fn unbound(&self, element: &Element) -> bool {
        self.bind_status(element) == BindStatus::Unbound
    }

    pub fn rowless(&self, element: &Element) -> bool {
        let name = name_of(element);
        bindable(element)
            && !name.is_empty()
            && self.rows(name) == 0
            && !NameIssues::of(name).has_error()
    }

    pub fn suggest(&self, element: &Element, draft: Option<&str>) -> Option<String> {
        let name = draft.map_or_else(|| name_of(element).to_owned(), clean_name);
        let own = HashSet::from([element.id.clone()]);
        let taken = self.besides(&own);
        let issues = NameIssues::of(&name);
        if !issues.has_error() && (name.is_empty() || !taken.has(&name)) {
            return None;
        }
        let base = if issues.has_error() {
            sanitize_name(&name, &element_kind(element.shape.kind()).default_name())
        } else {
            name
        };
        Some(next_free_name(&base, &taken))
    }

    pub fn row_keys(&self) -> RowKeys<'_> {
        RowKeys { names: self }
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
        key_has_error(key, self.rows(key))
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

pub struct RowKeys<'a> {
    names: &'a Names,
}

impl TakenNames for RowKeys<'_> {
    fn has(&self, name: &str) -> bool {
        self.names.rows(name) > 0
    }
}
