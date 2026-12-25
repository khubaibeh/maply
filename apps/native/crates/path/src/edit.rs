use std::collections::{HashMap, HashSet};

use mappd_model::doc::PathData;

use crate::records::identical;
use crate::topology::{Patch, PathQuery};

pub const BEND_GAIN_LIMIT: f64 = 8.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum EditProblem {
    PointGone,
    NoHandle,
    NoSegment,
    NoDirection,
    SegmentGone,
    NearEnd,
    OutsideSegment,
    NeedsTwoSides,
    TwoEnds,
    ContourClosed,
    ContourEmpty,
    PointNoSegment,
    NotEditing,
    SelectTwoPoints,
    Locked,
    Hidden,
    SelectPoint,
    SelectOnePoint,
    SelectOneSegment,
    SelectSegment,
    AlreadyCurve,
    AlreadyCurves,
    AlreadyStraight,
    SelectPointOrSegment,
    OneOpenContour,
    OneOpenEnd,
    NotANumber,
    SelectHandle,
    NoIncoming,
    NoOutgoing,
    NotPath,
}

impl EditProblem {
    pub const fn key(self) -> &'static str {
        match self {
            Self::PointGone => "point-gone",
            Self::NoHandle => "no-handle",
            Self::NoSegment => "no-segment",
            Self::NoDirection => "no-direction",
            Self::SegmentGone => "segment-gone",
            Self::NearEnd => "near-end",
            Self::OutsideSegment => "outside-segment",
            Self::NeedsTwoSides => "needs-two-sides",
            Self::TwoEnds => "two-ends",
            Self::ContourClosed => "contour-closed",
            Self::ContourEmpty => "contour-empty",
            Self::PointNoSegment => "point-no-segment",
            Self::NotEditing => "not-editing",
            Self::SelectTwoPoints => "select-two-points",
            Self::Locked => "locked",
            Self::Hidden => "hidden",
            Self::SelectPoint => "select-point",
            Self::SelectOnePoint => "select-one-point",
            Self::SelectOneSegment => "select-one-segment",
            Self::SelectSegment => "select-segment",
            Self::AlreadyCurve => "already-curve",
            Self::AlreadyCurves => "already-curves",
            Self::AlreadyStraight => "already-straight",
            Self::SelectPointOrSegment => "select-point-or-segment",
            Self::OneOpenContour => "one-open-contour",
            Self::OneOpenEnd => "one-open-end",
            Self::NotANumber => "not-a-number",
            Self::SelectHandle => "select-handle",
            Self::NoIncoming => "no-incoming",
            Self::NoOutgoing => "no-outgoing",
            Self::NotPath => "not-path",
        }
    }

    pub const fn text(self) -> &'static str {
        match self {
            Self::PointGone => "That point is gone",
            Self::NoHandle => "That side has no handle",
            Self::NoSegment => "That side has no segment",
            Self::NoDirection => "No usable direction here",
            Self::SegmentGone => "That segment is gone",
            Self::NearEnd => "Too close to an end to bend",
            Self::OutsideSegment => "Pick a spot inside the segment",
            Self::NeedsTwoSides => "This point needs a segment on each side",
            Self::TwoEnds => "Select exactly two open ends",
            Self::ContourClosed => "This contour is closed",
            Self::ContourEmpty => "This contour has no segment",
            Self::PointNoSegment => "That point has no segment",
            Self::NotEditing => "Not editing points",
            Self::SelectTwoPoints => "Select 2 or more points",
            Self::Locked => "Unlock the path to edit points",
            Self::Hidden => "Show the path to edit points",
            Self::SelectPoint => "Select a point first",
            Self::SelectOnePoint => "Select one point first",
            Self::SelectOneSegment => "Select one segment first",
            Self::SelectSegment => "Select a segment first",
            Self::AlreadyCurve => "Already a curve. Drag it to bend.",
            Self::AlreadyCurves => "Already curves. Drag one to bend it.",
            Self::AlreadyStraight => "These segments are straight",
            Self::SelectPointOrSegment => "Select a point or segment first",
            Self::OneOpenContour => "Select points on one open contour",
            Self::OneOpenEnd => "Select one open end",
            Self::NotANumber => "Enter a number",
            Self::SelectHandle => "Select a handle first",
            Self::NoIncoming => "This point has no incoming segment",
            Self::NoOutgoing => "This point has no outgoing segment",
            Self::NotPath => "Only paths have points",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Remap {
    Same,
    Insert {
        at: usize,
    },
    Shift {
        after: Vec<usize>,
    },
    Range {
        from: usize,
        to: usize,
        delta: isize,
        keys: HashMap<usize, usize>,
    },
    Chain(Box<Remap>, Box<Remap>),
}

pub(crate) fn shift_key(after: &[usize], key: usize) -> usize {
    key + after.iter().filter(|z| key > **z).count()
}

impl Remap {
    pub fn apply(&self, key: usize) -> Option<usize> {
        match self {
            Self::Same => Some(key),
            Self::Insert { at } => Some(if key >= *at { key + 1 } else { key }),
            Self::Shift { after } => Some(shift_key(after, key)),
            Self::Range {
                from,
                to,
                delta,
                keys,
            } => {
                if key < *from {
                    Some(key)
                } else if key >= *to {
                    key.checked_add_signed(*delta)
                } else {
                    keys.get(&key).copied()
                }
            }
            Self::Chain(first, next) => next.apply(first.apply(key)?),
        }
    }

    pub(crate) fn then(self, next: Remap) -> Remap {
        Self::Chain(Box::new(self), Box::new(next))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Changed {
    pub path: PathData,
    pub remap: Remap,
    pub nodes: Vec<usize>,
    pub segments: Vec<usize>,
    pub focus: Option<usize>,
    pub fallback: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EditResult {
    Unchanged,
    Rejected(EditProblem),
    Changed(Changed),
}

impl EditResult {
    pub fn changed(self) -> Option<Changed> {
        match self {
            Self::Changed(changed) => Some(changed),
            Self::Unchanged | Self::Rejected(_) => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Coupling {
    Linked,
    Independent,
}

pub(crate) fn patched(
    patch: Patch<'_, '_>,
    nodes: Vec<usize>,
    segments: Vec<usize>,
    focus: Option<usize>,
) -> EditResult {
    let base = patch.base().path();
    let path = patch.build();
    if identical(&path.nodes, &base.nodes) {
        return EditResult::Unchanged;
    }
    EditResult::Changed(Changed {
        path,
        remap: Remap::Same,
        nodes,
        segments,
        focus,
        fallback: false,
    })
}

pub(crate) fn chain(first: Changed, next: EditResult) -> EditResult {
    match next {
        EditResult::Rejected(_) => next,
        EditResult::Unchanged => EditResult::Changed(first),
        EditResult::Changed(next) => EditResult::Changed(Changed {
            remap: first.remap.then(next.remap),
            ..next
        }),
    }
}

pub(crate) fn unique(keys: impl IntoIterator<Item = usize>) -> Vec<usize> {
    let mut seen = HashSet::new();
    keys.into_iter().filter(|key| seen.insert(*key)).collect()
}

pub(crate) fn neighbours(view: &impl PathQuery, nodes: &[usize]) -> Vec<usize> {
    let mut out = Vec::with_capacity(nodes.len() * 3);
    for &node in nodes {
        out.push(node);
        if let Some((from, _)) = view.incoming(node).and_then(|a| view.ends(a)) {
            out.push(from);
        }
        if let Some((_, to)) = view.outgoing(node).and_then(|b| view.ends(b)) {
            out.push(to);
        }
    }
    out
}
