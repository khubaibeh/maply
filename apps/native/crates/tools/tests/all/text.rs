use kurbo::{Point, Rect, Size};
use mappd_model::doc::{ElementId, Shape};
use mappd_tools::style::CONTENT_TEXT;
use mappd_tools::text::{
    LINE_STEP, Measure, NEW_TEXT_SIZE, TextDone, TextTarget, Turn, Writing, layout_text,
    pinned_spot,
};

struct Mono;

impl Measure for Mono {
    fn measure(&mut self, text: &str, size: f64, wrap: Option<f64>) -> Size {
        let advance = size / 2.0;
        let step = size * LINE_STEP;
        match wrap {
            None => {
                let widest = text
                    .split('\n')
                    .map(|l| l.chars().count())
                    .max()
                    .unwrap_or(0);
                let lines = text.split('\n').count().max(1);
                Size::new(widest as f64 * advance + 2.0, (lines as f64 * step).ceil())
            }
            Some(width) => {
                let per = (width / advance).floor().max(1.0) as usize;
                let lines: usize = text
                    .split('\n')
                    .map(|l| l.chars().count().div_ceil(per).max(1))
                    .sum();
                Size::new(width, (lines as f64 * step).ceil())
            }
        }
    }
}

const CANVAS: Rect = Rect::new(0.0, 0.0, 400.0, 300.0);

fn named(kind: mappd_names::names::ElementKind) -> String {
    kind.default_name()
}

#[test]
fn fresh_targets_use_the_new_text_style() {
    let auto = TextTarget::fresh(Point::new(10.0, 40.0), None);
    assert_eq!(auto.at, Point::new(10.0, 25.0));
    assert_eq!((auto.font_size, auto.fill), (NEW_TEXT_SIZE, CONTENT_TEXT));
    let wrapped = TextTarget::fresh(Point::new(10.0, 40.4), Some(80.0));
    assert_eq!(wrapped.at, Point::new(10.0, 40.0));
}

#[test]
fn width_grows_until_the_canvas_edge_then_wraps() {
    let target = TextTarget::fresh(Point::new(300.0, 40.0), None);
    let short = layout_text("hello", &target, Some(CANVAS), &mut Mono);
    assert_eq!((short.wrap, short.size.width), (None, 62.0));
    let long = layout_text(&"x".repeat(20), &target, Some(CANVAS), &mut Mono);
    assert_eq!(long.wrap, Some(100.0));
    assert_eq!(long.size, Size::new(100.0, 90.0));
}

#[test]
fn text_moves_up_to_fit_the_canvas_bottom() {
    let target = TextTarget::fresh(Point::new(10.0, 290.0), Some(100.0));
    let layout = layout_text("a\nb\nc", &target, Some(CANVAS), &mut Mono);
    assert_eq!(layout.size.height, 90.0);
    assert_eq!(layout.top, 210.0);
}

#[test]
fn empty_new_text_adds_nothing() {
    let mut edit = Writing::new(TextTarget::fresh(Point::new(10.0, 40.0), None), false);
    edit.set_text("   ");
    assert_eq!(edit.commit(CANVAS, &mut Mono, named), TextDone::Nothing);
}

#[test]
fn new_text_adds_a_named_text_shape() {
    let mut edit = Writing::new(TextTarget::fresh(Point::new(10.0, 40.0), None), false);
    edit.set_text("hi");
    let TextDone::Add {
        shape: Shape::Text(text),
        label,
    } = edit.commit(CANVAS, &mut Mono, named)
    else {
        panic!("no text");
    };
    assert_eq!(label, "Add text");
    assert_eq!(text.base.name, "txt_1");
    assert_eq!(
        (text.origin, text.size),
        (Point::new(10.0, 25.0), Size::new(26.0, 30.0))
    );
    assert_eq!((text.text.as_str(), text.font_size), ("hi", NEW_TEXT_SIZE));
}

fn existing() -> TextTarget {
    TextTarget {
        id: Some(ElementId("t1".to_owned())),
        at: Point::new(20.0, 20.0),
        width: None,
        font_size: 20.0,
        text: "old".to_owned(),
        fill: CONTENT_TEXT,
        turn: None,
    }
}

#[test]
fn edits_send_the_new_text_and_box() {
    let mut edit = Writing::new(existing(), false);
    assert!(edit.untouched());
    edit.set_text("newer");
    assert!(!edit.untouched());
    assert_eq!(
        edit.commit(CANVAS, &mut Mono, named),
        TextDone::Edit {
            id: ElementId("t1".to_owned()),
            text: "newer".to_owned(),
            top: 20.0,
            size: Size::new(52.0, 25.0),
            label: "Edit text".to_owned(),
        }
    );
}

#[test]
fn emptied_text_sends_an_empty_edit() {
    let mut edit = Writing::new(existing(), false);
    edit.set_text("");
    let TextDone::Edit { text, .. } = edit.commit(CANVAS, &mut Mono, named) else {
        panic!("no edit");
    };
    assert!(text.is_empty());
}

#[test]
fn turned_text_ignores_the_canvas_and_pins_its_spot() {
    let turn = Turn {
        angle: 90.0,
        pin: Point::new(100.0, 100.0),
    };
    let target = TextTarget {
        turn: Some(turn),
        at: Point::new(390.0, 20.0),
        ..existing()
    };
    let edit = Writing::new(target, false);
    let mut long = edit.clone();
    long.set_text(&"x".repeat(40));
    assert_eq!(long.layout(CANVAS, &mut Mono).wrap, None);
    assert_eq!(pinned_spot(turn, 40.0, 20.0), Point::new(70.0, 110.0));
}

#[test]
fn existing_text_opens_fully_selected() {
    let all = Writing::new(existing(), true);
    assert_eq!(all.field.range(), (0, 3));
    let end = Writing::new(existing(), false);
    assert_eq!(end.field.range(), (3, 3));
}

#[test]
fn text_results_become_engine_actions() {
    let mut edit = Writing::new(existing(), false);
    edit.set_text("newer");
    let Some(mappd_model::engine::Action::EditText {
        id,
        text,
        top,
        size,
        label,
    }) = edit.commit(CANVAS, &mut Mono, named).action()
    else {
        panic!("no edit");
    };
    assert_eq!(id, ElementId("t1".to_owned()));
    assert_eq!(
        (text.as_str(), top, size, label.as_str()),
        ("newer", 20.0, Size::new(52.0, 25.0), "Edit text")
    );
    let fresh = Writing::new(TextTarget::fresh(Point::new(1.0, 30.0), None), false);
    assert!(fresh.commit(CANVAS, &mut Mono, named).action().is_none());
}
