#![allow(dead_code)]

use std::sync::Arc;
use std::time::Duration;

use kurbo::{Point, Size};
use mappd_engine::change::{ChangeSet, ElementChange};
use mappd_engine::document::{default_canvas, empty_grid};
use mappd_engine::engine::{Context, EditPlan, Engine, Ids, Options, Planned};
use mappd_model::doc::{
    Base, CircleShape, Document, Element, ElementId, Frame, Node, Paint, PathData, PathShape,
    RectShape, Segment, Shape, TextShape,
};
use mappd_model::engine::{
    Action, EditError, Engine as Contract, EngineMode as Mode, InvalidReason, Keep, Prepared,
    SelectIntent,
};

pub fn random(seed: u32) -> impl FnMut() -> f64 {
    let mut state = if seed == 0 { 1 } else { seed };
    move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        f64::from(state) / 4_294_967_296.0
    }
}

pub fn id(s: &str) -> ElementId {
    ElementId(s.to_owned())
}

pub fn base(name: &str) -> Base {
    Base {
        name: name.to_owned(),
        locked: false,
        visible: true,
    }
}

fn paint(s: &str) -> Paint {
    s.parse().expect("paint")
}

fn node(segment: Segment, points: [Point; 3]) -> Node {
    Node {
        segment,
        points,
        meta: 0,
    }
}

pub fn smooth_curve(at: &[Point], closed: bool) -> PathData {
    let n = at.len();
    let tangent = |i: usize| {
        let prev = if closed {
            at[(i + n - 1) % n]
        } else {
            at[i.saturating_sub(1)]
        };
        let next = if closed {
            at[(i + 1) % n]
        } else {
            at[(i + 1).min(n - 1)]
        };
        Point::new((next.x - prev.x) / 6.0, (next.y - prev.y) / 6.0)
    };
    let mut nodes = vec![node(Segment::Move, [at[0], Point::ZERO, Point::ZERO])];
    let spans = if closed { n } else { n - 1 };
    for i in 0..spans {
        let (a, j) = (at[i], (i + 1) % n);
        let (b, ta, tb) = (at[j], tangent(i), tangent(j));
        if !closed && j == n - 1 && n > 2 {
            let c = Point::new(a.x + ta.x * 1.5, a.y + ta.y * 1.5);
            nodes.push(node(Segment::Quad, [c, b, Point::ZERO]));
        } else {
            let c1 = Point::new(a.x + ta.x, a.y + ta.y);
            let c2 = Point::new(b.x - tb.x, b.y - tb.y);
            nodes.push(node(Segment::Cubic, [c1, c2, b]));
        }
    }
    if closed {
        nodes.push(node(Segment::Close, [Point::ZERO; 3]));
    }
    PathData { nodes }
}

pub fn polyline(at: &[Point]) -> PathData {
    let mut nodes = vec![node(Segment::Move, [at[0], Point::ZERO, Point::ZERO])];
    nodes.extend(
        at[1..]
            .iter()
            .map(|p| node(Segment::Line, [*p, Point::ZERO, Point::ZERO])),
    );
    PathData { nodes }
}

pub fn order_key(i: usize) -> String {
    format!("a{i:07}")
}

pub fn make_elements(count: usize, seed: u32) -> Vec<Element> {
    let mut rand = random(seed);
    let mut counts = [0usize; 4];
    let mut name_of = |slot: usize, prefix: &str| {
        counts[slot] += 1;
        format!("{prefix}_{}", counts[slot])
    };
    let span = 10_000.0;
    let margin = 120.0;
    (0..count)
        .map(|i| {
            let kind = rand();
            let x = margin + rand() * (span - 2.0 * margin);
            let y = margin + rand() * (span - 2.0 * margin);
            let shape = if kind < 0.55 {
                Shape::Rect(RectShape {
                    base: base(&name_of(0, "rect")),
                    origin: Point::new(x, y),
                    size: Size::new(5.0 + rand() * 60.0, 5.0 + rand() * 60.0),
                    fill: paint("#88aaff"),
                    stroke: if rand() < 0.5 {
                        Paint::None
                    } else {
                        paint("#223344")
                    },
                    stroke_width: 1.0 + (rand() * 4.0).floor(),
                    bindable: true,
                    rotation: None,
                })
            } else if kind < 0.8 {
                Shape::Circle(CircleShape {
                    base: base(&name_of(1, "circle")),
                    center: Point::new(x, y),
                    r: 3.0 + rand() * 30.0,
                    fill: paint("#ffaa88"),
                    stroke: paint("#000000"),
                    stroke_width: 2.0,
                    bindable: true,
                })
            } else if kind < 0.95 {
                let segments = 2 + (rand() * 6.0).floor() as usize;
                let mut at = vec![Point::ZERO];
                at.extend((0..segments).map(|_| Point::new(rand() * 80.0, rand() * 80.0)));
                let style = i % 3;
                Shape::Path(PathShape {
                    base: base(&name_of(2, "path")),
                    origin: Point::new(x, y),
                    path: if style == 0 {
                        polyline(&at)
                    } else {
                        smooth_curve(&at, style == 2)
                    },
                    closed: style == 2,
                    fill: if style == 2 {
                        paint("#c8e6c9")
                    } else {
                        Paint::None
                    },
                    stroke: paint("#111111"),
                    stroke_width: 2.0,
                    bindable: true,
                })
            } else {
                text_shape(&name_of(3, "text"), "label", Point::new(x, y))
            };
            Element {
                id: ElementId(format!("e{i}")),
                order_key: order_key(i),
                shape,
            }
        })
        .collect()
}

pub fn text_shape(name: &str, text: &str, at: Point) -> Shape {
    Shape::Text(TextShape {
        base: base(name),
        origin: at,
        size: Size::new(80.0, 20.0),
        text: text.to_owned(),
        font_size: 14.0,
        fill: paint("#000000"),
        bindable: mappd_model::doc::NotBindable,
        rotation: None,
    })
}

pub fn test_engine() -> Engine {
    Engine::new(Options { ids: Ids::new("t") })
}

pub fn document_on(elements: Vec<Element>, width: f64, height: f64) -> Document {
    let mut canvas = default_canvas();
    canvas.frame = Frame::new(0.0, 0.0, width, height);
    Document {
        name: "Test".to_owned(),
        canvas,
        grid: empty_grid(),
        elements,
    }
}

pub fn content(elements: Vec<Element>) -> Document {
    document_on(elements, 10_000.0, 10_000.0)
}

pub fn ready(mut prepared: Box<dyn Prepared>) -> Box<dyn Prepared> {
    assert!(prepared.step(Duration::MAX));
    prepared
}

pub fn engine_with(document: Document) -> Engine {
    let mut engine = test_engine();
    let prepared = ready(engine.prepare(document, Keep::Fresh));
    engine.install(prepared).expect("install");
    engine.set_mode(Mode::Ready);
    engine
}

pub fn loaded_engine(elements: Vec<Element>) -> Engine {
    engine_with(content(elements))
}

pub type Command = Box<dyn FnOnce(&Context) -> Result<Planned, EditError>>;

pub fn plan(change_set: ChangeSet) -> Result<Planned, EditError> {
    Ok(EditPlan::new(change_set).into())
}

fn lookup(context: &Context, id: &ElementId) -> Result<Arc<Element>, EditError> {
    context
        .document
        .get(id)
        .cloned()
        .ok_or_else(|| EditError::Invalid(InvalidReason::Missing(id.clone())))
}

fn update(before: &Arc<Element>, change: impl FnOnce(&mut Element)) -> ElementChange {
    let mut after = Element::clone(before);
    change(&mut after);
    ElementChange::Update {
        before: Arc::clone(before),
        after: Arc::new(after),
    }
}

pub fn rename(target: &str, name: &str) -> Command {
    let (target, name) = (id(target), name.to_owned());
    Box::new(move |context| {
        let before = lookup(context, &target)?;
        let mut set = ChangeSet::new("Rename");
        set.elements
            .push(update(&before, |e| e.shape.base_mut().name = name));
        plan(set)
    })
}

pub fn set_locked(ids: Vec<ElementId>, locked: bool) -> Command {
    Box::new(move |context| {
        let mut set = ChangeSet::new("Lock");
        for target in &ids {
            let before = lookup(context, target)?;
            set.elements
                .push(update(&before, |e| e.shape.base_mut().locked = locked));
        }
        plan(set)
    })
}

pub fn set_fill(fill: Paint, coalesce: Option<&str>) -> Command {
    let coalesce = coalesce.map(str::to_owned);
    Box::new(move |context| {
        let mut set = ChangeSet::new("Fill");
        for target in context.selection.ids() {
            let before = lookup(context, target)?;
            set.elements.push(update(&before, |e| match &mut e.shape {
                Shape::Rect(s) => s.fill = fill,
                Shape::Circle(s) => s.fill = fill,
                Shape::Path(s) => s.fill = fill,
                Shape::Text(s) => s.fill = fill,
                Shape::Image(_) => {}
            }));
        }
        Ok(EditPlan {
            selection_after: None,
            coalesce,
            ..EditPlan::new(set)
        }
        .into())
    })
}

pub fn set_text(target: ElementId, text: String) -> Command {
    Box::new(move |context| {
        let before = lookup(context, &target)?;
        let mut set = ChangeSet::new("Text");
        set.elements.push(update(&before, |e| {
            if let Shape::Text(s) = &mut e.shape {
                s.text = text;
            }
        }));
        plan(set)
    })
}

pub fn move_by(dx: f64, dy: f64, coalesce: Option<&str>) -> Command {
    let coalesce = coalesce.map(str::to_owned);
    Box::new(move |context| {
        let mut set = ChangeSet::new("Move");
        for target in context.selection.ids() {
            let before = lookup(context, target)?;
            set.elements.push(update(&before, |e| match &mut e.shape {
                Shape::Rect(s) => s.origin += kurbo::Vec2::new(dx, dy),
                Shape::Circle(s) => s.center += kurbo::Vec2::new(dx, dy),
                Shape::Path(s) => s.origin += kurbo::Vec2::new(dx, dy),
                Shape::Text(s) => s.origin += kurbo::Vec2::new(dx, dy),
                Shape::Image(s) => s.origin += kurbo::Vec2::new(dx, dy),
            }));
        }
        if set.elements.is_empty() {
            return Ok(Planned::Unchanged);
        }
        Ok(EditPlan {
            selection_after: None,
            coalesce,
            ..EditPlan::new(set)
        }
        .into())
    })
}

pub fn add_shapes(shapes: Vec<Shape>) -> Command {
    Box::new(move |context| {
        let top = context
            .document
            .elements()
            .last()
            .map_or_else(|| "a".to_owned(), |e| e.order_key.clone());
        let mut set = ChangeSet::new("Add");
        let mut added = Vec::new();
        for (i, shape) in shapes.into_iter().enumerate() {
            let element = Element {
                id: context.new_id(),
                order_key: format!("{top}~{i:04}"),
                shape,
            };
            added.push(element.id.clone());
            set.elements.push(ElementChange::Add(Arc::new(element)));
        }
        Ok(EditPlan {
            selection_after: Some(SelectIntent::Set(added)),
            coalesce: None,
            ..EditPlan::new(set)
        }
        .into())
    })
}

pub fn remove_ids(ids: Option<Vec<ElementId>>) -> Command {
    Box::new(move |context| {
        let ids = ids.unwrap_or_else(|| context.selection.ids().to_vec());
        if ids.is_empty() {
            return Err(EditError::Invalid(InvalidReason::EmptySelection));
        }
        let mut set = ChangeSet::new("Delete");
        for target in &ids {
            set.elements
                .push(ElementChange::Remove(lookup(context, target)?));
        }
        plan(set)
    })
}

pub fn to_front(ids: Vec<ElementId>) -> Command {
    Box::new(move |context| {
        let top = context
            .document
            .elements()
            .last()
            .map_or_else(|| "a".to_owned(), |e| e.order_key.clone());
        let mut set = ChangeSet::new("Order");
        for (i, target) in ids.iter().enumerate() {
            let before = lookup(context, target)?;
            set.elements
                .push(update(&before, |e| e.order_key = format!("{top}~{i:04}")));
        }
        plan(set)
    })
}

pub trait Pick {
    fn select(&mut self, intent: SelectIntent) -> Result<(), EditError>;
}

impl Pick for Engine {
    fn select(&mut self, intent: SelectIntent) -> Result<(), EditError> {
        self.dispatch(Action::Select(intent)).map(drop)
    }
}
