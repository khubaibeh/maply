use mappd_model::doc::Segment;

pub const MODE_BITS: u8 = 3;

pub const ALIAS_BIT: u8 = 4;

pub const RESERVED_META: u8 = 0xf8;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Mode {
    Unspecified,
    Corner,
    Smooth,
    Symmetric,
}

impl Mode {
    pub const fn of(meta: u8) -> Self {
        match meta & MODE_BITS {
            0 => Self::Unspecified,
            1 => Self::Corner,
            2 => Self::Smooth,
            _ => Self::Symmetric,
        }
    }

    pub const fn bits(self) -> u8 {
        match self {
            Self::Unspecified => 0,
            Self::Corner => 1,
            Self::Smooth => 2,
            Self::Symmetric => 3,
        }
    }

    pub const fn linked(self) -> bool {
        matches!(self, Self::Smooth | Self::Symmetric)
    }

    pub const fn effective(self) -> Self {
        match self {
            Self::Unspecified => Self::Corner,
            mode => mode,
        }
    }
}

pub const fn end_slot(segment: Segment) -> usize {
    match segment {
        Segment::Cubic => 2,
        Segment::Quad => 1,
        Segment::Move | Segment::Line | Segment::Close => 0,
    }
}

pub const fn point_count(segment: Segment) -> usize {
    match segment {
        Segment::Move | Segment::Line => 1,
        Segment::Cubic => 3,
        Segment::Quad => 2,
        Segment::Close => 0,
    }
}

pub const fn is_span(segment: Segment) -> bool {
    matches!(segment, Segment::Line | Segment::Cubic | Segment::Quad)
}
