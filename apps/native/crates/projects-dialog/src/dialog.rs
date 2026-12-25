use mappd_store::catalog::ProjectSummary;
use mappd_store::error::StorageError;
use mappd_store::ids::ProjectId;
use mappd_theme::Theme;
use rune::{TextEdit, Tx};

use crate::rows::{Row, rows_of, with_live_name};

pub const DIALOG: &str = "projects-dialog";
pub const SEARCH_INPUT: &str = "projects-search-input";
pub const RENAME_INPUT: &str = "projects-rename";
pub const CANCEL_BUTTON: &str = "projects-cancel";

const RENAME_FAILED: &str = "The project could not be renamed.";
const DELETE_FAILED: &str = "The project could not be deleted.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Open {
    All,
    Delete,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Target {
    pub project: ProjectId,
    pub name: String,
    pub count: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Ok,
    Bad,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum DialogEvent {
    RequestedClose,
    RequestedOpen(ProjectId),
    RequestedNew,
    RequestedOpenFile,
    DeletedOpenProject(String),
    Noticed { text: String, tone: Tone },
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Clock {
    pub now_ms: i64,
    pub offset_ms: i64,
}

pub trait Host: 'static {
    fn dialog(&self) -> &ProjectsDialog;
    fn dialog_mut(&mut self) -> &mut ProjectsDialog;
    fn theme(&self) -> &'static Theme;
    fn clock(&self) -> Clock;
    fn current(&self) -> Option<Target>;
    fn read_only(&self) -> bool;
    fn projects(&self) -> Result<Vec<ProjectSummary>, StorageError>;
    fn rename(&mut self, project: &ProjectId, name: &str) -> bool;
    fn delete(&mut self, project: &ProjectId) -> bool;
}

#[derive(Default)]
pub struct ProjectsDialog {
    pub(crate) open: Option<Open>,
    pub(crate) search: TextEdit,
    pub(crate) renaming: Option<ProjectId>,
    pub(crate) draft: TextEdit,
    pub(crate) confirm: Option<Target>,
    pub(crate) busy: bool,
    pub(crate) rows: Vec<Row>,
    pub(crate) hovered: Option<ProjectId>,
    pub(crate) focused: Option<ProjectId>,
    events: Vec<DialogEvent>,
}

impl ProjectsDialog {
    pub fn new() -> ProjectsDialog {
        ProjectsDialog::default()
    }

    pub fn open(&self) -> Option<Open> {
        self.open
    }

    pub fn take_events(&mut self) -> Vec<DialogEvent> {
        std::mem::take(&mut self.events)
    }

    fn emit(&mut self, event: DialogEvent) {
        self.events.push(event);
    }

    fn reset(&mut self) {
        self.search = TextEdit::new("");
        self.renaming = None;
        self.draft = TextEdit::new("");
        self.confirm = None;
        self.busy = false;
        self.hovered = None;
        self.focused = None;
    }

    fn close_with(&mut self, event: DialogEvent) {
        self.reset();
        self.open = None;
        self.emit(event);
    }

    pub(crate) fn target(&self, current: Option<Target>) -> Option<Target> {
        self.confirm
            .clone()
            .or_else(|| current.filter(|_| self.open == Some(Open::Delete)))
    }
}

fn reload<H: Host>(host: &mut H) {
    let current = host.current().map(|target| target.project);
    let rows = host
        .projects()
        .map(|list| rows_of(list, current.as_ref()))
        .unwrap_or_default();
    host.dialog_mut().rows = rows;
}

pub fn open_all<H: Host>(host: &mut H, tx: &mut Tx) {
    host.dialog_mut().reset();
    host.dialog_mut().open = Some(Open::All);
    reload(host);
    tx.focus(SEARCH_INPUT, true);
}

pub fn open_delete<H: Host>(host: &mut H, tx: &mut Tx) {
    host.dialog_mut().reset();
    host.dialog_mut().open = Some(Open::Delete);
    tx.focus(CANCEL_BUTTON, true);
}

pub fn close<H: Host>(host: &mut H) {
    host.dialog_mut().close_with(DialogEvent::RequestedClose);
}

pub fn clear_search<H: Host>(host: &mut H) {
    host.dialog_mut().search = TextEdit::new("");
}

pub fn open_project<H: Host>(host: &mut H, project: ProjectId) {
    host.dialog_mut()
        .close_with(DialogEvent::RequestedOpen(project));
}

pub fn new_project<H: Host>(host: &mut H) {
    host.dialog_mut().close_with(DialogEvent::RequestedNew);
}

pub fn open_file<H: Host>(host: &mut H) {
    host.dialog_mut().close_with(DialogEvent::RequestedOpenFile);
}

pub fn start_rename<H: Host>(host: &mut H, project: ProjectId, name: &str, tx: &mut Tx) {
    let dialog = host.dialog_mut();
    dialog.renaming = Some(project);
    dialog.draft = TextEdit::new(name);
    tx.focus(RENAME_INPUT, true);
}

pub fn cancel_rename<H: Host>(host: &mut H) {
    host.dialog_mut().renaming = None;
}

pub fn commit_rename<H: Host>(host: &mut H) {
    let dialog = host.dialog_mut();
    let Some(project) = dialog.renaming.take() else {
        return;
    };
    let name = dialog.draft.text.trim().to_owned();
    if name.is_empty() {
        return;
    }
    let current = host.current();
    let live = current
        .as_ref()
        .map(|target| (&target.project, target.name.as_str()));
    let before = with_live_name(&host.dialog().rows, live)
        .into_iter()
        .find(|row| row.project == project)
        .map(|row| row.name);
    if before.as_deref() == Some(name.as_str()) {
        return;
    }
    let ok = host.rename(&project, &name);
    reload(host);
    if !ok {
        host.dialog_mut().emit(DialogEvent::Noticed {
            text: RENAME_FAILED.to_owned(),
            tone: Tone::Bad,
        });
    }
}

pub fn start_delete<H: Host>(host: &mut H, target: Target, tx: &mut Tx) {
    let dialog = host.dialog_mut();
    dialog.confirm = Some(target);
    dialog.renaming = None;
    tx.focus(CANCEL_BUTTON, true);
}

pub fn cancel_delete<H: Host>(host: &mut H, tx: &mut Tx) {
    match host.dialog().open {
        Some(Open::Delete) => close(host),
        _ => {
            host.dialog_mut().confirm = None;
            tx.focus(SEARCH_INPUT, true);
        }
    }
}

pub fn confirm_delete<H: Host>(host: &mut H) {
    let current = host.current();
    let Some(target) = host.dialog().target(current.clone()) else {
        return;
    };
    if host.dialog().busy {
        return;
    }
    host.dialog_mut().busy = true;
    let open_now = current.is_some_and(|open| open.project == target.project);
    let ok = host.delete(&target.project);
    if !ok {
        let dialog = host.dialog_mut();
        dialog.busy = false;
        dialog.emit(DialogEvent::Noticed {
            text: DELETE_FAILED.to_owned(),
            tone: Tone::Bad,
        });
        return;
    }
    {
        let dialog = host.dialog_mut();
        dialog.confirm = None;
        dialog.busy = false;
    }
    reload(host);
    let dialog = host.dialog_mut();
    if open_now {
        dialog.close_with(DialogEvent::DeletedOpenProject(target.name));
        return;
    }
    dialog.emit(DialogEvent::Noticed {
        text: format!("Deleted “{}”.", target.name),
        tone: Tone::Ok,
    });
    if dialog.open == Some(Open::Delete) {
        dialog.close_with(DialogEvent::RequestedClose);
    }
}
