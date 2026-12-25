use mappd_model::doc::ElementId;
use mappd_model::engine::{Action, Engine, SelectIntent, Versions};
use mappd_theme::{Scheme, Theme, border, shell, typography, window};
use rune::prefs::Prefs;
use rune::{AppSpec, ColorScheme, Cx, El, GridTrack, Tx, el, row};

use crate::inspector::commit::ColorTarget;
use crate::{bottom_strip, element_list, inspector, stage, top_strip};

pub const APP_ID: &str = "mappd";
pub const OVERLAYS: &str = "overlays";
const THEME_KEY: &str = "mappd:theme";
const PANEL_KEY: &str = "mappd:panel";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum ThemeChoice {
    #[default]
    System,
    Light,
    Dark,
}

impl ThemeChoice {
    pub fn scheme(self, system_dark: bool) -> Scheme {
        match self {
            ThemeChoice::Light => Scheme::Light,
            ThemeChoice::Dark => Scheme::Dark,
            ThemeChoice::System if system_dark => Scheme::Dark,
            ThemeChoice::System => Scheme::Light,
        }
    }

    fn from_pref(value: Option<String>) -> ThemeChoice {
        match value.as_deref() {
            Some("light") => ThemeChoice::Light,
            Some("dark") => ThemeChoice::Dark,
            _ => ThemeChoice::System,
        }
    }

    fn pref(self) -> Option<&'static str> {
        match self {
            ThemeChoice::System => None,
            ThemeChoice::Light => Some("light"),
            ThemeChoice::Dark => Some("dark"),
        }
    }

    fn color_scheme(self) -> ColorScheme {
        match self {
            ThemeChoice::System => ColorScheme::System,
            ThemeChoice::Light => ColorScheme::Light,
            ThemeChoice::Dark => ColorScheme::Dark,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Screen {
    #[default]
    Canvas,
    Names,
}

pub struct App {
    pub engine: Box<dyn Engine>,
    pub theme: ThemeChoice,
    pub panel_open: bool,
    pub screen: Screen,
    pub versions: Versions,
    pub inspector: inspector::Inspector,
    prefs: Prefs,
    applied: Option<ThemeChoice>,
}

impl App {
    pub fn new(engine: Box<dyn Engine>, prefs: Prefs) -> App {
        App {
            engine,
            theme: ThemeChoice::from_pref(prefs.get(THEME_KEY)),
            panel_open: prefs.get::<String>(PANEL_KEY).as_deref() != Some("closed"),
            screen: Screen::Canvas,
            versions: Versions::default(),
            inspector: inspector::Inspector::default(),
            prefs,
            applied: None,
        }
    }

    pub fn set_theme(&mut self, theme: ThemeChoice) {
        self.theme = theme;
        let saved = match theme.pref() {
            Some(value) => self.prefs.set(THEME_KEY, value),
            None => self.prefs.remove(THEME_KEY),
        };
        if let Err(error) = saved {
            eprintln!("mappd: theme preference not saved: {error}");
        }
    }

    pub fn set_panel(&mut self, open: bool) {
        self.panel_open = open;
        let saved = if open {
            self.prefs.remove(PANEL_KEY)
        } else {
            self.prefs.set(PANEL_KEY, "closed")
        };
        if let Err(error) = saved {
            eprintln!("mappd: panel preference not saved: {error}");
        }
    }

    pub fn theme_for(&self, cx: &Cx<App>) -> &'static Theme {
        Theme::get(self.theme.scheme(cx.system_dark()))
    }
}

pub fn poll(app: &mut App, _seconds: f64, tx: &mut Tx) -> bool {
    if app.applied != Some(app.theme) {
        tx.set_color_scheme(app.theme.color_scheme());
        app.applied = Some(app.theme);
    }
    let changes = app.engine.take_changes();
    app.versions = app.engine.versions();
    inspector::sync(app);
    !changes.is_empty()
}

pub fn view(app: &App, cx: &mut Cx<App>) -> El {
    let theme = app.theme_for(cx);
    let colors = &theme.colors;
    cx.foreground(colors.text);
    cx.focus_ring(border::FOCUS_OUTLINE, border::FOCUS_OFFSET, colors.ff_line);
    let right = if app.panel_open {
        shell::RIGHT + shell::GUTTER
    } else {
        shell::GUTTER
    };
    let mut grid = el()
        .key("shell")
        .overlay_target(OVERLAYS)
        .w_full()
        .h_full()
        .fill(colors.chrome)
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
        .child(top_strip::view(app, theme, cx).grid_place(0, 3, 0, 1))
        .child(element_list::view(app, theme, cx).grid_place(0, 1, 1, 1))
        .child(stage::view(app, theme, cx).grid_place(1, 1, 1, 1))
        .child(bottom_strip::view(app, theme, cx).grid_place(0, 3, 2, 1));
    if app.panel_open {
        grid = grid.child(
            row()
                .justify_end()
                .h_full()
                .paint_order(mappd_theme::z::Z1)
                .child(inspector::view(app, theme, cx))
                .grid_place(1, 2, 1, 1),
        );
    }
    grid
}

pub type Scene = (&'static str, fn(&mut App));

pub const SCENES: &[Scene] = &[
    ("light", |app| app.theme = ThemeChoice::Light),
    ("dark", |app| app.theme = ThemeChoice::Dark),
    ("light-panel-closed", |app| {
        app.theme = ThemeChoice::Light;
        app.panel_open = false;
    }),
    ("dark-panel-closed", |app| {
        app.theme = ThemeChoice::Dark;
        app.panel_open = false;
    }),
    ("light-rect", |app| {
        scene_select(app, ThemeChoice::Light, &["e4"])
    }),
    ("dark-rect", |app| {
        scene_select(app, ThemeChoice::Dark, &["e4"])
    }),
    ("light-text", |app| {
        scene_select(app, ThemeChoice::Light, &["e5"])
    }),
    ("dark-mixed", |app| {
        scene_select(app, ThemeChoice::Dark, &["e0", "e4", "e6"])
    }),
    ("light-picker", |app| {
        scene_select(app, ThemeChoice::Light, &["e4"]);
        inspector::toggle_picker(app, ColorTarget::Fill);
    }),
    ("dark-picker", |app| {
        scene_select(app, ThemeChoice::Dark, &["e4"]);
        inspector::toggle_picker(app, ColorTarget::Fill);
    }),
];

fn scene_select(app: &mut App, theme: ThemeChoice, ids: &[&str]) {
    app.theme = theme;
    let ids = ids.iter().map(|id| ElementId((*id).to_owned())).collect();
    if let Err(error) = app.engine.dispatch(Action::Select(SelectIntent::Set(ids))) {
        eprintln!("mappd: scene selection refused: {error}");
    }
    inspector::sync(app);
}

pub const FONTS: &[&[u8]] = &[typography::FONT_FILE];

pub fn spec() -> AppSpec<App> {
    AppSpec {
        min_size: Some(window::MIN_SIZE),
        scenes: SCENES,
        fonts: FONTS,
        families: (typography::FAMILY, "ui-monospace"),
        poll: Some(poll),
        ..AppSpec::without_init(window::TITLE, window::SIZE, view)
    }
}
