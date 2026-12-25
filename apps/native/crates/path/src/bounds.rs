use kurbo::{CubicBez, Point, QuadBez, Rect};
use mappd_geom::bezier::{cubic_box, empty_box, include, quad_box};
use mappd_model::doc::{Node, PathData, Segment};

use crate::records::identical;

pub const CHUNK_BYTES: usize = 16_384;

pub const SEGMENT_BYTES: usize = 50;

pub const CHUNK_SEGMENTS: usize = CHUNK_BYTES / SEGMENT_BYTES;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Entry {
    pub at: Point,
    pub start: Point,
    pub current: bool,
}

impl Entry {
    pub const START: Self = Self {
        at: Point::ZERO,
        start: Point::ZERO,
        current: false,
    };
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ChunkSummary {
    pub entry: Entry,
    pub exit: Entry,
    pub bounds: Rect,
    pub anchors: Rect,
    pub spans: usize,
}

struct Walk {
    at: Point,
    start: Point,
    current: bool,
    bounds: Rect,
    anchors: Rect,
    spans: usize,
}

impl Walk {
    fn begin(&mut self, p: Point) {
        self.at = p;
        self.start = p;
        self.current = true;
        self.anchors = include(self.anchors, p);
    }

    fn record(&mut self, node: &Node) {
        let [p0, p1, p2] = node.points;
        match node.segment {
            Segment::Move => self.begin(p0),
            Segment::Line if !self.current => self.begin(p0),
            Segment::Line => {
                self.spans += 1;
                self.bounds = include(include(self.bounds, self.at), p0);
                self.anchors = include(self.anchors, p0);
                self.at = p0;
            }
            Segment::Cubic => {
                if !self.current {
                    self.begin(p0);
                }
                self.spans += 1;
                self.bounds = cubic_box(&CubicBez::new(self.at, p0, p1, p2), self.bounds);
                self.anchors = include(self.anchors, p2);
                self.at = p2;
            }
            Segment::Quad => {
                if !self.current {
                    self.begin(p0);
                }
                self.spans += 1;
                self.bounds = quad_box(&QuadBez::new(self.at, p0, p1), self.bounds);
                self.anchors = include(self.anchors, p1);
                self.at = p1;
            }
            Segment::Close if self.current => self.at = self.start,
            Segment::Close => {}
        }
    }
}

pub fn chunk_summary(records: &[Node], entry: Entry) -> ChunkSummary {
    let mut walk = Walk {
        at: entry.at,
        start: entry.start,
        current: entry.current,
        bounds: empty_box(),
        anchors: empty_box(),
        spans: 0,
    };
    for node in records {
        walk.record(node);
    }
    ChunkSummary {
        entry,
        exit: Entry {
            at: walk.at,
            start: walk.start,
            current: walk.current,
        },
        bounds: walk.bounds,
        anchors: walk.anchors,
        spans: walk.spans,
    }
}

fn widen(into: Rect, by: Rect) -> Rect {
    Rect::new(
        if by.x0 < into.x0 { by.x0 } else { into.x0 },
        if by.y0 < into.y0 { by.y0 } else { into.y0 },
        if by.x1 > into.x1 { by.x1 } else { into.x1 },
        if by.y1 > into.y1 { by.y1 } else { into.y1 },
    )
}

fn total(summaries: &[ChunkSummary]) -> Rect {
    let mut bounds = empty_box();
    let mut anchors = empty_box();
    let mut spans = 0;
    for summary in summaries {
        spans += summary.spans;
        bounds = widen(bounds, summary.bounds);
        anchors = widen(anchors, summary.anchors);
    }
    if spans == 0 {
        bounds = anchors;
    }
    if bounds.x0 == f64::INFINITY {
        Rect::ZERO
    } else {
        bounds
    }
}

#[derive(Clone, Debug)]
struct Cached {
    records: Vec<Node>,
    summary: ChunkSummary,
}

#[derive(Clone, Debug, Default)]
pub struct BoundsCache {
    chunks: Vec<Cached>,
    summaries: Vec<ChunkSummary>,
    walked: usize,
}

impl BoundsCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn summaries(&mut self, path: &PathData) -> &[ChunkSummary] {
        let windows = path.nodes.chunks(CHUNK_SEGMENTS);
        self.chunks.truncate(windows.len());
        self.summaries.clear();
        let mut entry = Entry::START;
        for (i, records) in windows.enumerate() {
            let fresh = match self.chunks.get(i) {
                Some(cached) => {
                    !(cached.summary.entry == entry && identical(&cached.records, records))
                }
                None => true,
            };
            if fresh {
                self.walked += 1;
                let cached = Cached {
                    records: records.to_vec(),
                    summary: chunk_summary(records, entry),
                };
                match self.chunks.get_mut(i) {
                    Some(slot) => *slot = cached,
                    None => self.chunks.push(cached),
                }
            }
            let summary = self.chunks[i].summary;
            self.summaries.push(summary);
            entry = summary.exit;
        }
        &self.summaries
    }

    pub fn bounds(&mut self, path: &PathData) -> Rect {
        total(self.summaries(path))
    }

    pub fn span_count(&mut self, path: &PathData) -> usize {
        self.summaries(path)
            .iter()
            .map(|summary| summary.spans)
            .sum()
    }

    pub fn walked(&self) -> usize {
        self.walked
    }
}

pub fn path_bounds(path: &PathData) -> Rect {
    let summaries: Vec<ChunkSummary> = {
        let mut entry = Entry::START;
        path.nodes
            .chunks(CHUNK_SEGMENTS)
            .map(|records| {
                let summary = chunk_summary(records, entry);
                entry = summary.exit;
                summary
            })
            .collect()
    };
    total(&summaries)
}
