use mappd_app::assign::{
    self, APPLY, LAYER, assigned_text, left_note, panel_key, skipped_note, start_row, summary,
    view_text,
};
use mappd_app::bottom_strip::counts_text;
use mappd_app::rail::{RAIL_KEY, tool_key};
use mappd_app::shell::{self, App, Phase, Screen, ThemeChoice, TopMenu};
use mappd_app::state::{Request, ToastTone, ViewKind, deleted_text, problem_of};
use mappd_app::text::{
    SaveProblem, StorageProblem, grouped, save_state_text, save_text, title, zoom_label,
};
use mappd_app::top_strip::{BRAND, lock_text};
use mappd_fake_engine::{Call, FakeEngine};
use mappd_model::doc::Document;
use mappd_model::doc::ElementId;
use mappd_model::engine::{
    Action, Engine, EngineMode, KeyOrder, KeyPlanInfo, LockState, PointsInfo, SaveState,
    SelectIntent,
};
use mappd_projects_dialog::dialog::{self as projects, DIALOG, DialogEvent, Host as _};
use mappd_stage::camera::{FIT_MAX_ZOOM, FIT_PAD, View, fit_rect};
use mappd_stage::view::StageHost;
use mappd_stage_menu::entries::{Pick, rotate_by};
use mappd_stage_menu::view::{
    BAR_BOTTOM, MENU_KEY, MORE_KEY, Open, POINT_BAR_KEY, SELECTION_BAR_KEY,
};
use mappd_store::error::{Problem, StorageError};
use mappd_store::ids::ProjectId;
use mappd_store::store::Store;
use mappd_theme::{STARRY_NIGHT_DEMO, Scheme, Theme};
use mappd_tools::tool::Tool;
use mappd_tools::view::TEXT_KEY;
use mappd_workspace::session::Session;
use rune::prefs::Prefs;
use rune::runtime::ElementInfo;
use rune::{Cursor, Env, Runtime, Tx};

const SIZE: (f32, f32) = (1440.0, 900.0);
const STEP: f64 = 0.05;

struct Shell {
    rt: Runtime<App>,
    clock: f64,
}

impl Shell {
    fn new(app: App, dark: bool) -> Shell {
        let mut rt = Runtime::new(app, shell::view, SIZE, Env::new(dark, 1.0));
        rt.frame(0.0);
        let mut shell = Shell { rt, clock: 0.0 };
        shell.poll();
        shell
    }

    fn ready(dark: bool) -> Shell {
        let mut app = app();
        app.settle();
        Shell::new(app, dark)
    }

    fn poll(&mut self) {
        let clock = self.clock;
        self.rt.update(|s, tx| {
            shell::poll(s, clock, tx);
        });
        self.rt.frame(0.0);
    }

    fn step(&mut self, secs: f64) {
        let steps = (secs / STEP).round() as usize;
        for _ in 0..steps {
            self.clock += STEP;
            self.rt.frame(STEP);
            self.poll();
        }
    }

    fn act(&mut self, f: impl FnOnce(&mut App, f64)) {
        let clock = self.clock;
        self.rt.update(|s, _| f(s, clock));
        self.poll();
    }

    fn state(&self) -> &App {
        &self.rt.state
    }

    fn info(&self, key: &str) -> Option<ElementInfo> {
        self.rt
            .elements()
            .into_iter()
            .find(|e| e.key.as_deref() == Some(key))
    }

    fn has(&self, key: &str) -> bool {
        self.info(key).is_some_and(|e| !e.exiting)
    }

    fn target(&self, key: &str) -> [f32; 4] {
        self.info(key)
            .unwrap_or_else(|| panic!("{key} exists"))
            .target
    }

    fn inner(&self, key: &str) -> [f32; 4] {
        let [x, y, w, h] = self.rect(key);
        [x + 1.0, y + 1.0, w - 2.0, h - 2.0]
    }

    fn rect(&self, key: &str) -> [f32; 4] {
        self.rt
            .presented(key)
            .unwrap_or_else(|| panic!("{key} is presented"))
            .0
    }

    fn texts(&self) -> Vec<String> {
        self.rt
            .elements()
            .into_iter()
            .filter_map(|e| e.text)
            .collect()
    }

    fn shows(&self, text: &str) -> bool {
        self.texts().iter().any(|t| t == text)
    }

    fn click(&mut self, key: &str) {
        let [x, y, w, h] = self.rect(key);
        let (x, y) = (x + w / 2.0, y + h / 2.0);
        self.rt.pointer_move(x, y);
        self.rt.pointer_down(x, y);
        self.rt.pointer_up(x, y);
        self.rt.frame(0.0);
        self.poll();
    }
}

fn app() -> App {
    App::new(Box::new(FakeEngine::sample()), Prefs::memory())
}

fn app_with(setup: impl FnOnce(&mut FakeEngine)) -> App {
    let mut engine = FakeEngine::sample();
    setup(&mut engine);
    App::new(Box::new(engine), Prefs::memory())
}

#[test]
fn shell_regions_match_the_web_grid() {
    let s = Shell::ready(false);
    assert_eq!(s.rect("top-strip"), [0.0, 0.0, 1440.0, 44.0]);
    assert_eq!(s.rect("bottom-strip"), [0.0, 866.0, 1440.0, 34.0]);
    assert_eq!(s.rect("left-slot"), [6.0, 44.0, 250.0, 822.0]);
    assert_eq!(
        s.rect("stage"),
        [262.0, 44.0, 1440.0 - 256.0 - 274.0 - 12.0, 822.0]
    );
    assert_eq!(s.target("right-slot"), [1440.0 - 274.0, 44.0, 268.0, 822.0]);
}

#[test]
fn closing_the_panel_snaps_and_opening_waits_for_the_drawer() {
    let mut s = Shell::ready(false);
    s.click("panel-toggle");
    assert!(!s.state().panel_open);
    assert!(s.info("right-slot").is_some_and(|e| e.exiting));
    assert!(!s.has("right-slot"));
    assert_eq!(s.target("stage")[2], 1440.0 - 256.0 - 6.0 - 12.0);
    s.click("panel-toggle");
    assert!(s.has("right-slot"));
    assert_eq!(s.target("stage")[2], 1440.0 - 256.0 - 6.0 - 12.0);
    s.step(0.25);
    assert_eq!(s.target("stage")[2], 1440.0 - 256.0 - 6.0 - 12.0);
    s.step(0.1);
    assert_eq!(s.target("stage")[2], 1440.0 - 256.0 - 274.0 - 12.0);
}

#[test]
fn boot_cover_holds_half_a_second_after_the_first_open() {
    let mut s = Shell::new(app(), false);
    assert_eq!(s.state().phase, Phase::Ready);
    assert!(s.state().booting);
    assert!(s.has("boot-cover"));
    assert!(s.shows("Opening mappd…"));
    assert_eq!(s.rect("boot-cover"), [0.0, 0.0, 1440.0, 900.0]);
    s.step(0.45);
    assert!(s.has("boot-cover"));
    s.step(0.1);
    assert!(!s.state().booting);
    assert!(!s.has("boot-cover"));
}

#[test]
fn opening_cover_waits_for_the_open() {
    let mut app = app();
    app.hold_opening();
    app.booting = false;
    let mut s = Shell::new(app, false);
    assert_eq!(s.state().phase, Phase::Opening);
    assert!(s.has("opening-cover"));
    assert!(s.shows("Opening project…"));
    assert!(s.shows("Opening…"));
    assert_eq!(s.state().window_title(), "mappd");
    assert_eq!(s.rect("opening-cover"), s.inner("stage"));
    s.act(|app, _| app.open());
    assert_eq!(s.state().phase, Phase::Ready);
    assert!(!s.has("opening-cover"));
    assert_eq!(s.state().view.map(|v| v.kind), Some(ViewKind::Open));
}

#[test]
fn opening_installs_an_untitled_document() {
    let engine = FakeEngine::sample();
    let journal = engine.journal();
    let s = Shell::new(App::new(Box::new(engine), Prefs::memory()), false);
    assert_eq!(s.state().phase, Phase::Ready);
    assert!(!s.state().installing());
    assert!(
        journal
            .calls()
            .iter()
            .any(|c| matches!(c, Call::Install(_)))
    );
    assert_eq!(s.state().engine.doc().name, Document::new_untitled().name);
}

#[test]
fn window_title_follows_the_project_name() {
    let s = Shell::ready(false);
    let name = s.state().engine.doc().name;
    assert_eq!(s.state().title, format!("{name} · mappd"));
    assert_eq!(title(None), "mappd");
}

#[test]
fn failed_cover_shows_the_reason_and_retries() {
    let mut s = Shell::ready(false);
    s.act(|app, now| app.storage_failed(now, StorageProblem::Corrupt));
    assert_eq!(
        s.state().phase,
        Phase::Failed(StorageProblem::Corrupt.text().to_owned())
    );
    assert!(s.has("failed-cover"));
    assert!(s.shows("This project failed to open"));
    assert!(s.shows(StorageProblem::Corrupt.text()));
    assert_eq!(s.info("failed-cover").map(|e| e.role), Some("alert"));
    assert!(!s.state().has_session());
    assert_eq!(s.info("failed-all").map(|e| e.disabled), Some(true));
    s.click("failed-retry");
    assert_eq!(s.state().phase, Phase::Ready);
    assert!(!s.has("failed-cover"));
}

#[test]
fn storage_problems_that_keep_the_project_raise_a_toast() {
    let mut s = Shell::ready(false);
    s.act(|app, now| app.storage_failed(now, StorageProblem::NotCreated));
    assert_eq!(s.state().phase, Phase::Ready);
    assert!(s.shows(StorageProblem::NotCreated.text()));
    assert_eq!(s.info("toast").map(|e| e.role), Some("alert"));
}

#[test]
fn import_cover_names_the_file_and_cancels() {
    let mut s = Shell::ready(false);
    s.act(|app, _| {
        app.start_import("Lake map.svg");
    });
    assert!(s.shows("Importing Lake map.svg…"));
    s.act(|app, _| {
        app.start_import("trip.mappd");
    });
    assert!(s.shows("Opening trip.mappd…"));
    s.click("import-cancel");
    assert!(s.state().importing.is_none());
    assert!(!s.has("import-cover"));
}

#[test]
fn toast_dismisses_after_four_seconds_by_id() {
    let mut s = Shell::ready(false);
    s.act(|app, now| app.notice(now, "First.", ToastTone::Info, None));
    s.step(3.0);
    s.act(|app, now| app.notice(now, "Second.", ToastTone::Ok, None));
    s.step(1.5);
    assert!(s.shows("Second."));
    s.step(2.6);
    assert!(!s.has("toast"));
}

#[test]
fn toast_sits_at_the_stage_bottom_centre() {
    let mut s = Shell::ready(false);
    s.act(|app, now| app.notice(now, "Saved.", ToastTone::Ok, None));
    s.step(0.3);
    let stage = s.rect("stage");
    let toast = s.rect("toast");
    assert!(toast[2] >= 320.0 && toast[2] <= 520.0);
    assert!((toast[0] + toast[2] / 2.0 - (stage[0] + stage[2] / 2.0)).abs() < 1.0);
    assert!((stage[1] + stage[3] - (toast[1] + toast[3]) - 17.0).abs() < 1.0);
    let colors = &Theme::get(Scheme::Light).colors;
    assert_eq!(s.info("toast").map(|e| e.fill), Some(colors.raised));
    assert_eq!(
        s.info("toast-icon").and_then(|e| e.text_color),
        Some(colors.ok)
    );
    s.click("toast-close");
    assert!(!s.has("toast"));
}

#[test]
fn toast_undo_needs_the_matching_label() {
    let mut app = app_with(|e| e.set_history(Some("Rename"), None));
    app.settle();
    let mut s = Shell::new(app, false);
    s.act(|app, now| app.notice(now, "Renamed.", ToastTone::Ok, Some("Rename".into())));
    assert!(s.has("toast-undo"));
    s.act(|app, now| app.notice(now, "Moved.", ToastTone::Ok, Some("Move".into())));
    assert!(!s.has("toast-undo"));
}

#[test]
fn top_strip_matches_web_sizes() {
    let s = Shell::ready(false);
    let brand = s.rect(BRAND);
    assert_eq!(brand, [12.0, 11.0, 22.0, 22.0]);
    let name = s.rect("project-name");
    assert_eq!(name[0], 12.0 + 22.0 - 4.0 + 10.0);
    assert_eq!(name[3], 24.0);
    assert!(name[2] >= 48.0 && name[2] <= 320.0);
    assert_eq!(s.rect("tab-canvas")[3], 24.0);
    assert_eq!(s.rect("undo")[2], 28.0);
    let toggle = s.rect("panel-toggle");
    assert_eq!(toggle[0] + toggle[2], 1440.0 - 10.0);
    let tabs = s.info("screen-tabs").expect("tabs");
    assert_eq!(tabs.role, "tablist");
    assert!(s.shows("Canvas") && s.shows("Names"));
}

#[test]
fn bottom_strip_matches_web_sizes_and_text() {
    let s = Shell::ready(false);
    let total = s.state().engine.doc().total;
    assert!(s.shows(&zoom_label(s.state().engine.camera().zoom)));
    assert_eq!(
        s.info("counts").and_then(|e| e.text),
        Some(counts_text(total, 0))
    );
    assert!(s.shows("Snap"));
    assert!(s.shows("Not saved"));
    let zoom = s.rect("zoom-value");
    assert_eq!(zoom[3], 24.0);
    assert!(zoom[2] >= 46.0);
    assert_eq!(s.rect("zoom-out")[0], 12.0 - 4.0);
    assert_eq!(s.rect("zoom-out")[2], 22.0);
    assert_eq!(s.rect("snap")[3], 24.0);
    let save = s.rect("save-state");
    assert!(save[2] >= 64.0);
    assert_eq!(save[0] + save[2], 1440.0 - 12.0);
    assert_eq!(s.rect("save-dot")[2], 6.0);
}

#[test]
fn bottom_strip_actions_reach_the_engine_and_stage() {
    let mut s = Shell::ready(false);
    assert!(s.state().engine.snap());
    s.click("snap");
    assert!(!s.state().engine.snap());
    s.click("zoom-in");
    assert_eq!(s.state().view.map(|v| v.kind), Some(ViewKind::In));
    s.click("zoom-value");
    assert_eq!(s.state().view.map(|v| v.kind), Some(ViewKind::Actual));
    s.click("zoom-fit");
    assert_eq!(s.state().view.map(|v| v.kind), Some(ViewKind::Fit));
}

#[test]
fn shell_colors_follow_the_theme() {
    for dark in [false, true] {
        let s = Shell::ready(dark);
        let colors = &Theme::get(if dark { Scheme::Dark } else { Scheme::Light }).colors;
        assert_eq!(s.info("shell").map(|e| e.fill), Some(colors.chrome));
        assert_eq!(s.info("top-strip").map(|e| e.fill), Some(colors.chrome));
        assert_eq!(s.info("bottom-strip").map(|e| e.fill), Some(colors.chrome));
        assert_eq!(s.info("stage").map(|e| e.fill), Some(colors.stage));
        assert_eq!(
            s.info("counts").and_then(|e| e.text_color),
            Some(colors.text_2)
        );
        assert_eq!(s.info("save-dot").map(|e| e.fill), Some(colors.muted));
    }
}

#[test]
fn rename_commits_trimmed_text_and_skips_empty_or_same() {
    let mut s = Shell::ready(false);
    let old = s.state().engine.doc().name;
    s.click("project-name");
    assert!(s.has("project-input"));
    s.act(|app, _| app.rename.as_mut().expect("editing").text = "   ".into());
    s.act(|app, _| app.commit_rename());
    assert_eq!(s.state().engine.doc().name, old);
    s.act(|app, _| {
        app.start_rename();
    });
    s.act(|app, _| app.rename.as_mut().expect("editing").text = "  Lake map  ".into());
    s.act(|app, _| app.commit_rename());
    assert_eq!(s.state().engine.doc().name, "Lake map");
    assert!(s.has("project-name"));
    assert_eq!(s.state().title, "Lake map · mappd");
    s.act(|app, _| {
        app.start_rename();
    });
    s.act(|app, _| app.cancel_rename());
    assert!(!s.has("project-input"));
}

#[test]
fn read_only_engine_blocks_rename_and_marks_the_doc() {
    let mut s = Shell::ready(false);
    s.act(|app, _| {
        app.engine = Box::new({
            let mut e = FakeEngine::sample();
            e.set_mode(EngineMode::ReadOnly);
            e
        })
    });
    assert!(s.state().read_only());
    assert!(!s.state().can_rename());
    s.click("project-name");
    assert!(s.state().rename.is_none());
}

#[test]
fn undo_and_redo_carry_labels_and_lock_out_readers() {
    let mut app = app_with(|e| e.set_history(Some("Move"), None));
    app.settle();
    let mut s = Shell::new(app, false);
    assert_eq!(s.info("undo").map(|e| e.disabled), Some(false));
    assert_eq!(s.info("redo").map(|e| e.disabled), Some(true));
    assert_eq!(
        s.info("undo").and_then(|e| e.label).as_deref(),
        Some(&*format!(
            "Undo Move  {}",
            mappd_app::text::combo(&[mappd_app::text::mod_key(), "Z"])
        ))
    );
    s.act(|app, _| {
        app.project.lock = LockState::Reader;
    });
    assert_eq!(s.info("undo").map(|e| e.disabled), Some(true));
    assert!(s.shows("Open in another tab. You can look but not edit."));
    assert!(s.shows("Take over"));
    assert!(!Request::TakeOver.ready());
    assert_eq!(s.info("lock-action").map(|e| e.disabled), Some(true));
}

#[test]
fn lock_notices_use_the_web_text() {
    let cases = [
        (
            LockState::Reader,
            Some("Open in another tab. You can look but not edit."),
        ),
        (LockState::Waiting, Some("Asking the other tab to let go…")),
        (LockState::Moved, Some("Editing moved to another tab.")),
        (
            LockState::Removed,
            Some("Another tab deleted this project."),
        ),
        (
            LockState::Behind,
            Some("Could not read the other tab's changes."),
        ),
        (
            LockState::Closed,
            Some("A newer mappd opened in another tab."),
        ),
        (LockState::Owner, None),
        (LockState::None, None),
    ];
    for (lock, text) in cases {
        assert_eq!(lock_text(lock), text);
    }
}

#[test]
fn screen_tabs_switch_views() {
    let mut s = Shell::ready(false);
    assert!(!s.has("names-slot"));
    s.click("tab-names");
    assert_eq!(s.state().screen, Screen::Names);
    assert!(s.has("names-slot"));
    assert_eq!(s.rect("names-slot"), s.inner("stage"));
    s.click("tab-canvas");
    assert_eq!(s.state().screen, Screen::Canvas);
}

#[test]
fn scheme_menu_picks_and_saves_the_theme() {
    let mut s = Shell::ready(false);
    s.click("scheme-trigger");
    assert_eq!(s.state().menu, Some(TopMenu::Scheme));
    assert!(s.has("scheme-dark"));
    s.click("scheme-dark");
    assert_eq!(s.state().theme, ThemeChoice::Dark);
    assert_eq!(s.state().menu, None);
    let colors = &Theme::get(Scheme::Dark).colors;
    assert_eq!(s.info("shell").map(|e| e.fill), Some(colors.chrome));
}

#[test]
fn project_menu_lists_the_web_items() {
    let mut s = Shell::ready(false);
    s.click("project-trigger");
    assert_eq!(s.state().menu, Some(TopMenu::Project));
    for label in [
        "Rename",
        "New project",
        "All projects",
        "New 50k demo",
        "50,000",
        "Starry Night demo",
        "200,000",
        "Open file",
        ".mappd, .svg",
        "Import SVG",
        "Download project",
        "Export SVG",
        "Delete project",
    ] {
        assert!(s.shows(label), "{label}");
    }
    assert_eq!(s.info("pm-delete").map(|e| e.disabled), Some(true));
    for key in ["pm-new", "pm-all", "pm-demo", "pm-starry", "pm-open"] {
        assert_eq!(s.info(key).map(|e| e.disabled), Some(true), "{key}");
    }
    assert_eq!(s.info("pm-rename").map(|e| e.disabled), Some(false));
}

#[test]
fn updating_pill_shows_while_another_tab_writes() {
    let mut s = Shell::ready(false);
    assert!(!s.has("updating"));
    s.act(|app, _| app.project.updating = true);
    assert!(s.shows("Other tab is updating"));
    let pill = s.rect("updating");
    let stage = s.rect("stage");
    assert_eq!(pill[1], stage[1] + 1.0 + 12.0);
    assert_eq!(pill[3], 24.0);
}

#[test]
fn preferences_round_trip() {
    let mut prefs = Prefs::memory();
    prefs
        .set("mappd:theme", "dark")
        .expect("memory prefs write");
    prefs
        .set("mappd:panel", "closed")
        .expect("memory prefs write");
    let app = App::new(Box::new(FakeEngine::sample()), prefs);
    assert_eq!(app.theme, ThemeChoice::Dark);
    assert!(!app.panel_open);
    let mut s = Shell::new(app, false);
    s.rt.update(|app: &mut App, tx: &mut Tx| {
        app.set_theme(ThemeChoice::System, tx);
        app.set_panel(0.0, true);
    });
    assert_eq!(s.state().theme, ThemeChoice::System);
    assert!(s.state().panel_open);
    assert_eq!(ThemeChoice::System.scheme(true), Scheme::Dark);
    assert_eq!(ThemeChoice::System.scheme(false), Scheme::Light);
    assert_eq!(ThemeChoice::Light.scheme(true), Scheme::Light);
}

#[test]
fn text_matches_the_web() {
    assert_eq!(zoom_label(1.0), "100%");
    assert_eq!(zoom_label(0.0555), "5.6%");
    assert_eq!(zoom_label(0.05), "5%");
    assert_eq!(zoom_label(2.345), "235%");
    assert_eq!(grouped(1_234_567), "1,234,567");
    assert_eq!(grouped(999), "999");
    assert_eq!(counts_text(0, 0), "Empty");
    assert_eq!(counts_text(1, 0), "1 element");
    assert_eq!(
        counts_text(50_000, 1_200),
        "50,000 elements · 1,200 selected"
    );
    assert_eq!(save_text(None), "Saved.");
    assert_eq!(
        save_text(Some(SaveProblem::NotOwner)),
        "This tab cannot save. Take over first."
    );
    assert_eq!(
        save_text(Some(SaveProblem::Io)),
        "Save failed. Your work is still here."
    );
    assert_eq!(save_state_text(SaveState::Saving), "Saving…");
    assert_eq!(save_state_text(SaveState::Unsaved), "Unsaved changes");
    assert_eq!(
        StorageProblem::Io.text(),
        "Storage failed. Reload the page to try again."
    );
    assert_eq!(
        StorageProblem::NotCreated.text(),
        "Could not save the new project. The last one stays open."
    );
    assert_eq!(StorageProblem::ALL.len(), 8);
}

#[test]
fn every_scene_renders() {
    let names: Vec<&str> = shell::SCENES.iter().map(|(name, _)| *name).collect();
    assert!(names.contains(&"light") && names.contains(&"dark"));
    for (name, apply) in shell::SCENES {
        let mut app = App::new(Box::new(mappd_app::engine::sample()), Prefs::memory());
        apply(&mut app);
        let s = Shell::new(app, false);
        assert!(s.has("shell"), "{name}");
    }
}

#[test]
fn left_slot_hosts_the_elements_panel() {
    let mut s = Shell::ready(false);
    let slot = s.rect("left-slot");
    assert_eq!(slot, [6.0, 44.0, 250.0, 822.0]);
    assert!(s.has(mappd_elements::VIEWPORT));
    let row = mappd_elements::row_key(0);
    assert!(s.has(&row));
    let [x, _, w, _] = s.rect(&row);
    assert!(x >= slot[0] && x + w <= slot[0] + slot[2]);
    s.click(&row);
    assert_eq!(s.state().engine.selection().size, 1);
    let total = s.state().engine.doc().total;
    assert_eq!(
        s.info("counts").and_then(|e| e.text),
        Some(counts_text(total, 1))
    );
}

#[test]
fn panel_events_reach_the_shell() {
    use mappd_elements::PanelEvent;
    let mut app = app();
    app.settle();
    app.menu = Some(TopMenu::Scheme);
    app.panel_event(PanelEvent::OpenedMenu);
    assert_eq!(app.menu, None);
    app.panel_event(PanelEvent::FocusSelection);
    assert_eq!(app.view.map(|v| v.kind), Some(ViewKind::Selection));
    app.panel_event(PanelEvent::AssignKeys);
    assert_eq!(app.menu, None);
    assert!(app.assign.open().is_some());
    assert!(Request::AssignKeys.ready());
}

fn select_rect(s: &mut Shell) {
    s.act(|app, _| {
        let ids = vec![ElementId("e4".to_owned())];
        let _ = app.engine.dispatch(Action::Select(SelectIntent::Set(ids)));
    });
    s.step(0.3);
}

fn right_click(s: &mut Shell, x: f32, y: f32) {
    s.rt.pointer_move(x, y);
    s.rt.secondary_down(x, y);
    s.rt.secondary_up(x, y);
    s.rt.frame(0.0);
    s.poll();
}

#[test]
fn right_click_opens_the_stage_menu_at_the_canvas_point() {
    let mut s = Shell::ready(false);
    select_rect(&mut s);
    let [cx, cy, _, _] = s.rect("canvas-slot");
    right_click(&mut s, cx + 100.0, cy + 60.0);
    assert_eq!(s.state().stage_menu, Some(Open::At([100.0, 60.0])));
    s.step(0.3);
    let [x, y, _, _] = s.rect(MENU_KEY);
    assert!((x - (cx + 100.0)).abs() < 0.5, "x {x}");
    assert!((y - (cy + 60.0)).abs() < 0.5, "y {y}");
}

fn screen_of_rect(s: &Shell) -> (f32, f32) {
    let engine = s.state().engine.as_ref();
    let bounds = engine.selection().bounds.expect("e4 bounds");
    let view = View::of(engine.camera());
    let at = view.to_screen(bounds.center());
    let [cx, cy, _, _] = s.rect("canvas-slot");
    (cx + at.x as f32, cy + at.y as f32)
}

#[test]
fn right_click_selects_the_shape_under_the_pointer() {
    let mut s = Shell::ready(false);
    s.step(0.3);
    select_rect(&mut s);
    let (x, y) = screen_of_rect(&s);
    s.act(|app, _| {
        let _ = app.engine.dispatch(Action::Select(SelectIntent::None));
    });
    right_click(&mut s, x, y);
    let selection = s.state().engine.selection();
    assert_eq!(selection.primary, Some(ElementId("e4".to_owned())));
    assert_eq!(selection.size, 1);
    assert!(s.state().stage_menu.is_some());
}

#[test]
fn right_click_on_empty_canvas_clears_the_selection() {
    let mut s = Shell::ready(false);
    s.step(0.3);
    select_rect(&mut s);
    let [cx, cy, _, _] = s.rect("canvas-slot");
    right_click(&mut s, cx + 4.0, cy + 4.0);
    assert_eq!(s.state().engine.selection().size, 0);
    assert!(s.state().stage_menu.is_some());
}

#[test]
fn view_requests_move_the_stage_camera() {
    let mut s = Shell::ready(false);
    s.step(0.3);
    s.act(|app, _| app.request_view(ViewKind::Actual));
    assert!((s.state().engine.camera().zoom - 1.0).abs() < 1e-9);
    s.act(|app, _| app.request_view(ViewKind::In));
    assert!(s.state().engine.camera().zoom > 1.0);
}

#[test]
fn the_canvas_hosts_the_stage_view() {
    let mut s = Shell::ready(true);
    s.step(0.3);
    assert_eq!(s.rect("stage-view"), s.rect("canvas-slot"));
    assert!(s.has("stage-paper"));
    assert!(s.has("stage-look-dark"));
    assert_eq!(
        s.state().stage.look(),
        mappd_stage::look::Look::of(Theme::get(Scheme::Dark))
    );
}

#[test]
fn stage_menu_waits_for_a_ready_canvas() {
    let mut app = app();
    app.open_stage_menu([10.0, 10.0]);
    assert_eq!(app.stage_menu, None);
    app.settle();
    app.set_screen(Screen::Names);
    app.open_stage_menu([10.0, 10.0]);
    assert_eq!(app.stage_menu, None);
    app.set_screen(Screen::Canvas);
    app.open_stage_menu([10.0, 10.0]);
    assert_eq!(app.stage_menu, Some(Open::At([10.0, 10.0])));
    app.set_screen(Screen::Names);
    assert_eq!(app.stage_menu, None);
}

#[test]
fn stage_menu_picks_reach_the_engine_and_close() {
    let engine = FakeEngine::sample();
    let journal = engine.journal();
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    select_rect(&mut s);
    s.act(|app, _| app.open_stage_menu([100.0, 60.0]));
    s.step(0.3);
    s.click("duplicate");
    assert_eq!(s.state().stage_menu, None);
    assert!(
        journal
            .calls()
            .iter()
            .any(|c| *c == Call::Dispatch(Action::Duplicate))
    );
}

#[test]
fn app_picks_become_requests() {
    let mut s = Shell::ready(false);
    s.rt.update(|app: &mut App, tx: &mut Tx| {
        app.stage_pick(Pick::Paste { at: [40.0, 30.0] }, tx);
        assert_eq!(app.paste.map(|p| p.at), Some([40.0, 30.0]));
        app.stage_pick(Pick::Fit, tx);
        assert_eq!(app.view.map(|v| v.kind), Some(ViewKind::Fit));
        app.stage_pick(Pick::ZoomSelection, tx);
        assert_eq!(app.view.map(|v| v.kind), Some(ViewKind::Selection));
        app.stage_pick(Pick::Pen, tx);
        assert!(app.pen.is_some());
        assert_eq!(app.tool(), Tool::Path);
    });
}

#[test]
fn selection_bar_sits_at_the_stage_bottom_centre() {
    let mut s = Shell::ready(false);
    assert!(!s.has(SELECTION_BAR_KEY));
    select_rect(&mut s);
    assert!(s.has(SELECTION_BAR_KEY));
    let [sx, sy, sw, sh] = s.inner("stage");
    let [x, y, w, h] = s.target(SELECTION_BAR_KEY);
    assert!(((x + w / 2.0) - (sx + sw / 2.0)).abs() < 0.5, "x {x} w {w}");
    assert!(
        ((y + h) - (sy + sh - BAR_BOTTOM)).abs() < 0.5,
        "y {y} h {h}"
    );
}

#[test]
fn selection_bar_runs_actions_and_toggles_the_menu() {
    let engine = FakeEngine::sample();
    let journal = engine.journal();
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    select_rect(&mut s);
    s.click("selection-rotate");
    assert!(
        journal
            .calls()
            .iter()
            .any(|c| *c == Call::Dispatch(rotate_by(90.0)))
    );
    s.click(MORE_KEY);
    assert_eq!(s.state().stage_menu, Some(Open::More));
    s.step(0.3);
    assert!(s.has(MENU_KEY));
    s.click(MORE_KEY);
    assert_eq!(s.state().stage_menu, None);
}

#[test]
fn toast_hides_the_selection_bar() {
    let mut s = Shell::ready(false);
    select_rect(&mut s);
    s.act(|app, now| app.notice(now, "Saved.", ToastTone::Ok, None));
    assert!(!s.has(SELECTION_BAR_KEY));
}

#[test]
fn point_bar_replaces_the_selection_bar_while_editing_points() {
    let mut s = Shell::ready(false);
    select_rect(&mut s);
    s.act(|app, _| {
        let mut engine = FakeEngine::sample();
        engine.set_points(PointsInfo {
            active: true,
            anchors: 3,
            ..PointsInfo::default()
        });
        app.engine = Box::new(engine);
    });
    s.step(0.3);
    assert!(s.has(POINT_BAR_KEY));
    assert!(!s.has(SELECTION_BAR_KEY));
    assert!(s.shows("3 points"));
}

fn plan(assigned: usize) -> KeyPlanInfo {
    KeyPlanInfo {
        active: true,
        shapes: 3,
        assigned,
        left: 3 - assigned,
        keys: 1,
        first: Some("12".to_owned()),
        last: Some("13".to_owned()),
        ..KeyPlanInfo::default()
    }
}

fn assign_shell(plan: KeyPlanInfo) -> (Shell, mappd_fake_engine::Journal) {
    let mut engine = FakeEngine::sample();
    engine.set_key_plan(plan);
    let journal = engine.journal();
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    s.act(|app, _| app.panel_event(mappd_elements::PanelEvent::AssignKeys));
    s.step(0.4);
    (s, journal)
}

fn previews(journal: &mappd_fake_engine::Journal) -> Vec<(KeyOrder, usize)> {
    journal
        .calls()
        .iter()
        .filter_map(|c| match c {
            Call::Dispatch(Action::PreviewKeys { order, start }) => Some((*order, *start)),
            _ => None,
        })
        .collect()
}

#[test]
fn start_row_reads_leading_digits_like_parse_int() {
    assert_eq!(start_row("7"), 7);
    assert_eq!(start_row(" 12 "), 12);
    assert_eq!(start_row("3abc"), 3);
    assert_eq!(start_row("+4"), 4);
    assert_eq!(start_row("0"), 1);
    assert_eq!(start_row("-2"), 1);
    assert_eq!(start_row("abc"), 1);
    assert_eq!(start_row(""), 1);
}

#[test]
fn assign_texts_match_the_web() {
    let idle = KeyPlanInfo::default();
    assert_eq!(summary(&idle, 1), "Reading the grid…");
    let empty = KeyPlanInfo {
        active: true,
        ..KeyPlanInfo::default()
    };
    assert_eq!(
        summary(&empty, 1),
        "Select bindable shapes to give them keys."
    );
    assert_eq!(
        summary(&plan(0), 1200),
        "3 shapes picked. Keys go from row 1,200 down."
    );
    assert_eq!(summary(&plan(1), 1), "1 shape gets 12.");
    assert_eq!(summary(&plan(2), 1), "2 shapes get 12 to 13.");
    assert_eq!(
        assigned_text(&plan(2)),
        "Assigned 2 keys. 1 shape got no key."
    );
    assert_eq!(assigned_text(&plan(3)), "Assigned 3 keys.");
    assert_eq!(
        left_note(&plan(1)).as_deref(),
        Some("2 shapes get no key. Only 1 free key is left.")
    );
    let none_left = KeyPlanInfo { keys: 0, ..plan(2) };
    assert_eq!(
        left_note(&none_left).as_deref(),
        Some("1 shape gets no key. No keys are left.")
    );
    let skipped = KeyPlanInfo {
        skipped: 1,
        ..plan(3)
    };
    assert_eq!(
        skipped_note(&skipped).as_deref(),
        Some("1 element is not bindable and keep its name.")
    );
    assert_eq!(view_text(&plan(3)), None);
    let viewed = KeyPlanInfo {
        view_sorted: true,
        view_filter: mappd_model::engine::GridFilter::Missing,
        view_search: "lake".to_owned(),
        ..plan(3)
    };
    assert_eq!(
        view_text(&viewed).as_deref(),
        Some("Names view: sorted, missing only, search “lake”")
    );
}

#[test]
fn assign_opens_over_the_stage_and_previews_view_order() {
    let (s, journal) = assign_shell(plan(2));
    assert!(s.has(&panel_key(0)));
    assert!(s.has(LAYER));
    assert_eq!(previews(&journal), vec![(KeyOrder::View, 1)]);
    let [_, sy, _, sh] = s.inner("stage");
    let [_, y, w, h] = s.target(&panel_key(0));
    assert!((w - assign::WIDTH).abs() < 0.5, "w {w}");
    assert!(
        ((y + h) - (sy + sh - assign::BOTTOM)).abs() < 0.5,
        "y {y} h {h}"
    );
    assert!(!s.has("selection-bar"));
}

#[test]
fn order_and_start_preview_only_on_change() {
    let (mut s, journal) = assign_shell(plan(2));
    s.act(|app, _| assign::choose(app, KeyOrder::View));
    s.act(|app, _| assign::choose(app, KeyOrder::Grid));
    s.act(|app, _| assign::typed(app, "1".to_owned()));
    s.act(|app, _| assign::typed(app, "abc".to_owned()));
    s.act(|app, _| assign::typed(app, "5".to_owned()));
    assert_eq!(
        previews(&journal),
        vec![
            (KeyOrder::View, 1),
            (KeyOrder::Grid, 1),
            (KeyOrder::Grid, 5)
        ]
    );
}

#[test]
fn apply_needs_assigned_keys() {
    let (mut s, journal) = assign_shell(plan(0));
    assert!(s.info(APPLY).expect("apply").disabled);
    s.act(|app, _| assign::apply(app));
    assert!(s.state().assign.open().is_some());
    assert!(
        !journal
            .calls()
            .iter()
            .any(|c| *c == Call::Dispatch(Action::ApplyKeys))
    );
}

#[test]
fn apply_runs_and_closes_with_the_toast() {
    let (mut s, journal) = assign_shell(plan(2));
    s.click(APPLY);
    assert!(
        journal
            .calls()
            .iter()
            .any(|c| *c == Call::Dispatch(Action::ApplyKeys))
    );
    let toast = s.state().toast.clone().expect("toast");
    assert_eq!(toast.text, "Assigned 2 keys. 1 shape got no key.");
    assert_eq!(toast.tone, ToastTone::Ok);
    assert_eq!(toast.undo.as_deref(), Some(assign::LABEL));
    assert!(s.state().assign.open().is_none());
}

#[test]
fn escape_clears_the_preview_and_the_panel_leaves() {
    let (mut s, journal) = assign_shell(plan(2));
    s.rt.key(rune::KeyEvent {
        key: rune::Key::Escape,
        mods: rune::Mods::default(),
    });
    s.poll();
    assert!(
        journal
            .calls()
            .iter()
            .any(|c| *c == Call::Dispatch(Action::ClearKeys))
    );
    assert!(s.state().assign.open().is_none());
    assert!(s.state().assign.shown());
    s.step(0.3);
    assert!(!s.state().assign.shown());
    assert!(!s.has(&panel_key(0)));
}

#[test]
fn reopening_starts_a_new_run() {
    let (mut s, _) = assign_shell(plan(2));
    s.act(|app, _| assign::cancel(app));
    s.act(|app, _| app.panel_event(mappd_elements::PanelEvent::AssignKeys));
    let panel = s.state().assign.open().cloned().expect("open");
    assert_eq!(panel.run, 1);
    assert_eq!(panel.start, "1");
}

#[test]
fn key_preview_names_sit_on_their_shapes() {
    let mut engine = FakeEngine::sample();
    engine.set_key_plan(plan(2));
    engine.set_key_pairs(vec![mappd_model::engine::KeyPair {
        id: ElementId("e4".to_owned()),
        name: "12".to_owned(),
    }]);
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    s.step(0.3);
    let label = assign::key_label_key(0);
    assert!(s.has(&label));
    assert!(s.shows("12"));
    let element = s
        .state()
        .engine
        .element(&ElementId("e4".to_owned()))
        .expect("e4");
    let centre = mappd_stage::mapping::shape_rect(&element)
        .expect("rect")
        .center();
    let at = View::of(s.state().engine.camera()).to_screen(centre);
    let [cx, cy, _, _] = s.rect("canvas-slot");
    let [x, y, w, h] = s.rect(&label);
    assert!(((x + w / 2.0) - (cx + at.x as f32)).abs() < 0.5, "x {x}");
    assert!(((y + h / 2.0) - (cy + at.y as f32)).abs() < 0.5, "y {y}");
    s.act(|app, _| {
        let mut engine = FakeEngine::sample();
        engine.set_key_pairs(vec![mappd_model::engine::KeyPair {
            id: ElementId("e4".to_owned()),
            name: "12".to_owned(),
        }]);
        app.engine = Box::new(engine);
    });
    assert!(!s.has(&label));
}

struct Stored {
    _dir: tempfile::TempDir,
    s: Shell,
}

fn stored() -> Stored {
    let dir = tempfile::tempdir().expect("temp dir");
    let store = Store::open(dir.path()).expect("store opens");
    let session = Session::from_store(store, STARRY_NIGHT_DEMO);
    let engine = FakeEngine::new(Document::new_untitled(), None);
    let app = App::with_session(Box::new(engine), Prefs::memory(), session);
    let mut s = Shell::new(app, false);
    settle_store(&mut s);
    Stored { _dir: dir, s }
}

fn settle_store(s: &mut Shell) {
    for _ in 0..4000 {
        s.step(STEP);
        let app = s.state();
        if app.phase == Phase::Ready && !app.store_busy() && !app.installing() {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    panic!("the store never settled");
}

fn listed(s: &mut Shell, count: usize) -> Vec<ProjectId> {
    for _ in 0..4000 {
        s.step(STEP);
        let list = s.state().projects().expect("lists");
        if list.len() == count {
            return list.into_iter().map(|summary| summary.project).collect();
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    panic!("the list never had {count} projects");
}

fn open_id(s: &Shell) -> Option<ProjectId> {
    s.state().current().map(|target| target.project)
}

#[test]
fn boot_opens_a_stored_project() {
    let mut stored = stored();
    let s = &mut stored.s;
    assert!(s.state().has_session());
    let id = open_id(s).expect("a project is open");
    assert_eq!(s.state().project.id, Some(id.to_string()));
    assert_eq!(listed(s, 1), vec![id]);
}

#[test]
fn project_menu_items_wake_with_a_store() {
    let mut stored = stored();
    let s = &mut stored.s;
    s.click("project-trigger");
    s.step(0.3);
    for key in ["pm-new", "pm-all", "pm-demo", "pm-starry", "pm-delete"] {
        assert_eq!(s.info(key).map(|e| e.disabled), Some(false), "{key}");
    }
    s.click("pm-all");
    s.step(0.3);
    assert_eq!(s.state().menu, None);
    assert!(s.has(DIALOG));
}

#[test]
fn new_and_open_switch_the_stored_project() {
    let mut stored = stored();
    let s = &mut stored.s;
    let first = open_id(s).expect("first project");
    s.rt.update(|app: &mut App, tx: &mut Tx| app.request(Request::NewProject, tx));
    assert_eq!(s.state().phase, Phase::Opening);
    settle_store(s);
    let second = open_id(s).expect("second project");
    assert_ne!(first, second);
    assert_eq!(listed(s, 2).len(), 2);
    let back = first.clone();
    s.rt.update(|app: &mut App, tx: &mut Tx| {
        let now = app.now;
        app.dialog_event(now, DialogEvent::RequestedOpen(back), tx);
    });
    s.poll();
    settle_store(s);
    assert_eq!(open_id(s), Some(first));
}

#[test]
fn deleting_the_open_project_reopens_another() {
    let mut stored = stored();
    let s = &mut stored.s;
    s.rt.update(|app: &mut App, tx: &mut Tx| app.request(Request::NewProject, tx));
    settle_store(s);
    listed(s, 2);
    let doomed = open_id(s).expect("open project");
    let name = s.state().engine.doc().name;
    s.rt.update(|app: &mut App, tx: &mut Tx| {
        app.request(Request::DeleteProject, tx);
        projects::confirm_delete(app);
    });
    s.poll();
    settle_store(s);
    let left = listed(s, 1);
    assert!(!left.contains(&doomed));
    assert_eq!(open_id(s), left.first().cloned());
    assert_eq!(
        s.state().toast.as_ref().map(|toast| toast.text.clone()),
        Some(deleted_text(&name))
    );
}

#[test]
fn renaming_the_open_project_renames_the_doc() {
    let mut stored = stored();
    let s = &mut stored.s;
    let id = open_id(s).expect("open project");
    s.act(|app, _| assert!(app.rename(&id, "Lake")));
    assert_eq!(s.state().engine.doc().name, "Lake");
}

fn rename_doc(s: &mut Shell, name: &str) {
    let name = name.to_owned();
    s.act(move |app, _| {
        let _ = app.engine.dispatch(Action::RenameProject(name));
    });
}

fn settle_save(s: &mut Shell) {
    for _ in 0..4000 {
        s.step(STEP);
        if s.state().save == SaveState::Saved {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
    panic!("the save never finished");
}

#[test]
fn the_save_state_follows_the_store() {
    let mut stored = stored();
    let s = &mut stored.s;
    settle_save(s);
    rename_doc(s, "Lake");
    s.step(STEP);
    assert!(
        matches!(s.state().save, SaveState::Unsaved | SaveState::Saving),
        "{:?}",
        s.state().save
    );
    settle_save(s);
}

#[test]
fn quit_writes_the_last_edit() {
    let Stored { _dir: dir, mut s } = stored();
    let id = open_id(&s).expect("open project");
    rename_doc(&mut s, "Lake");
    s.step(STEP);
    s.act(|app, _| app.quit());
    s.act(|app, _| app.quit());
    drop(s);
    let store = Store::open(dir.path()).expect("store opens");
    let list = store.list().expect("lists");
    let name = list.iter().find(|summary| summary.project == id);
    assert_eq!(name.map(|summary| summary.name.as_str()), Some("Lake"));
}

#[test]
fn deleted_text_and_problems_match_the_web() {
    assert_eq!(deleted_text("Lake"), "Deleted \u{201c}Lake\u{201d}.");
    let in_use = StorageError::new(Problem::InUse, "locked");
    assert_eq!(problem_of(&in_use), StorageProblem::NotOwner);
    let corrupt = StorageError::new(Problem::Corrupt, "bad");
    assert_eq!(problem_of(&corrupt), StorageProblem::Corrupt);
}

#[test]
fn installing_into_a_loading_engine_makes_it_ready() {
    let s = Shell::new(app_with(|e| e.set_mode(EngineMode::Loading)), false);
    assert_eq!(s.state().phase, Phase::Ready);
    assert_eq!(s.state().engine.mode(), EngineMode::Ready);
}

#[test]
fn the_real_engine_sample_disables_unbuilt_actions() {
    let engine = mappd_app::engine::sample();
    assert_eq!(engine.mode(), EngineMode::Ready);
    assert!(engine.element(&ElementId("e4".to_owned())).is_some());
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    select_rect(&mut s);
    s.act(|app, _| app.open_stage_menu([100.0, 60.0]));
    s.step(0.3);
    for key in ["copy", "paste"] {
        assert_eq!(s.info(key).map(|e| e.disabled), Some(true), "{key}");
    }
}

fn download_to(s: &mut Shell, path: &std::path::Path) {
    s.rt.update(|app: &mut App, tx: &mut Tx| app.request(Request::DownloadProject, tx));
    let name =
        s.rt.file_dialog()
            .and_then(|(_, options)| options.file_name.clone())
            .expect("a save dialog");
    assert!(name.ends_with(".mappd"), "{name}");
    s.rt.resolve_file_dialog(Some(path.to_path_buf()))
        .expect("the dialog resolves");
    s.poll();
}

fn open_from(s: &mut Shell, path: &std::path::Path) {
    s.rt.update(|app: &mut App, tx: &mut Tx| app.request(Request::OpenFile, tx));
    assert!(s.rt.file_dialog().is_some());
    s.rt.resolve_file_dialog(Some(path.to_path_buf()))
        .expect("the dialog resolves");
    s.poll();
}

#[test]
fn download_project_writes_a_mappd_file() {
    let mut stored = stored();
    let s = &mut stored.s;
    let out = tempfile::tempdir().expect("temp dir");
    let path = out.path().join("map.mappd");
    download_to(s, &path);
    assert!(path.exists());
    let toast = s.state().toast.clone().expect("a toast");
    assert_eq!(toast.tone, ToastTone::Info);
    assert!(toast.text.starts_with("Saved"), "{}", toast.text);
}

#[test]
fn open_file_adopts_a_saved_project() {
    let mut stored = stored();
    let s = &mut stored.s;
    let out = tempfile::tempdir().expect("temp dir");
    let path = out.path().join("map.mappd");
    download_to(s, &path);
    let first = open_id(s).expect("first project");
    open_from(s, &path);
    settle_store(s);
    assert!(s.state().importing.is_none());
    assert_ne!(open_id(s), Some(first));
    assert_eq!(listed(s, 2).len(), 2);
}

#[test]
fn open_file_reports_a_broken_file() {
    let mut stored = stored();
    let s = &mut stored.s;
    let out = tempfile::tempdir().expect("temp dir");
    let path = out.path().join("junk.mappd");
    std::fs::write(&path, b"not a zip").expect("writes");
    open_from(s, &path);
    assert!(s.state().importing.is_none());
    let toast = s.state().toast.clone().expect("a toast");
    assert_eq!(toast.tone, ToastTone::Bad);
    assert_eq!(listed(s, 1).len(), 1);
}

#[test]
fn file_items_need_a_store() {
    let mut s = Shell::ready(false);
    s.click("project-trigger");
    s.step(0.3);
    assert_eq!(s.info("pm-open").map(|e| e.disabled), Some(true));
    assert_eq!(s.info("pm-download").map(|e| e.disabled), Some(false));
}

#[test]
fn opening_fits_the_canvas_after_the_first_layout() {
    let mut s = Shell::ready(false);
    s.step(0.1);
    assert!(s.state().view_settled());
    let app = s.state();
    let viewport = app.stage.viewport();
    let fitted = fit_rect(
        app.stage.world_box(app.engine.as_ref()),
        viewport.width,
        viewport.height,
        FIT_PAD,
        FIT_MAX_ZOOM,
    );
    let camera = app.engine.camera();
    assert!(
        (camera.zoom - fitted.zoom).abs() < 1e-9,
        "zoom {} fit {}",
        camera.zoom,
        fitted.zoom
    );
    assert!(camera.zoom < 2.0, "zoom {}", camera.zoom);
}

fn stage_drag(s: &mut Shell, from: (f32, f32), to: (f32, f32)) {
    s.rt.pointer_move(from.0, from.1);
    s.rt.pointer_down(from.0, from.1);
    s.rt.pointer_move((from.0 + to.0) / 2.0, (from.1 + to.1) / 2.0);
    s.rt.pointer_move(to.0, to.1);
    s.rt.pointer_up(to.0, to.1);
    s.rt.frame(0.0);
    s.poll();
}

#[test]
fn rail_picks_set_the_tool() {
    let mut s = Shell::ready(false);
    s.step(0.3);
    assert!(s.has(RAIL_KEY));
    assert!(s.state().shown().select_tool);
    s.click(&tool_key(Tool::Rect));
    assert_eq!(s.state().tool(), Tool::Rect);
    assert!(!s.state().shown().select_tool);
    assert_eq!(s.state().tool_cursor(), Some(Cursor::Crosshair));
    s.click(&tool_key(Tool::Select));
    assert_eq!(s.state().tool(), Tool::Select);
    assert_eq!(s.state().tool_cursor(), None);
}

#[test]
fn rail_hides_on_the_names_screen() {
    let mut s = Shell::ready(false);
    s.act(|app, _| app.set_screen(Screen::Names));
    s.step(0.3);
    assert!(!s.has(RAIL_KEY));
}

#[test]
fn read_only_keeps_select_and_hand() {
    let mut s = Shell::ready(false);
    s.act(|app, _| {
        app.pick_tool(Tool::Rect);
        app.engine = Box::new({
            let mut e = FakeEngine::sample();
            e.set_mode(EngineMode::ReadOnly);
            e
        })
    });
    s.step(0.3);
    assert_eq!(s.state().tool(), Tool::Select);
    assert_eq!(s.state().tool_cursor(), None);
    assert!(s.info(&tool_key(Tool::Rect)).is_some_and(|e| e.disabled));
    assert!(s.info(&tool_key(Tool::Hand)).is_some_and(|e| !e.disabled));
    s.click(&tool_key(Tool::Hand));
    assert_eq!(s.state().tool(), Tool::Hand);
}

#[test]
fn rect_tool_drag_adds_a_shape() {
    let engine = FakeEngine::sample();
    let journal = engine.journal();
    let mut app = App::new(Box::new(engine), Prefs::memory());
    app.settle();
    let mut s = Shell::new(app, false);
    s.step(0.3);
    select_rect(&mut s);
    let (x, y) = screen_of_rect(&s);
    s.act(|app, _| app.pick_tool(Tool::Rect));
    stage_drag(&mut s, (x, y), (x + 60.0, y + 40.0));
    assert!(journal.calls().iter().any(|c| matches!(
        c,
        Call::Dispatch(Action::Add { label, .. }) if label == "Add"
    )));
}

#[test]
fn text_tool_click_opens_the_text_box() {
    let mut s = Shell::ready(false);
    s.step(0.3);
    select_rect(&mut s);
    let (x, y) = screen_of_rect(&s);
    s.act(|app, _| app.pick_tool(Tool::Text));
    stage_drag(&mut s, (x, y), (x, y));
    assert!(s.state().tools.writing().is_some());
    assert!(s.has(TEXT_KEY));
}
