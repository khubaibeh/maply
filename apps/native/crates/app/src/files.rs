use std::path::Path;

use mappd_transfer::open::{OpenedFile, open_file};
use mappd_transfer::project::ProjectFailure;
use mappd_transfer::save::{PROJECT_FILTER, SAVE_FAILED, project_file_name, save_project};
use mappd_transfer::shape::KeepModes;
use mappd_transfer::text::{TransferError, transfer_text};
use rune::{FileDialogOptions, FileDialogResult, Tx};

use crate::state::{App, Phase, ToastTone};

pub const SAVE_TITLE: &str = "Download project";
pub const OPEN_TITLE: &str = "Open file";
pub const OPEN_FILTER: &str = "mappd project or SVG image";

pub fn save_options(name: &str) -> FileDialogOptions {
    FileDialogOptions {
        title: SAVE_TITLE.to_owned(),
        file_name: Some(name.to_owned()),
        ..FileDialogOptions::new()
    }
    .filter(PROJECT_FILTER.description, &["mappd"])
}

pub fn open_options() -> FileDialogOptions {
    FileDialogOptions {
        title: OPEN_TITLE.to_owned(),
        ..FileDialogOptions::new()
    }
    .filter(OPEN_FILTER, &["mappd", "svg"])
}

pub fn download(app: &mut App, tx: &mut Tx) {
    if app.phase == Phase::Opening || app.store_busy() {
        return;
    }
    let name = project_file_name(&app.engine.doc().name);
    let options = save_options(&name);
    tx.save_file(
        options,
        move |s: &mut App, result: FileDialogResult, _: &mut Tx| match result {
            Ok(Some(path)) => save_to(s, &path, &name),
            Ok(None) => {}
            Err(_) => {
                let now = s.now;
                s.notice(now, SAVE_FAILED, ToastTone::Bad, None);
            }
        },
    );
}

pub fn save_to(app: &mut App, path: &Path, name: &str) {
    let now = app.now;
    let document = app.engine.snapshot();
    let camera = Some(app.engine.camera());
    let saved = {
        let session = app.session();
        save_project(
            &document,
            camera,
            name,
            |hash| session.and_then(|session| session.blob(hash)),
            |bytes| std::fs::write(path, bytes),
        )
    };
    match saved {
        Ok(text) => app.notice(now, text, ToastTone::Ok, None),
        Err(text) => app.notice(now, text, ToastTone::Bad, None),
    }
}

pub fn pick_open(app: &mut App, tx: &mut Tx) {
    if !app.can_open_file() {
        return;
    }
    tx.open_file(
        open_options(),
        |s: &mut App, result: FileDialogResult, _: &mut Tx| {
            if let Ok(Some(path)) = result {
                open_path(s, &path);
            }
        },
    );
}

pub fn open_path(app: &mut App, path: &Path) {
    if !app.can_open_file() {
        return;
    }
    let now = app.now;
    let name = path
        .file_name()
        .map_or_else(String::new, |name| name.to_string_lossy().into_owned());
    let token = app.start_import(name.clone());
    let Ok(bytes) = std::fs::read(path) else {
        let text = transfer_text(&TransferError::Project(ProjectFailure::Broken));
        app.failed_import(token, now, text);
        return;
    };
    let parsed = {
        let session = app.session();
        open_file(
            &OpenedFile {
                name: &name,
                mime: "",
                bytes: &bytes,
            },
            |hash| session.is_some_and(|session| session.has_blob(hash)),
            &KeepModes,
        )
    };
    match parsed {
        Ok(parsed) => app.adopt(token, parsed),
        Err(error) => app.failed_import(token, now, transfer_text(&TransferError::from(error))),
    }
}
