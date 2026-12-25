use std::collections::HashSet;
use std::fmt;

use mappd_formats::zip::{
    ZipError, ZipFailure, ZipInput, ZipLimits, ZipMethod, open_zip, write_zip,
};
use mappd_model::doc::{
    Camera, Canvas, Document, Element, ElementId, Frame, ImageType, MetaRule, NameGrid, Shape,
};
use mappd_model::wire::json::{js_number, to_js_string};
use mappd_model::wire::project::{
    APP, ELEMENTS_ENTRY, FORMAT, KIND, MANIFEST_ENTRY, PLAIN_FORMAT, asset_entry,
};
use serde::Serialize;
use serde_json::{Map, Value};

use crate::grid::{GridNotice, coerce_grid};
use crate::images::{
    StoredImage, check_image, collect_images, is_hash, parse_mime, relink, sha256,
};
use crate::keys::sequential_keys;
use crate::names::{NamePass, default_name};
use crate::shape::{Draft, ModeRepair, ShapeTooBig, encode_shape, oversized, parse_draft, repair};

pub const PROJECT_LIMITS: ZipLimits = ZipLimits {
    file_bytes: 1_073_741_824,
    entries: 100_000,
    entry_bytes: 536_870_912,
    total_bytes: 2_147_483_648,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProjectFailure {
    NotProject,
    Newer,
    Broken,
    TooBig,
}

impl ProjectFailure {
    pub fn as_str(self) -> &'static str {
        match self {
            ProjectFailure::NotProject => "not-project",
            ProjectFailure::Newer => "newer",
            ProjectFailure::Broken => "broken",
            ProjectFailure::TooBig => "too-big",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProjectFileError {
    pub reason: ProjectFailure,
    pub detail: String,
}

impl fmt::Display for ProjectFileError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "project file {}: {}", self.reason.as_str(), self.detail)
    }
}

impl std::error::Error for ProjectFileError {}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ProjectReadError {
    File(ProjectFileError),
    ShapeTooBig(ShapeTooBig),
}

impl fmt::Display for ProjectReadError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ProjectReadError::File(error) => error.fmt(f),
            ProjectReadError::ShapeTooBig(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for ProjectReadError {}

impl From<ProjectFileError> for ProjectReadError {
    fn from(error: ProjectFileError) -> ProjectReadError {
        ProjectReadError::File(error)
    }
}

impl From<ShapeTooBig> for ProjectReadError {
    fn from(error: ShapeTooBig) -> ProjectReadError {
        ProjectReadError::ShapeTooBig(error)
    }
}

pub(crate) fn failure(reason: ProjectFailure, detail: impl Into<String>) -> ProjectFileError {
    ProjectFileError {
        reason,
        detail: detail.into(),
    }
}

fn broken(detail: impl Into<String>) -> ProjectFileError {
    failure(ProjectFailure::Broken, detail)
}

#[derive(Clone, Debug, PartialEq)]
pub struct WrittenProject {
    pub bytes: Vec<u8>,
    pub missing: Vec<String>,
}

#[derive(Serialize)]
struct ManifestJson<'a> {
    kind: &'a str,
    format: u64,
    app: &'a str,
    name: &'a str,
    canvas: &'a Canvas,
    grid: &'a NameGrid,
    #[serde(skip_serializing_if = "Option::is_none")]
    camera: Option<Camera>,
    shapes: usize,
    images: Vec<ImageJson<'a>>,
}

#[derive(Serialize)]
struct ImageJson<'a> {
    hash: &'a str,
    #[serde(rename = "type")]
    kind: ImageType,
    bytes: usize,
}

pub fn encode_lines<'a>(shapes: impl IntoIterator<Item = &'a Shape>) -> String {
    shapes
        .into_iter()
        .map(|shape| encode_shape(shape) + "\n")
        .collect()
}

pub fn write_project(
    document: &Document,
    camera: Option<Camera>,
    read_image: impl FnMut(&str) -> Option<Vec<u8>>,
) -> Result<WrittenProject, ZipError> {
    let shapes: Vec<&Shape> = document
        .elements
        .iter()
        .map(|element| &element.shape)
        .collect();
    let lines = encode_lines(shapes.iter().copied());
    let collected = collect_images(&shapes, read_image);
    let manifest = ManifestJson {
        kind: KIND,
        format: if shapes.iter().any(|shape| shape.is_turned()) {
            FORMAT
        } else {
            PLAIN_FORMAT
        },
        app: APP,
        name: &document.name,
        canvas: &document.canvas,
        grid: &document.grid,
        camera,
        shapes: shapes.len(),
        images: collected
            .images
            .iter()
            .map(|image| ImageJson {
                hash: &image.hash,
                kind: image.kind,
                bytes: image.bytes.len(),
            })
            .collect(),
    };
    let manifest = to_js_string(&manifest).expect("manifest serializes");
    let names: Vec<String> = collected
        .images
        .iter()
        .map(|image| asset_entry(&image.hash))
        .collect();
    let mut inputs = vec![
        ZipInput {
            name: MANIFEST_ENTRY,
            data: manifest.as_bytes(),
            method: ZipMethod::Deflate,
        },
        ZipInput {
            name: ELEMENTS_ENTRY,
            data: lines.as_bytes(),
            method: ZipMethod::Deflate,
        },
    ];
    inputs.extend(
        collected
            .images
            .iter()
            .zip(&names)
            .map(|(image, name)| ZipInput {
                name,
                data: &image.bytes,
                method: ZipMethod::Store,
            }),
    );
    Ok(WrittenProject {
        bytes: write_zip(&inputs)?,
        missing: collected.missing,
    })
}

#[derive(Clone, Debug, PartialEq)]
pub struct ParsedProject {
    pub document: Document,
    pub camera: Option<Camera>,
    pub images: Vec<StoredImage>,
    pub repaired: usize,
    pub named: usize,
    pub grid_notices: Vec<GridNotice>,
}

struct ManifestImage {
    hash: String,
    kind: mappd_model::doc::ImageType,
    bytes: usize,
}

struct ParsedManifest {
    document: Document,
    grid_notices: Vec<GridNotice>,
    camera: Option<Camera>,
    shapes: usize,
    images: Vec<ManifestImage>,
}

const SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

fn safe_integer(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|v| v.fract() == 0.0 && v.abs() <= SAFE_INTEGER)
}

fn finite(record: &Map<String, Value>, key: &str) -> Option<f64> {
    record
        .get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
}

fn canvas_of(value: Option<&Value>) -> Option<Canvas> {
    let record = value?.as_object()?;
    let size = |key: &str| finite(record, key).filter(|v| *v >= 0.0);
    let frame = Frame::new(
        finite(record, "x")?,
        finite(record, "y")?,
        size("width")?,
        size("height")?,
    );
    let color = record.get("color")?.as_str()?.parse().ok()?;
    Some(Canvas { frame, color })
}

fn camera_of(value: &Value) -> Option<Camera> {
    let record = value.as_object()?;
    let zoom = finite(record, "zoom").filter(|zoom| *zoom > 0.0)?;
    Some(Camera {
        pan: kurbo::Point::new(finite(record, "x")?, finite(record, "y")?),
        zoom,
    })
}

fn image_entry(value: &Value) -> Option<ManifestImage> {
    let record = value.as_object()?;
    let hash = record
        .get("hash")?
        .as_str()
        .filter(|hash| is_hash(hash))?
        .to_owned();
    let kind = parse_mime(record.get("type")?.as_str()?)?;
    let bytes = safe_integer(record.get("bytes")).filter(|v| *v >= 0.0)? as usize;
    Some(ManifestImage { hash, kind, bytes })
}

fn parse_manifest(value: &Value) -> Result<ParsedManifest, ProjectFileError> {
    let Some(record) = value
        .as_object()
        .filter(|record| record.get("kind").and_then(Value::as_str) == Some(KIND))
    else {
        return Err(failure(ProjectFailure::NotProject, "no mappd header"));
    };
    let format = safe_integer(record.get("format"))
        .filter(|v| *v >= 1.0)
        .ok_or_else(|| broken("bad format"))?;
    if format > FORMAT as f64 {
        return Err(failure(
            ProjectFailure::Newer,
            format!("format {}", js_number(format)),
        ));
    }
    let name = record.get("name").and_then(Value::as_str);
    let canvas = canvas_of(record.get("canvas"));
    let (Some(name), Some(canvas)) = (name, canvas) else {
        return Err(broken("bad header"));
    };
    let camera = match record.get("camera") {
        None => None,
        Some(value) => Some(camera_of(value).ok_or_else(|| broken("bad camera"))?),
    };
    let shapes = safe_integer(record.get("shapes")).filter(|v| *v >= 0.0);
    let images: Option<Vec<ManifestImage>> = record
        .get("images")
        .and_then(Value::as_array)
        .and_then(|items| items.iter().map(image_entry).collect());
    let (Some(shapes), Some(images)) = (shapes, images) else {
        return Err(broken("bad header"));
    };
    let normal = coerce_grid(record.get("grid"));
    Ok(ParsedManifest {
        document: Document {
            name: name.to_owned(),
            canvas,
            grid: normal.grid,
            elements: Vec::new(),
        },
        grid_notices: normal.notices,
        camera,
        shapes: shapes as usize,
        images,
    })
}

pub(crate) fn from_zip(error: ZipError) -> ProjectFileError {
    match error.reason {
        ZipFailure::NotZip => failure(ProjectFailure::NotProject, error.detail),
        ZipFailure::TooBig | ZipFailure::TooMany => failure(ProjectFailure::TooBig, error.detail),
        reason => broken(format!("{}: {}", reason.as_str(), error.detail)),
    }
}

pub(crate) fn utf8_text(bytes: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(bytes).ok()?;
    Some(text.strip_prefix('\u{feff}').unwrap_or(text))
}

fn line_count(text: &str) -> usize {
    let breaks = text.matches('\n').count();
    if text.is_empty() || text.ends_with('\n') {
        breaks
    } else {
        breaks + 1
    }
}

pub(crate) fn with_ids(shapes: Vec<Shape>) -> Vec<Element> {
    let count = shapes.len();
    shapes
        .into_iter()
        .zip(sequential_keys(count))
        .enumerate()
        .map(|(i, (shape, order_key))| Element {
            id: ElementId(format!("e{i}")),
            order_key,
            shape,
        })
        .collect()
}

fn name_missing(drafts: Vec<Draft>) -> (Vec<Shape>, usize) {
    let missing = drafts.iter().filter(|draft| draft.name.is_none()).count();
    let taken: HashSet<String> = drafts
        .iter()
        .filter_map(|draft| draft.name.clone())
        .collect();
    let mut pass = NamePass::new(taken);
    let shapes = drafts
        .into_iter()
        .map(|mut draft| match draft.name.take() {
            Some(name) => draft.named(name),
            None => {
                let name = pass.take(default_name(draft.shape.kind()));
                draft.named(name)
            }
        })
        .collect();
    (shapes, missing)
}

fn parse_lines(
    text: &str,
    count: usize,
    repairer: &dyn ModeRepair,
) -> Result<(Vec<Shape>, usize, usize), ProjectReadError> {
    let lines = line_count(text);
    if lines != count {
        return Err(broken(format!("{lines} shapes, header says {count}")).into());
    }
    let mut drafts = Vec::with_capacity(count);
    let mut repaired = 0;
    for (i, line) in text.split('\n').take(count).enumerate() {
        let value: Value = serde_json::from_str(line)
            .map_err(|_| broken(format!("shape {} is not JSON", i + 1)))?;
        let draft = parse_draft(&value, MetaRule::Required)
            .ok_or_else(|| broken(format!("shape {} is not valid", i + 1)))?;
        let (shape, fixed) = repair(draft.shape, repairer);
        let draft = Draft {
            name: draft.name,
            shape,
        };
        if let Some(big) = oversized(&draft.shape) {
            return Err(big.into());
        }
        repaired += fixed;
        drafts.push(draft);
    }
    let (shapes, named) = name_missing(drafts);
    Ok((shapes, repaired, named))
}

pub fn parse_project(
    bytes: &[u8],
    has_image: impl FnMut(&str) -> bool,
    repairer: &dyn ModeRepair,
) -> Result<ParsedProject, ProjectReadError> {
    let archive = open_zip(bytes, PROJECT_LIMITS).map_err(from_zip)?;
    let read = |name: &str| -> Result<Vec<u8>, ProjectFileError> {
        let entry = archive
            .entry(name)
            .ok_or_else(|| broken(format!("{name} is missing")))?;
        archive.read(entry).map_err(from_zip)
    };
    if archive.entry(MANIFEST_ENTRY).is_none() {
        return Err(failure(ProjectFailure::NotProject, format!("no {MANIFEST_ENTRY}")).into());
    }
    let raw = read(MANIFEST_ENTRY)?;
    let value: Value = utf8_text(&raw)
        .and_then(|text| serde_json::from_str(text).ok())
        .ok_or_else(|| broken(format!("{MANIFEST_ENTRY} is not JSON")))?;
    let manifest = parse_manifest(&value)?;
    let mut images = Vec::with_capacity(manifest.images.len());
    for image in &manifest.images {
        let data = read(&asset_entry(&image.hash))?;
        if data.len() != image.bytes {
            return Err(broken(format!("{} has the wrong size", image.hash)).into());
        }
        if sha256(&data) != image.hash {
            return Err(broken(format!("{} has the wrong hash", image.hash)).into());
        }
        if let Some(problem) = check_image(&data, Some(image.kind)) {
            return Err(broken(format!("{} {problem}", image.hash)).into());
        }
        images.push(StoredImage {
            hash: image.hash.clone(),
            kind: image.kind,
            bytes: data,
        });
    }
    let raw = read(ELEMENTS_ENTRY)?;
    let text = utf8_text(&raw).ok_or_else(|| broken("shapes are not text"))?;
    let (mut shapes, repaired, named) = parse_lines(text, manifest.shapes, repairer)?;
    relink(&mut shapes, &images, has_image);
    let mut document = manifest.document;
    document.elements = with_ids(shapes);
    Ok(ParsedProject {
        document,
        camera: manifest.camera,
        images,
        repaired,
        named,
        grid_notices: manifest.grid_notices,
    })
}
