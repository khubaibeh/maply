use kurbo::{Point, Size};
use mappd_model::doc::{
    Base, CircleShape, Element, Frame, ImageShape, NotBindable, Paint, PathShape, RectShape, Shape,
    ShapeKind, TextShape,
};
use mappd_transfer::project::with_ids;

use crate::path::{polyline, smooth_curve};

pub const DEMO_MARGIN: f64 = 120.0;

pub fn random(seed: u32) -> impl FnMut() -> f64 {
    let mut state = if seed == 0 { 1 } else { seed };
    move || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        f64::from(state) / 4_294_967_296.0
    }
}

fn prefix(kind: ShapeKind) -> &'static str {
    match kind {
        ShapeKind::Rect => "rect",
        ShapeKind::Circle => "circle",
        ShapeKind::Path => "path",
        ShapeKind::Text => "txt",
        ShapeKind::Image => "img",
    }
}

#[derive(Default)]
struct Counts([usize; 5]);

impl Counts {
    fn name(&mut self, kind: ShapeKind) -> String {
        let slot = &mut self.0[kind as usize];
        *slot += 1;
        format!("{}_{}", prefix(kind), slot)
    }
}

fn base(name: String) -> Base {
    Base {
        name,
        locked: false,
        visible: true,
    }
}

pub fn make_elements(count: usize, seed: u32, span: f64) -> Vec<Element> {
    let mut rand = random(seed);
    let mut counts = Counts::default();
    let mut shapes = Vec::with_capacity(count);
    for i in 0..count {
        let kind = rand();
        let x = DEMO_MARGIN + rand() * (span - 2.0 * DEMO_MARGIN);
        let y = DEMO_MARGIN + rand() * (span - 2.0 * DEMO_MARGIN);
        let shape = if kind < 0.55 {
            let width = 5.0 + rand() * 60.0;
            let height = 5.0 + rand() * 60.0;
            let stroke = if rand() < 0.5 {
                Paint::None
            } else {
                Paint::rgb(0x223344)
            };
            let stroke_width = 1.0 + (rand() * 4.0).floor();
            Shape::Rect(RectShape {
                base: base(counts.name(ShapeKind::Rect)),
                origin: Point::new(x, y),
                size: Size::new(width, height),
                fill: Paint::rgb(0x88aaff),
                stroke,
                stroke_width,
                bindable: true,
                rotation: None,
            })
        } else if kind < 0.8 {
            Shape::Circle(CircleShape {
                base: base(counts.name(ShapeKind::Circle)),
                center: Point::new(x, y),
                r: 3.0 + rand() * 30.0,
                fill: Paint::rgb(0xffaa88),
                stroke: Paint::rgb(0x000000),
                stroke_width: 2.0,
                bindable: true,
            })
        } else if kind < 0.95 {
            let segments = 2 + (rand() * 6.0).floor() as usize;
            let mut at = vec![Point::ZERO];
            for _ in 0..segments {
                let px = rand() * 80.0;
                let py = rand() * 80.0;
                at.push(Point::new(px, py));
            }
            let style = i % 3;
            Shape::Path(PathShape {
                base: base(counts.name(ShapeKind::Path)),
                origin: Point::new(x, y),
                path: if style == 0 {
                    polyline(&at)
                } else {
                    smooth_curve(&at, style == 2)
                },
                closed: style == 2,
                fill: if style == 2 {
                    Paint::rgb(0xc8e6c9)
                } else {
                    Paint::None
                },
                stroke: Paint::rgb(0x111111),
                stroke_width: 2.0,
                bindable: true,
            })
        } else {
            Shape::Text(TextShape {
                base: base(counts.name(ShapeKind::Text)),
                origin: Point::new(x, y),
                size: Size::new(80.0, 20.0),
                text: "label".to_owned(),
                font_size: 14.0,
                fill: Paint::rgb(0x000000),
                bindable: NotBindable,
                rotation: None,
            })
        };
        shapes.push(shape);
    }
    with_ids(shapes)
}

fn turn_of(i: usize) -> f64 {
    let angle = ((i * 37) % 359) as f64 - 179.0;
    if angle == 0.0 { 30.0 } else { angle }
}

fn turn(mut element: Element, i: usize) -> Element {
    let turned = Some(turn_of(i));
    element.shape = match element.shape {
        Shape::Rect(rect) if i.is_multiple_of(13) => Shape::Image(ImageShape {
            base: Base {
                name: format!("{}_{i}", prefix(ShapeKind::Image)),
                ..rect.base
            },
            origin: rect.origin,
            size: rect.size,
            asset_id: None,
            crop: Frame::new(0.0, 0.0, 1.0, 1.0),
            bindable: NotBindable,
            rotation: turned,
        }),
        Shape::Rect(rect) if i.is_multiple_of(5) => Shape::Rect(RectShape {
            rotation: turned,
            ..rect
        }),
        Shape::Text(text) if i.is_multiple_of(3) => Shape::Text(TextShape {
            rotation: turned,
            ..text
        }),
        other => other,
    };
    element
}

pub fn make_turned_elements(count: usize, seed: u32, span: f64) -> Vec<Element> {
    make_elements(count, seed, span)
        .into_iter()
        .enumerate()
        .map(|(i, element)| turn(element, i))
        .collect()
}
