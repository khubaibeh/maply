use std::sync::Arc;

use kurbo::{Affine, Point, Size, Vec2};
use mappd_geom::affine::{Reflection, is_identity, is_translation, map_box, scale_problem};
use mappd_geom::frame::Frame as GeomFrame;
use mappd_geom::hit::Marquee;
use mappd_geom::rotation::outer_box;
use mappd_geom::shape::{Membership, Shape as Geom};
use mappd_model::doc::{Element, Paint, Shape};
use mappd_model::engine::{
    EditError, GestureId, GestureInfo, GestureKind, GestureSample, GuideAxis, GuideLine,
    InvalidReason, SampleValue, ScaleProblem, SelectIntent, StyleField,
};
use mappd_steps::guide::{Axis, Guide};
use mappd_steps::moving::{Carry, MoveStep, drag_started, move_step};
use mappd_steps::resize::{ResizeStart, ResizeStep, resize_step};
use mappd_steps::rules::{MarqueeStep, Pick, marquee_initial, marquee_step};
use mappd_steps::snap::{SnapTargets, StepContext};
use mappd_steps::turn::{TurnStart, TurnStep, turn_initial, turn_step};

use crate::access::Need;
use crate::change::{ChangeSet, ElementChange};
use crate::edits::{copies_of, plan_turn, problem_of, reshaped, translated};
use crate::engine::{Context, EditPlan, Planned};
use crate::session::Selection;
use crate::shape::geom_of;

#[derive(Debug, Default)]
pub struct Targets {
    pub revision: u64,
    pub selection: u64,
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
}

impl Targets {
    pub fn view(&self) -> SnapTargets<'_> {
        SnapTargets {
            xs: &self.xs,
            ys: &self.ys,
        }
    }
}

#[derive(Debug)]
pub enum Motion {
    Move { at: Point },
    Resize(ResizeStart),
    Turn { at: Point, start: TurnStart },
    Marquee { at: Point },
    Style(StyleField),
}

#[derive(Debug)]
pub enum Preview {
    Shift(MoveStep),
    Scale(ResizeStep),
    Turn(TurnStep),
    Marquee(MarqueeStep),
    Style(Option<SampleValue>),
}

#[derive(Debug)]
pub struct Gesture {
    pub id: GestureId,
    pub kind: GestureKind,
    pub need: Need,
    pub selection: Arc<Selection>,
    pub bounds: Option<GeomFrame>,
    pub snap: Option<Arc<Targets>>,
    pub motion: Motion,
    pub preview: Preview,
    pub guides: Vec<Guide>,
    pub moved: bool,
}

impl Gesture {
    pub fn new(
        id: GestureId,
        kind: GestureKind,
        need: Need,
        selection: Arc<Selection>,
        bounds: Option<GeomFrame>,
        snap: Option<Arc<Targets>>,
        motion: Motion,
    ) -> Gesture {
        let preview = match &motion {
            Motion::Move { .. } => Preview::Shift(MoveStep {
                shift: Vec2::ZERO,
                carry: Carry::Move,
                guides: Vec::new(),
            }),
            Motion::Resize(_) => Preview::Scale(ResizeStep {
                matrix: Affine::IDENTITY,
                guides: Vec::new(),
                own: None,
            }),
            Motion::Turn { start, .. } => Preview::Turn(turn_initial(start)),
            Motion::Marquee { at } => Preview::Marquee(marquee_initial(*at)),
            Motion::Style(_) => Preview::Style(None),
        };
        Gesture {
            id,
            kind,
            need,
            selection,
            bounds,
            snap,
            motion,
            preview,
            guides: Vec::new(),
            moved: false,
        }
    }

    fn start_at(&self) -> Option<Point> {
        match &self.motion {
            Motion::Move { at } | Motion::Turn { at, .. } | Motion::Marquee { at } => Some(*at),
            Motion::Resize(start) => Some(start.at),
            Motion::Style(_) => None,
        }
    }

    pub fn preview(&mut self, context: &StepContext<'_>, sample: &GestureSample) {
        if !self.moved
            && let Some(at) = self.start_at()
            && !drag_started(at, sample.at, context.zoom)
        {
            return;
        }
        self.moved = true;
        let snap = self.snap.as_deref().map(Targets::view);
        let context = StepContext { snap, ..*context };
        self.preview = match &self.motion {
            Motion::Move { at } => {
                let step = move_step(*at, self.bounds, &context, sample);
                self.guides = step.guides.clone();
                Preview::Shift(step)
            }
            Motion::Resize(start) => {
                let Some(step) = resize_step(start, &context, sample) else {
                    return;
                };
                self.guides = step.guides.clone();
                Preview::Scale(step)
            }
            Motion::Turn { at, start } => {
                self.guides = Vec::new();
                Preview::Turn(turn_step(start, *at, context.snapping, sample))
            }
            Motion::Marquee { at } => Preview::Marquee(marquee_step(*at, sample)),
            Motion::Style(_) => Preview::Style(sample.value.clone()),
        };
    }

    fn matrix(&self) -> Option<Affine> {
        match &self.preview {
            Preview::Shift(step) => Some(step.matrix()),
            Preview::Scale(step) => Some(step.matrix),
            Preview::Turn(step) => match &self.motion {
                Motion::Turn { start, .. } => Some(step.matrix(start.pivot)),
                _ => None,
            },
            Preview::Marquee(_) | Preview::Style(_) => None,
        }
    }

    pub fn info(&self) -> GestureInfo {
        let mut bounds = match (&self.preview, self.matrix(), self.bounds) {
            (Preview::Marquee(step), _, _) => Some(step.rect.edges()),
            (_, Some(m), Some(b)) => Some(map_box(m, b.edges())),
            (_, _, b) => b.map(GeomFrame::edges),
        };
        let (frame, angle) = match &self.preview {
            Preview::Turn(step) => (Some(step.frame), Some(step.to)),
            Preview::Scale(ResizeStep { own: Some(own), .. }) => {
                bounds = Some(outer_box(own.frame, own.angle).edges());
                (Some(*own), None)
            }
            _ => (None, None),
        };
        GestureInfo {
            kind: Some(self.kind),
            bounds,
            guides: self.guides.iter().map(line_of).collect(),
            frame: frame.map(|f| mappd_model::engine::TurnedBox {
                bounds: f.frame.edges(),
                angle: f.angle,
            }),
            angle,
            ..GestureInfo::default()
        }
    }
}

fn line_of(guide: &Guide) -> GuideLine {
    GuideLine {
        axis: match guide.axis {
            Axis::X => GuideAxis::X,
            Axis::Y => GuideAxis::Y,
        },
        at: guide.at,
        from: guide.from,
        to: guide.to,
    }
}

fn members<'a>(gesture: &Gesture, context: &Context<'a>) -> Vec<&'a Arc<Element>> {
    gesture
        .selection
        .ids()
        .iter()
        .filter_map(|id| context.document.get(id))
        .collect()
}

fn update(before: &Arc<Element>, after: Element) -> ElementChange {
    ElementChange::Update {
        before: Arc::clone(before),
        after: Arc::new(after),
    }
}

fn plan_copy(gesture: &Gesture, context: &Context, shift: Vec2) -> Result<Planned, EditError> {
    if shift == Vec2::ZERO || !gesture.moved {
        return Ok(Planned::Unchanged);
    }
    let copies = copies_of(context, members(gesture, context), |e| translated(e, shift));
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

fn plan_shift(gesture: &Gesture, context: &Context, m: Affine) -> Result<Planned, EditError> {
    if is_identity(m) || !gesture.moved {
        return Ok(Planned::Unchanged);
    }
    let sources = members(gesture, context);
    if let Some(problem) = scale_problem(m, Reflection::Allow, 0.0) {
        return Err(EditError::Invalid(InvalidReason::Scale(problem_of(
            problem,
        ))));
    }
    let translation = is_translation(m);
    let geoms: Vec<(&Arc<Element>, Geom)> = sources
        .into_iter()
        .map(|e| (e, geom_of(&e.shape)))
        .collect();
    if !translation && geoms.iter().any(|(_, g)| g.skews(m)) {
        return Err(EditError::Invalid(InvalidReason::Scale(
            ScaleProblem::Shear,
        )));
    }
    let membership = if geoms.len() > 1 {
        Membership::Grouped
    } else {
        Membership::Alone
    };
    let mut elements = Vec::with_capacity(geoms.len());
    for (before, geom) in &geoms {
        let after = if translation {
            geom.transformed(m)
        } else {
            geom.resized_member(m, membership)
        }
        .map_err(|_| EditError::Invalid(InvalidReason::Scale(ScaleProblem::Shear)))?;
        elements.push(update(before, reshaped(before, &after)));
    }
    let label = if translation { "Move" } else { "Resize" };
    Ok(EditPlan::new(ChangeSet {
        elements,
        ..ChangeSet::new(label)
    })
    .into())
}

fn plan_own(gesture: &Gesture, context: &Context, frame: GeomFrame) -> Result<Planned, EditError> {
    if !gesture.moved {
        return Ok(Planned::Unchanged);
    }
    let Some(before) = members(gesture, context).into_iter().next() else {
        return Ok(Planned::Unchanged);
    };
    let origin = Point::new(frame.x, frame.y);
    let size = Size::new(frame.width, frame.height);
    let mut after = Element::clone(before);
    let slot = match &mut after.shape {
        Shape::Rect(s) => (&mut s.origin, &mut s.size),
        Shape::Text(s) => (&mut s.origin, &mut s.size),
        Shape::Image(s) => (&mut s.origin, &mut s.size),
        Shape::Circle(_) | Shape::Path(_) => return Ok(Planned::Unchanged),
    };
    if *slot.0 == origin && *slot.1 == size {
        return Ok(Planned::Unchanged);
    }
    (*slot.0, *slot.1) = (origin, size);
    Ok(EditPlan::new(ChangeSet {
        elements: vec![update(before, after)],
        ..ChangeSet::new("Resize")
    })
    .into())
}

fn styled(element: &Element, field: StyleField, value: &SampleValue) -> Option<Element> {
    let mut next = element.clone();
    let changed = match (field, value, &mut next.shape) {
        (StyleField::Fill, SampleValue::Text(text), shape) => {
            let paint: Paint = text.parse().ok()?;
            let slot = match shape {
                Shape::Rect(s) => &mut s.fill,
                Shape::Circle(s) => &mut s.fill,
                Shape::Path(s) => &mut s.fill,
                Shape::Text(s) => &mut s.fill,
                Shape::Image(_) => return None,
            };
            std::mem::replace(slot, paint) != paint
        }
        (StyleField::Stroke, SampleValue::Text(text), shape) => {
            let paint: Paint = text.parse().ok()?;
            let slot = match shape {
                Shape::Rect(s) => &mut s.stroke,
                Shape::Circle(s) => &mut s.stroke,
                Shape::Path(s) => &mut s.stroke,
                Shape::Text(_) | Shape::Image(_) => return None,
            };
            std::mem::replace(slot, paint) != paint
        }
        (StyleField::StrokeWidth, SampleValue::Number(width), shape) => {
            let slot = match shape {
                Shape::Rect(s) => &mut s.stroke_width,
                Shape::Circle(s) => &mut s.stroke_width,
                Shape::Path(s) => &mut s.stroke_width,
                Shape::Text(_) | Shape::Image(_) => return None,
            };
            std::mem::replace(slot, *width) != *width
        }
        _ => false,
    };
    changed.then_some(next)
}

pub fn plan(gesture: &Gesture, context: &Context) -> Result<Planned, EditError> {
    match (&gesture.preview, &gesture.motion) {
        (Preview::Marquee(step), _) => Ok(EditPlan {
            selection_after: Some(SelectIntent::Rect {
                rect: step.rect.edges(),
                inside: step.mode == Marquee::Inside,
                add: step.pick == Pick::Add,
            }),
            ..EditPlan::new(ChangeSet::new("Select"))
        }
        .into()),
        (Preview::Turn(step), Motion::Turn { start, .. }) => {
            if !gesture.moved || step.by == 0.0 {
                return Ok(Planned::Unchanged);
            }
            let pairs = members(gesture, context)
                .into_iter()
                .map(|before| {
                    let after =
                        reshaped(before, &geom_of(&before.shape).turned(step.by, start.pivot));
                    (Arc::clone(before), after)
                })
                .collect();
            plan_turn(context.document, pairs, None)
        }
        (Preview::Turn(_), _) => Ok(Planned::Unchanged),
        (Preview::Scale(step), Motion::Resize(start)) => match (step.own, start.own) {
            (Some(own), Some(began)) if !began.quarter() => plan_own(gesture, context, own.frame),
            _ => plan_shift(gesture, context, step.matrix),
        },
        (Preview::Scale(step), _) => plan_shift(gesture, context, step.matrix),
        (Preview::Shift(step), _) => match step.carry {
            Carry::Copy => plan_copy(gesture, context, step.shift),
            Carry::Move => plan_shift(gesture, context, step.matrix()),
        },
        (Preview::Style(value), Motion::Style(field)) => {
            let Some(value) = value else {
                return Ok(Planned::Unchanged);
            };
            let elements: Vec<ElementChange> = members(gesture, context)
                .into_iter()
                .filter_map(|before| {
                    styled(before, *field, value).map(|after| update(before, after))
                })
                .collect();
            if elements.is_empty() {
                return Ok(Planned::Unchanged);
            }
            Ok(EditPlan::new(ChangeSet {
                elements,
                ..ChangeSet::new("Style")
            })
            .into())
        }
        (Preview::Style(_), _) => Ok(Planned::Unchanged),
    }
}
