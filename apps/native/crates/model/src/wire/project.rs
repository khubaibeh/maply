use std::fmt;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::json::to_js_string;
use crate::doc::{Camera, Canvas, ImageType, MetaRule, NameGrid, Shape};

pub const FORMAT: u64 = 2;
pub const PLAIN_FORMAT: u64 = 1;
pub const FILE_EXTENSION: &str = "mappd";
pub const KIND: &str = "mappd-project";
pub const APP: &str = "mappd-web";
pub const MANIFEST_ENTRY: &str = "mappd.json";
pub const ELEMENTS_ENTRY: &str = "elements.jsonl";

pub fn asset_entry(hash: &str) -> String {
    format!("assets/{hash}")
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub kind: String,
    pub format: u64,
    pub app: String,
    pub name: String,
    pub canvas: Canvas,
    pub grid: NameGrid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<Camera>,
    pub shapes: usize,
    pub images: Vec<ImageEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ImageEntry {
    pub hash: String,
    #[serde(rename = "type")]
    pub kind: ImageType,
    pub bytes: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ProjectError {
    NotProject(String),
    Newer(u64),
    Broken(String),
    TooBig(String),
}

impl fmt::Display for ProjectError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ProjectError::NotProject(d) => write!(f, "not a mappd project: {d}"),
            ProjectError::Newer(v) => write!(f, "project uses newer format {v}"),
            ProjectError::Broken(d) => write!(f, "project is broken: {d}"),
            ProjectError::TooBig(d) => write!(f, "project is too big: {d}"),
        }
    }
}

impl std::error::Error for ProjectError {}

fn broken(detail: impl Into<String>) -> ProjectError {
    ProjectError::Broken(detail.into())
}

pub fn is_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

impl Manifest {
    pub fn new(
        name: String,
        canvas: Canvas,
        grid: NameGrid,
        camera: Option<Camera>,
        shapes: &[Shape],
        images: Vec<ImageEntry>,
    ) -> Manifest {
        Manifest {
            kind: KIND.to_owned(),
            format: if shapes.iter().any(Shape::is_turned) {
                FORMAT
            } else {
                PLAIN_FORMAT
            },
            app: APP.to_owned(),
            name,
            canvas,
            grid,
            camera,
            shapes: shapes.len(),
            images,
        }
    }

    pub fn to_json(&self) -> String {
        to_js_string(self).expect("manifest serializes")
    }

    pub fn parse(bytes: &[u8]) -> Result<Manifest, ProjectError> {
        let value: Value = serde_json::from_slice(bytes)
            .map_err(|_| broken(format!("{MANIFEST_ENTRY} is not JSON")))?;
        if value.get("kind").and_then(Value::as_str) != Some(KIND) {
            return Err(ProjectError::NotProject("no mappd header".to_owned()));
        }
        let format = value
            .get("format")
            .and_then(Value::as_u64)
            .filter(|f| *f >= 1)
            .ok_or_else(|| broken("bad format"))?;
        if format > FORMAT {
            return Err(ProjectError::Newer(format));
        }
        let manifest: Manifest =
            serde_json::from_value(value).map_err(|e| broken(format!("bad header: {e}")))?;
        if !manifest.canvas.frame.is_valid() || !manifest.images.iter().all(|i| is_hash(&i.hash)) {
            return Err(broken("bad header"));
        }
        if manifest.camera.is_some_and(|c| !c.is_valid()) {
            return Err(broken("bad camera"));
        }
        Ok(manifest)
    }
}

pub fn write_lines(shapes: &[Shape]) -> String {
    shapes
        .iter()
        .map(|s| to_js_string(s).expect("shapes serialize") + "\n")
        .collect()
}

fn line_count(text: &str) -> usize {
    let breaks = text.matches('\n').count();
    if text.is_empty() || text.ends_with('\n') {
        breaks
    } else {
        breaks + 1
    }
}

pub fn parse_lines(text: &str, count: usize) -> Result<Vec<Shape>, ProjectError> {
    let lines = line_count(text);
    if lines != count {
        return Err(broken(format!("{lines} shapes, header says {count}")));
    }
    text.split('\n')
        .take(count)
        .enumerate()
        .map(|(i, line)| {
            let value: Value = serde_json::from_str(line)
                .map_err(|_| broken(format!("shape {} is not JSON", i + 1)))?;
            Shape::from_value(value, MetaRule::Required)
                .map_err(|_| broken(format!("shape {} is not valid", i + 1)))
        })
        .collect()
}

pub fn file_stem(name: &str) -> String {
    let mut stem = String::with_capacity(name.len());
    let mut in_run = false;
    for c in name.chars() {
        if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
            stem.push(c);
            in_run = false;
        } else if !in_run {
            stem.push('_');
            in_run = true;
        }
    }
    if stem.chars().all(|c| c == '_') {
        "mappd-project".to_owned()
    } else {
        stem
    }
}
