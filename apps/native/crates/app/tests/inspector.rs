use kurbo::Point;
use mappd_app::inspector;
use mappd_app::shell::{self, App, ThemeChoice};
use mappd_fake_engine::{Call, FakeEngine, Journal, sample_document};
use mappd_model::doc::{ElementId, Paint};
use mappd_model::engine::{
    Action, AlignTo, Engine, EngineMode, Patch, PointEdit, PointsInfo, SelectIntent,
};
use rune::prefs::Prefs;
use rune::runtime::ElementInfo;
use rune::{Env, Key, KeyEvent, Mods, Runtime};

const SIZE: (f32, f32) = (1440.0, 900.0);
const THEMES: [ThemeChoice; 2] = [ThemeChoice::Light, ThemeChoice::Dark];

struct Rig {
    rt: Runtime<App>,
    journal: Journal,
}

fn select(ids: &[&str]) -> Action {
    Action::Select(SelectIntent::Set(
        ids.iter().map(|id| ElementId((*id).to_owned())).collect(),
    ))
}

fn rig(mut engine: FakeEngine, theme: ThemeChoice, ids: &[&str]) -> Rig {
    let journal = engine.journal();
    if !ids.is_empty() {
        engine.dispatch(select(ids)).expect("select");
    }
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.theme = theme;
    app.settle();
    let mut rt = Runtime::new(app, shell::view, SIZE, Env::new(false, 1.0));
    rt.update(|app, tx| {
        shell::poll(app, 0.0, tx);
    });
    settle(&mut rt);
    journal.clear();
    Rig { rt, journal }
}

fn settle(rt: &mut Runtime<App>) {
    for _ in 0..20 {
        rt.frame(1.0 / 60.0);
    }
}

fn info(rt: &Runtime<App>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| e.key.as_deref() == Some(key))
}

fn has(rt: &Runtime<App>, key: &str) -> bool {
    info(rt, key).is_some()
}

fn rect(rt: &Runtime<App>, key: &str) -> [f32; 4] {
    info(rt, key)
        .unwrap_or_else(|| panic!("{key} missing"))
        .rect
}

fn click(rig: &mut Rig, key: &str) {
    let [x, y, w, h] = rect(&rig.rt, key);
    let (x, y) = (x + w / 2.0, y + h / 2.0);
    rig.rt.pointer_move(x, y);
    rig.rt.pointer_down(x, y);
    rig.rt.pointer_up(x, y);
    settle(&mut rig.rt);
}

fn press(rig: &mut Rig, key: Key) {
    rig.rt.key(KeyEvent {
        key,
        mods: Mods::default(),
    });
    settle(&mut rig.rt);
}

fn dispatched(rig: &Rig) -> Vec<Action> {
    rig.journal
        .calls()
        .into_iter()
        .filter_map(|call| match call {
            Call::Dispatch(action) => Some(action),
            _ => None,
        })
        .collect()
}

fn fill(hex: &str) -> Action {
    Action::Patch {
        ids: None,
        patch: Patch {
            fill: Some(hex.parse().expect("paint")),
            ..Patch::default()
        },
        label: "Fill".into(),
        coalesce: None,
    }
}

#[test]
fn panel_takes_the_274_column() {
    for theme in THEMES {
        let rig = rig(FakeEngine::sample(), theme, &[]);
        let [x, _, w, _] = rect(&rig.rt, "inspector");
        assert_eq!(w, mappd_theme::shell::RIGHT);
        assert_eq!(SIZE.0 - x, 274.0);
    }
}

#[test]
fn empty_selection_shows_the_canvas() {
    for theme in THEMES {
        let rig = rig(FakeEngine::sample(), theme, &[]);
        assert!(has(&rig.rt, "canvas-section"));
        assert!(has(&rig.rt, "empty-section"));
        assert!(!has(&rig.rt, "selection-section"));
    }
}

#[test]
fn a_rect_shows_every_section() {
    for theme in THEMES {
        let rig = rig(FakeEngine::sample(), theme, &["e0"]);
        for key in [
            "selection-section",
            "layout-section",
            "arrange-section",
            "appearance-section",
            "chip-fill",
            "chip-stroke",
            "x-input",
            "sw-input",
        ] {
            assert!(has(&rig.rt, key), "{key}");
        }
        assert!(!has(&rig.rt, "text-section"));
        assert!(!has(&rig.rt, "lock-notice"));
    }
}

#[test]
fn text_shows_the_text_section() {
    let rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e5"]);
    assert!(has(&rig.rt, "text-section"));
    assert!(has(&rig.rt, "fs-input"));
    assert!(!has(&rig.rt, "chip-stroke"));
}

#[test]
fn arrows_step_a_number_field() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0"]);
    click(&mut rig, "w-input");
    press(&mut rig, Key::Up);
    let actions = dispatched(&rig);
    let Some(Action::Resize {
        width: Some(width),
        height: None,
        coalesce: None,
    }) = actions.last()
    else {
        panic!("resize dispatched, got {actions:?}");
    };
    assert_eq!(*width, 48.89);
}

#[test]
fn swatches_patch_the_fill() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Dark, &["e0"]);
    click(&mut rig, "swatch-#1d4ed8");
    assert_eq!(dispatched(&rig), vec![fill("#1d4ed8")]);
}

#[test]
fn trays_align_and_remove() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0"]);
    click(&mut rig, "align-left");
    click(&mut rig, "delete");
    assert_eq!(
        dispatched(&rig),
        vec![Action::Align(AlignTo::Left), Action::Remove]
    );
}

#[test]
fn typed_names_rename_on_enter() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0"]);
    click(&mut rig, "name-e0-input");
    press(&mut rig, Key::End);
    press(&mut rig, Key::Text("_x".into()));
    press(&mut rig, Key::Enter);
    assert_eq!(
        dispatched(&rig),
        vec![Action::Patch {
            ids: None,
            patch: Patch {
                name: Some("rect_1_x".into()),
                ..Patch::default()
            },
            label: "Rename".into(),
            coalesce: None,
        }]
    );
}

#[test]
fn chip_opens_the_picker_left_of_the_panel() {
    for theme in THEMES {
        let mut rig = rig(FakeEngine::sample(), theme, &["e0"]);
        click(&mut rig, "chip-fill");
        rig.rt.update(|app, _| {
            assert_eq!(
                app.inspector.picker(),
                Some(inspector::commit::ColorTarget::Fill)
            );
        });
        let picker = rect(&rig.rt, "picker-fill");
        let panel = rect(&rig.rt, "inspector");
        assert_eq!(picker[2], 252.0);
        assert_eq!(picker[0] + picker[2] + 8.0, panel[0]);
        let row = rect(&rig.rt, "color-row-fill");
        assert_eq!(picker[1], row[1] + 5.0 - 12.0);
        assert!(has(&rig.rt, "picker-fill-pad"));
        assert!(has(&rig.rt, "picker-fill-hue"));
        assert!(has(&rig.rt, "picker-fill-alpha"));
        click(&mut rig, "picker-fill-#b3261e");
        assert_eq!(dispatched(&rig), vec![fill("#b3261e")]);
        press(&mut rig, Key::Escape);
        rig.rt
            .update(|app, _| assert_eq!(app.inspector.picker(), None));
    }
}

#[test]
fn window_resize_closes_the_picker() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0"]);
    click(&mut rig, "chip-fill");
    assert!(has(&rig.rt, "picker-fill"));
    rig.rt.set_viewport((SIZE.0 + 40.0, SIZE.1), 1.0);
    settle(&mut rig.rt);
    rig.rt
        .update(|app, _| assert_eq!(app.inspector.picker(), None));
    assert!(!has(&rig.rt, "picker-fill"));
}

#[test]
fn canvas_picker_offers_no_color() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &[]);
    click(&mut rig, "chip-canvasColor");
    click(&mut rig, "picker-canvasColor-none");
    assert_eq!(
        dispatched(&rig),
        vec![Action::Canvas {
            width: None,
            height: None,
            color: Some(Paint::None),
        }]
    );
}

#[test]
fn fill_picker_hides_no_color_for_a_solid_fill() {
    let mut rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0"]);
    click(&mut rig, "chip-fill");
    assert!(has(&rig.rt, "picker-fill"));
    assert!(!has(&rig.rt, "picker-fill-none"));
}

#[test]
fn mixed_strokes_still_render() {
    let rig = rig(FakeEngine::sample(), ThemeChoice::Light, &["e0", "e4"]);
    assert!(has(&rig.rt, "chip-stroke"));
    let stroke = info(&rig.rt, "stroke-input").expect("stroke field");
    assert_eq!(stroke.text.as_deref().unwrap_or(""), "");
}

#[test]
fn locked_selection_shows_the_notice() {
    let (mut document, camera) = sample_document();
    document.elements[0].shape.base_mut().locked = true;
    let mut rig = rig(
        FakeEngine::new(document, camera),
        ThemeChoice::Light,
        &["e0"],
    );
    assert!(has(&rig.rt, "lock-notice"));
    click(&mut rig, "swatch-#000000");
    assert_eq!(dispatched(&rig), vec![]);
}

#[test]
fn read_only_dispatches_nothing() {
    let mut engine = FakeEngine::sample();
    engine.set_mode(EngineMode::ReadOnly);
    let mut rig = rig(engine, ThemeChoice::Light, &["e0"]);
    click(&mut rig, "swatch-#000000");
    click(&mut rig, "align-left");
    assert_eq!(dispatched(&rig), vec![]);
}

#[test]
fn points_mode_shows_the_points_section() {
    let mut engine = FakeEngine::sample();
    engine.set_points(PointsInfo {
        active: true,
        target: Some(ElementId("e8".into())),
        total: 4,
        anchors: 1,
        segments: 3,
        point: Some(Point::new(10.0, 20.0)),
        summary: "1 point".into(),
        ..PointsInfo::default()
    });
    let mut rig = rig(engine, ThemeChoice::Dark, &["e8"]);
    assert!(has(&rig.rt, "points-section"));
    assert!(has(&rig.rt, "px-input"));
    click(&mut rig, "pt-delete");
    assert_eq!(dispatched(&rig), vec![Action::PointEdit(PointEdit::Delete)]);
}
