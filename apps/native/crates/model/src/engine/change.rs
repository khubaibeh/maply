#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Slice {
    Doc,
    Selection,
    Summary,
    Camera,
    Hover,
    Gesture,
    Rows,
    Grid,
    Resources,
    Access,
    Points,
    Keys,
}

impl Slice {
    pub const ALL: [Slice; 12] = [
        Slice::Doc,
        Slice::Selection,
        Slice::Summary,
        Slice::Camera,
        Slice::Hover,
        Slice::Gesture,
        Slice::Rows,
        Slice::Grid,
        Slice::Resources,
        Slice::Access,
        Slice::Points,
        Slice::Keys,
    ];

    const fn bit(self) -> u16 {
        1 << self as u16
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Changes(u16);

impl Changes {
    pub const NONE: Changes = Changes(0);
    pub const ALL: Changes = Changes((1 << Slice::ALL.len()) - 1);

    pub fn of(slices: &[Slice]) -> Changes {
        slices.iter().fold(Changes::NONE, |c, s| c.with(*s))
    }

    pub const fn with(self, slice: Slice) -> Changes {
        Changes(self.0 | slice.bit())
    }

    pub fn insert(&mut self, slice: Slice) {
        self.0 |= slice.bit();
    }

    pub fn merge(&mut self, other: Changes) {
        self.0 |= other.0;
    }

    pub const fn contains(self, slice: Slice) -> bool {
        self.0 & slice.bit() != 0
    }

    pub fn touches(self, slices: &[Slice]) -> bool {
        slices.iter().any(|s| self.contains(*s))
    }

    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    pub fn iter(self) -> impl Iterator<Item = Slice> {
        Slice::ALL.into_iter().filter(move |s| self.contains(*s))
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub struct Versions([u64; 12]);

impl Versions {
    pub fn get(&self, slice: Slice) -> u64 {
        self.0[slice as usize]
    }

    pub fn of(&self, slices: &[Slice]) -> u64 {
        slices.iter().map(|s| self.get(*s)).sum()
    }

    pub fn bump(&mut self, changes: Changes) {
        for slice in changes.iter() {
            self.0[slice as usize] += 1;
        }
    }
}
