use kurbo::{Point, Size};
use mappd_fake_engine::FakeEngine;
use mappd_model::doc::{
    Base, Canvas, Document, Element, ElementId, Frame, NameGrid, NotBindable, Paint, Shape,
    TextShape,
};
use mappd_model::engine::{Engine, EngineMode};
use mappd_tools::create::Mods;
use mappd_tools::tool::Tool;
use mappd_tools::tools::{Out, Tools, turned_corner};

fn text(id: &str, locked: bool, rotation: Option<f64>) -> Element {
    Element {
        id: ElementId(id.to_owned()),
        order_key: format!("k{id}"),
        shape: Shape::Text(TextShape {
            base: Base {
                name: format!("txt_{id}"),
                locked,
                visible: true,
            },
            origin: Point::new(10.0, 20.0),
            size: Size::new(100.0, 30.0),
            text: "hello".to_owned(),
            font_size: 24.0,
            fill: Paint::rgb(0x111111),
            bindable: NotBindable,
            rotation,
        }),
    }
}

fn engine() -> FakeEngine {
    FakeEngine::new(
        Document {
            name: "tools".to_owned(),
            canvas: Canvas {
                frame: Frame::new(0.0, 0.0, 400.0, 300.0),
                color: Paint::rgb(0xffffff),
            },
            grid: NameGrid::default(),
            elements: vec![
                text("a", false, None),
                text("b", true, None),
                text("c", false, Some(90.0)),
            ],
        },
        None,
    )
}

#[test]
fn select_and_path_do_not_take_the_press() {
    let mut engine = engine();
    let mut tools = Tools::default();
    assert!(!tools.down(&engine, Point::new(5.0, 5.0), Mods::default(), 1.0));
    tools.set_tool(&mut engine, Tool::Path);
    assert!(!tools.down(&engine, Point::new(5.0, 5.0), Mods::default(), 1.0));
}

#[test]
fn rect_clicks_dispatch_and_keep_the_tool() {
    let mut engine = engine();
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Rect);
    assert!(tools.down(&engine, Point::new(5.0, 5.0), Mods::default(), 1.0));
    assert!(tools.busy());
    assert!(matches!(tools.up(&mut engine, 1.0), Some(Out::Ran(_))));
    assert!(!tools.busy());
    assert_eq!(tools.tool(), Tool::Rect);
}

#[test]
fn read_only_documents_block_create_tools() {
    let mut engine = engine();
    engine.set_mode(EngineMode::ReadOnly);
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Rect);
    assert!(!tools.down(&engine, Point::new(5.0, 5.0), Mods::default(), 1.0));
}

#[test]
fn text_clicks_open_a_fresh_writing() {
    let mut engine = engine();
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Text);
    tools.down(&engine, Point::new(50.0, 60.0), Mods::default(), 1.0);
    assert!(matches!(tools.up(&mut engine, 1.0), Some(Out::Writing)));
    let writing = tools.writing().expect("writing");
    assert!(writing.target().id.is_none());
    assert_eq!(writing.target().at, Point::new(50.0, 45.0));
    assert!(tools.cancel_text());
    assert!(tools.writing().is_none());
}

#[test]
fn image_drags_hand_the_box_back() {
    let mut engine = engine();
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Image);
    tools.down(&engine, Point::new(10.0, 10.0), Mods::default(), 1.0);
    tools.moved(&engine, Point::new(60.0, 40.0), Mods::default(), 1.0);
    let Some(Out::PlaceImage { rect, at }) = tools.up(&mut engine, 1.0) else {
        panic!("no image box");
    };
    assert_eq!(rect, Some(kurbo::Rect::new(10.0, 10.0, 60.0, 40.0)));
    assert_eq!(at, Point::new(10.0, 10.0));
}

#[test]
fn escape_cancels_a_drag() {
    let mut engine = engine();
    let mut tools = Tools::default();
    tools.set_tool(&mut engine, Tool::Rect);
    tools.down(&engine, Point::new(10.0, 10.0), Mods::default(), 1.0);
    assert!(tools.cancel());
    assert!(tools.up(&mut engine, 1.0).is_none());
}

#[test]
fn text_shapes_open_for_editing_unless_locked() {
    let engine = engine();
    let mut tools = Tools::default();
    assert!(!tools.edit_text(&engine, &ElementId("b".to_owned())));
    assert!(tools.edit_text(&engine, &ElementId("a".to_owned())));
    let writing = tools.writing().expect("writing");
    assert_eq!(writing.target().width, Some(100.0));
    assert_eq!(writing.field.range(), (0, 5));
    assert!(writing.target().turn.is_none());
}

#[test]
fn turned_text_pins_its_turned_corner() {
    let engine = engine();
    let mut tools = Tools::default();
    assert!(tools.edit_text(&engine, &ElementId("c".to_owned())));
    let turn = tools
        .writing()
        .expect("writing")
        .target()
        .turn
        .expect("turn");
    assert_eq!(turn.angle, 90.0);
    assert_eq!(
        turn.pin,
        turned_corner(Point::new(10.0, 20.0), Size::new(100.0, 30.0), 90.0)
    );
    assert_eq!(turn.pin, Point::new(75.0, -15.0));
}

#[test]
fn primary_mod_skips_snap() {
    let mods = mappd_tools::tools::mods_of(rune::Mods {
        shift: true,
        cmd: true,
        ..rune::Mods::default()
    });
    assert!(mods.shift && mods.mods && !mods.alt);
}

#[test]
fn create_tools_show_their_cursor() {
    let mut engine = engine();
    let mut tools = Tools::default();
    assert_eq!(tools.cursor(), None);
    tools.set_tool(&mut engine, Tool::Rect);
    assert_eq!(tools.cursor(), Some(rune::Cursor::Crosshair));
    tools.set_tool(&mut engine, Tool::Text);
    assert_eq!(tools.cursor(), Some(rune::Cursor::Text));
}
