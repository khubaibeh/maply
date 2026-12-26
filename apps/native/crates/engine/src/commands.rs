use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use kurbo::{Point, Size};
use mappd_geom::frame::Frame;
use mappd_geom::rotation::{cos_sin, to_world};
use mappd_model::doc::{Element, ElementId, Paint, PathData, Shape};
use mappd_model::engine::{Coalesce, EditError, InvalidReason, KeyPair, Patch, SelectIntent};
use mappd_names::names::{NameIssues, NamePass, clean_name};
use mappd_names::reading::{Rect, reading_order};

use crate::change::{ChangeSet, ElementChange, Swap};
use crate::document::Document;
use crate::engine::{Context, EditPlan, Planned};
use crate::names::{fixed_name, name_of};
use crate::shape::shape_rect;

fn targets(ids: Option<Vec<ElementId>>, context: &Context) -> Result<Vec<Arc<Element>>, EditError> {
    let ids = ids.unwrap_or_else(|| context.selection.ids().to_vec());
    ids.into_iter()
        .map(|id| match context.document.get(&id) {
            Some(element) => Ok(Arc::clone(element)),
            None => Err(EditError::Invalid(InvalidReason::Missing(id))),
        })
        .collect()
}

fn set<T: Clone + PartialEq>(slot: &mut T, value: &Option<T>) -> bool {
    match value {
        Some(value) if slot != value => {
            *slot = value.clone();
            true
        }
        _ => false,
    }
}

fn paints(
    fill: &mut Paint,
    stroke: &mut Paint,
    width: &mut f64,
    bindable: &mut bool,
    patch: &Patch,
) -> bool {
    let fill = set(fill, &patch.fill);
    let stroke = set(stroke, &patch.stroke);
    let width = set(width, &patch.stroke_width);
    let bindable = set(bindable, &patch.bindable);
    fill | stroke | width | bindable
}

fn patched(element: &Element, patch: &Patch) -> Option<Element> {
    let mut next = element.clone();
    let base = next.shape.base_mut();
    let locked = set(&mut base.locked, &patch.locked);
    let visible = set(&mut base.visible, &patch.visible);
    let fields = match &mut next.shape {
        Shape::Rect(s) => paints(
            &mut s.fill,
            &mut s.stroke,
            &mut s.stroke_width,
            &mut s.bindable,
            patch,
        ),
        Shape::Circle(s) => paints(
            &mut s.fill,
            &mut s.stroke,
            &mut s.stroke_width,
            &mut s.bindable,
            patch,
        ),
        Shape::Path(s) => paints(
            &mut s.fill,
            &mut s.stroke,
            &mut s.stroke_width,
            &mut s.bindable,
            patch,
        ),
        Shape::Text(s) => {
            let fill = set(&mut s.fill, &patch.fill);
            let text = set(&mut s.text, &patch.text);
            let size = set(&mut s.font_size, &patch.font_size);
            fill | text | size
        }
        Shape::Image(_) => false,
    };
    (locked | visible | fields).then_some(next)
}

pub fn set_fields(
    ids: Option<Vec<ElementId>>,
    patch: Patch,
    label: String,
    coalesce: Option<Coalesce>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let mut change_set = ChangeSet::new(label);
        for before in targets(ids, context)? {
            if let Some(after) = patched(&before, &patch) {
                change_set.elements.push(ElementChange::Update {
                    before,
                    after: Arc::new(after),
                });
            }
        }
        if change_set.elements.is_empty() {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan {
            coalesce: coalesce.map(|c| c.0),
            ..EditPlan::new(change_set)
        }
        .into())
    }
}

pub fn remove_selection(context: &Context) -> Result<Planned, EditError> {
    let elements: Vec<ElementChange> = targets(None, context)?
        .into_iter()
        .map(ElementChange::Remove)
        .collect();
    if elements.is_empty() {
        return Ok(Planned::Unchanged);
    }
    Ok(EditPlan {
        selection_after: Some(SelectIntent::None),
        ..EditPlan::new(ChangeSet {
            elements,
            ..ChangeSet::new("Delete")
        })
    }
    .into())
}

fn pinned(origin: Point, size: Size, angle: f64, next: Size) -> Point {
    let frame = Frame::new(origin.x, origin.y, size.width, size.height);
    let pin = to_world(frame, Some(angle), origin);
    let (c, s) = cos_sin(angle);
    let Size { width, height } = next;
    Point::new(
        pin.x + c * width / 2.0 - s * height / 2.0 - width / 2.0,
        pin.y + s * width / 2.0 + c * height / 2.0 - height / 2.0,
    )
}

pub fn edit_text(
    id: ElementId,
    text: String,
    top: f64,
    size: Size,
    label: String,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let Some(before) = context.document.get(&id).cloned() else {
            return Err(EditError::Invalid(InvalidReason::Missing(id)));
        };
        if text.is_empty() {
            return Ok(EditPlan {
                selection_after: Some(SelectIntent::None),
                ..EditPlan::new(ChangeSet {
                    elements: vec![ElementChange::Remove(before)],
                    ..ChangeSet::new("Delete")
                })
            }
            .into());
        }
        let mut after = before.as_ref().clone();
        let Shape::Text(shape) = &mut after.shape else {
            return Ok(Planned::Unchanged);
        };
        let next = Size::new(size.width, size.height.max(shape.font_size));
        let origin = match shape.rotation {
            None => Point::new(shape.origin.x, top),
            Some(angle) => pinned(shape.origin, shape.size, angle, next),
        };
        shape.text = text;
        shape.size = next;
        shape.origin = origin;
        if after == *before {
            return Ok(Planned::Unchanged);
        }
        let mut change_set = ChangeSet::new(label);
        change_set.elements.push(ElementChange::Update {
            before,
            after: Arc::new(after),
        });
        Ok(EditPlan::new(change_set).into())
    }
}

pub fn replace_path(
    id: ElementId,
    before: Element,
    path: PathData,
    label: String,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let Some(current) = context.document.get(&id).cloned() else {
            return Err(EditError::Stale);
        };
        if *current != before {
            return Err(EditError::Stale);
        }
        let base = current.shape.base();
        if base.locked || !base.visible {
            return Err(EditError::Locked(vec![id]));
        }
        let mut after = before;
        let Shape::Path(shape) = &mut after.shape else {
            return Err(EditError::Stale);
        };
        shape.closed = path.is_closed();
        shape.path = path;
        let mut change_set = ChangeSet::new(label);
        change_set.elements.push(ElementChange::Update {
            before: current,
            after: Arc::new(after),
        });
        Ok(EditPlan {
            selection_after: Some(SelectIntent::Set(vec![id])),
            ..EditPlan::new(change_set)
        }
        .into())
    }
}

pub fn assign_names(
    pairs: Vec<KeyPair>,
    label: &'static str,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let mut change_set = ChangeSet::new(label);
        for pair in pairs {
            let Some(before) = context.document.get(&pair.id).cloned() else {
                return Err(EditError::Invalid(InvalidReason::Missing(pair.id)));
            };
            let name = clean_name(&pair.name);
            if name.is_empty() || name == before.shape.base().name {
                continue;
            }
            let mut after = before.as_ref().clone();
            after.shape.base_mut().name = name;
            change_set.elements.push(ElementChange::Update {
                before,
                after: Arc::new(after),
            });
        }
        if change_set.elements.is_empty() {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan::new(change_set).into())
    }
}

pub fn set_project_name(name: String) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let before = context.document.name();
        if before == name {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan::new(ChangeSet {
            name: Some(Swap {
                before: before.to_owned(),
                after: name,
            }),
            ..ChangeSet::new("Rename project")
        })
        .into())
    }
}

fn renamed(before: &Arc<Element>, name: String) -> ElementChange {
    let mut after = before.as_ref().clone();
    after.shape.base_mut().name = name;
    ElementChange::Update {
        before: Arc::clone(before),
        after: Arc::new(after),
    }
}

fn planned(change_set: ChangeSet) -> Result<Planned, EditError> {
    if change_set.elements.is_empty() {
        return Ok(Planned::Unchanged);
    }
    Ok(EditPlan::new(change_set).into())
}

fn rename_one(context: &Context, id: &ElementId, raw: &str) -> Result<Planned, EditError> {
    let Some(before) = context.document.get(id) else {
        return Err(EditError::Invalid(InvalidReason::Missing(id.clone())));
    };
    let name = clean_name(raw);
    if name.is_empty() || name == name_of(before) {
        return Ok(Planned::Unchanged);
    }
    let mut change_set = ChangeSet::new("Rename");
    change_set.elements.push(renamed(before, name));
    planned(change_set)
}

pub fn rename(id: ElementId, raw: String) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| rename_one(context, &id, &raw)
}

pub fn rename_each(
    ids: Vec<ElementId>,
    raw: String,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let base = clean_name(&raw);
        if base.is_empty() || ids.is_empty() {
            return Ok(Planned::Unchanged);
        }
        if let [only] = ids.as_slice() {
            return rename_one(context, only, &base);
        }
        let mut found = Vec::with_capacity(ids.len());
        for id in &ids {
            match context.document.get(id) {
                Some(element) => found.push(Arc::clone(element)),
                None => return Err(EditError::Invalid(InvalidReason::Missing(id.clone()))),
            }
        }
        let own: HashSet<ElementId> = ids.iter().cloned().collect();
        let mut pass = NamePass::new(context.document.names().besides(&own));
        let first = format!("{base}_1");
        let placed = found.into_iter().map(|element| {
            let rect = shape_rect(&element.shape);
            let rect = Rect {
                x: rect.x0,
                y: rect.y0,
                width: rect.width(),
                height: rect.height(),
            };
            (element, rect)
        });
        let mut change_set = ChangeSet::new("Rename");
        for before in reading_order(placed) {
            let name = pass.take(&first);
            if name != name_of(&before) {
                change_set.elements.push(renamed(&before, name));
            }
        }
        planned(change_set)
    }
}

fn lowest_holder(
    document: &Document,
    name: &str,
    cache: &mut HashMap<String, ElementId>,
) -> Option<ElementId> {
    if let Some(hit) = cache.get(name) {
        return Some(hit.clone());
    }
    let best = document
        .names()
        .holders(name)
        .iter()
        .min_by_key(|id| document.position_of(id).unwrap_or(usize::MAX))?
        .clone();
    cache.insert(name.to_owned(), best.clone());
    Some(best)
}

pub fn fix_names(
    ids: Option<Vec<ElementId>>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let document = context.document;
        let names = document.names();
        let targets: Vec<Arc<Element>> = match ids {
            None => document
                .order()
                .iter()
                .filter_map(|slot| document.at(*slot))
                .filter(|element| names.flagged(element))
                .cloned()
                .collect(),
            Some(ids) => {
                let mut ranked: Vec<(usize, Arc<Element>)> = ids
                    .iter()
                    .filter_map(|id| Some((document.position_of(id)?, document.get(id)?)))
                    .filter(|(_, element)| names.flagged(element))
                    .map(|(at, element)| (at, Arc::clone(element)))
                    .collect();
                ranked.sort_by_key(|(at, _)| *at);
                ranked.dedup_by_key(|(at, _)| *at);
                ranked.into_iter().map(|(_, element)| element).collect()
            }
        };
        let mut pass = NamePass::new(names);
        let mut lowest = HashMap::new();
        let mut change_set = ChangeSet::new("Fix names");
        for before in targets {
            let name = name_of(&before);
            if !name.is_empty() && names.rows(name) > 0 {
                continue;
            }
            let next = if NameIssues::of(name).has_error() {
                Some(pass.take(&fixed_name(&before)))
            } else if lowest_holder(document, name, &mut lowest).as_ref() == Some(&before.id) {
                None
            } else {
                Some(pass.take(name))
            };
            if let Some(next) = next
                && next != name
            {
                change_set.elements.push(renamed(&before, next));
            }
        }
        planned(change_set)
    }
}

pub fn apply_suggestion(
    id: ElementId,
    draft: Option<String>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let Some(element) = context.document.get(&id) else {
            return Ok(Planned::Unchanged);
        };
        match context.document.names().suggest(element, draft.as_deref()) {
            Some(next) => rename_one(context, &id, &next),
            None => Ok(Planned::Unchanged),
        }
    }
}
