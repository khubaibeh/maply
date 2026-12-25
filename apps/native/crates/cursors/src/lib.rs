mod raster;

use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Default,
    Plus,
    Pen,
    PenClose,
    PenContinue,
    PenLast,
    Text,
    Hand,
    Grabbing,
    AllScroll,
    ResizeHorizontal,
    ResizeVertical,
    ResizeDiagonalDown,
    ResizeDiagonalUp,
    TurnNw,
    TurnNe,
    TurnSw,
    TurnSe,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Fallback {
    Default,
    Crosshair,
    Pointer,
    Move,
    Text,
    Grab,
    Grabbing,
    AllScroll,
    ResizeEw,
    ResizeNs,
    ResizeNwse,
    ResizeNesw,
    Alias,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Handle {
    N,
    S,
    E,
    W,
    Nw,
    Ne,
    Sw,
    Se,
}

impl Kind {
    pub const ALL: [Kind; 18] = [
        Kind::Default,
        Kind::Plus,
        Kind::Pen,
        Kind::PenClose,
        Kind::PenContinue,
        Kind::PenLast,
        Kind::Text,
        Kind::Hand,
        Kind::Grabbing,
        Kind::AllScroll,
        Kind::ResizeHorizontal,
        Kind::ResizeVertical,
        Kind::ResizeDiagonalDown,
        Kind::ResizeDiagonalUp,
        Kind::TurnNw,
        Kind::TurnNe,
        Kind::TurnSw,
        Kind::TurnSe,
    ];

    pub fn resize(handle: Handle, degrees: f64) -> Kind {
        match handle.turned(degrees) {
            Handle::E | Handle::W => Kind::ResizeHorizontal,
            Handle::N | Handle::S => Kind::ResizeVertical,
            Handle::Nw | Handle::Se => Kind::ResizeDiagonalDown,
            Handle::Ne | Handle::Sw => Kind::ResizeDiagonalUp,
        }
    }

    pub fn turn(dx: f64, dy: f64) -> Kind {
        match (dy < 0.0, dx < 0.0) {
            (true, true) => Kind::TurnNw,
            (true, false) => Kind::TurnNe,
            (false, true) => Kind::TurnSw,
            (false, false) => Kind::TurnSe,
        }
    }

    pub fn hotspot(self) -> [f32; 2] {
        match self {
            Kind::Default => [5.0, 1.0],
            Kind::Pen | Kind::PenClose | Kind::PenContinue | Kind::PenLast => [0.0, 0.0],
            Kind::Hand => [10.0, 8.0],
            _ => [10.0, 10.0],
        }
    }

    pub fn fallback(self) -> Fallback {
        match self {
            Kind::Default => Fallback::Default,
            Kind::Plus | Kind::Pen => Fallback::Crosshair,
            Kind::PenClose | Kind::PenContinue => Fallback::Pointer,
            Kind::PenLast => Fallback::Move,
            Kind::Text => Fallback::Text,
            Kind::Hand => Fallback::Grab,
            Kind::Grabbing => Fallback::Grabbing,
            Kind::AllScroll => Fallback::AllScroll,
            Kind::ResizeHorizontal => Fallback::ResizeEw,
            Kind::ResizeVertical => Fallback::ResizeNs,
            Kind::ResizeDiagonalDown => Fallback::ResizeNwse,
            Kind::ResizeDiagonalUp => Fallback::ResizeNesw,
            Kind::TurnNw | Kind::TurnNe | Kind::TurnSw | Kind::TurnSe => Fallback::Alias,
        }
    }
}

impl Handle {
    const RING: [Handle; 8] = [
        Handle::E,
        Handle::Se,
        Handle::S,
        Handle::Sw,
        Handle::W,
        Handle::Nw,
        Handle::N,
        Handle::Ne,
    ];

    fn ring_index(self) -> usize {
        match self {
            Handle::E => 0,
            Handle::Se => 1,
            Handle::S => 2,
            Handle::Sw => 3,
            Handle::W => 4,
            Handle::Nw => 5,
            Handle::N => 6,
            Handle::Ne => 7,
        }
    }

    pub fn turned(self, degrees: f64) -> Handle {
        let steps = (degrees / 45.0 + 0.5).floor().rem_euclid(8.0) as usize;
        Self::RING[(self.ring_index() + steps) % 8]
    }
}

const POINTS: f32 = 24.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scale(f32);

impl Scale {
    pub const MAX: f32 = 256.0 / POINTS;

    pub fn parse(factor: f32) -> Option<Scale> {
        (factor.is_finite() && factor > 0.0 && factor <= Self::MAX).then_some(Scale(factor))
    }

    pub fn get(self) -> f32 {
        self.0
    }

    fn side(self) -> u32 {
        (POINTS * self.0).round().max(1.0) as u32
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Bitmap {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    pub hot: [u32; 2],
    pub scale: f32,
}

#[derive(Default)]
pub struct Cursors {
    cache: HashMap<(Kind, u32), Arc<Bitmap>>,
}

impl Cursors {
    pub fn new() -> Cursors {
        Cursors::default()
    }

    pub fn bitmap(&mut self, kind: Kind, scale: Scale) -> Arc<Bitmap> {
        self.cache
            .entry((kind, scale.0.to_bits()))
            .or_insert_with(|| Arc::new(draw(kind, scale)))
            .clone()
    }
}

fn draw(kind: Kind, scale: Scale) -> Bitmap {
    let side = scale.side();
    let [x, y] = kind.hotspot();
    let hot = [x, y].map(|v| ((v * scale.0).round() as u32).min(side - 1));
    Bitmap {
        width: side,
        height: side,
        rgba: raster::render(&raster::source(kind), side),
        hot,
        scale: scale.0,
    }
}
