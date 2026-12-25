use std::sync::Arc;

use mappd_model::doc::{Element, ElementId, Paint, Shape};
use mappd_model::engine::{Coalesce, EditError, InvalidReason, Patch, SelectIntent};

use crate::change::{ChangeSet, ElementChange, Swap};
use crate::engine::{Context, EditPlan, Planned};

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
