use std::time::Duration;

use mappd_fake_engine::FakeEngine;
use mappd_model::doc::ElementId;
use mappd_model::engine::{
    Action, Engine, EngineMode, KeyPair, KeyPlanInfo, LockState, PointsInfo, SaveState,
    SelectIntent,
};
use mappd_stage_menu::view::Open;
use mappd_theme::{Theme, border, shell, typography, window, z};
use rune::{AppSpec, Cx, El, GridTrack, Tx, el, row};

use crate::inspector::commit::ColorTarget;
use crate::state::ToastTone;
pub use crate::state::{APP_ID, App, Phase, Screen, ThemeChoice, TopMenu};
use crate::text::{SaveProblem, StorageProblem, save_text};
use crate::{assign, bottom_strip, covers, inspector, slots, stage, top_strip};

pub const OVERLAYS: &str = "overlays";
pub const STORE_POLL: Duration = Duration::from_millis(16);
pub const STORE_IDLE: Duration = Duration::from_millis(250);

pub fn poll(app: &mut App, now: f64, tx: &mut Tx) -> bool {
    let changes = app.engine.take_changes();
    app.versions = app.engine.versions();
    let mut changed = !changes.is_empty();
    mappd_elements::sync(app, changes, tx);
    inspector::sync(app);
    for event in app.elements.take_events() {
        app.panel_event(event);
        changed = true;
    }
    for request in app.inspector.take_requests() {
        if request == inspector::Request::AssignKeys {
            assign::open(app);
            changed = true;
        }
    }
    for event in app.dialog.take_events() {
        app.dialog_event(now, event);
        changed = true;
    }
    if let Some(key) = app.focus.take() {
        tx.focus(key, false);
    }
    changed |= mappd_elements::poll(app, tx);
    changed |= app.tick(now);
    let polled = app.poll_stage(changes, now);
    changed |= polled.changed;
    if let Some(wake) = polled.wake {
        tx.wake_after(wake);
    }
    let title = app.window_title();
    if title != app.title {
        tx.set_title(title.clone());
        app.title = title;
        changed = true;
    }
    for due in app.deadlines() {
        tx.wake_at(due);
    }
    if app.installing() {
        tx.wake_at(now);
    }
    if app.store_busy() {
        tx.wake_after(STORE_POLL);
    } else if app.store_dirty() {
        tx.wake_after(STORE_IDLE);
    }
    changed
}

pub fn theme_of(app: &App, cx: &Cx<App>) -> &'static Theme {
    Theme::get(app.theme.scheme(cx.system_dark()))
}

fn whole(layer: El) -> El {
    layer.grid_place(0, 3, 0, 3)
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let t = theme_of(app, cx);
    let c = &t.colors;
    cx.foreground(c.text);
    cx.focus_ring(border::FOCUS_OUTLINE, border::FOCUS_OFFSET, c.ff_line);
    let window = cx.window_size();
    app.ui.view(t, cx, |_| page(app, t, window))
}

fn page(app: &App, t: &'static Theme, window: (f32, f32)) -> El {
    let right = if app.panel_column {
        shell::RIGHT + shell::GUTTER
    } else {
        shell::GUTTER
    };
    let mut grid = el()
        .key("shell")
        .overlay_target(OVERLAYS)
        .on_layout(|s: &mut App, [_, _, w, h]: [f32; 4]| inspector::window_moved(s, (w, h)))
        .w_full()
        .h_full()
        .fill(t.colors.chrome)
        .grid_rows(&[
            GridTrack::fixed(shell::TOP),
            GridTrack::new(0.0, 1.0),
            GridTrack::fixed(shell::BOTTOM),
        ])
        .grid_columns(&[
            GridTrack::fixed(shell::LEFT + shell::GUTTER),
            GridTrack::new(0.0, 1.0),
            GridTrack::fixed(right),
        ])
        .child(top_strip::view(app, t).grid_place(0, 3, 0, 1))
        .child(slots::left(app, t).grid_place(0, 1, 1, 1))
        .child(stage::view(app, t, window).grid_place(1, 1, 1, 1))
        .child(bottom_strip::view(app, t).grid_place(0, 3, 2, 1));
    grid = grid.child(
        row()
            .key("right-layer")
            .justify_end()
            .h_full()
            .paint_order(z::Z1)
            .children(app.panel_open.then(|| slots::right(app, t)))
            .grid_place(1, 2, 1, 1),
    );
    grid = match app.menu {
        Some(TopMenu::Project) => grid.child(whole(top_strip::project_menu(app, t))),
        Some(TopMenu::Scheme) => grid.child(whole(top_strip::scheme_menu(app, t))),
        None => grid,
    };
    if let Some(open) = app.stage_menu {
        grid = grid.child(whole(stage::menu(app, t, open)));
    }
    if let Some(dialog) = mappd_projects_dialog::view::view(app) {
        grid = grid.child(whole(dialog));
    }
    if app.booting {
        grid = grid.child(whole(covers::boot(t)).paint_order(z::Z90));
    }
    grid
}

fn fake(setup: impl FnOnce(&mut FakeEngine)) -> Box<FakeEngine> {
    let mut engine = FakeEngine::sample();
    setup(&mut engine);
    Box::new(engine)
}

fn ready(app: &mut App) {
    app.settle();
}

fn panel_closed(app: &mut App) {
    app.panel_open = false;
    app.settle();
}

fn boot(app: &mut App) {
    app.engine = fake(|e| e.set_mode(EngineMode::Loading));
}

fn opening(app: &mut App) {
    app.engine = fake(|e| e.set_mode(EngineMode::Loading));
    app.booting = false;
}

fn importing(app: &mut App) {
    app.settle();
    app.start_import("Lake map.svg");
}

fn failed(app: &mut App) {
    app.failed(StorageProblem::Corrupt.text());
}

fn toast(app: &mut App) {
    app.engine = fake(|e| e.set_history(Some("Rename project"), None));
    app.settle();
    app.save = SaveState::Saved;
    app.notice(
        0.0,
        "Renamed project.",
        ToastTone::Ok,
        Some("Rename project".to_owned()),
    );
}

fn toast_bad(app: &mut App) {
    app.settle();
    app.save = SaveState::Failed;
    app.notice(0.0, save_text(Some(SaveProblem::Io)), ToastTone::Bad, None);
}

fn reader(app: &mut App) {
    app.settle();
    app.project.id = Some("project-7".to_owned());
    app.project.lock = LockState::Reader;
    app.save = SaveState::ReadOnly;
}

fn removed(app: &mut App) {
    app.settle();
    app.project.id = Some("project-7".to_owned());
    app.project.lock = LockState::Removed;
}

fn updating(app: &mut App) {
    app.engine = fake(|e| e.set_history(Some("Move"), Some("Rename project")));
    app.settle();
    app.project.updating = true;
    app.save = SaveState::Saving;
}

fn names(app: &mut App) {
    app.settle();
    app.screen = Screen::Names;
    app.save = SaveState::Unsaved;
}

fn project_menu(app: &mut App) {
    app.settle();
    app.project.id = Some("project-7".to_owned());
    app.menu = Some(TopMenu::Project);
}

fn scheme_menu(app: &mut App) {
    app.settle();
    app.menu = Some(TopMenu::Scheme);
}

fn rename(app: &mut App) {
    app.settle();
    app.start_rename();
}

fn select(app: &mut App, ids: &[&str]) {
    app.settle();
    let ids = ids.iter().map(|id| ElementId((*id).to_owned())).collect();
    if let Err(error) = app.engine.dispatch(Action::Select(SelectIntent::Set(ids))) {
        eprintln!("mappd: scene selection refused: {error}");
    }
    inspector::sync(app);
}

fn rect(app: &mut App) {
    select(app, &["e4"]);
}

fn text(app: &mut App) {
    select(app, &["e5"]);
}

fn mixed(app: &mut App) {
    select(app, &["e0", "e4", "e6"]);
}

fn stage_menu(app: &mut App) {
    select(app, &["e4"]);
    app.open_stage_menu([160.0, 120.0]);
}

fn points(app: &mut App) {
    app.engine = fake(|e| {
        e.set_points(PointsInfo {
            active: true,
            anchors: 2,
            ..PointsInfo::default()
        })
    });
    app.settle();
}

fn more_menu(app: &mut App) {
    select(app, &["e4"]);
    app.stage_menu = Some(Open::More);
}

fn assign_keys(app: &mut App) {
    app.engine = fake(|e| {
        e.set_key_plan(KeyPlanInfo {
            active: true,
            shapes: 3,
            assigned: 2,
            left: 1,
            first: Some("12".to_owned()),
            last: Some("13".to_owned()),
            ..KeyPlanInfo::default()
        });
        e.set_key_pairs(vec![KeyPair {
            id: ElementId("e4".to_owned()),
            name: "12".to_owned(),
        }]);
    });
    select(app, &["e4"]);
    assign::open(app);
}

fn picker(app: &mut App) {
    select(app, &["e4"]);
    inspector::toggle_picker(app, ColorTarget::Fill);
}

pub type Scene = (&'static str, fn(&mut App));

macro_rules! scenes {
    ($($suffix:literal => $state:path),* $(,)?) => {
        &[$(
            (concat!("light", $suffix), |app: &mut App| {
                app.theme = ThemeChoice::Light;
                $state(app);
            }),
            (concat!("dark", $suffix), |app: &mut App| {
                app.theme = ThemeChoice::Dark;
                $state(app);
            }),
        )*]
    };
}

pub const SCENES: &[Scene] = scenes![
    "" => ready,
    "-panel-closed" => panel_closed,
    "-boot" => boot,
    "-opening" => opening,
    "-importing" => importing,
    "-failed" => failed,
    "-toast" => toast,
    "-toast-bad" => toast_bad,
    "-reader" => reader,
    "-removed" => removed,
    "-updating" => updating,
    "-names" => names,
    "-project-menu" => project_menu,
    "-scheme-menu" => scheme_menu,
    "-rename" => rename,
    "-rect" => rect,
    "-text" => text,
    "-mixed" => mixed,
    "-picker" => picker,
    "-stage-menu" => stage_menu,
    "-more-menu" => more_menu,
    "-points" => points,
    "-assign" => assign_keys,
];

pub const FONTS: &[&[u8]] = &[typography::FONT_FILE];

pub fn spec() -> AppSpec<App> {
    AppSpec {
        min_size: Some(window::MIN_SIZE),
        scenes: SCENES,
        fonts: FONTS,
        families: (typography::FAMILY, "ui-monospace"),
        poll: Some(poll),
        on_key: Some(|app, event, tx| {
            app.ui.key(event, tx);
            false
        }),
        ..AppSpec::without_init(window::TITLE, window::SIZE, view)
    }
}
