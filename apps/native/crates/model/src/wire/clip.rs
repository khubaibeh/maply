use std::fmt;

use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::json::to_js_string;
use crate::doc::{Frame, MetaRule, Shape};

pub const MIME: &str = "application/x-mappd+json";
pub const KIND: &str = "mappd-clip";
pub const VERSION: u64 = 3;
pub const PLAIN_VERSION: u64 = 2;
pub const LEGACY_VERSION: u64 = 1;
pub const ASSET_BUDGET: usize = 12 * 1024 * 1024;
pub const NEWER_NOTICE: &str = "This clip comes from a newer version of mappd. Reload to paste it.";

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Clip {
    pub kind: String,
    pub version: u64,
    pub token: String,
    #[serde(rename = "box")]
    pub bounds: Frame,
    pub elements: Vec<ClipElement>,
    pub assets: IndexMap<String, ClipAsset>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct ClipElement {
    pub id: String,
    #[serde(rename = "orderKey")]
    pub order_key: String,
    #[serde(flatten)]
    pub shape: Shape,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClipAsset {
    #[serde(rename = "type")]
    pub mime: String,
    pub data: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ClipError {
    NotClip,
    Newer(u64),
    Unreadable(String),
}

impl fmt::Display for ClipError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ClipError::NotClip => f.write_str("not a mappd clip"),
            ClipError::Newer(_) => f.write_str(NEWER_NOTICE),
            ClipError::Unreadable(d) => write!(f, "clip is unreadable: {d}"),
        }
    }
}

impl std::error::Error for ClipError {}

impl Clip {
    pub fn new(
        token: String,
        bounds: Frame,
        elements: Vec<ClipElement>,
        assets: IndexMap<String, ClipAsset>,
    ) -> Clip {
        let turned = elements.iter().any(|e| e.shape.is_turned());
        Clip {
            kind: KIND.to_owned(),
            version: if turned { VERSION } else { PLAIN_VERSION },
            token,
            bounds,
            elements,
            assets,
        }
    }

    pub fn to_json(&self) -> String {
        to_js_string(self).expect("clips serialize")
    }

    pub fn to_html(&self, text: &str) -> String {
        format!(
            "<pre data-mappd-clip=\"{}\">{}</pre>",
            escape_html(&self.to_json()),
            escape_html(text)
        )
    }

    pub fn from_html(html: &str) -> Option<Result<Clip, ClipError>> {
        let start = html.find("data-mappd-clip=\"")? + "data-mappd-clip=\"".len();
        let end = start + html[start..].find('"')?;
        Some(Clip::parse(&unescape_html(&html[start..end])))
    }

    pub fn parse(json: &str) -> Result<Clip, ClipError> {
        let value: Value =
            serde_json::from_str(json).map_err(|e| ClipError::Unreadable(e.to_string()))?;
        if value.get("kind").and_then(Value::as_str) != Some(KIND) {
            return Err(ClipError::NotClip);
        }
        let version = value
            .get("version")
            .and_then(Value::as_f64)
            .ok_or_else(|| unreadable("no version"))?;
        if version > VERSION as f64 {
            return Err(ClipError::Newer(version as u64));
        }
        let version = [LEGACY_VERSION, PLAIN_VERSION, VERSION]
            .into_iter()
            .find(|v| *v as f64 == version)
            .ok_or_else(|| unreadable("bad version"))?;
        let token = value
            .get("token")
            .and_then(Value::as_str)
            .ok_or_else(|| unreadable("no token"))?
            .to_owned();
        let bounds: Frame = value
            .get("box")
            .cloned()
            .and_then(|b| serde_json::from_value(b).ok())
            .filter(Frame::is_valid)
            .ok_or_else(|| unreadable("bad box"))?;
        let rule = if version == LEGACY_VERSION {
            MetaRule::Ignored
        } else {
            MetaRule::Required
        };
        let items = value
            .get("elements")
            .and_then(Value::as_array)
            .filter(|a| !a.is_empty())
            .ok_or_else(|| unreadable("no elements"))?;
        let elements = items
            .iter()
            .map(|item| {
                let shape = Shape::from_value(item.clone(), rule)
                    .map_err(|e| ClipError::Unreadable(e.to_string()))?;
                let text = |key: &str| {
                    item.get(key)
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_owned()
                };
                Ok(ClipElement {
                    id: text("id"),
                    order_key: text("orderKey"),
                    shape,
                })
            })
            .collect::<Result<Vec<_>, ClipError>>()?;
        let assets = value
            .get("assets")
            .and_then(Value::as_object)
            .map(|map| {
                map.iter()
                    .filter_map(|(id, asset)| {
                        serde_json::from_value::<ClipAsset>(asset.clone())
                            .ok()
                            .map(|a| (id.clone(), a))
                    })
                    .collect()
            })
            .unwrap_or_default();
        Ok(Clip {
            kind: KIND.to_owned(),
            version,
            token,
            bounds,
            elements,
            assets,
        })
    }
}

fn unreadable(detail: &str) -> ClipError {
    ClipError::Unreadable(detail.to_owned())
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn unescape_html(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .replace("&amp;", "&")
}
