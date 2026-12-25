use indexmap::IndexMap;
use serde::Serialize;

use super::json::to_js_string;
use crate::doc::{Frame, Shape};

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

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct ClipAsset {
    #[serde(rename = "type")]
    pub mime: String,
    pub data: String,
}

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
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
