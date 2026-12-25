use rune::Shadow;

use super::colors::{Css, Palette};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layer {
    pub x: f32,
    pub y: f32,
    pub blur: f32,
    pub spread: f32,
    pub color: Css,
    pub inset: bool,
}

impl Layer {
    pub const fn drop(y: f32, blur: f32, spread: f32, color: Css) -> Layer {
        Layer {
            x: 0.0,
            y,
            blur,
            spread,
            color,
            inset: false,
        }
    }

    pub const fn inset(y: f32, blur: f32, spread: f32, color: Css) -> Layer {
        Layer {
            x: 0.0,
            y,
            blur,
            spread,
            color,
            inset: true,
        }
    }

    pub fn shadow(self) -> Shadow {
        Shadow {
            x: self.x,
            y: self.y,
            blur: self.blur,
            spread: self.spread,
            color: self.color.color(),
            inset: self.inset,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Shadows {
    pub pop: Vec<Layer>,
    pub dialog: Vec<Layer>,
    pub shade: Vec<Layer>,
    pub segment_on: Vec<Layer>,
    pub small: Vec<Layer>,
}

const BLACK: fn(f32) -> Css = |alpha| Css::rgba(0, 0, 0, alpha);

pub fn light(colors: &Palette<Css>) -> Shadows {
    let pop = vec![
        Layer::drop(1.0, 2.0, 0.0, BLACK(0.05)),
        Layer::drop(4.0, 12.0, -4.0, BLACK(0.12)),
    ];
    build(
        colors,
        pop,
        vec![
            Layer::drop(2.0, 4.0, 0.0, BLACK(0.04)),
            Layer::drop(24.0, 48.0, -12.0, BLACK(0.22)),
        ],
        vec![
            Layer::inset(-2.0, 0.0, 0.0, colors.edge_key),
            Layer::drop(0.0, 0.0, 1.0, colors.border),
        ],
    )
}

pub fn dark(colors: &Palette<Css>) -> Shadows {
    let pop = vec![
        Layer::drop(1.0, 2.0, 0.0, BLACK(0.4)),
        Layer::drop(6.0, 16.0, -6.0, BLACK(0.55)),
    ];
    build(
        colors,
        pop,
        vec![Layer::drop(24.0, 60.0, -12.0, BLACK(0.7))],
        vec![
            Layer::drop(1.0, 0.0, 0.0, BLACK(0.5)),
            Layer::drop(1.0, 3.0, 0.0, BLACK(0.3)),
        ],
    )
}

fn build(
    colors: &Palette<Css>,
    pop: Vec<Layer>,
    dialog: Vec<Layer>,
    segment_on: Vec<Layer>,
) -> Shadows {
    let mut shade = pop.clone();
    shade.push(Layer::drop(0.0, 0.0, 1.0, colors.border));
    let small = vec![
        Layer::drop(1.0, 3.0, 0.0, BLACK(0.1)),
        Layer::drop(1.0, 2.0, -1.0, BLACK(0.1)),
    ];
    Shadows {
        pop,
        dialog,
        shade,
        segment_on,
        small,
    }
}
