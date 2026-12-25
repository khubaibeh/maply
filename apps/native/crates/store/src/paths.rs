use std::path::PathBuf;

use directories::ProjectDirs;

use crate::error::{Problem, StorageError};

pub fn default_root() -> Result<PathBuf, StorageError> {
    ProjectDirs::from("", "", "mappd")
        .map(|dirs| dirs.data_local_dir().to_path_buf())
        .ok_or_else(|| StorageError::new(Problem::Io, "no home folder for app data"))
}
