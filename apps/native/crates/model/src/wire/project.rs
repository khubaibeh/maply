use serde::Serialize;

use super::json::to_js_string;
use crate::doc::{Camera, Canvas, ImageType, NameGrid, Shape};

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

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Manifest {
    pub kind: String,
    pub format: u64,
    pub app: String,
    pub name: String,
    pub canvas: Canvas,
    pub grid: NameGrid,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub camera: Option<Camera>,
    pub shapes: usize,
    pub images: Vec<ImageEntry>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ImageEntry {
    pub hash: String,
    #[serde(rename = "type")]
    pub kind: ImageType,
    pub bytes: usize,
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
}

pub fn write_lines(shapes: &[Shape]) -> String {
    shapes
        .iter()
        .map(|s| to_js_string(s).expect("shapes serialize") + "\n")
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
