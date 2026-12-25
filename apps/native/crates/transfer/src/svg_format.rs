pub const SVG_FORMAT: u32 = 1;
pub const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";
pub(crate) const FONT_FAMILY: &str = "system-ui, sans-serif";
pub(crate) const LINE_STEP: f64 = 1.25;
pub(crate) const MISSING_FILL: &str = "#d8dbe2";
pub(crate) const MISSING_STROKE: &str = "#9aa0ac";

pub(crate) fn image_id(hash: &str) -> String {
    format!("mappd-img-{hash}")
}

pub(crate) fn clip_id(index: usize) -> String {
    format!("mappd-clip-{index}")
}

pub(crate) fn is_old_shape_id(id: &str) -> bool {
    id.strip_prefix("mappd-shape-")
        .is_some_and(|digits| !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()))
}

pub(crate) fn decode_meta(text: &str) -> Option<Vec<u8>> {
    text.bytes()
        .map(|b| (b'0'..=b'7').contains(&b).then(|| b - b'0'))
        .collect()
}
