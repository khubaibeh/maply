use std::ops::{BitAnd, BitOr, BitOrAssign};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Topics(u16);

impl Topics {
    pub const NONE: Topics = Topics(0);
    pub const DOC: Topics = Topics(1);
    pub const SELECTION: Topics = Topics(2);
    pub const SUMMARY: Topics = Topics(4);
    pub const CAMERA: Topics = Topics(8);
    pub const HOVER: Topics = Topics(16);
    pub const GESTURE: Topics = Topics(32);
    pub const ROWS: Topics = Topics(64);
    pub const GRID: Topics = Topics(128);
    pub const RESOURCES: Topics = Topics(256);
    pub const ACCESS: Topics = Topics(512);
    pub const POINTS: Topics = Topics(1024);
    pub const KEYS: Topics = Topics(2048);
    pub const ALL: Topics = Topics(4095);

    pub fn bits(self) -> u16 {
        self.0
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub fn intersects(self, other: Topics) -> bool {
        self.0 & other.0 != 0
    }
}

impl BitOr for Topics {
    type Output = Topics;

    fn bitor(self, other: Topics) -> Topics {
        Topics(self.0 | other.0)
    }
}

impl BitOrAssign for Topics {
    fn bitor_assign(&mut self, other: Topics) {
        self.0 |= other.0;
    }
}

impl BitAnd for Topics {
    type Output = Topics;

    fn bitand(self, other: Topics) -> Topics {
        Topics(self.0 & other.0)
    }
}
