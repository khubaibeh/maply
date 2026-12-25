use mappd_app::shell::{self, App, ThemeChoice};
use mappd_fake_engine::FakeEngine;
use mappd_theme::Scheme;
use rune::prefs::Prefs;
use rune::{Env, Runtime};

const SIZE: (f32, f32) = (1440.0, 900.0);

fn runtime(app: App, system_dark: bool) -> Runtime<App> {
    let mut rt = Runtime::new(app, shell::view, SIZE, Env::new(system_dark, 1.0));
    rt.frame(0.0);
    rt
}

fn app() -> App {
    App::new(Box::new(FakeEngine::sample()), Prefs::memory())
}

fn rect(rt: &Runtime<App>, key: &str) -> [f32; 4] {
    rt.presented(key)
        .unwrap_or_else(|| panic!("{key} is presented"))
        .0
}

#[test]
fn shell_regions_match_the_web_grid() {
    let rt = runtime(app(), false);
    assert_eq!(rect(&rt, "top-strip"), [0.0, 0.0, 1440.0, 44.0]);
    assert_eq!(rect(&rt, "bottom-strip"), [0.0, 866.0, 1440.0, 34.0]);
    assert_eq!(rect(&rt, "element-list"), [6.0, 44.0, 250.0, 822.0]);
    assert_eq!(
        rect(&rt, "stage"),
        [262.0, 44.0, 1440.0 - 256.0 - 274.0 - 12.0, 822.0]
    );
    assert_eq!(rect(&rt, "inspector"), [1440.0 - 274.0, 44.0, 268.0, 822.0]);
}

#[test]
fn closed_panel_gives_the_stage_the_room() {
    let mut app = app();
    app.set_panel(false);
    let rt = runtime(app, false);
    assert!(rt.presented("inspector").is_none());
    assert_eq!(
        rect(&rt, "stage"),
        [262.0, 44.0, 1440.0 - 256.0 - 6.0 - 12.0, 822.0]
    );
}

#[test]
fn theme_follows_the_system_until_chosen() {
    assert_eq!(ThemeChoice::System.scheme(true), Scheme::Dark);
    assert_eq!(ThemeChoice::System.scheme(false), Scheme::Light);
    assert_eq!(ThemeChoice::Light.scheme(true), Scheme::Light);
    assert_eq!(ThemeChoice::Dark.scheme(false), Scheme::Dark);
    for dark in [false, true] {
        let rt = runtime(app(), dark);
        assert!(rt.presented("stage").is_some());
    }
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
    let mut app = App::new(Box::new(FakeEngine::sample()), prefs);
    assert_eq!(app.theme, ThemeChoice::Dark);
    assert!(!app.panel_open);
    app.set_theme(ThemeChoice::System);
    app.set_panel(true);
    assert_eq!(app.theme, ThemeChoice::System);
    assert!(app.panel_open);
}

#[test]
fn scenes_cover_both_schemes() {
    let names: Vec<&str> = shell::SCENES.iter().map(|(name, _)| *name).collect();
    assert!(names.contains(&"light") && names.contains(&"dark"));
    for (_, apply) in shell::SCENES {
        let mut app = app();
        apply(&mut app);
        let rt = runtime(app, false);
        assert!(rt.presented("shell").is_some());
    }
}
