use std::fmt;

use crate::project::Project;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Problem {
    Io,
    Busy,
    Corrupt,
    InstallRejected,
    Fenced,
    Unsaved,
    NotCreated,
    InUse,
}

impl Problem {
    pub fn text(self) -> &'static str {
        match self {
            Problem::Io => "Storage failed. Reload the page to try again.",
            Problem::Busy => "Storage is busy. Reload the page to try again.",
            Problem::Corrupt => "The saved data could not be read. Your other projects are safe.",
            Problem::InstallRejected => "This project could not be loaded.",
            Problem::Fenced => "Another tab took over this project.",
            Problem::Unsaved => "Could not save this project. It stays open.",
            Problem::NotCreated => "Could not save the new project. The last one stays open.",
            Problem::InUse => "Another copy of this app holds the storage. Close it to continue.",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageError {
    pub problem: Problem,
    pub detail: String,
}

impl StorageError {
    pub fn new(problem: Problem, detail: impl Into<String>) -> Self {
        Self {
            problem,
            detail: detail.into(),
        }
    }
}

impl fmt::Display for StorageError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.problem, self.detail)
    }
}

impl std::error::Error for StorageError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SaveProblem {
    NotOwner,
    Fenced,
    Io(String),
}

impl SaveProblem {
    pub fn text(&self) -> &'static str {
        match self {
            SaveProblem::NotOwner => "This tab cannot save. Take over first.",
            SaveProblem::Fenced | SaveProblem::Io(_) => "Save failed. Your work is still here.",
        }
    }
}

pub const SAVED_TEXT: &str = "Saved.";

pub const DEMO_FAILED_TEXT: &str = "Could not load the Starry Night demo.";

#[derive(Debug)]
pub struct Kept {
    pub project: Project,
    pub error: StorageError,
}

#[derive(Debug)]
pub enum SwitchError {
    Kept(Box<Kept>),
    Lost(StorageError),
}

impl From<Box<Kept>> for SwitchError {
    fn from(kept: Box<Kept>) -> Self {
        SwitchError::Kept(kept)
    }
}

impl From<StorageError> for SwitchError {
    fn from(error: StorageError) -> Self {
        SwitchError::Lost(error)
    }
}

pub(crate) trait Db<T> {
    fn db(self) -> Result<T, StorageError>;
}

impl<T> Db<T> for rusqlite::Result<T> {
    fn db(self) -> Result<T, StorageError> {
        self.map_err(storage_error)
    }
}

pub(crate) fn storage_error(error: rusqlite::Error) -> StorageError {
    use rusqlite::ErrorCode;
    let problem = match error.sqlite_error_code() {
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => Problem::Busy,
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => Problem::Corrupt,
        _ => Problem::Io,
    };
    StorageError::new(problem, error.to_string())
}

pub(crate) fn io_error(error: std::io::Error) -> StorageError {
    StorageError::new(Problem::Io, error.to_string())
}
