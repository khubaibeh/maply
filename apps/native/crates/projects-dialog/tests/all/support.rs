use mappd_projects_dialog::dialog::{Clock, Host, ProjectsDialog, Target};
use mappd_projects_dialog::view::view;
use mappd_store::catalog::ProjectSummary;
use mappd_store::error::{Problem, StorageError};
use mappd_store::ids::ProjectId;
use mappd_theme::{Scheme, Theme};
use mappd_ui::ui::Ui;
use rune::runtime::ElementInfo;
use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime, el, row};

pub const NOW: i64 = 1_700_000_000_000;

pub fn id(raw: &str) -> ProjectId {
    ProjectId::parse(raw).expect("project id")
}

pub fn summary(raw: &str, name: &str, saved_at: i64, count: u64) -> ProjectSummary {
    ProjectSummary {
        project: id(raw),
        name: name.to_owned(),
        saved_at,
        count,
    }
}

pub struct App {
    pub dialog: ProjectsDialog,
    pub list: Vec<ProjectSummary>,
    pub current: Option<ProjectId>,
    pub read_only: bool,
    pub fail: bool,
    pub broken: bool,
    ui: Ui,
}

impl App {
    pub fn new(list: Vec<ProjectSummary>, current: Option<&str>) -> App {
        App {
            dialog: ProjectsDialog::new(),
            list,
            current: current.map(id),
            read_only: false,
            fail: false,
            broken: false,
            ui: Ui::new(),
        }
    }

    pub fn names(&self) -> Vec<String> {
        self.list.iter().map(|entry| entry.name.clone()).collect()
    }
}

impl Host for App {
    fn dialog(&self) -> &ProjectsDialog {
        &self.dialog
    }

    fn dialog_mut(&mut self) -> &mut ProjectsDialog {
        &mut self.dialog
    }

    fn theme(&self) -> &'static Theme {
        Theme::get(Scheme::Light)
    }

    fn clock(&self) -> Clock {
        Clock {
            now_ms: NOW,
            offset_ms: 0,
        }
    }

    fn current(&self) -> Option<Target> {
        let project = self.current.as_ref()?;
        self.list
            .iter()
            .find(|entry| &entry.project == project)
            .map(|entry| Target {
                project: entry.project.clone(),
                name: entry.name.clone(),
                count: entry.count,
            })
    }

    fn read_only(&self) -> bool {
        self.read_only
    }

    fn projects(&self) -> Result<Vec<ProjectSummary>, StorageError> {
        match self.broken {
            true => Err(StorageError::new(Problem::Io, "broken")),
            false => Ok(self.list.clone()),
        }
    }

    fn rename(&mut self, project: &ProjectId, name: &str) -> bool {
        if self.fail {
            return false;
        }
        self.list
            .iter_mut()
            .filter(|entry| &entry.project == project)
            .for_each(|entry| entry.name = name.to_owned());
        true
    }

    fn delete(&mut self, project: &ProjectId) -> bool {
        if self.fail {
            return false;
        }
        self.list.retain(|entry| &entry.project != project);
        true
    }
}

fn root(s: &App, cx: &mut Cx<App>) -> El {
    let t = s.theme();
    s.ui.view(t, cx, |_| {
        row().w_full().h_full().child(view(s).unwrap_or_else(el))
    })
}

pub fn runtime(app: App) -> Runtime<App> {
    let mut rt = Runtime::new(app, root, (800.0, 700.0), Env::new(false, 1.0));
    settle(&mut rt);
    rt
}

pub fn settle(rt: &mut Runtime<App>) {
    for _ in 0..20 {
        rt.frame(1.0 / 60.0);
    }
}

pub fn find(rt: &Runtime<App>, role: &str, label: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.role == role && e.label.as_deref() == Some(label))
}

pub fn keyed(rt: &Runtime<App>, key: &str) -> Option<ElementInfo> {
    rt.elements()
        .into_iter()
        .find(|e| !e.exiting && e.key.as_deref() == Some(key))
}

pub fn shows(rt: &Runtime<App>, content: &str) -> bool {
    rt.elements()
        .into_iter()
        .any(|e| !e.exiting && e.text.as_deref() == Some(content))
}

pub fn click(rt: &mut Runtime<App>, info: &ElementInfo) {
    let [x, y, w, h] = info.rect;
    let (x, y) = (x + w / 2.0, y + h / 2.0);
    rt.pointer_move(x, y);
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    settle(rt);
}

pub fn hover(rt: &mut Runtime<App>, info: &ElementInfo) {
    let [x, y, w, h] = info.rect;
    rt.pointer_move(x + w / 2.0, y + h / 2.0);
    settle(rt);
}

pub fn press(rt: &mut Runtime<App>, key: Key, mods: Mods) {
    rt.key(KeyEvent { key, mods });
    settle(rt);
}

pub fn retype(rt: &mut Runtime<App>, text: &str) {
    press(rt, Key::Command('a'), Mods::CMD);
    press(rt, Key::Backspace, Mods::NONE);
    press(rt, Key::Text(text.to_owned()), Mods::NONE);
}
