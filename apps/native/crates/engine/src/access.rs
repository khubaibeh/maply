use mappd_model::engine::{EditError, EngineMode};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Need {
    Read,
    Point,
    Select,
    Edit,
}

#[derive(Debug, Default)]
pub(crate) struct Access {
    mode: EngineMode,
}

impl Access {
    pub(crate) fn mode(&self) -> EngineMode {
        self.mode
    }

    pub(crate) fn set(&mut self, mode: EngineMode) {
        if self.mode != EngineMode::Closed {
            self.mode = mode;
        }
    }

    pub(crate) fn close(&mut self) {
        self.mode = EngineMode::Closed;
    }

    pub(crate) fn check(&self, need: Need) -> Result<(), EditError> {
        match (self.mode, need) {
            (EngineMode::Closed, _) => Err(EditError::Closed),
            (EngineMode::Ready, _)
            | (EngineMode::ReadOnly, Need::Read | Need::Point | Need::Select) => Ok(()),
            (EngineMode::ReadOnly, Need::Edit) => Err(EditError::ReadOnly),
            (EngineMode::Loading, Need::Read) => Ok(()),
            (EngineMode::Loading, _) => Err(EditError::Loading),
        }
    }
}
