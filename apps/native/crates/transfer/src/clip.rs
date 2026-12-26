use std::collections::HashMap;

use indexmap::IndexMap;
use mappd_model::doc::{Element, ElementId, Frame, MetaRule, Shape};
use mappd_model::wire::clip::{
    ASSET_BUDGET, Clip, ClipAsset, ClipElement, KIND, LEGACY_VERSION, NEWER_NOTICE, PLAIN_VERSION,
    VERSION,
};
use mappd_model::wire::json::to_js_string;
use serde::Serialize;
use serde_json::Value;

use crate::images::{decode_base64, encode_base64};
use crate::shape::{ModeRepair, normalized, parse_shape, repair};

pub const UNREADABLE_NOTICE: &str = "This clip could not be read.";
pub const ASSET_CACHE_BYTES: usize = 48 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
struct CachedAsset {
    bytes: Vec<u8>,
    mime: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClipOut {
    pub json: String,
    pub html: String,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClipPayload {
    pub token: String,
    pub bounds: Frame,
    pub elements: Vec<Element>,
    pub assets: IndexMap<String, ClipAsset>,
    pub repaired: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ClipRead {
    None,
    Clip(ClipPayload),
    Bad(&'static str),
}

#[derive(Clone, Debug, Default)]
pub struct AssetCache {
    assets: IndexMap<String, CachedAsset>,
    bytes: usize,
}

impl AssetCache {
    pub fn new() -> AssetCache {
        AssetCache::default()
    }

    pub fn remember(&mut self, id: &str, bytes: Vec<u8>, mime: &str) {
        if let Some(at) = self.assets.get_index_of(id) {
            let last = self.assets.len() - 1;
            self.assets.move_index(at, last);
            return;
        }
        if bytes.len() > ASSET_CACHE_BYTES {
            return;
        }
        self.bytes += bytes.len();
        self.assets.insert(
            id.to_owned(),
            CachedAsset {
                bytes,
                mime: mime.to_owned(),
            },
        );
        while self.bytes > ASSET_CACHE_BYTES {
            let Some((_, gone)) = self.assets.shift_remove_index(0) else {
                break;
            };
            self.bytes -= gone.bytes.len();
        }
    }

    pub fn encode_clip(
        &self,
        token: &str,
        elements: &[Element],
        bounds: Frame,
        text: &str,
    ) -> ClipOut {
        let mut carried = IndexMap::new();
        let mut budget = ASSET_BUDGET;
        for element in elements {
            let Shape::Image(image) = &element.shape else {
                continue;
            };
            let Some(id) = &image.asset_id else { continue };
            if carried.contains_key(id) {
                continue;
            }
            let Some(asset) = self
                .assets
                .get(id)
                .filter(|asset| asset.bytes.len() <= budget)
            else {
                continue;
            };
            budget -= asset.bytes.len();
            carried.insert(
                id.clone(),
                ClipAsset {
                    mime: asset.mime.clone(),
                    data: encode_base64(&asset.bytes),
                },
            );
        }
        let items = elements
            .iter()
            .map(|element| ClipElement {
                id: element.id.0.clone(),
                order_key: element.order_key.clone(),
                shape: normalized(&element.shape),
            })
            .collect();
        let clip = Clip::new(token.to_owned(), bounds, items, carried);
        let json = clip_json(&clip);
        ClipOut {
            html: format!(
                "<pre data-mappd-clip=\"{}\">{}</pre>",
                escape_html(&json),
                escape_html(text)
            ),
            json,
            text: text.to_owned(),
        }
    }

    pub fn import_assets(
        &mut self,
        payload: &ClipPayload,
        mut put: impl FnMut(&[u8], &str) -> Option<String>,
    ) -> Vec<Element> {
        let mut moved: HashMap<&str, String> = HashMap::new();
        for (id, asset) in &payload.assets {
            let Some(bytes) = decode_base64(&asset.data) else {
                continue;
            };
            let Some(stored) = put(&bytes, &asset.mime) else {
                continue;
            };
            self.remember(&stored, bytes, &asset.mime);
            moved.insert(id.as_str(), stored);
        }
        payload
            .elements
            .iter()
            .map(|element| {
                let mut element = element.clone();
                if let Shape::Image(image) = &mut element.shape
                    && let Some(next) = image.asset_id.as_deref().and_then(|id| moved.get(id))
                {
                    image.asset_id = Some(next.clone());
                }
                element
            })
            .collect()
    }
}

#[derive(Serialize)]
struct ClipJson<'a> {
    kind: &'a str,
    version: u64,
    token: &'a str,
    #[serde(rename = "box")]
    bounds: &'a Frame,
    elements: Vec<ClipElementJson<'a>>,
    assets: IndexMap<&'a str, ClipAssetJson<'a>>,
}

#[derive(Serialize)]
struct ClipElementJson<'a> {
    id: &'a str,
    #[serde(rename = "orderKey")]
    order_key: &'a str,
    #[serde(flatten)]
    shape: &'a Shape,
}

#[derive(Serialize)]
struct ClipAssetJson<'a> {
    #[serde(rename = "type")]
    mime: &'a str,
    data: &'a str,
}

fn clip_json(clip: &Clip) -> String {
    let json = ClipJson {
        kind: &clip.kind,
        version: clip.version,
        token: &clip.token,
        bounds: &clip.bounds,
        elements: clip
            .elements
            .iter()
            .map(|element| ClipElementJson {
                id: &element.id,
                order_key: &element.order_key,
                shape: &element.shape,
            })
            .collect(),
        assets: clip
            .assets
            .iter()
            .map(|(id, asset)| {
                (
                    id.as_str(),
                    ClipAssetJson {
                        mime: &asset.mime,
                        data: &asset.data,
                    },
                )
            })
            .collect(),
    };
    to_js_string(&json).expect("clips serialize")
}

fn escape_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn plain_text(elements: &[Element]) -> String {
    let texts: Vec<&str> = elements
        .iter()
        .filter_map(|element| match &element.shape {
            Shape::Text(text) if !text.text.is_empty() => Some(text.text.as_str()),
            _ => None,
        })
        .collect();
    if texts.is_empty() {
        let names: Vec<&str> = elements
            .iter()
            .map(|element| element.shape.base().name.as_str())
            .collect();
        names.join("\n")
    } else {
        texts.join("\n\n")
    }
}

fn finite(record: &serde_json::Map<String, Value>, key: &str) -> Option<f64> {
    record
        .get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
}

fn rect_of(value: Option<&Value>) -> Option<Frame> {
    let record = value?.as_object()?;
    let size = |key: &str| finite(record, key).filter(|v| *v >= 0.0);
    Some(Frame::new(
        finite(record, "x")?,
        finite(record, "y")?,
        size("width")?,
        size("height")?,
    ))
}

fn array_index(key: &str) -> Option<u32> {
    let canonical =
        key == "0" || (!key.starts_with('0') && key.bytes().all(|b| b.is_ascii_digit()));
    key.parse::<u32>()
        .ok()
        .filter(|index| canonical && *index != u32::MAX)
}

fn entries(value: &Value) -> Vec<(String, &Value)> {
    match value {
        Value::Array(items) => items
            .iter()
            .enumerate()
            .map(|(i, item)| (i.to_string(), item))
            .collect(),
        Value::Object(record) => {
            let mut indexed: Vec<(u32, &String, &Value)> = record
                .iter()
                .filter_map(|(key, item)| array_index(key).map(|i| (i, key, item)))
                .collect();
            indexed.sort_by_key(|(i, _, _)| *i);
            let named = record.iter().filter(|(key, _)| array_index(key).is_none());
            indexed
                .into_iter()
                .map(|(_, key, item)| (key.clone(), item))
                .chain(named.map(|(key, item)| (key.clone(), item)))
                .collect()
        }
        _ => Vec::new(),
    }
}

fn clip_asset(value: &Value) -> Option<ClipAsset> {
    let record = value.as_object()?;
    Some(ClipAsset {
        mime: record.get("type")?.as_str()?.to_owned(),
        data: record.get("data")?.as_str()?.to_owned(),
    })
}

pub fn decode_clip(json: &str, repairer: &dyn ModeRepair) -> Option<ClipPayload> {
    let value: Value = serde_json::from_str(json).ok()?;
    let record = value.as_object()?;
    if record.get("kind").and_then(Value::as_str) != Some(KIND) {
        return None;
    }
    let version = record.get("version").and_then(Value::as_f64)?;
    let rule = if version == LEGACY_VERSION as f64 {
        MetaRule::Ignored
    } else if version == PLAIN_VERSION as f64 || version == VERSION as f64 {
        MetaRule::Required
    } else {
        return None;
    };
    let token = record.get("token")?.as_str()?.to_owned();
    let bounds = rect_of(record.get("box"))?;
    let items = record
        .get("elements")?
        .as_array()
        .filter(|items| !items.is_empty())?;
    let mut elements = Vec::with_capacity(items.len());
    let mut repaired = 0;
    for (i, item) in items.iter().enumerate() {
        let (shape, fixed) = repair(parse_shape(item, rule)?, repairer);
        repaired += fixed;
        elements.push(Element {
            id: ElementId(format!("clip_{i}")),
            order_key: String::new(),
            shape,
        });
    }
    let assets = record
        .get("assets")
        .map(entries)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(id, item)| clip_asset(item).map(|asset| (id, asset)))
        .collect();
    Some(ClipPayload {
        token,
        bounds,
        elements,
        assets,
        repaired,
    })
}

fn is_newer(json: &str) -> bool {
    serde_json::from_str::<Value>(json).ok().and_then(|value| {
        let record = value.as_object()?;
        let kind = record.get("kind").and_then(Value::as_str) == Some(KIND);
        Some(
            kind && record
                .get("version")
                .and_then(Value::as_f64)
                .is_some_and(|version| version > VERSION as f64),
        )
    }) == Some(true)
}

pub fn read_clip_json(json: &str, repairer: &dyn ModeRepair) -> ClipRead {
    match decode_clip(json, repairer) {
        Some(payload) => ClipRead::Clip(payload),
        None if is_newer(json) => ClipRead::Bad(NEWER_NOTICE),
        None => ClipRead::Bad(UNREADABLE_NOTICE),
    }
}

fn unescape_html(text: &str) -> String {
    text.replace("&quot;", "\"")
        .replace("&gt;", ">")
        .replace("&lt;", "<")
        .replace("&amp;", "&")
}

pub fn read_clip_html(html: &str, repairer: &dyn ModeRepair) -> ClipRead {
    const MARK: &str = "data-mappd-clip=\"";
    let Some(start) = html.find(MARK).map(|at| at + MARK.len()) else {
        return ClipRead::None;
    };
    let Some(end) = html[start..].find('"') else {
        return ClipRead::None;
    };
    read_clip_json(&unescape_html(&html[start..start + end]), repairer)
}
