mod common;

use std::time::{Duration, Instant};

use common::{order_key, smooth_curve};
use kurbo::{Point, Size, Vec2};
use mappd_engine::engine::{Engine, Ids, Options};
use mappd_model::doc::{
    Base, Canvas, CircleShape, Document, Element, ElementId, Frame, Paint, PathShape, RectShape,
    Shape,
};
use mappd_model::engine::{
    Action, EditResult, Engine as _, EngineMode, Flag, GestureIntent, GestureSample, Keep, Outcome,
    RowFilter, SelectIntent,
};
use mappd_model::wire::demo::Demo;

const PACKED: &[u8] = include_bytes!("../../theme/assets/starry-night.bin");
const SEAM: f64 = 0.6;

fn base(name: String) -> Base {
    Base {
        name,
        locked: false,
        visible: true,
    }
}

fn starry_night() -> Document {
    let demo = Demo::parse(PACKED).expect("demo parses");
    let (cell, width, height) = (
        f64::from(demo.cell),
        f64::from(demo.width),
        f64::from(demo.height),
    );
    let mut shapes = Vec::with_capacity(demo.rects + demo.marks);
    for i in 0..demo.rects {
        let (row, col) = (i / demo.cols, i % demo.cols);
        let (x, y) = (col as f64 * cell, row as f64 * cell);
        shapes.push(Shape::Rect(RectShape {
            base: base(format!("base_r{row}_c{col}")),
            origin: Point::new(x, y),
            size: Size::new(
                cell.min(width - x) + if x + cell < width { SEAM } else { 0.0 },
                cell.min(height - y) + if y + cell < height { SEAM } else { 0.0 },
            ),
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
            continue;
        }
        strokes[layer] += 1;
        let points: Vec<Point> = std::iter::once(Point::ZERO).chain(mark.knots).collect();
        shapes.push(Shape::Path(PathShape {
            base: base(format!("stroke_l{layer}_{}", strokes[layer])),
            origin: mark.start,
            path: smooth_curve(&points, false),
            closed: false,
            fill: Paint::None,
            stroke: mark.fill,
            stroke_width: mark.radius * 2.0,
            bindable: true,
        }));
    }
    Document {
        name: "starry-night".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, width, height),
            color: demo.background,
        },
        grid: mappd_engine::document::empty_grid(),
        elements: shapes
            .into_iter()
            .enumerate()
            .map(|(i, shape)| Element {
                id: ElementId(format!("e{i}")),
                order_key: order_key(i),
                shape,
            })
            .collect(),
    }
}

fn web(upper_ms: u64) -> Duration {
    Duration::from_millis(upper_ms * if cfg!(debug_assertions) { 40 } else { 2 })
}

fn timed<T>(label: &str, limit: Duration, work: impl FnOnce() -> T) -> T {
    let start = Instant::now();
    let out = work();
    let spent = start.elapsed();
    eprintln!("{label}: {:.2} ms", spent.as_secs_f64() * 1000.0);
    assert!(spent < limit, "{label} took {spent:?}");
    out
}

#[test]
fn the_starry_night_demo_loads_and_answers_projections_fast() {
    let document = timed("build", Duration::from_secs(30), starry_night);
    let total = document.elements.len();
    eprintln!("elements: {total}");
    let mut engine = Engine::new(Options { ids: Ids::new("s") });
    timed("load", Duration::from_secs(30), || {
        let prepared = common::ready(engine.prepare(document, Keep::Fresh));
        engine.install(prepared).expect("install");
        engine.set_mode(EngineMode::Ready);
    });
    let doc = timed("doc", Duration::from_secs(5), || engine.doc());
    assert_eq!(doc.total, total);
    assert!(doc.min_size.width > 0.0);
    timed("doc cached", Duration::from_millis(50), || engine.doc());
    timed("select all", web(159), || {
        engine.dispatch(Action::Select(SelectIntent::All))
    })
    .expect("select");
    let selection = timed("selection", web(50), || engine.selection());
    assert_eq!(selection.size, total);
    assert!(selection.bounds.is_some());
    timed("selection cached", Duration::from_secs(1), || {
        engine.selection()
    });
    let first = timed("rows page", Duration::from_secs(1), || {
        engine.rows(&RowFilter::default(), 0)
    });
    assert_eq!(first.total, total);
    let search = |text: &str| RowFilter {
        search: text.to_owned(),
        ..RowFilter::default()
    };
    let wide = timed("search", web(130), || engine.rows(&search("stroke_l"), 0));
    assert!(wide.total > 0);
    let narrow = timed("narrowed search", web(40), || {
        engine.rows(&search("stroke_l3"), 0)
    });
    assert!(narrow.total <= wide.total);
    let locked = timed("lock all", web(770), || {
        engine.dispatch(Action::Toggle(Flag::Locked))
    });
    assert!(matches!(locked, Ok(Outcome::Applied { .. })));
    assert!(timed("summary after edit", web(225), || engine.selection()).locked);
    timed("undo", web(329), || engine.dispatch(Action::Undo)).expect("undo");
    assert!(!engine.selection().locked);
    gestures_on(&mut engine);
}

fn sample(at: Point) -> GestureSample {
    GestureSample {
        at,
        shift: false,
        alt: false,
        mods: false,
        value: None,
    }
}

fn drag(engine: &mut Engine, intent: GestureIntent, to: Point) -> EditResult {
    let id = engine.start_gesture(intent).expect("start");
    engine.move_gesture(id, sample(to)).expect("move");
    engine.commit_gesture(id, Some(sample(to)))
}

fn gestures_on(engine: &mut Engine) {
    let frame = engine.doc().canvas.frame;
    let centre = frame.origin + frame.size.to_vec2() / 2.0;
    timed("first pick", web(7), || engine.pick_at(centre, 2.0)).expect("first pick");
    timed("pick", web(5), || {
        engine.pick_at(centre + Vec2::new(13.0, 7.0), 2.0)
    })
    .expect("pick");
    timed("marquee", web(480), || {
        drag(
            engine,
            GestureIntent::Marquee {
                at: Point::new(1.0, 1.0),
            },
            centre,
        )
    })
    .expect("marquee");
    let quarter = engine.selection();
    assert_eq!(quarter.size, 54_443);
    let middle = quarter.bounds.expect("bounds").center();
    let moved = timed("move", web(59), || {
        drag(
            engine,
            GestureIntent::Move { at: middle },
            middle + Vec2::new(40.0, 25.0),
        )
    });
    assert!(matches!(moved, Ok(Outcome::Applied { .. })));
    timed("undo move", web(49), || engine.dispatch(Action::Undo)).expect("undo");
    let turned = timed("rotate", web(1234), || {
        drag(
            engine,
            GestureIntent::Rotate {
                at: middle + Vec2::new(200.0, 0.0),
            },
            middle + Vec2::new(0.0, 200.0),
        )
    });
    assert!(matches!(turned, Ok(Outcome::Applied { .. })));
    timed("undo rotate", web(708), || engine.dispatch(Action::Undo)).expect("undo");
}
