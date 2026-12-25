use kurbo::{Point, Size};
use mappd_elements::{Host, Panel};
use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{
    Base, Camera, Canvas, CircleShape, Document, Element, ElementId, Frame, Paint, PathShape,
    RectShape, Shape,
};
use mappd_model::engine::{Action, Engine, SelectIntent};
use mappd_model::wire::demo::Demo;
use mappd_theme::{STARRY_NIGHT_DEMO, Scheme, Theme, shell, typography};
use mappd_ui::tip::tip_look;
use rune::{AppSpec, Cx, El, Tx, row};

struct Snap {
    scheme: Scheme,
    panel: Panel,
    engine: FakeEngine,
}

impl Default for Snap {
    fn default() -> Snap {
        let mut engine = FakeEngine::sample();
        let pick = Action::Select(SelectIntent::Set(vec![ElementId("e119".to_owned())]));
        let _ = engine.dispatch(pick);
        Snap {
            scheme: Scheme::Light,
            panel: Panel::new(),
            engine,
        }
    }
}

impl Host for Snap {
    fn panel(&self) -> &Panel {
        &self.panel
    }

    fn panel_mut(&mut self) -> &mut Panel {
        &mut self.panel
    }

    fn engine(&self) -> &dyn Engine {
        &self.engine
    }

    fn engine_mut(&mut self) -> &mut dyn Engine {
        &mut self.engine
    }

    fn theme(&self) -> &'static Theme {
        Theme::get(self.scheme)
    }
}

fn base(name: String) -> Base {
    Base {
        name: Some(name),
        locked: false,
        visible: true,
    }
}

fn starry() -> FakeEngine {
    let demo = Demo::parse(STARRY_NIGHT_DEMO).expect("demo parses");
    let cell = f64::from(demo.cell);
    let mut shapes = Vec::with_capacity(demo.rects + demo.marks);
    for i in 0..demo.rects {
        let (row, col) = (i / demo.cols, i % demo.cols);
        shapes.push(Shape::Rect(RectShape {
            base: base(format!("base_r{row}_c{col}")),
            origin: Point::new(col as f64 * cell, row as f64 * cell),
            size: Size::new(cell, cell),
            fill: demo.base_fill(i),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }));
    }
    let mut dabs = [0usize; 32];
    let mut strokes = [0usize; 32];
    for mark in demo.marks() {
        let layer = usize::from(mark.layer);
        if mark.knots.is_empty() {
            dabs[layer] += 1;
            shapes.push(Shape::Circle(CircleShape {
                base: base(format!("dab_l{layer}_{}", dabs[layer])),
                center: mark.start,
                r: mark.radius,
                fill: mark.fill,
                stroke: Paint::None,
                stroke_width: 0.0,
                bindable: true,
            }));
        } else {
            strokes[layer] += 1;
            shapes.push(Shape::Path(PathShape {
                base: base(format!("stroke_l{layer}_{}", strokes[layer])),
                origin: mark.start,
                path: Default::default(),
                closed: false,
                fill: Paint::None,
                stroke: mark.fill,
                stroke_width: mark.radius * 2.0,
                bindable: true,
            }));
        }
    }
    let elements = shapes
        .into_iter()
        .enumerate()
        .map(|(i, shape)| Element {
            id: ElementId(format!("e{i}")),
            order_key: format!("{i:08}"),
            shape,
        })
        .collect();
    let document = Document {
        name: "starry-night".to_owned(),
        canvas: Canvas {
            frame: Frame {
                origin: Point::ZERO,
                size: Size::new(f64::from(demo.width), f64::from(demo.height)),
            },
            color: demo.background,
        },
        grid: Default::default(),
        elements,
    };
    FakeEngine::new(document, None::<Camera>)
}

fn view(s: &Snap, cx: &mut Cx<Snap>) -> El {
    let t = s.theme();
    cx.help_look(tip_look(t));
    row()
        .w_full()
        .h_full()
        .fill(t.colors.chrome)
        .child(
            mappd_elements::view(s)
                .ml(shell::GUTTER)
                .w(shell::LEFT - shell::GUTTER),
        )
}

fn poll(s: &mut Snap, _: f64, tx: &mut Tx) -> bool {
    let changes = s.engine.take_changes();
    mappd_elements::sync(s, changes, tx);
    let dragging = mappd_elements::poll(s, tx);
    dragging || !changes.is_empty()
}

fn main() {
    rune::run(AppSpec::<Snap> {
        scenes: &[
            ("sample-light", |s| s.scheme = Scheme::Light),
            ("sample-dark", |s| s.scheme = Scheme::Dark),
            ("starry-light", |s| {
                s.scheme = Scheme::Light;
                s.engine = starry();
            }),
            ("starry-dark", |s| {
                s.scheme = Scheme::Dark;
                s.engine = starry();
            }),
        ],
        fonts: &[typography::FONT_FILE],
        poll: Some(poll),
        ..AppSpec::new(
            "mappd-elements",
            (shell::LEFT, 720.0),
            Snap::default,
            view,
        )
    });
}
