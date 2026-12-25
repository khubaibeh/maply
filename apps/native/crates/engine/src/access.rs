use std::fmt;

use mappd_model::doc::ElementId;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mode {
    Loading,
    Ready,
    ReadOnly,
    Closed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Need {
    Read,
    Point,
    Select,
    Edit,
}

#[derive(Clone, Debug, PartialEq)]
pub enum EditError {
    Locked(Vec<ElementId>),
    ReadOnly,
    Loading,
    Closed,
    Busy,
    Stale,
    Invalid(InvalidReason),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum GridLimit {
    Columns,
    Cells,
}

#[derive(Clone, Debug, PartialEq)]
pub enum InvalidReason {
    Missing(ElementId),
    Duplicate(ElementId),
    Members,
    EmptySelection,
    OrderCollision,
    ZeroSize,
    NoRoom,
    NoTurn,
    GridRange,
    GridLimit(GridLimit),
    KeyColumn,
    Payload(usize),
}

impl fmt::Display for EditError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            EditError::Locked(ids) => write!(f, "{} shapes are locked", ids.len()),
            EditError::ReadOnly => f.write_str("the project is read-only"),
            EditError::Loading => f.write_str("the project is loading"),
            EditError::Closed => f.write_str("the engine is closed"),
            EditError::Busy => f.write_str("the engine is busy"),
            EditError::Stale => f.write_str("the edit is stale"),
            EditError::Invalid(reason) => write!(f, "invalid edit: {reason:?}"),
        }
    }
}

impl std::error::Error for EditError {}

#[derive(Debug)]
pub(crate) struct Access {
    mode: Mode,
}

impl Access {
    pub(crate) fn new() -> Access {
        Access {
            mode: Mode::Loading,
        }
    }

    pub(crate) fn mode(&self) -> Mode {
        self.mode
    }

    pub(crate) fn set(&mut self, mode: Mode) {
        if self.mode != Mode::Closed {
            self.mode = mode;
        }
    }

    pub(crate) fn close(&mut self) {
        self.mode = Mode::Closed;
    }

    pub(crate) fn check(&self, need: Need) -> Result<(), EditError> {
        match (self.mode, need) {
            (Mode::Closed, _) => Err(EditError::Closed),
            (Mode::Ready, _) | (Mode::ReadOnly, Need::Read | Need::Point | Need::Select) => Ok(()),
            (Mode::ReadOnly, Need::Edit) => Err(EditError::ReadOnly),
            (Mode::Loading, Need::Read) => Ok(()),
            (Mode::Loading, _) => Err(EditError::Loading),
        }
    }
}
