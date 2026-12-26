use mappd_elements::{Host, Panel, PanelEvent};
use mappd_model::doc::Document;
use std::cell::{RefCell, RefMut};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use kurbo::Point;
use mappd_model::engine::{
    Action, Changes, EditResult, Engine, EngineMode, LockState, PointsInfo, ProjectInfo, RowFilter,
    SaveState, SelectIntent, Slice, Versions,
};
use mappd_projects_dialog::dialog::{
    self as projects, Clock, DialogEvent, Host as ProjectsHost, ProjectsDialog, Target, Tone,
};
use mappd_raster::{Fonts, Typesetter};
use mappd_stage::camera::Direction;
use mappd_stage::look::Look;
use mappd_stage::port::Port;
use mappd_stage::stage::{Polled, Stage};
use mappd_stage::view::StageHost;
use mappd_stage_menu::entries::{Pick, rotate_by};
use mappd_stage_menu::view::{Bar, Open, Shown};
use mappd_store::catalog::ProjectSummary;
use mappd_store::error::{Problem, StorageError};
use mappd_store::ids::ProjectId;
use mappd_store::project::Gesture;
use mappd_theme::{Scheme, Theme, motion};
use mappd_tools::tool::Tool;
use mappd_tools::tools::{Out, Tools};
use mappd_transfer::project::ParsedProject;
use mappd_ui::ui::Ui;
use mappd_workspace::install::{INSTALL_SLICE, Install, Step};
use mappd_workspace::session::{OpenEvent, SaveEvent, Session};
use mappd_workspace::workspace::Fresh;
use rune::prefs::Prefs;
use rune::{ColorScheme, Cursor, Drag, TextEdit, Tx};

use crate::assign::{self, Assign};
use crate::files;
use crate::inspector::Inspector;
use crate::text::{self, StorageProblem};

pub const APP_ID: &str = "mappd";
pub const THEME_KEY: &str = "mappd:theme";
pub const PANEL_KEY: &str = "mappd:panel";
pub const TOAST_SECS: f64 = 4.0;
pub const BOOT_HOLD_SECS: f64 = 0.5;
pub const NAME_LIMIT: usize = 120;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum ThemeChoice {
    #[default]
    System,
    Light,
    Dark,
}

impl ThemeChoice {
    pub const ALL: [ThemeChoice; 3] = [ThemeChoice::System, ThemeChoice::Light, ThemeChoice::Dark];

    pub fn scheme(self, system_dark: bool) -> Scheme {
        match self {
            ThemeChoice::Light => Scheme::Light,
            ThemeChoice::Dark => Scheme::Dark,
            ThemeChoice::System if system_dark => Scheme::Dark,
            ThemeChoice::System => Scheme::Light,
        }
    }

    pub fn load(prefs: &Prefs) -> ThemeChoice {
        match prefs.get::<String>(THEME_KEY).as_deref() {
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

    pub fn color_scheme(self) -> ColorScheme {
        match self {
            ThemeChoice::System => ColorScheme::System,
            ThemeChoice::Light => ColorScheme::Light,
            ThemeChoice::Dark => ColorScheme::Dark,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ThemeChoice::System => "System",
            ThemeChoice::Light => "Light",
            ThemeChoice::Dark => "Dark",
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Screen {
    #[default]
    Canvas,
    Names,
}

impl Screen {
    pub fn other(self) -> Screen {
        match self {
            Screen::Canvas => Screen::Names,
            Screen::Names => Screen::Canvas,
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Hash)]
pub enum Phase {
    #[default]
    Opening,
    Ready,
    Failed(String),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ToastTone {
    Ok,
    Info,
    Bad,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Toast {
    pub id: u64,
    pub text: String,
    pub tone: ToastTone,
    pub undo: Option<String>,
    pub due: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ViewKind {
    Fit,
    In,
    Out,
    Actual,
    Open,
    Selection,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct ViewRequest {
    pub kind: ViewKind,
    pub id: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PasteRequest {
    pub at: [f32; 2],
    pub id: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Import {
    pub token: u64,
    pub name: String,
}

impl Import {
    pub fn label(&self) -> String {
        let svg = self.name.to_ascii_lowercase().ends_with(".svg");
        let verb = if svg { "Importing" } else { "Opening" };
        format!("{verb} {}…", self.name)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum TopMenu {
    Project,
    Scheme,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Request {
    NewProject,
    NewDemo,
    NewStarryNight,
    AllProjects,
    DeleteProject,
    OpenFile,
    ImportSvg,
    DownloadProject,
    ExportSvg,
    Help,
    TakeOver,
    CancelTakeover,
    SaveCopy,
    Reload,
    AssignKeys,
    ExportNames(RowFilter),
}

impl Request {
    pub fn ready(&self) -> bool {
        match self {
            Request::ImportSvg
            | Request::ExportSvg
            | Request::Help
            | Request::TakeOver
            | Request::CancelTakeover
            | Request::SaveCopy
            | Request::Reload
            | Request::ExportNames(_) => false,
            Request::OpenFile
            | Request::DownloadProject
            | Request::NewProject
            | Request::NewDemo
            | Request::NewStarryNight
            | Request::AllProjects
            | Request::DeleteProject
            | Request::AssignKeys => true,
        }
    }
}

pub struct App {
    pub engine: Box<dyn Engine>,
    pub theme: ThemeChoice,
    pub panel_open: bool,
    pub panel_column: bool,
    pub screen: Screen,
    pub versions: Versions,
    pub phase: Phase,
    pub booting: bool,
    pub importing: Option<Import>,
    pub toast: Option<Toast>,
    pub seq: u64,
    pub view: Option<ViewRequest>,
    pub menu: Option<TopMenu>,
    pub stage_menu: Option<Open>,
    pub paste: Option<PasteRequest>,
    pub pen: Option<u64>,
    pub rename: Option<TextEdit>,
    pub project: ProjectInfo,
    pub save: SaveState,
    pub title: String,
    pub elements: Panel,
    pub ui: Ui,
    pub inspector: Inspector,
    pub stage: Stage,
    pub tools: Tools,
    pub assign: Assign,
    pub focus: Option<String>,
    pub now: f64,
    pub dialog: ProjectsDialog,
    pub scheme: Scheme,
    view_done: u64,
    session: Option<Session>,
    open_notice: Option<String>,
    adopting: Option<u64>,
    save_failed: bool,
    save_blocked: bool,
    spare_text: TextEdit,
    measure: RefCell<Option<Typesetter>>,
    boot_due: Option<f64>,
    panel_due: Option<f64>,
    install: Option<Install>,
    prefs: Prefs,
}

impl App {
    pub fn new(engine: Box<dyn Engine>, prefs: Prefs) -> App {
        let panel_open = prefs.get::<String>(PANEL_KEY).as_deref() != Some("closed");
        App {
            engine,
            theme: ThemeChoice::load(&prefs),
            panel_open,
            panel_column: panel_open,
            screen: Screen::Canvas,
            versions: Versions::default(),
            phase: Phase::Opening,
            booting: true,
            importing: None,
            toast: None,
            seq: 0,
            view: None,
            menu: None,
            stage_menu: None,
            paste: None,
            pen: None,
            rename: None,
            project: ProjectInfo::default(),
            save: SaveState::None,
            title: String::new(),
            elements: Panel::new(),
            ui: Ui::new(),
            inspector: Inspector::default(),
            stage: Stage::new(Port::renderer(), None, Look::DEFAULT),
            tools: Tools::default(),
            assign: Assign::default(),
            focus: None,
            now: 0.0,
            dialog: ProjectsDialog::new(),
            scheme: Scheme::Light,
            view_done: 0,
            session: None,
            open_notice: None,
            adopting: None,
            save_failed: false,
            save_blocked: false,
            spare_text: TextEdit::new(""),
            measure: RefCell::new(None),
            boot_due: None,
            panel_due: None,
            install: Some(untitled()),
            prefs,
        }
    }

    pub fn with_session(engine: Box<dyn Engine>, prefs: Prefs, mut session: Session) -> App {
        let mut app = App::new(engine, prefs);
        app.install = None;
        session.boot(app.engine.as_ref(), Instant::now());
        app.session = Some(session);
        app
    }

    pub fn has_session(&self) -> bool {
        self.session.is_some()
    }

    pub fn session(&self) -> Option<&Session> {
        self.session.as_ref()
    }

    pub fn can_open_file(&self) -> bool {
        self.phase != Phase::Opening
            && self.importing.is_none()
            && self
                .session
                .as_ref()
                .is_some_and(|session| !session.is_busy())
    }

    pub fn adopt(&mut self, token: u64, parsed: ParsedProject) {
        let Some(session) = self.session.as_mut() else {
            self.importing = None;
            return;
        };
        session.adopt(self.engine.as_ref(), Instant::now(), parsed);
        self.adopting = Some(token);
    }

    pub fn failed_import(&mut self, token: u64, now: f64, text: impl Into<String>) {
        if self
            .importing
            .as_ref()
            .is_some_and(|import| import.token == token)
        {
            self.importing = None;
            self.notice(now, text, ToastTone::Bad, None);
        }
    }

    pub fn store_busy(&self) -> bool {
        self.session
            .as_ref()
            .is_some_and(|session| session.is_busy() || session.is_saving())
    }

    pub fn store_dirty(&self) -> bool {
        self.session.as_ref().is_some_and(Session::is_dirty) || self.dialog.open().is_some()
    }

    pub fn shown_scheme(&self) -> Scheme {
        match self.theme {
            ThemeChoice::System => self.scheme,
            choice => choice.scheme(false),
        }
    }

    fn begin_open(&mut self) {
        self.set_tool(Tool::Select);
        self.phase = Phase::Opening;
        self.menu = None;
        self.stage_menu = None;
        self.rename = None;
        self.next_id();
    }

    pub fn new_project(&mut self, fresh: Fresh) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        if session.is_busy() {
            return;
        }
        session.new_project(self.engine.as_ref(), Instant::now(), fresh);
        self.begin_open();
    }

    pub fn open_project(&mut self, project: ProjectId) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        if session.is_busy() {
            return;
        }
        session.open(self.engine.as_ref(), Instant::now(), project);
        self.begin_open();
    }

    fn reopen_after_delete(&mut self, now: f64, name: String) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        session.reopen_after_delete(self.engine.as_ref(), Instant::now());
        self.project.id = None;
        self.begin_open();
        self.notice(now, deleted_text(&name), ToastTone::Ok, None);
    }

    pub fn request(&mut self, request: Request, tx: &mut Tx) {
        self.close_menu();
        match request {
            Request::OpenFile => files::pick_open(self, tx),
            Request::DownloadProject => files::download(self, tx),
            Request::NewProject => self.new_project(Fresh::Blank),
            Request::NewDemo => self.new_project(Fresh::Demo),
            Request::NewStarryNight => self.new_project(Fresh::StarryNight),
            Request::AllProjects => projects::open_all(self, tx),
            Request::DeleteProject => projects::open_delete(self, tx),
            Request::AssignKeys => assign::open(self),
            _ => {}
        }
    }

    pub fn dialog_event(&mut self, now: f64, event: DialogEvent, tx: &mut Tx) {
        match event {
            DialogEvent::RequestedClose => {}
            DialogEvent::RequestedOpenFile => files::pick_open(self, tx),
            DialogEvent::RequestedOpen(project) => self.open_project(project),
            DialogEvent::RequestedNew => self.new_project(Fresh::Blank),
            DialogEvent::DeletedOpenProject(name) => self.reopen_after_delete(now, name),
            DialogEvent::Noticed { text, tone } => {
                let tone = match tone {
                    Tone::Ok => ToastTone::Ok,
                    Tone::Bad => ToastTone::Bad,
                };
                self.notice(now, text, tone, None);
            }
        }
    }

    fn poll_session(&mut self, now: f64) -> bool {
        let at = Instant::now();
        let event = match self.session.as_mut() {
            Some(session) if self.install.is_none() => session.poll(self.engine.as_ref(), at),
            _ => None,
        };
        let changed = event.is_some();
        if event.is_some()
            && let Some(token) = self.adopting.take()
            && self
                .importing
                .as_ref()
                .is_some_and(|import| import.token == token)
        {
            self.importing = None;
        }
        match event {
            Some(OpenEvent::Opened(opened)) => {
                self.save_failed = false;
                self.save_blocked = false;
                self.project.id = Some(opened.project.to_string());
                self.open_notice = opened.notice;
                self.install = Some(Install::new(opened.document, opened.view));
            }
            Some(OpenEvent::Kept(error)) => {
                self.phase = Phase::Ready;
                self.notice(now, problem_of(&error).text(), ToastTone::Bad, None);
                if self.booting {
                    self.boot_due = Some(now + BOOT_HOLD_SECS);
                }
            }
            Some(OpenEvent::Failed(error)) => self.storage_failed(now, problem_of(&error)),
            None => {}
        }
        if self.phase == Phase::Ready
            && self.install.is_none()
            && let Some(session) = self.session.as_mut()
        {
            let gesture = if self.engine.gesture().kind.is_some() {
                Gesture::Active
            } else {
                Gesture::Idle
            };
            let saved = session.tick(self.engine.as_ref(), at, gesture);
            match saved {
                Some(SaveEvent::Saved(_)) => self.save_failed = false,
                Some(SaveEvent::Failed(_)) => self.save_failed = true,
                Some(SaveEvent::NotOwner) => self.save_blocked = true,
                None => {}
            }
        }
        if let Some(state) = self.store_save_state() {
            self.save = state;
        }
        changed
    }

    fn store_save_state(&self) -> Option<SaveState> {
        let session = self.session.as_ref()?;
        let dirty = session.is_dirty();
        Some(if session.open_id().is_none() {
            SaveState::None
        } else if self.save_blocked {
            SaveState::ReadOnly
        } else if session.is_saving() {
            SaveState::Saving
        } else if self.save_failed && dirty {
            SaveState::Failed
        } else if dirty {
            SaveState::Unsaved
        } else {
            SaveState::Saved
        })
    }

    pub fn quit(&mut self) {
        let Some(session) = self.session.as_mut() else {
            return;
        };
        if let Err(error) = session.close(self.engine.as_ref(), Instant::now()) {
            eprintln!("mappd: project not saved on quit: {error}");
        }
    }

    fn next_id(&mut self) -> u64 {
        self.seq += 1;
        self.seq
    }

    pub fn read_only(&self) -> bool {
        self.engine.mode() != EngineMode::Ready
    }

    pub fn lock(&self) -> LockState {
        match self.phase {
            Phase::Ready => self.project.lock,
            Phase::Opening | Phase::Failed(_) => LockState::None,
        }
    }

    pub fn reader(&self) -> bool {
        !matches!(self.lock(), LockState::Owner | LockState::None)
    }

    pub fn doc_name(&self) -> Option<String> {
        match self.phase {
            Phase::Opening => None,
            Phase::Ready | Phase::Failed(_) => Some(self.engine.doc().name),
        }
    }

    pub fn window_title(&self) -> String {
        text::title(self.doc_name().as_deref())
    }

    pub fn open(&mut self) {
        match self.session.as_mut() {
            Some(session) if session.is_busy() => return,
            Some(session) => session.boot(self.engine.as_ref(), Instant::now()),
            None => self.install = Some(untitled()),
        }
        self.begin_open();
    }

    pub fn opened(&mut self, now: f64, notice: Option<String>) {
        self.phase = Phase::Ready;
        self.stage
            .set_project(&mut self.prefs, self.project.id.clone());
        let id = self.next_id();
        self.view = Some(ViewRequest {
            kind: ViewKind::Open,
            id,
        });
        if let Some(notice) = notice {
            self.notice(now, notice, ToastTone::Info, None);
        }
        if self.booting {
            self.boot_due = Some(now + BOOT_HOLD_SECS);
        }
    }

    pub fn failed(&mut self, reason: impl Into<String>) {
        self.phase = Phase::Failed(reason.into());
        self.install = None;
        self.booting = false;
        self.boot_due = None;
    }

    pub fn storage_failed(&mut self, now: f64, problem: StorageProblem) {
        if problem.keeps_project() {
            self.phase = Phase::Ready;
            self.install = None;
            self.notice(now, problem.text(), ToastTone::Bad, None);
            if self.booting {
                self.boot_due = Some(now + BOOT_HOLD_SECS);
            }
        } else {
            self.failed(problem.text());
        }
    }

    pub fn start_import(&mut self, name: impl Into<String>) -> u64 {
        let token = self.next_id();
        self.importing = Some(Import {
            token,
            name: name.into(),
        });
        token
    }

    pub fn cancel_import(&mut self) {
        self.importing = None;
    }

    pub fn notice(
        &mut self,
        now: f64,
        text: impl Into<String>,
        tone: ToastTone,
        undo: Option<String>,
    ) {
        let id = self.next_id();
        self.toast = Some(Toast {
            id,
            text: text.into(),
            tone,
            undo,
            due: now + TOAST_SECS,
        });
    }

    pub fn dismiss_toast(&mut self) {
        self.toast = None;
    }

    pub fn toast_undo(&mut self) {
        self.toast = None;
        self.undo();
    }

    pub fn toast_can_undo(&self) -> bool {
        match &self.toast {
            Some(Toast {
                undo: Some(label), ..
            }) => !self.read_only() && self.engine.doc().undo.as_deref() == Some(label.as_str()),
            _ => false,
        }
    }

    pub fn undo(&mut self) {
        let _ = self.engine.dispatch(Action::Undo);
    }

    pub fn redo(&mut self) {
        let _ = self.engine.dispatch(Action::Redo);
    }

    pub fn toggle_snap(&mut self) {
        let on = !self.engine.snap();
        let _ = self.engine.dispatch(Action::Snap(on));
    }

    pub fn request_view(&mut self, kind: ViewKind) {
        let id = self.next_id();
        self.view = Some(ViewRequest { kind, id });
    }

    pub fn set_screen(&mut self, screen: Screen) {
        self.screen = screen;
        self.stage_menu = None;
    }

    pub fn stage_points(&self) -> Option<PointsInfo> {
        let points = self.engine.points();
        points.active.then_some(points)
    }

    pub fn shown(&self) -> Shown {
        Shown {
            on_canvas: self.screen == Screen::Canvas,
            read_only: self.read_only(),
            select_tool: self.tool() == Tool::Select,
            toast: self.toast.is_some(),
            assign: self.assign.shown(),
            ready: self.phase == Phase::Ready,
        }
    }

    pub fn can_open_stage_menu(&self) -> bool {
        self.phase == Phase::Ready && self.screen == Screen::Canvas && self.importing.is_none()
    }

    pub fn open_stage_menu(&mut self, at: [f32; 2]) {
        if !self.can_open_stage_menu() {
            return;
        }
        self.menu = None;
        self.stage_menu = Some(Open::At(at));
    }

    pub fn context_click(&mut self, at: [f32; 2]) {
        if !self.can_open_stage_menu() || self.stage.is_panning() {
            return;
        }
        let view = self.stage.view(self.engine.as_ref());
        let world = view.to_world(Point::new(f64::from(at[0]), f64::from(at[1])));
        if self.engine.points().active {
            let _ = self.engine.dispatch(Action::CancelFit);
        } else {
            let hit = self.engine.pick_at(world, 4.0 / view.zoom);
            let selection = self.engine.selection();
            let inside = selection.bounds.is_some_and(|b| b.contains(world));
            let intent = match hit {
                Some(id)
                    if selection.primary.as_ref() != Some(&id)
                        && !(selection.size > 1 && inside) =>
                {
                    Some(SelectIntent::Set(vec![id]))
                }
                None if !inside => Some(SelectIntent::None),
                _ => None,
            };
            if let Some(intent) = intent {
                let _ = self.engine.dispatch(Action::Select(intent));
            }
        }
        self.open_stage_menu(at);
    }

    pub fn tool(&self) -> Tool {
        let tool = self.tools.tool();
        if self.read_only() && tool != Tool::Hand {
            Tool::Select
        } else {
            tool
        }
    }

    fn set_tool(&mut self, tool: Tool) {
        if let Some(out) = self.tools.set_tool(self.engine.as_mut(), tool) {
            self.tool_out(out);
        }
        self.stage.set_hand(tool == Tool::Hand);
    }

    pub fn pick_tool(&mut self, tool: Tool) {
        self.set_tool(tool);
        self.set_screen(Screen::Canvas);
        let _ = self.engine.dispatch(Action::ExitPoints);
    }

    pub fn measure(&self) -> RefMut<'_, Typesetter> {
        RefMut::map(self.measure.borrow_mut(), |slot| {
            slot.get_or_insert_with(|| Typesetter::new(fonts()))
        })
    }

    pub fn text_field(&mut self) -> &mut TextEdit {
        match self.tools.writing_mut() {
            Some(writing) => &mut writing.field,
            None => &mut self.spare_text,
        }
    }

    pub fn commit_text(&mut self) -> Option<EditResult> {
        let mut slot = self.measure.borrow_mut();
        let measure = slot.get_or_insert_with(|| Typesetter::new(fonts()));
        self.tools.commit_text(self.engine.as_mut(), measure)
    }

    fn tool_out(&mut self, out: Out) {
        match out {
            Out::Ran(_) | Out::Writing => {}
            Out::PlaceImage { .. } => self.set_tool(Tool::Select),
            Out::Notice(text) => self.notice(self.now, text, ToastTone::Info, None),
        }
    }

    pub fn poll_stage(&mut self, mut changes: Changes, now: f64) -> Polled {
        if self.apply_view() {
            changes.insert(Slice::Camera);
        }
        let edited = self
            .tools
            .writing()
            .map(|writing| writing.target().id.clone());
        self.stage.set_text_editing(edited.is_some());
        self.stage.set_edited(edited.flatten());
        let polled = self.stage.poll(
            self.engine.as_mut(),
            changes,
            Duration::from_secs_f64(now.max(0.0)),
            &mut self.prefs,
        );
        for text in self.stage.take_notices() {
            self.notice(now, text, ToastTone::Info, None);
        }
        polled
    }

    pub fn view_settled(&self) -> bool {
        self.view.is_none_or(|request| request.id == self.view_done)
    }

    fn apply_view(&mut self) -> bool {
        let Some(request) = self.view else {
            return false;
        };
        if request.id == self.view_done || self.stage.viewport().width <= 1.0 {
            return false;
        }
        self.view_done = request.id;
        let engine = self.engine.as_mut();
        match request.kind {
            ViewKind::Fit => self.stage.fit(engine),
            ViewKind::In => self.stage.zoom_step(engine, Direction::In),
            ViewKind::Out => self.stage.zoom_step(engine, Direction::Out),
            ViewKind::Actual => self.stage.zoom_to(engine, 1.0),
            ViewKind::Selection => self.stage.fit_selection(engine),
            ViewKind::Open => {
                if !self.stage.restore_camera(engine, &self.prefs) {
                    self.stage.fit(engine);
                }
            }
        }
        true
    }

    pub fn close_stage_menu(&mut self) {
        self.stage_menu = None;
    }

    pub fn stage_pick(&mut self, pick: Pick, tx: &mut Tx) {
        self.stage_menu = None;
        match pick {
            Pick::Engine(action) => {
                let _ = self.engine.dispatch(action);
            }
            Pick::Paste { at } => {
                let id = self.next_id();
                self.paste = Some(PasteRequest { at, id });
            }
            Pick::Pen => {
                self.set_tool(Tool::Path);
                let id = self.next_id();
                self.pen = Some(id);
            }
            Pick::ZoomSelection => self.request_view(ViewKind::Selection),
            Pick::Fit => self.request_view(ViewKind::Fit),
            Pick::Reveal => mappd_elements::reveal(self, tx),
        }
    }

    pub fn stage_bar(&mut self, bar: Bar) {
        let action = match bar {
            Bar::More => {
                self.stage_menu = match self.stage_menu {
                    Some(_) => None,
                    None => Some(Open::More),
                };
                if self.stage_menu.is_some() {
                    self.menu = None;
                }
                return;
            }
            Bar::Duplicate => Action::Duplicate,
            Bar::Rotate => rotate_by(90.0),
            Bar::Point(edit) => Action::PointEdit(edit),
        };
        self.stage_menu = None;
        let _ = self.engine.dispatch(action);
    }

    pub fn set_theme(&mut self, theme: ThemeChoice, tx: &mut Tx) {
        self.menu = None;
        if theme == self.theme {
            return;
        }
        self.theme = theme;
        tx.set_color_scheme(theme.color_scheme());
        let saved = match theme.pref() {
            Some(value) => self.prefs.set(THEME_KEY, value),
            None => self.prefs.remove(THEME_KEY),
        };
        if let Err(error) = saved {
            eprintln!("mappd: theme preference not saved: {error}");
        }
    }

    pub fn set_panel(&mut self, now: f64, open: bool) {
        self.panel_open = open;
        if open {
            self.panel_due = Some(now + motion::dur::DRAWER.as_secs_f64());
        } else {
            self.panel_column = false;
            self.panel_due = None;
        }
        let saved = if open {
            self.prefs.remove(PANEL_KEY)
        } else {
            self.prefs.set(PANEL_KEY, "closed")
        };
        if let Err(error) = saved {
            eprintln!("mappd: panel preference not saved: {error}");
        }
    }

    pub fn toggle_menu(&mut self, menu: TopMenu) {
        self.menu = if self.menu == Some(menu) {
            None
        } else {
            Some(menu)
        };
        if self.menu.is_some() {
            self.stage_menu = None;
        }
    }

    pub fn close_menu(&mut self) {
        self.menu = None;
    }

    pub fn can_rename(&self) -> bool {
        self.phase != Phase::Opening && self.engine.mode() == EngineMode::Ready
    }

    pub fn start_rename(&mut self) -> bool {
        if !self.can_rename() {
            return false;
        }
        self.menu = None;
        self.rename = Some(TextEdit::new(self.engine.doc().name));
        true
    }

    pub fn commit_rename(&mut self) {
        let Some(edit) = self.rename.take() else {
            return;
        };
        let name = edit.text.trim();
        if name.is_empty() || self.phase == Phase::Opening || name == self.engine.doc().name {
            return;
        }
        let _ = self.engine.dispatch(Action::RenameProject(name.to_owned()));
    }

    pub fn cancel_rename(&mut self) {
        self.rename = None;
    }

    pub fn tick(&mut self, now: f64) -> bool {
        let mut changed = false;
        self.now = now;
        changed |= self.poll_session(now);
        changed |= self.step_install(now);
        changed |= self.assign.tick(now);
        if self.toast.as_ref().is_some_and(|toast| now >= toast.due) {
            self.toast = None;
            changed = true;
        }
        if self.boot_due.is_some_and(|due| now >= due) {
            self.boot_due = None;
            self.booting = false;
            changed = true;
        }
        if self.panel_due.is_some_and(|due| now >= due) {
            self.panel_due = None;
            self.panel_column = self.panel_open;
            changed = true;
        }
        changed
    }

    pub fn installing(&self) -> bool {
        self.install.is_some()
    }

    fn step_install(&mut self, now: f64) -> bool {
        if self.importing.is_some() {
            return false;
        }
        let Some(mut install) = self.install.take() else {
            return false;
        };
        match install.step(self.engine.as_mut(), INSTALL_SLICE) {
            Step::Working => self.install = Some(install),
            Step::Installed(_) => {
                if self.engine.mode() == EngineMode::Loading {
                    self.engine.set_mode(EngineMode::Ready);
                }
                if let Some(session) = self.session.as_mut() {
                    session.opened(self.engine.as_ref());
                }
                let notice = self.open_notice.take();
                self.opened(now, notice);
            }
            Step::Failed(_) => self.storage_failed(now, StorageProblem::InstallRejected),
        }
        true
    }

    pub fn deadlines(&self) -> impl Iterator<Item = f64> {
        [
            self.toast.as_ref().map(|toast| toast.due),
            self.boot_due,
            self.panel_due,
            self.assign.due(),
        ]
        .into_iter()
        .flatten()
    }

    pub fn panel_event(&mut self, event: PanelEvent) {
        match event {
            PanelEvent::FocusSelection => self.request_view(ViewKind::Selection),
            PanelEvent::OpenedMenu => {
                self.close_menu();
                self.close_stage_menu();
            }
            PanelEvent::AssignKeys => assign::open(self),
            PanelEvent::ExportNames(_) => {}
        }
    }

    pub fn hold_opening(&mut self) {
        self.phase = Phase::Opening;
        self.install = None;
    }

    pub fn settle(&mut self) {
        self.phase = Phase::Ready;
        self.request_view(ViewKind::Open);
        self.install = None;
        self.booting = false;
        self.boot_due = None;
        self.panel_due = None;
        self.panel_column = self.panel_open;
    }
}

fn untitled() -> Install {
    Install::new(Document::new_untitled(), None)
}

pub fn deleted_text(name: &str) -> String {
    format!("Deleted \u{201c}{name}\u{201d}.")
}

pub fn problem_of(error: &StorageError) -> StorageProblem {
    match error.problem {
        Problem::Io => StorageProblem::Io,
        Problem::Busy => StorageProblem::Busy,
        Problem::Corrupt => StorageProblem::Corrupt,
        Problem::InstallRejected => StorageProblem::InstallRejected,
        Problem::Fenced => StorageProblem::Fenced,
        Problem::Unsaved => StorageProblem::Unsaved,
        Problem::NotCreated => StorageProblem::NotCreated,
        Problem::InUse => StorageProblem::NotOwner,
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis() as i64)
}

impl ProjectsHost for App {
    fn dialog(&self) -> &ProjectsDialog {
        &self.dialog
    }

    fn dialog_mut(&mut self) -> &mut ProjectsDialog {
        &mut self.dialog
    }

    fn theme(&self) -> &'static Theme {
        Theme::get(self.shown_scheme())
    }

    fn clock(&self) -> Clock {
        Clock {
            now_ms: now_ms(),
            offset_ms: 0,
        }
    }

    fn current(&self) -> Option<Target> {
        if self.phase != Phase::Ready {
            return None;
        }
        let project = self.session.as_ref()?.open_id()?.clone();
        let doc = self.engine.doc();
        Some(Target {
            project,
            name: doc.name,
            count: doc.total as u64,
        })
    }

    fn read_only(&self) -> bool {
        App::read_only(self)
    }

    fn projects(&self) -> Result<Vec<ProjectSummary>, StorageError> {
        self.session
            .as_ref()
            .map_or_else(|| Ok(Vec::new()), Session::projects)
    }

    fn rename(&mut self, project: &ProjectId, name: &str) -> bool {
        let Some(session) = self.session.as_mut() else {
            return false;
        };
        let renamed = session.rename(project, name);
        if renamed && session.open_id() == Some(project) {
            let _ = self.engine.dispatch(Action::RenameProject(name.to_owned()));
        }
        renamed
    }

    fn delete(&mut self, project: &ProjectId) -> bool {
        self.session
            .as_mut()
            .is_some_and(|session| session.delete(project))
    }
}

impl Host for App {
    fn panel(&self) -> &Panel {
        &self.elements
    }

    fn panel_mut(&mut self) -> &mut Panel {
        &mut self.elements
    }

    fn engine(&self) -> &dyn Engine {
        self.engine.as_ref()
    }

    fn engine_mut(&mut self) -> &mut dyn Engine {
        self.engine.as_mut()
    }
}

impl StageHost for App {
    fn stage(&self) -> &Stage {
        &self.stage
    }

    fn stage_parts(&mut self) -> (&mut Stage, &mut dyn Engine) {
        (&mut self.stage, self.engine.as_mut())
    }

    fn tool_drag(&mut self, drag: &Drag, tx: &mut Tx) {
        if self.tool() != self.tools.tool() {
            return;
        }
        let view = self.stage.view(self.engine.as_ref());
        if let Some(out) = self
            .tools
            .stage_drag(self.engine.as_mut(), view, drag, tx.mods())
        {
            self.tool_out(out);
        }
        tx.request_poll();
    }

    fn tool_cursor(&self) -> Option<Cursor> {
        if self.tool() != self.tools.tool() {
            return None;
        }
        self.tools.cursor()
    }
}

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(Fonts::load_system)
}
