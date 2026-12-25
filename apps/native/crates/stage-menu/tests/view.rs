use mappd_model::doc::ShapeKind;
use mappd_model::engine::{Action, NodeMode, PointAction, PointEdit, PointsInfo, SelectionInfo};
use mappd_stage_menu::entries::{Pick, WIDTH, layout};
use mappd_stage_menu::view::{
    BAR_BOTTOM, Bar, MENU_KEY, MORE_KEY, Open, StageMenu, point_bar, selection_bar,
};
use mappd_theme::{Scheme, Theme};
use mappd_ui::keys::Platform;
use mappd_ui::ui::Ui;
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, col, el};

const STEP: f64 = 1.0 / 60.0;
const STAGE_TOP: f32 = 40.0;

fn theme() -> &'static Theme {
    Theme::get(Scheme::Light)
}

#[derive(Default)]
struct App {
    ui: Ui,
    menu: Option<Open>,
    picks: Vec<Pick>,
    bars: Vec<Bar>,
    selection: SelectionInfo,
    points: Option<PointsInfo>,
    read_only: bool,
}

fn view(s: &App, cx: &mut Cx<App>) -> El {
    let t = theme();
    s.ui.view(t, cx, |_| page(s, t))
}

fn page(s: &App, t: &Theme) -> El {
    let bar = match &s.points {
        Some(points) => point_bar(t, points, |s: &mut App, what, _| s.bars.push(what)),
        None => selection_bar(t, &s.selection, s.menu.is_some(), |s: &mut App, what, _| {
            s.bars.push(what);
            if what == Bar::More {
                s.menu = match s.menu {
                    Some(_) => None,
                    None => Some(Open::More),
                };
            }
        }),
    };
    let stage = col()
        .key("stage")
        .focusable(true)
        .w_full()
        .grow(1.0)
        .justify_end()
        .items_center()
        .pb(BAR_BOTTOM)
        .child(bar);
    let mut root = col()
        .w_full()
        .h_full()
        .child(el().h(STAGE_TOP))
        .child(stage);
    if let Some(open) = s.menu {
        let menu = layout(Some(&s.selection), s.points.as_ref(), Platform::Other);
        root = root.child(
            StageMenu {
                layout: &menu,
                read_only: s.read_only,
                open,
                stage: "stage",
                back: "stage",
            }
            .build(
                t,
                |s: &mut App, picked, _| s.picks.push(picked),
                |s: &mut App, _| s.menu = None,
            ),
        );
    }
    root
}

fn runtime(app: App) -> Runtime<App> {
    let mut rt = Runtime::new(app, view, (900.0, 700.0), Env::new(false, 1.0));
    rt.frame(0.0);
    settle(&mut rt);
    rt
}

fn rect_app() -> App {
    App {
        selection: SelectionInfo {
            size: 1,
            kinds: vec![ShapeKind::Rect],
            ..SelectionInfo::default()
        },
        ..App::default()
    }
}

fn info(rt: &Runtime<App>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| e.key.as_deref() == Some(key))
}

fn rect(rt: &Runtime<App>, key: &str) -> [f32; 4] {
    info(rt, key)
        .unwrap_or_else(|| panic!("{key} missing"))
        .rect
}

fn click(rt: &mut Runtime<App>, key: &str) {
    let [x, y, w, h] = rect(rt, key);
    let (x, y) = (x + w / 2.0, y + h / 2.0);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(STEP);
}

fn settle(rt: &mut Runtime<App>) {
    for _ in 0..30 {
        rt.frame(STEP);
    }
}

fn focused(rt: &Runtime<App>) -> Option<String> {
    rt.elements()
        .into_iter()
        .find(|e| e.focused && e.key.is_some())
        .and_then(|e| e.key)
}

fn open_at(at: [f32; 2]) -> Runtime<App> {
    let mut rt = runtime(rect_app());
    rt.state.menu = Some(Open::At(at));
    rt.frame(STEP);
    settle(&mut rt);
    rt
}

#[test]
fn menu_opens_at_the_stage_point_with_the_web_width() {
    let rt = open_at([100.0, 50.0]);
    let [x, y, w, _] = rect(&rt, MENU_KEY);
    assert!((x - 100.0).abs() < 0.5, "x {x}");
    assert!((y - (STAGE_TOP + 50.0)).abs() < 0.5, "y {y}");
    assert!((w - WIDTH).abs() < 0.5, "w {w}");
    assert_eq!(focused(&rt).as_deref(), Some("cut"));
}

#[test]
fn menu_flips_above_near_the_stage_bottom() {
    let rt = open_at([100.0, 600.0]);
    let [_, y, _, h] = rect(&rt, MENU_KEY);
    assert!(y + h <= STAGE_TOP + 600.0 + 0.5, "menu {y} + {h}");
}

#[test]
fn picks_run_and_close() {
    let mut rt = open_at([100.0, 50.0]);
    click(&mut rt, "cut");
    settle(&mut rt);
    assert_eq!(rt.state.picks, vec![Pick::Engine(Action::Cut)]);
    assert!(rt.state.menu.is_none());
    assert!(info(&rt, MENU_KEY).is_none());
}

#[test]
fn paste_lands_at_the_menu_point() {
    let mut rt = open_at([120.0, 70.0]);
    click(&mut rt, "paste");
    settle(&mut rt);
    assert_eq!(rt.state.picks, vec![Pick::Paste { at: [120.0, 70.0] }]);
}

#[test]
fn read_only_disables_edits_only() {
    let mut app = rect_app();
    app.read_only = true;
    app.menu = Some(Open::At([100.0, 50.0]));
    let mut rt = runtime(app);
    assert!(info(&rt, "cut").expect("cut").disabled);
    assert!(!info(&rt, "copy").expect("copy").disabled);
    click(&mut rt, "cut");
    settle(&mut rt);
    assert!(rt.state.picks.is_empty());
    assert!(rt.state.menu.is_some());
}

#[test]
fn escape_closes_and_returns_focus_to_the_stage() {
    let mut rt = open_at([100.0, 50.0]);
    rt.key(KeyEvent {
        key: Key::Escape,
        mods: Mods::default(),
    });
    settle(&mut rt);
    assert!(rt.state.menu.is_none());
    assert_eq!(focused(&rt).as_deref(), Some("stage"));
}

#[test]
fn outside_presses_close() {
    let mut rt = open_at([100.0, 50.0]);
    rt.pointer_move(700.0, 300.0);
    rt.pointer_down(700.0, 300.0);
    rt.pointer_up(700.0, 300.0);
    settle(&mut rt);
    assert!(rt.state.menu.is_none());
}

#[test]
fn selection_bar_shows_name_and_rotate() {
    let rt = runtime(rect_app());
    assert!(info(&rt, "selection-rotate").is_some());
    assert!(info(&rt, "selection-duplicate").is_some());
    let [_, y, _, h] = rect(&rt, "selection-bar");
    assert!((700.0 - (y + h) - BAR_BOTTOM).abs() < 0.5);
    let circle = runtime(App {
        selection: SelectionInfo {
            size: 1,
            kinds: vec![ShapeKind::Circle],
            ..SelectionInfo::default()
        },
        ..App::default()
    });
    assert!(info(&circle, "selection-rotate").is_none());
}

#[test]
fn more_opens_above_itself_and_toggles() {
    let mut rt = runtime(rect_app());
    click(&mut rt, "selection-duplicate");
    assert_eq!(rt.state.bars, vec![Bar::Duplicate]);
    click(&mut rt, MORE_KEY);
    settle(&mut rt);
    assert_eq!(rt.state.menu, Some(Open::More));
    let [mx, my, _, _] = rect(&rt, MORE_KEY);
    let [x, y, _, h] = rect(&rt, MENU_KEY);
    assert!((x - mx).abs() < 0.5, "menu x {x} more x {mx}");
    assert!(y + h <= my, "menu ends {} more starts {my}", y + h);
    click(&mut rt, MORE_KEY);
    settle(&mut rt);
    assert_eq!(rt.state.menu, None);
    assert_eq!(rt.state.bars, vec![Bar::Duplicate, Bar::More, Bar::More]);
}

#[test]
fn point_bar_marks_the_mode_and_disables_by_reason() {
    let mut points = PointsInfo {
        active: true,
        anchors: 2,
        mode: Some(NodeMode::Corner),
        ..PointsInfo::default()
    };
    points.disabled.insert(
        PointAction::Edit(PointEdit::Delete),
        "Keep two points".into(),
    );
    let mut rt = runtime(App {
        points: Some(points),
        ..App::default()
    });
    assert!(info(&rt, "point-delete").expect("delete").disabled);
    assert!(!info(&rt, "point-smooth").expect("smooth").disabled);
    assert!(info(&rt, "point-corner-inset").is_some());
    click(&mut rt, "point-smooth");
    click(&mut rt, "point-delete");
    assert_eq!(rt.state.bars, vec![Bar::Point(PointEdit::Smooth)]);
}
