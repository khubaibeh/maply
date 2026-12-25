use std::fmt;

use mappd_model::doc::{Document, NameGrid};

use crate::project::{
    PROJECT_LIMITS, ParsedProject, ProjectFailure, ProjectReadError, failure, parse_project,
    with_ids,
};
use crate::shape::ModeRepair;
use crate::svg_import::{SVG_FILE_BYTES, SvgFailure, SvgImportError, SvgReadError, parse_svg};

pub fn is_project_name(name: &str) -> bool {
    name.to_lowercase().ends_with(".mappd")
}

pub fn is_svg_file(name: &str, mime: &str) -> bool {
    mime == "image/svg+xml" || name.to_lowercase().ends_with(".svg")
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum OpenError {
    Project(ProjectReadError),
    Svg(SvgReadError),
}

impl fmt::Display for OpenError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            OpenError::Project(error) => error.fmt(f),
            OpenError::Svg(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for OpenError {}

pub struct OpenedFile<'a> {
    pub name: &'a str,
    pub mime: &'a str,
    pub bytes: &'a [u8],
}

pub fn open_file(
    file: &OpenedFile<'_>,
    has_image: impl FnMut(&str) -> bool,
    repairer: &dyn ModeRepair,
) -> Result<ParsedProject, OpenError> {
    let size = file.bytes.len();
    if !is_svg_file(file.name, file.mime) {
        if size as u64 > PROJECT_LIMITS.file_bytes {
            return Err(OpenError::Project(
                failure(ProjectFailure::TooBig, format!("{size} bytes")).into(),
            ));
        }
        return parse_project(file.bytes, has_image, repairer).map_err(OpenError::Project);
    }
    if size > SVG_FILE_BYTES {
        return Err(OpenError::Svg(SvgReadError::Svg(SvgImportError {
            reason: SvgFailure::TooBig,
            detail: format!("{size} bytes"),
        })));
    }
    let parsed = parse_svg(file.bytes, has_image, repairer).map_err(OpenError::Svg)?;
    Ok(ParsedProject {
        document: Document {
            name: parsed.name,
            canvas: parsed.canvas,
            grid: NameGrid {
                headers: vec!["name".to_owned()],
                rows: Vec::new(),
            },
            elements: with_ids(parsed.shapes),
        },
        camera: None,
        images: parsed.images,
        repaired: parsed.repaired,
        named: 0,
        grid_notices: Vec::new(),
    })
}
