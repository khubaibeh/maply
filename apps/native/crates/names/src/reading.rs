use std::cmp::Ordering;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

struct Item<I> {
    id: I,
    x: f64,
    y: f64,
    height: f64,
    at: usize,
}

fn by(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}

fn median(sorted: &[f64]) -> f64 {
    let mid = sorted.len() / 2;
    if sorted.len().is_multiple_of(2) {
        (sorted[mid - 1] + sorted[mid]) / 2.0
    } else {
        sorted[mid]
    }
}

fn flush<I>(line: &mut Vec<Item<I>>, out: &mut Vec<I>) {
    line.sort_by(|a, b| by(a.x, b.x).then(by(a.y, b.y)).then(a.at.cmp(&b.at)));
    out.extend(line.drain(..).map(|item| item.id));
}

pub fn reading_order<I>(placed: impl IntoIterator<Item = (I, Rect)>) -> Vec<I> {
    let mut items: Vec<Item<I>> = placed
        .into_iter()
        .enumerate()
        .map(|(at, (id, rect))| Item {
            id,
            x: rect.x + rect.width / 2.0,
            y: rect.y + rect.height / 2.0,
            height: rect.height,
            at,
        })
        .collect();
    items.sort_by(|a, b| by(a.y, b.y).then(by(a.x, b.x)).then(a.at.cmp(&b.at)));
    let mut out = Vec::with_capacity(items.len());
    let mut line = Vec::new();
    let mut heights: Vec<f64> = Vec::new();
    let mut sum = 0.0;
    for item in items {
        if !line.is_empty() && (item.y - sum / line.len() as f64).abs() > median(&heights) / 2.0 {
            flush(&mut line, &mut out);
            heights.clear();
            sum = 0.0;
        }
        heights.insert(
            heights.partition_point(|height| *height <= item.height),
            item.height,
        );
        sum += item.y;
        line.push(item);
    }
    flush(&mut line, &mut out);
    out
}
