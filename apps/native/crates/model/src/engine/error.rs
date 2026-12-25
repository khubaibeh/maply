use std::fmt;

use crate::doc::ElementId;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum ScaleProblem {
    NonFinite,
    Shear,
    ZeroAxis,
    Reflection,
    Singular,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GridLimit {
    Columns,
    Cells,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum InvalidReason {
    Missing(ElementId),
    Duplicate(ElementId),
    Members,
    EmptySelection,
    ForeignPrepare,
    OrderCollision,
    ZeroSize,
    NoRoom,
    NoTurn,
    GridRange,
    GridLimit(GridLimit),
    KeyColumn,
    Scale(ScaleProblem),
    Payload { bytes: usize },
    Defect,
    Edit(String),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum EditError {
    Locked(Vec<ElementId>),
    ReadOnly,
    Loading,
    Closed,
    Busy,
    Stale,
    Invalid(InvalidReason),
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EditError::Locked(ids) => write!(f, "{} locked elements", ids.len()),
            EditError::ReadOnly => f.write_str("read-only"),
            EditError::Loading => f.write_str("loading"),
            EditError::Closed => f.write_str("closed"),
            EditError::Busy => f.write_str("busy"),
            EditError::Stale => f.write_str("stale"),
            EditError::Invalid(reason) => write!(f, "invalid: {reason:?}"),
        }
    }
}

impl std::error::Error for EditError {}
