use std::collections::HashSet;

use base64::Engine;
use base64::alphabet;
use base64::engine::general_purpose::STANDARD;
use base64::engine::{DecodePaddingMode, GeneralPurpose, GeneralPurposeConfig};
use mappd_formats::image_header::{self, IMAGE_PIXEL_LIMIT, ImageHeader, read_image_header};
use mappd_model::doc::{ImageType, Shape};
use mappd_model::wire::json::js_number;
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StoredImage {
    pub hash: String,
    pub kind: ImageType,
    pub bytes: Vec<u8>,
}

pub(crate) fn model_type(kind: image_header::ImageType) -> ImageType {
    match kind {
        image_header::ImageType::Png => ImageType::Png,
        image_header::ImageType::Jpeg => ImageType::Jpeg,
        image_header::ImageType::Gif => ImageType::Gif,
        image_header::ImageType::Webp => ImageType::Webp,
        image_header::ImageType::Svg => ImageType::Svg,
    }
}

pub(crate) fn mime(kind: ImageType) -> &'static str {
    match kind {
        ImageType::Png => "image/png",
        ImageType::Jpeg => "image/jpeg",
        ImageType::Gif => "image/gif",
        ImageType::Webp => "image/webp",
        ImageType::Svg => "image/svg+xml",
    }
}

pub(crate) fn parse_mime(text: &str) -> Option<ImageType> {
    image_header::ImageType::parse(text).map(model_type)
}

pub fn sha256(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn is_hash(text: &str) -> bool {
    text.len() == 64
        && text
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn check_image(bytes: &[u8], kind: Option<ImageType>) -> Option<String> {
    let header: Option<ImageHeader> = read_image_header(bytes);
    let Some(header) =
        header.filter(|header| kind.is_none_or(|kind| model_type(header.kind) == kind))
    else {
        return Some("is not the image type it claims".to_owned());
    };
    if header.width * header.height > IMAGE_PIXEL_LIMIT as f64 {
        return Some(format!(
            "is {}×{} pixels",
            js_number(header.width),
            js_number(header.height)
        ));
    }
    None
}

pub(crate) fn image_hashes(shapes: &[&Shape]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for shape in shapes {
        if let Shape::Image(image) = shape
            && let Some(id) = &image.asset_id
            && seen.insert(id.clone())
        {
            out.push(id.clone());
        }
    }
    out
}

pub(crate) struct Collected {
    pub(crate) images: Vec<StoredImage>,
    pub(crate) missing: Vec<String>,
}

pub(crate) fn collect_images(
    shapes: &[&Shape],
    mut read_image: impl FnMut(&str) -> Option<Vec<u8>>,
) -> Collected {
    let mut images = Vec::new();
    let mut lost = HashSet::new();
    for hash in image_hashes(shapes) {
        let found = read_image(&hash)
            .and_then(|bytes| read_image_header(&bytes).map(|header| (header, bytes)));
        match found {
            Some((header, bytes)) => images.push(StoredImage {
                hash,
                kind: model_type(header.kind),
                bytes,
            }),
            None => {
                lost.insert(hash);
            }
        }
    }
    let missing = shapes
        .iter()
        .filter_map(|shape| match shape {
            Shape::Image(image) if image.asset_id.as_ref().is_some_and(|id| lost.contains(id)) => {
                Some(image.base.name.clone().unwrap_or_default())
            }
            _ => None,
        })
        .collect();
    Collected { images, missing }
}

pub(crate) fn relink(
    shapes: &mut [Shape],
    held: &[StoredImage],
    mut has_image: impl FnMut(&str) -> bool,
) {
    let mut kept: HashSet<String> = held.iter().map(|image| image.hash.clone()).collect();
    let refs: Vec<&Shape> = shapes.iter().collect();
    for hash in image_hashes(&refs) {
        if !kept.contains(&hash) && has_image(&hash) {
            kept.insert(hash);
        }
    }
    for shape in shapes {
        if let Shape::Image(image) = shape
            && image.asset_id.as_ref().is_some_and(|id| !kept.contains(id))
        {
            image.asset_id = None;
        }
    }
}

const FORGIVING: GeneralPurpose = GeneralPurpose::new(
    &alphabet::STANDARD,
    GeneralPurposeConfig::new()
        .with_decode_padding_mode(DecodePaddingMode::RequireNone)
        .with_decode_allow_trailing_bits(true),
);

pub(crate) fn encode_base64(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub(crate) fn decode_base64(text: &str) -> Option<Vec<u8>> {
    let text: String = text
        .chars()
        .filter(|c| !matches!(c, '\t' | '\n' | '\u{c}' | '\r' | ' '))
        .collect();
    let body = if text.len().is_multiple_of(4) {
        text.strip_suffix("==")
            .or_else(|| text.strip_suffix('='))
            .unwrap_or(&text)
    } else {
        &text
    };
    if body.contains('=') || body.len() % 4 == 1 {
        return None;
    }
    FORGIVING.decode(body).ok()
}
