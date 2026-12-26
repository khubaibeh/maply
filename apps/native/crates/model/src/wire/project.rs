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
