use mappd_model::doc::{Camera, Document};
use mappd_model::wire::project::file_stem;

use crate::project::write_project;
use crate::text::{TransferError, missing_images_text, transfer_text};

pub const SAVE_FAILED: &str = "Save failed. Your work is still here.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SaveFilter {
    pub description: &'static str,
    pub mime: &'static str,
    pub extension: &'static str,
}

pub const PROJECT_FILTER: SaveFilter = SaveFilter {
    description: "mappd project",
    mime: "application/zip",
    extension: ".mappd",
};

pub fn project_file_name(name: &str) -> String {
    format!("{}{}", file_stem(name), PROJECT_FILTER.extension)
}

pub fn saved_text(file_name: &str) -> String {
    format!("Saved “{file_name}”.")
}

pub fn saved_notice<S: AsRef<str>>(file_name: &str, missing: &[S]) -> String {
    let saved = saved_text(file_name);
    match missing_images_text(missing) {
        Some(lost) => format!("{saved} {lost}"),
        None => saved,
    }
}

pub fn save_project<E>(
    document: &Document,
    camera: Option<Camera>,
    file_name: &str,
    read_image: impl FnMut(&str) -> Option<Vec<u8>>,
    write: impl FnOnce(&[u8]) -> Result<(), E>,
) -> Result<String, String> {
    let written = write_project(document, camera, read_image)
        .map_err(|error| transfer_text(&TransferError::from(error)))?;
    write(&written.bytes).map_err(|_| SAVE_FAILED.to_owned())?;
    Ok(saved_notice(file_name, &written.missing))
}
