use kurbo::{Point, Rect};
use mappd_model::doc::ElementId;
use mappd_stage::camera::View;
use mappd_theme::{Scheme, Theme};
use mappd_tools::create::{Axis, Draft, Guide};
use mappd_tools::style::CONTENT_TEXT;
use mappd_tools::text::{TextLayout, TextTarget, Writing};
use mappd_tools::view::{DRAFT_KEY, GUIDE_KEY, TEXT_KEY, draft_view, text_box};
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, TextEdit, Tx, col, el};

const STEP: f64 = 1.0 / 60.0;
const VIEW: View = View {
    x: 10.0,
    y: 0.0,
    zoom: 2.0,
};

fn theme() -> &'static Theme {
    Theme::get(Scheme::Light)
}

#[derive(Default)]
struct App {
    writing: Option<Writing>,
    draft: Option<Draft>,
    done: Vec<String>,
}

fn field(s: &mut App) -> &mut TextEdit {
    &mut s.writing.as_mut().expect("writing").field
}

fn commit(s: &mut App, _: &mut Tx) {
    if let Some(writing) = s.writing.take() {
        s.done.push(writing.text().to_owned());
    }
}

fn view(s: &App, _: &mut Cx<App>) -> El {
    let t = theme();
    let mut stage = el().key("stage").focusable(true).w_full().h_full();
    if let Some(writing) = &s.writing {
        let layout = TextLayout {
            top: writing.target().at.y,
            wrap: None,
            size: kurbo::Size::new(60.0, 30.0),
        };
        stage = stage.child(text_box(t, writing, layout, VIEW, field, commit));
    }
    if let Some(draft) = &s.draft {
        stage = stage.children(draft_view(t, draft, VIEW));
    }
    col().w_full().h_full().child(stage)
}

fn settle(rt: &mut Runtime<App>) {
    for _ in 0..30 {
        rt.frame(STEP);
    }
}

fn runtime(app: App) -> Runtime<App> {
    let mut rt = Runtime::new(app, view, (900.0, 700.0), Env::new(false, 1.0));
    settle(&mut rt);
    rt
}

fn info(rt: &Runtime<App>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| e.key.as_deref() == Some(key))
}

fn editing(text: &str) -> App {
    let target = TextTarget {
        id: Some(ElementId("t1".to_owned())),
        at: Point::new(20.0, 40.0),
        width: None,
        font_size: 20.0,
        text: text.to_owned(),
        fill: CONTENT_TEXT,
        turn: None,
    };
    App {
        writing: Some(Writing::new(target, true)),
        ..App::default()
    }
}

#[test]
fn text_boxes_open_focused_over_the_text() {
    let rt = runtime(editing("hello"));
    let field = info(&rt, TEXT_KEY).expect("text box");
    assert_eq!(field.role, "textbox");
    assert!(field.focused);
    let [x, y, w, h] = field.rect;
    assert_eq!((x, y), (20.0, 75.0));
    assert_eq!((w, h), (124.0, 60.0));
}

#[test]
fn escape_commits_the_text() {
    let mut rt = runtime(editing("hello"));
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    settle(&mut rt);
    assert_eq!(rt.state.done, ["hello"]);
    assert!(info(&rt, TEXT_KEY).is_none());
}

#[test]
fn leaving_the_box_commits_the_text() {
    let mut rt = runtime(editing("bye"));
    rt.key(KeyEvent {
        key: Key::Tab,
        mods: Mods::default(),
    });
    settle(&mut rt);
    assert_eq!(rt.state.done, ["bye"]);
}

#[test]
fn drafts_and_guides_sit_at_screen_spots() {
    let draft = Draft {
        rect: Rect::new(20.0, 10.0, 60.0, 30.0),
        round: false,
        guides: vec![Guide {
            axis: Axis::X,
            at: 60.0,
            from: 10.0,
            to: 30.0,
        }],
        sized: true,
    };
    let rt = runtime(App {
        draft: Some(draft),
        ..App::default()
    });
    assert_eq!(
        info(&rt, DRAFT_KEY).expect("draft").rect,
        [20.0, 20.0, 80.0, 40.0]
    );
    let guide = info(&rt, &format!("{GUIDE_KEY}-0")).expect("guide");
    assert_eq!(guide.rect, [99.5, 20.0, 1.0, 40.0]);
}
