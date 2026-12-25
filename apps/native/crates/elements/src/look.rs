use mappd_model::doc::ShapeKind;
use mappd_theme::Icon;

pub const KINDS: [ShapeKind; 5] = [
    ShapeKind::Rect,
    ShapeKind::Circle,
    ShapeKind::Path,
    ShapeKind::Text,
    ShapeKind::Image,
];

pub fn kind_icon(kind: ShapeKind) -> Icon {
    match kind {
        ShapeKind::Rect => Icon::Rect,
        ShapeKind::Circle => Icon::Circle,
        ShapeKind::Path => Icon::Path,
        ShapeKind::Text => Icon::Text,
        ShapeKind::Image => Icon::Image,
    }
}

pub fn kind_name(kind: ShapeKind) -> &'static str {
    match kind {
        ShapeKind::Rect => "Rectangle",
        ShapeKind::Circle => "Circle",
        ShapeKind::Path => "Path",
        ShapeKind::Text => "Text",
        ShapeKind::Image => "Image",
    }
}

pub fn grouped(n: usize) -> String {
    let digits = n.to_string();
    let lead = digits.len() % 3;
    digits
        .chars()
        .enumerate()
        .flat_map(|(i, c)| {
            let comma = i > 0 && (i + 3 - lead).is_multiple_of(3);
            comma.then_some(',').into_iter().chain([c])
        })
        .collect()
}

pub fn short_count(n: usize) -> String {
    match n {
        0..1000 => n.to_string(),
        1000..10_000 => format!("{:.1}k", (n / 100) as f64 / 10.0),
        _ => format!("{}k", n / 1000),
    }
}

pub fn unnamed(name: &str) -> &str {
    match name.is_empty() {
        true => "Unnamed",
        false => name,
    }
}

pub fn marked(name: &str, search: &str) -> Option<(usize, usize)> {
    let needle = search.trim().to_lowercase();
    if needle.is_empty() {
        return None;
    }
    let lower = name.to_lowercase();
    if lower.len() != name.len() {
        return None;
    }
    lower.find(&needle).map(|at| (at, at + needle.len()))
}
