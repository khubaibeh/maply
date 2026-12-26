use crate::doc::{Frame, Shape};
use indexmap::IndexMap;

pub const MIME: &str = "application/x-mappd+json";
pub const KIND: &str = "mappd-clip";
pub const VERSION: u64 = 3;
pub const PLAIN_VERSION: u64 = 2;
pub const LEGACY_VERSION: u64 = 1;
pub const ASSET_BUDGET: usize = 12 * 1024 * 1024;
pub const NEWER_NOTICE: &str = "This clip comes from a newer version of mappd. Reload to paste it.";

#[derive(Clone, Debug, PartialEq)]
pub struct Clip {
    pub kind: String,
    pub version: u64,
    pub token: String,
    pub bounds: Frame,
    pub elements: Vec<ClipElement>,
    pub assets: IndexMap<String, ClipAsset>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ClipElement {
    pub id: String,
    pub order_key: String,
    pub shape: Shape,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ClipAsset {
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
}
