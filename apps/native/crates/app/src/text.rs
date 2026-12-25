use mappd_model::engine::SaveState;

pub const APP_NAME: &str = "mappd";
pub const OPENING: &str = "Opening…";
pub const BLOCKED: &str =
    "An older tab of this app holds the storage. Close or reload it to continue.";

pub fn mod_key() -> &'static str {
    if cfg!(target_os = "macos") {
        "⌘"
    } else {
        "Ctrl"
    }
}

pub fn shift_key() -> &'static str {
    if cfg!(target_os = "macos") {
        "⇧"
    } else {
        "Shift"
    }
}

pub fn combo(keys: &[&str]) -> String {
    keys.join(if cfg!(target_os = "macos") { "" } else { "+" })
}

fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

pub fn zoom_label(zoom: f64) -> String {
    let percent = zoom * 100.0;
    if percent < 10.0 {
        format!("{}%", js_round(percent * 10.0) / 10.0)
    } else {
        format!("{}%", js_round(percent))
    }
}

pub fn grouped(count: usize) -> String {
    let digits = count.to_string();
    let lead = digits.len() % 3;
    digits
        .char_indices()
        .fold(String::new(), |mut out, (i, digit)| {
            if i > 0 && (i + 3 - lead).is_multiple_of(3) {
                out.push(',');
            }
            out.push(digit);
            out
        })
}

pub fn title(name: Option<&str>) -> String {
    match name {
        Some(name) => format!("{name} · {APP_NAME}"),
        None => APP_NAME.to_owned(),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum StorageProblem {
    Io,
    Busy,
    Corrupt,
    InstallRejected,
    NotOwner,
    Fenced,
    Unsaved,
    NotCreated,
}

impl StorageProblem {
    pub const ALL: [StorageProblem; 8] = [
        StorageProblem::Io,
        StorageProblem::Busy,
        StorageProblem::Corrupt,
        StorageProblem::InstallRejected,
        StorageProblem::NotOwner,
        StorageProblem::Fenced,
        StorageProblem::Unsaved,
        StorageProblem::NotCreated,
    ];

    pub fn text(self) -> &'static str {
        match self {
            StorageProblem::Io => "Storage failed. Reload the page to try again.",
            StorageProblem::Busy => "Storage is busy. Reload the page to try again.",
            StorageProblem::Corrupt => {
                "The saved data could not be read. Your other projects are safe."
            }
            StorageProblem::InstallRejected => "This project could not be loaded.",
            StorageProblem::NotOwner => "Another tab is editing this project.",
            StorageProblem::Fenced => "Another tab took over this project.",
            StorageProblem::Unsaved => "Could not save this project. It stays open.",
            StorageProblem::NotCreated => {
                "Could not save the new project. The last one stays open."
            }
        }
    }

    pub fn keeps_project(self) -> bool {
        matches!(self, StorageProblem::Unsaved | StorageProblem::NotCreated)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SetupProblem {
    Storage,
    Locks,
}

impl SetupProblem {
    pub fn text(self) -> &'static str {
        match self {
            SetupProblem::Storage => "Storage is not available in this browser.",
            SetupProblem::Locks => "This page needs a secure (https) connection to save.",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum SaveProblem {
    Closed,
    NotOwner,
    Fenced,
    Io,
}

pub fn save_text(problem: Option<SaveProblem>) -> &'static str {
    match problem {
        None => "Saved.",
        Some(SaveProblem::NotOwner) => "This tab cannot save. Take over first.",
        Some(_) => "Save failed. Your work is still here.",
    }
}

pub fn save_state_text(state: SaveState) -> &'static str {
    match state {
        SaveState::None => "Not saved",
        SaveState::Saved => "Saved",
        SaveState::Saving => "Saving…",
        SaveState::Unsaved => "Unsaved changes",
        SaveState::ReadOnly => "Read only",
        SaveState::Failed => "Save failed",
    }
}

pub const FAILED_FALLBACK: &str = "Storage is not available.";
