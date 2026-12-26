use kurbo::Point;
use mappd_fake_engine::{Call, FakeEngine};
use mappd_model::doc::{Canvas, Document, Element, ElementId, Frame, NameGrid, Paint, Shape};
use mappd_model::engine::{Action, Engine, EngineMode, SelectIntent};
use mappd_stage::camera::View;
use mappd_theme::{Scheme, Theme};
use mappd_tools::create::Mods;
use mappd_tools::pen_bar::{IDLE_HINT, PEN_HINT, RING_HINT, hint, press_hint, spoken};
use mappd_tools::pen_tool::{Aim, CLOSE_PATH, CONTINUE_PATH, DRAW_PATH, PenStatus};
use mappd_tools::pen_view::{PenScene, rings_view, scene_view};
use mappd_tools::style::CONTENT_FILL;
use mappd_tools::text::Measure;
use mappd_tools::tool::Tool;
use mappd_tools::tools::{Out, Tools};
use mappd_ui::keys::Platform;
use rune::{Color, Key, KeyEvent, TextEdit, Tx};

fn engine(elements: Vec<Element>) -> FakeEngine {
    FakeEngine::new(
        Document {
            name: "pen".to_owned(),
            canvas: Canvas {
                frame: Frame::new(0.0, 0.0, 400.0, 300.0),
                color: Paint::rgb(0xffffff),
            },
            grid: NameGrid::default(),
            elements,
        },
        None,
    )
}

fn pen_tools(engine: &mut FakeEngine) -> Tools {
    let mut tools = Tools::default();
    tools.set_tool(engine, Tool::Path);
    tools
}

fn click(tools: &mut Tools, engine: &mut FakeEngine, x: f64, y: f64) -> Option<Out> {
    let at = Point::new(x, y);
    let down = tools.pen_mut().down(engine, at, Mods::default(), false);
    down.or_else(|| tools.pen_mut().up(engine)).map(Out::from)
}

fn key(tools: &mut Tools, engine: &mut FakeEngine, key: Key, cmd: bool, shift: bool) -> bool {
    let event = KeyEvent {
        key,
        mods: rune::Mods {
            cmd,
            shift,
            ..rune::Mods::default()
        },
    };
    tools.key(engine, &event).is_some()
}

fn adds(engine: &FakeEngine) -> Vec<(Shape, String)> {
    engine
        .calls()
        .into_iter()
        .filter_map(|call| match call {
            Call::Dispatch(Action::Add { shapes, label }) => {
                Some((shapes.into_iter().next()?, label))
            }
            _ => None,
        })
        .collect()
}

fn replaces(engine: &FakeEngine) -> Vec<String> {
    engine
        .calls()
        .into_iter()
        .filter_map(|call| match call {
            Call::Dispatch(Action::ReplacePath { label, .. }) => Some(label),
            _ => None,
        })
        .collect()
}

fn knots(tools: &Tools) -> usize {
    tools.pen().draft().map_or(0, |d| d.state.knots.len())
}

fn drawn_line() -> Shape {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    key(&mut tools, &mut engine, Key::Enter, false, false);
    adds(&engine).remove(0).0
}

#[test]
fn clicks_then_enter_draw_an_open_path() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 30.0);
    assert_eq!(knots(&tools), 2);
    assert!(tools.busy());
    assert!(key(&mut tools, &mut engine, Key::Enter, false, false));
    assert!(!tools.busy());
    let added = adds(&engine);
    assert_eq!(added.len(), 1);
    let (shape, label) = &added[0];
    assert_eq!(label, DRAW_PATH);
    let Shape::Path(path) = shape else {
        panic!("not a path: {shape:?}");
    };
    assert_eq!(path.origin, Point::new(10.0, 10.0));
    assert!(!path.closed);
    assert_eq!(path.fill, Paint::None);
}

#[test]
fn one_knot_is_not_a_path() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    key(&mut tools, &mut engine, Key::Enter, false, false);
    assert!(adds(&engine).is_empty());
    assert!(tools.pen().draft().is_none());
}

#[test]
fn clicking_the_first_knot_closes_the_path() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 60.0);
    let out = click(&mut tools, &mut engine, 11.0, 11.0);
    assert!(matches!(out, Some(Out::Ran(_))));
    let (shape, label) = adds(&engine).remove(0);
    assert_eq!(label, DRAW_PATH);
    let Shape::Path(path) = shape else {
        panic!("not a path");
    };
    assert!(path.closed);
    assert_eq!(path.fill, CONTENT_FILL);
}

#[test]
fn the_close_button_closes_the_draft() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 60.0);
    assert!(tools.pen_status(&engine).is_some_and(|s| s.can_close));
    assert!(tools.close_draft(&mut engine).is_some());
    let Shape::Path(path) = adds(&engine).remove(0).0 else {
        panic!("not a path");
    };
    assert!(path.closed);
}

#[test]
fn escape_discards_and_backspace_drops_a_knot() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    assert!(key(&mut tools, &mut engine, Key::Backspace, false, false));
    assert_eq!(knots(&tools), 1);
    assert!(key(&mut tools, &mut engine, Key::Escape, false, false));
    assert!(tools.pen().draft().is_none());
    assert!(adds(&engine).is_empty());
}

#[test]
fn undo_and_redo_step_through_knots() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    assert!(key(&mut tools, &mut engine, Key::Command('z'), true, false));
    assert_eq!(knots(&tools), 1);
    assert!(key(&mut tools, &mut engine, Key::Command('z'), true, true));
    assert_eq!(knots(&tools), 2);
    key(&mut tools, &mut engine, Key::Command('z'), true, false);
    assert!(key(&mut tools, &mut engine, Key::Command('y'), true, false));
    assert_eq!(knots(&tools), 2);
}

#[test]
fn leaving_the_tool_finishes_the_draft() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    let out = tools.set_tool(&mut engine, Tool::Rect);
    assert!(matches!(out, Some(Out::Ran(_))));
    assert_eq!(adds(&engine).len(), 1);
    assert!(!tools.busy());
}

#[test]
fn other_tools_ignore_pen_keys() {
    let mut engine = engine(Vec::new());
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Rect);
    assert!(!key(&mut tools, &mut engine, Key::Enter, false, false));
    assert!(tools.pen_status(&engine).is_none());
}

#[test]
fn a_selected_open_path_shows_rings_and_continues() {
    let id = ElementId("p1".to_owned());
    let mut engine = engine(vec![Element {
        id: id.clone(),
        order_key: "a0".to_owned(),
        shape: drawn_line(),
    }]);
    assert!(
        engine
            .dispatch(Action::Select(SelectIntent::Set(vec![id.clone()])))
            .is_ok()
    );
    let mut tools = pen_tools(&mut engine);
    let status = tools.pen_status(&engine).expect("path tool");
    assert!(status.armed);
    assert!(!status.drafting);
    let ends = tools.pen().ring_ends(&engine);
    assert_eq!(ends.len(), 2);
    let end = ends[1].at;
    tools.hover(&engine, end, Mods::default());
    assert_eq!(tools.pen().aim(&engine), Aim::Continue);
    click(&mut tools, &mut engine, end.x, end.y);
    assert!(tools.pen_status(&engine).is_some_and(|s| s.continued));
    click(&mut tools, &mut engine, 120.0, 40.0);
    key(&mut tools, &mut engine, Key::Enter, false, false);
    assert_eq!(replaces(&engine), [CONTINUE_PATH]);
    assert!(adds(&engine).is_empty());
    assert!(!tools.pen().armed(&engine));
}

#[test]
fn new_path_drops_the_rings() {
    let id = ElementId("p1".to_owned());
    let mut engine = engine(vec![Element {
        id: id.clone(),
        order_key: "a0".to_owned(),
        shape: drawn_line(),
    }]);
    assert!(
        engine
            .dispatch(Action::Select(SelectIntent::Set(vec![id])))
            .is_ok()
    );
    let mut tools = pen_tools(&mut engine);
    tools.new_path();
    assert!(tools.pen_status(&engine).is_some_and(|s| !s.armed));
}

#[test]
fn closing_a_continued_path_says_close() {
    let id = ElementId("p1".to_owned());
    let mut engine = engine(vec![Element {
        id: id.clone(),
        order_key: "a0".to_owned(),
        shape: drawn_line(),
    }]);
    assert!(
        engine
            .dispatch(Action::Select(SelectIntent::Set(vec![id])))
            .is_ok()
    );
    let mut tools = pen_tools(&mut engine);
    let ends = tools.pen().ring_ends(&engine);
    let (first, last) = (ends[0].at, ends[1].at);
    click(&mut tools, &mut engine, last.x, last.y);
    click(&mut tools, &mut engine, 60.0, 80.0);
    click(&mut tools, &mut engine, first.x, first.y);
    assert_eq!(replaces(&engine), [CLOSE_PATH]);
}

#[test]
fn the_spoken_hint_follows_the_pen() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    assert_eq!(tools.pen_spoken(&engine), Some(IDLE_HINT));
    assert_eq!(tools.pen_spoken(&engine), None);
    click(&mut tools, &mut engine, 10.0, 10.0);
    assert_eq!(tools.pen_spoken(&engine), Some(PEN_HINT));
}

#[test]
fn hints_pick_by_state() {
    let idle = PenStatus::default();
    let armed = PenStatus {
        armed: true,
        ..idle
    };
    let drafting = PenStatus {
        drafting: true,
        armed: true,
        ..idle
    };
    assert_eq!(spoken(&idle), IDLE_HINT);
    assert_eq!(spoken(&armed), RING_HINT);
    assert_eq!(spoken(&drafting), PEN_HINT);
    assert_eq!(
        hint(&drafting, true, Platform::Other),
        "Alt: independent handle · Shift: 45°"
    );
    assert_eq!(press_hint(Platform::Mac), "⌥: independent handle · ⇧: 45°");
}

#[test]
fn views_draw_one_layer() {
    let t = Theme::get(Scheme::Light);
    let view = View {
        x: 0.0,
        y: 0.0,
        zoom: 1.0,
    };
    assert!(rings_view(t, &[], None, view).is_empty());
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    let draft = tools.pen().draft().expect("draft");
    let preview = draft.preview();
    let scene = PenScene {
        state: preview.state,
        ghost: preview.ghost,
        aim: Aim::None,
        guides: preview.guides,
        lit: &preview.lit,
        stroke: Color::BLACK,
        stroke_width: 2.0,
    };
    assert_eq!(scene_view(t, &scene, view).len(), 1);
}

struct Host {
    edit: TextEdit,
}

fn field(host: &mut Host) -> &mut TextEdit {
    &mut host.edit
}

fn commit(_: &mut Host, _: &mut Tx) {}

struct Flat;

impl Measure for Flat {
    fn measure(&mut self, _: &str, _: f64, _: Option<f64>) -> kurbo::Size {
        kurbo::Size::ZERO
    }
}

fn shown(tools: &Tools, engine: &FakeEngine) -> usize {
    let view = View {
        x: 0.0,
        y: 0.0,
        zoom: 1.0,
    };
    let t = Theme::get(Scheme::Light);
    tools
        .overlays::<Host>(t, engine, view, &mut Flat, field, commit)
        .len()
}

#[test]
fn a_stale_draft_shows_nothing_until_sync_drops_it() {
    let mut engine = engine(Vec::new());
    let mut tools = pen_tools(&mut engine);
    click(&mut tools, &mut engine, 10.0, 10.0);
    click(&mut tools, &mut engine, 60.0, 10.0);
    assert_eq!(shown(&tools, &engine), 1);
    engine.set_mode(EngineMode::ReadOnly);
    assert_eq!(shown(&tools, &engine), 0);
    assert!(tools.pen_status(&engine).is_some_and(|s| !s.drafting));
    assert!(tools.pen().draft().is_some());
    tools.sync(&engine);
    assert!(tools.pen().draft().is_none());
}
