use std::collections::HashSet;
use std::sync::Arc;

use foldhash::fast::RandomState;
use kurbo::{Point, Rect, Size, Vec2};
use mappd_geom::affine::{Reflection, ScaleProblem as GeomProblem, scale_problem, scaling};
use mappd_geom::fit::{ConfineMode, fit_group, tidy, turn_shift};
use mappd_geom::frame::{Frame as GeomFrame, clamp_shift, frame_around, limits_for};
use mappd_geom::num::{max, min, round};
use mappd_geom::rotation::{cos_sin, normalize_angle, quarter_turn, to_world};
use mappd_geom::shape::Shape as Geom;
use mappd_model::doc::{Canvas, Element, ElementId, Frame, Paint, Shape, ShapeKind};
use mappd_model::engine::{
    AlignTo, Coalesce, EditError, InvalidReason, Reorder, ScaleProblem, SelectIntent, Side,
};
use mappd_names::names::{NamePass, TakenNames};
use mappd_steps::rules::keeps_ratio_of_kinds;

use crate::change::{ChangeSet, ElementChange, Swap};
use crate::document::{Document, bits};
use crate::engine::{Context, EditPlan, Planned};
use crate::order::keys_between;
use crate::projections::measure;
use crate::shape::{geom_of, with_geom};

const KINDS: [(u16, ShapeKind); 5] = [
    (bits::RECT, ShapeKind::Rect),
    (bits::CIRCLE, ShapeKind::Circle),
    (bits::PATH, ShapeKind::Path),
    (bits::TEXT, ShapeKind::Text),
    (bits::IMAGE, ShapeKind::Image),
];

pub fn box_of(r: Rect) -> GeomFrame {
    GeomFrame::new(r.x0, r.y0, r.width(), r.height())
}

pub fn canvas_box(canvas: &Canvas) -> GeomFrame {
    let Frame { origin, size } = canvas.frame;
    GeomFrame::new(origin.x, origin.y, size.width, size.height)
}

fn coalesced(plan: EditPlan, coalesce: Option<Coalesce>) -> Planned {
    EditPlan {
        coalesce: coalesce.map(|c| c.0),
        ..plan
    }
    .into()
}

fn invalid(reason: InvalidReason) -> Result<Planned, EditError> {
    Err(EditError::Invalid(reason))
}

pub(crate) fn locked_in(context: &Context) -> Result<(), EditError> {
    let selection = context.selection;
    let locked: Vec<ElementId> = selection
        .slots()
        .iter()
        .zip(selection.ids())
        .filter(|(slot, _)| {
            context
                .document
                .fact(**slot)
                .is_some_and(|fact| fact.bits & bits::LOCKED != 0)
        })
        .map(|(_, id)| id.clone())
        .collect();
    if locked.is_empty() {
        Ok(())
    } else {
        Err(EditError::Locked(locked))
    }
}

pub(crate) fn reshaped(element: &Element, geom: &Geom) -> Element {
    Element {
        id: element.id.clone(),
        order_key: element.order_key.clone(),
        shape: with_geom(&element.shape, geom),
    }
}

pub fn translated(element: &Element, d: Vec2) -> Element {
    reshaped(element, &geom_of(&element.shape).translated(d))
}

fn tidied(element: &Element) -> Element {
    reshaped(element, &tidy(&geom_of(&element.shape)))
}

pub(crate) fn problem_of(problem: GeomProblem) -> ScaleProblem {
    match problem {
        GeomProblem::NonFinite => ScaleProblem::NonFinite,
        GeomProblem::Shear => ScaleProblem::Shear,
        GeomProblem::ZeroAxis => ScaleProblem::ZeroAxis,
        GeomProblem::Reflection => ScaleProblem::Reflection,
        GeomProblem::Singular => ScaleProblem::Singular,
    }
}

fn update(before: &Arc<Element>, after: Element) -> ElementChange {
    ElementChange::Update {
        before: Arc::clone(before),
        after: Arc::new(after),
    }
}

fn selected<'a>(context: &Context<'a>) -> impl Iterator<Item = &'a Arc<Element>> {
    context
        .selection
        .slots()
        .iter()
        .filter_map(|slot| context.document.at(*slot))
}

fn top_key(document: &Document) -> Option<&str> {
    document.elements().last().map(|e| e.order_key.as_str())
}

fn turnable(shape: &Shape) -> bool {
    matches!(shape, Shape::Rect(_) | Shape::Text(_) | Shape::Image(_))
}

fn rotation_mut(shape: &mut Shape) -> Option<&mut Option<f64>> {
    match shape {
        Shape::Rect(s) => Some(&mut s.rotation),
        Shape::Text(s) => Some(&mut s.rotation),
        Shape::Image(s) => Some(&mut s.rotation),
        Shape::Circle(_) | Shape::Path(_) => None,
    }
}

fn with_rotation(element: &Element, degrees: f64) -> Option<Element> {
    let angle = normalize_angle(degrees);
    let stored = (angle != 0.0).then_some(angle);
    if stored == element.shape.rotation() {
        return None;
    }
    let mut next = element.clone();
    *rotation_mut(&mut next.shape)? = stored;
    Some(next)
}

fn kinds_of(bits: u16) -> Vec<ShapeKind> {
    KINDS
        .iter()
        .filter(|(bit, _)| bits & bit != 0)
        .map(|(_, kind)| *kind)
        .collect()
}

struct Names<'a>(HashSet<&'a str, RandomState>);

impl TakenNames for Names<'_> {
    fn has(&self, name: &str) -> bool {
        self.0.contains(name)
    }
}

fn name_of(element: &Element) -> &str {
    element.shape.base().name.as_deref().unwrap_or("")
}

pub fn copies_of(
    context: &Context,
    sources: Vec<&Arc<Element>>,
    mut map: impl FnMut(&Element) -> Element,
) -> Vec<Element> {
    let document = context.document;
    let mut sorted: Vec<(usize, &Arc<Element>)> = sources
        .into_iter()
        .filter_map(|e| Some((document.position_of(&e.id)?, e)))
        .collect();
    sorted.sort_unstable_by_key(|(rank, _)| *rank);
    let keys = keys_between(top_key(document), None, sorted.len());
    let mut pass = NamePass::new(Names(document.elements().map(|e| name_of(e)).collect()));
    sorted
        .into_iter()
        .zip(keys)
        .map(|((_, source), order_key)| {
            let mut copy = map(source);
            let name = pass.take(name_of(&copy));
            copy.shape.base_mut().name = (!name.is_empty()).then_some(name);
            Element {
                id: context.new_id(),
                order_key,
                shape: copy.shape,
            }
        })
        .collect()
}

pub fn plan_turn(
    document: &Document,
    pairs: Vec<(Arc<Element>, Element)>,
    coalesce: Option<Coalesce>,
) -> Result<Planned, EditError> {
    if pairs.is_empty() {
        return Ok(Planned::Unchanged);
    }
    let befores: Vec<Geom> = pairs.iter().map(|(b, _)| geom_of(&b.shape)).collect();
    let afters: Vec<Geom> = pairs.iter().map(|(_, a)| geom_of(&a.shape)).collect();
    if turn_shift(&befores, &afters, canvas_box(document.canvas())).is_none() {
        return invalid(InvalidReason::NoRoom);
    }
    let elements = pairs
        .into_iter()
        .map(|(before, after)| ElementChange::Update {
            before,
            after: Arc::new(after),
        })
        .collect();
    Ok(coalesced(
        EditPlan {
            confine: ConfineMode::Turn,
            ..EditPlan::new(ChangeSet {
                elements,
                ..ChangeSet::new("Rotate")
            })
        },
        coalesce,
    ))
}

pub fn move_by(
    want: Vec2,
    coalesce: Option<Coalesce>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        if context.selection.is_empty() || (want.x == 0.0 && want.y == 0.0) {
            return Ok(Planned::Unchanged);
        }
        locked_in(context)?;
        let d = match measure(context.document, context.selection.slots()).bounds {
            Some(bounds) => {
                let held = box_of(bounds);
                clamp_shift(
                    held,
                    limits_for(canvas_box(context.document.canvas()), held),
                    want,
                )
            }
            None => want,
        };
        if d.x == 0.0 && d.y == 0.0 {
            return Ok(Planned::Unchanged);
        }
        let elements = selected(context)
            .map(|before| update(before, translated(before, d)))
            .collect();
        Ok(coalesced(
            EditPlan::new(ChangeSet {
                elements,
                ..ChangeSet::new("Move")
            }),
            coalesce,
        ))
    }
}

pub fn duplicate(context: &Context) -> Result<Planned, EditError> {
    if context.selection.is_empty() {
        return Ok(Planned::Unchanged);
    }
    let shift = Vec2::new(10.0, 10.0);
    let mut copies = copies_of(context, selected(context).collect(), |e| {
        translated(e, shift)
    });
    let geoms: Vec<Geom> = copies.iter().map(|e| geom_of(&e.shape)).collect();
    if let Some(fitted) = fit_group(&geoms, canvas_box(context.document.canvas())) {
        for (copy, geom) in copies.iter_mut().zip(&fitted) {
            copy.shape = with_geom(&copy.shape, geom);
        }
    }
    let ids = copies.iter().map(|e| e.id.clone()).collect();
    Ok(EditPlan {
        selection_after: Some(SelectIntent::Set(ids)),
        ..EditPlan::new(ChangeSet {
            elements: copies
                .into_iter()
                .map(|e| ElementChange::Add(Arc::new(e)))
                .collect(),
            ..ChangeSet::new("Duplicate")
        })
    }
    .into())
}

fn keyed(
    document: &Document,
    ids: Vec<&ElementId>,
    lo: Option<&str>,
    hi: Option<&str>,
) -> Result<Vec<ElementChange>, EditError> {
    if let (Some(lo), Some(hi)) = (lo, hi)
        && lo >= hi
    {
        return Err(EditError::Invalid(InvalidReason::OrderCollision));
    }
    let keys = keys_between(lo, hi, ids.len());
    Ok(ids
        .into_iter()
        .zip(keys)
        .filter_map(|(id, order_key)| {
            let before = document.get(id)?;
            Some(update(
                before,
                Element {
                    order_key,
                    ..Element::clone(before)
                },
            ))
        })
        .collect())
}

pub fn reorder(to: Reorder) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let selection = context.selection;
        if selection.is_empty() {
            return Ok(Planned::Unchanged);
        }
        let document = context.document;
        let order = document.order();
        let key = |at: usize| document.at(order[at]).map(|e| e.order_key.as_str());
        let mut ranked: Vec<(usize, &ElementId)> = selection
            .ids()
            .iter()
            .filter_map(|id| Some((document.position_of(id)?, id)))
            .collect();
        ranked.sort_unstable_by_key(|(rank, _)| *rank);
        let (Some(first), Some(last)) = (ranked.first(), ranked.last()) else {
            return Ok(Planned::Unchanged);
        };
        let (lo, hi) = match to {
            Reorder::Front => (key(order.len() - 1), None),
            Reorder::Back => (None, key(0)),
            Reorder::Forward | Reorder::Backward => {
                let forward = to == Reorder::Forward;
                let mut at = if forward {
                    last.0 as isize + 1
                } else {
                    first.0 as isize - 1
                };
                let step = if forward { 1 } else { -1 };
                let inside = |at: isize| at >= 0 && (at as usize) < order.len();
                while inside(at) && selection.holds(order[at as usize]) {
                    at += step;
                }
                if !inside(at) {
                    return Ok(Planned::Unchanged);
                }
                let at = at as usize;
                if forward {
                    (
                        key(at),
                        (at + 1 < order.len()).then(|| key(at + 1)).flatten(),
                    )
                } else {
                    ((at > 0).then(|| key(at - 1)).flatten(), key(at))
                }
            }
        };
        let ids = ranked.into_iter().map(|(_, id)| id).collect();
        Ok(EditPlan::new(ChangeSet {
            elements: keyed(document, ids, lo, hi)?,
            ..ChangeSet::new("Reorder")
        })
        .into())
    }
}

pub fn restack(
    ids: Vec<ElementId>,
    target: ElementId,
    side: Side,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let document = context.document;
        if let Some(lost) = ids.iter().find(|id| !document.contains(id)) {
            return invalid(InvalidReason::Missing(lost.clone()));
        }
        let Some(at) = document.position_of(&target) else {
            return invalid(InvalidReason::Missing(target));
        };
        if ids.is_empty() {
            return Ok(Planned::Unchanged);
        }
        let moving: HashSet<_, RandomState> =
            ids.iter().filter_map(|id| document.slot_of(id)).collect();
        let mut sorted: Vec<(usize, &ElementId)> = ids
            .iter()
            .collect::<HashSet<_, RandomState>>()
            .into_iter()
            .filter_map(|id| Some((document.position_of(id)?, id)))
            .collect();
        sorted.sort_unstable_by_key(|(rank, _)| *rank);
        let order = document.order();
        let mut place = order[..at].iter().filter(|s| !moving.contains(*s)).count();
        if side == Side::Above && !moving.contains(&order[at]) {
            place += 1;
        }
        let first = sorted[0].0;
        let still = first == place
            && sorted
                .iter()
                .enumerate()
                .all(|(i, (rank, _))| *rank == first + i);
        if still {
            return Ok(Planned::Unchanged);
        }
        let mut keys = order
            .iter()
            .filter(|s| !moving.contains(*s))
            .filter_map(|s| document.at(*s))
            .map(|e| e.order_key.as_str());
        let lo = keys.by_ref().take(place).last();
        let hi = keys.next();
        let ids: Vec<&ElementId> = sorted.into_iter().map(|(_, id)| id).collect();
        let after = ids.iter().map(|id| (*id).clone()).collect();
        Ok(EditPlan {
            selection_after: Some(SelectIntent::Set(after)),
            ..EditPlan::new(ChangeSet {
                elements: keyed(document, ids, lo, hi)?,
                ..ChangeSet::new("Reorder")
            })
        }
        .into())
    }
}

pub fn align(to: AlignTo) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let selection = context.selection;
        if selection.is_empty() {
            return Ok(Planned::Unchanged);
        }
        locked_in(context)?;
        let members: Vec<(&Arc<Element>, GeomFrame)> = selected(context)
            .map(|e| (e, geom_of(&e.shape).shape_rect()))
            .collect();
        let area = if selection.len() == 1 {
            let canvas = canvas_box(context.document.canvas());
            Rect::new(
                canvas.x,
                canvas.y,
                canvas.x + canvas.width,
                canvas.y + canvas.height,
            )
        } else {
            members.iter().fold(
                Rect::new(
                    f64::INFINITY,
                    f64::INFINITY,
                    f64::NEG_INFINITY,
                    f64::NEG_INFINITY,
                ),
                |a, (_, r)| {
                    Rect::new(
                        a.x0.min(r.x),
                        a.y0.min(r.y),
                        a.x1.max(r.x + r.width),
                        a.y1.max(r.y + r.height),
                    )
                },
            )
        };
        let half = |lo: f64, hi: f64, size: f64| round((lo + hi) / 2.0 - size / 2.0);
        let elements: Vec<ElementChange> = members
            .into_iter()
            .filter_map(|(before, r)| {
                let dx = match to {
                    AlignTo::Left => area.x0 - r.x,
                    AlignTo::Right => area.x1 - r.x - r.width,
                    AlignTo::Center => half(area.x0, area.x1, r.width) - r.x,
                    AlignTo::Top | AlignTo::Middle | AlignTo::Bottom => 0.0,
                };
                let dy = match to {
                    AlignTo::Top => area.y0 - r.y,
                    AlignTo::Bottom => area.y1 - r.y - r.height,
                    AlignTo::Middle => half(area.y0, area.y1, r.height) - r.y,
                    AlignTo::Left | AlignTo::Center | AlignTo::Right => 0.0,
                };
                (dx != 0.0 || dy != 0.0)
                    .then(|| update(before, translated(before, Vec2::new(dx, dy))))
            })
            .collect();
        if elements.is_empty() {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan::new(ChangeSet {
            elements,
            ..ChangeSet::new("Align")
        })
        .into())
    }
}

pub fn rotate_by(
    degrees: f64,
    coalesce: Option<Coalesce>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let turn = normalize_angle(degrees);
        if context.selection.is_empty() || turn == 0.0 {
            return Ok(Planned::Unchanged);
        }
        locked_in(context)?;
        let measured = measure(context.document, context.selection.slots());
        let Some(bounds) = measured.bounds else {
            return Ok(Planned::Unchanged);
        };
        if measured.bits & bits::KINDS == bits::CIRCLE {
            return Ok(Planned::Unchanged);
        }
        let pivot = Point::new(
            bounds.x0 + bounds.width() / 2.0,
            bounds.y0 + bounds.height() / 2.0,
        );
        let pairs = selected(context)
            .map(|before| {
                let after = reshaped(before, &geom_of(&before.shape).turned(turn, pivot));
                (Arc::clone(before), after)
            })
            .collect();
        plan_turn(context.document, pairs, coalesce)
    }
}

pub fn set_rotation(
    ids: Option<Vec<ElementId>>,
    degrees: f64,
    coalesce: Option<Coalesce>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let document = context.document;
        let ids = ids.unwrap_or_else(|| context.selection.ids().to_vec());
        let mut pairs = Vec::new();
        let mut locked = Vec::new();
        for id in ids {
            let Some(before) = document.get(&id) else {
                return invalid(InvalidReason::Missing(id));
            };
            let Some(after) = with_rotation(before, degrees) else {
                continue;
            };
            if before.shape.base().locked {
                locked.push(id);
            }
            pairs.push((Arc::clone(before), after));
        }
        if !locked.is_empty() {
            return Err(EditError::Locked(locked));
        }
        plan_turn(document, pairs, coalesce)
    }
}

pub fn resize(
    bounds: Rect,
    width: Option<f64>,
    height: Option<f64>,
    coalesce: Option<Coalesce>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let selection = context.selection;
        if selection.is_empty() {
            return Ok(Planned::Unchanged);
        }
        locked_in(context)?;
        let held = box_of(bounds);
        if width.is_some_and(|w| held.width == 0.0 && w != 0.0)
            || height.is_some_and(|h| held.height == 0.0 && h != 0.0)
        {
            return invalid(InvalidReason::ZeroSize);
        }
        if selection.len() == 1
            && let Some(only) = selected(context).next()
            && turnable(&only.shape)
            && only.shape.is_turned()
        {
            return resize_turned(only, width, height, coalesce);
        }
        let members: Vec<&Arc<Element>> = selected(context).collect();
        let kinds = kinds_of(measure(context.document, selection.slots()).bits);
        let ratio = (keeps_ratio_of_kinds(selection.len(), &kinds)
            || members
                .iter()
                .any(|e| !quarter_turn(e.shape.rotation().unwrap_or(0.0))))
            && held.width > 0.0
            && held.height > 0.0;
        let asked = width.unwrap_or(match height {
            Some(h) if ratio => held.width * h / held.height,
            _ => held.width,
        });
        let tall = match width {
            Some(_) if ratio => held.height * asked / held.width,
            _ => height.unwrap_or(held.height),
        };
        let limits = limits_for(canvas_box(context.document.canvas()), held);
        let room_w = limits.x + limits.width - held.x;
        let room_h = limits.y + limits.height - held.y;
        let (w, h) = if ratio {
            let fit = min(
                min(1.0, if asked > room_w { room_w / asked } else { 1.0 }),
                if tall > room_h { room_h / tall } else { 1.0 },
            );
            (asked * fit, tall * fit)
        } else {
            (min(asked, room_w), min(tall, room_h))
        };
        let sx = if held.width > 0.0 {
            w / held.width
        } else {
            1.0
        };
        let sy = if held.height > 0.0 {
            h / held.height
        } else {
            1.0
        };
        if sx == 1.0 && sy == 1.0 {
            return Ok(Planned::Unchanged);
        }
        let m = scaling(sx, sy, Point::new(held.x, held.y));
        if let Some(problem) = scale_problem(m, Reflection::Refuse, 0.0) {
            return invalid(InvalidReason::Scale(problem_of(problem)));
        }
        let mut elements = Vec::with_capacity(members.len());
        for before in members {
            let Ok(scaled) = geom_of(&before.shape).transformed(m) else {
                return invalid(InvalidReason::Scale(ScaleProblem::Shear));
            };
            elements.push(update(before, reshaped(before, &tidy(&scaled))));
        }
        Ok(coalesced(
            EditPlan::new(ChangeSet {
                elements,
                ..ChangeSet::new("Resize")
            }),
            coalesce,
        ))
    }
}

fn resize_turned(
    before: &Arc<Element>,
    width: Option<f64>,
    height: Option<f64>,
    coalesce: Option<Coalesce>,
) -> Result<Planned, EditError> {
    let Some(body) = geom_of(&before.shape).body() else {
        return Ok(Planned::Unchanged);
    };
    let frame = body.frame;
    let ratio = before.shape.kind() == ShapeKind::Image && frame.width > 0.0 && frame.height > 0.0;
    let mut w = width.unwrap_or(frame.width);
    let mut h = height.unwrap_or(frame.height);
    match (width, height) {
        (Some(_), None) if ratio => h = frame.height * w / frame.width,
        (None, Some(_)) if ratio => w = frame.width * h / frame.height,
        _ => {}
    }
    if !w.is_finite() || !h.is_finite() || w < 0.0 || h < 0.0 {
        return invalid(InvalidReason::Scale(ScaleProblem::NonFinite));
    }
    if w == frame.width && h == frame.height {
        return Ok(Planned::Unchanged);
    }
    let corner = to_world(frame, body.rotation, Point::new(frame.x, frame.y));
    let (c, s) = cos_sin(body.rotation.unwrap_or(0.0));
    let cx = corner.x + c * w / 2.0 - s * h / 2.0;
    let cy = corner.y + s * w / 2.0 + c * h / 2.0;
    let origin = Point::new(cx - w / 2.0, cy - h / 2.0);
    let size = Size::new(w, h);
    let mut after = Element::clone(before);
    match &mut after.shape {
        Shape::Rect(s) => (s.origin, s.size) = (origin, size),
        Shape::Text(s) => (s.origin, s.size) = (origin, size),
        Shape::Image(s) => (s.origin, s.size) = (origin, size),
        Shape::Circle(_) | Shape::Path(_) => return Ok(Planned::Unchanged),
    }
    Ok(coalesced(
        EditPlan::new(ChangeSet {
            elements: vec![update(before, tidied(&after))],
            ..ChangeSet::new("Resize")
        }),
        coalesce,
    ))
}

pub fn add_elements(
    shapes: Vec<Shape>,
    label: String,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        if shapes.is_empty() {
            return Ok(Planned::Unchanged);
        }
        let keys = keys_between(top_key(context.document), None, shapes.len());
        let elements: Vec<Element> = shapes
            .into_iter()
            .zip(keys)
            .map(|(shape, order_key)| Element {
                id: context.new_id(),
                order_key,
                shape,
            })
            .collect();
        let ids = elements.iter().map(|e| e.id.clone()).collect();
        Ok(EditPlan {
            selection_after: Some(SelectIntent::Set(ids)),
            ..EditPlan::new(ChangeSet {
                elements: elements
                    .into_iter()
                    .map(|e| ElementChange::Add(Arc::new(e)))
                    .collect(),
                ..ChangeSet::new(label)
            })
        }
        .into())
    }
}

pub fn set_canvas(
    width: Option<f64>,
    height: Option<f64>,
    color: Option<Paint>,
) -> impl FnOnce(&Context) -> Result<Planned, EditError> {
    move |context| {
        let before = context.document.canvas();
        let now = canvas_box(before);
        let wanted = GeomFrame::new(
            now.x,
            now.y,
            width.map_or(now.width, |w| max(1.0, w)),
            height.map_or(now.height, |h| max(1.0, h)),
        );
        let framed = frame_around(wanted, context.document.held_box(now), 1.0);
        let after = Canvas {
            frame: Frame::new(framed.x, framed.y, framed.width, framed.height),
            color: color.unwrap_or(before.color),
        };
        if &after == before {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan {
            coalesce: Some("canvas".to_owned()),
            ..EditPlan::new(ChangeSet {
                canvas: Some(Swap {
                    before: before.clone(),
                    after,
                }),
                ..ChangeSet::new("Canvas")
            })
        }
        .into())
    }
}
