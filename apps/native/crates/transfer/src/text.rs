use mappd_formats::zip::ZipError;

use crate::open::OpenError;
use crate::project::{ProjectFailure, ProjectFileError, ProjectReadError};
use crate::shape::ShapeTooBig;
use crate::svg_import::{SvgFailure, SvgImportError, SvgReadError};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TransferError {
    Project(ProjectFailure),
    Svg(SvgFailure),
    ShapeTooBig(ShapeTooBig),
    Export(ZipError),
}

impl From<ProjectFileError> for TransferError {
    fn from(error: ProjectFileError) -> TransferError {
        TransferError::Project(error.reason)
    }
}

impl From<SvgImportError> for TransferError {
    fn from(error: SvgImportError) -> TransferError {
        TransferError::Svg(error.reason)
    }
}

impl From<ShapeTooBig> for TransferError {
    fn from(error: ShapeTooBig) -> TransferError {
        TransferError::ShapeTooBig(error)
    }
}

impl From<ZipError> for TransferError {
    fn from(error: ZipError) -> TransferError {
        TransferError::Export(error)
    }
}

impl From<ProjectReadError> for TransferError {
    fn from(error: ProjectReadError) -> TransferError {
        match error {
            ProjectReadError::File(error) => error.into(),
            ProjectReadError::ShapeTooBig(error) => error.into(),
        }
    }
}

impl From<SvgReadError> for TransferError {
    fn from(error: SvgReadError) -> TransferError {
        match error {
            SvgReadError::Svg(error) => error.into(),
            SvgReadError::ShapeTooBig(error) => error.into(),
        }
    }
}

impl From<OpenError> for TransferError {
    fn from(error: OpenError) -> TransferError {
        match error {
            OpenError::Project(error) => error.into(),
            OpenError::Svg(error) => error.into(),
        }
    }
}

fn project_text(failure: ProjectFailure) -> &'static str {
    match failure {
        ProjectFailure::NotProject => "This file is not a mappd project.",
        ProjectFailure::Newer => {
            "This file comes from a newer version of mappd. Update mappd to open it."
        }
        ProjectFailure::Broken => "This file is damaged, so mappd can't open it.",
        ProjectFailure::TooBig => "This file is too big to open.",
    }
}

fn svg_text(failure: SvgFailure) -> &'static str {
    match failure {
        SvgFailure::Foreign => "This SVG was not exported from mappd.",
        SvgFailure::Changed => "This SVG changed after export, so mappd can't read it.",
        SvgFailure::Newer => {
            "This SVG comes from a newer version of mappd. Update mappd to open it."
        }
        SvgFailure::TooBig => "This SVG is too big to open.",
    }
}

fn grouped(whole: u128) -> String {
    let digits = whole.to_string();
    let mut out = String::with_capacity(digits.len() + digits.len() / 3);
    for (i, digit) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(digit);
    }
    out
}

fn megabytes(bytes: usize) -> String {
    const MEGABYTE: u128 = 1_048_576;
    let scaled = bytes as u128 * 10;
    let tenths = scaled / MEGABYTE + u128::from((scaled % MEGABYTE) * 2 >= MEGABYTE);
    match tenths % 10 {
        0 => grouped(tenths / 10),
        fraction => format!("{}.{fraction}", grouped(tenths / 10)),
    }
}

pub fn transfer_text(error: &TransferError) -> String {
    match error {
        TransferError::Project(failure) => project_text(*failure).to_owned(),
        TransferError::Svg(failure) => svg_text(*failure).to_owned(),
        TransferError::ShapeTooBig(error) => format!(
            "“{}” holds {} MB. The limit for one shape is {} MB.",
            error.name,
            megabytes(error.bytes),
            megabytes(error.limit)
        ),
        TransferError::Export(_) => {
            "Export failed. The project is too big for one file.".to_owned()
        }
    }
}

pub fn missing_images_text<S: AsRef<str>>(names: &[S]) -> Option<String> {
    if names.is_empty() {
        return None;
    }
    let shown = names
        .iter()
        .take(3)
        .map(|name| format!("“{}”", name.as_ref()))
        .collect::<Vec<_>>()
        .join(", ");
    let more = match names.len() {
        0..=3 => String::new(),
        count => format!(" and {} more", grouped((count - 3) as u128)),
    };
    Some(format!(
        "No image data for {shown}{more}. They show as grey boxes."
    ))
}
