use mappd_theme::{Css, Theme};
use rune::Pixels;
use tiny_skia::{Color, Paint, PathBuilder, Pixmap, Rect, Transform};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub background: Css,
    pub dot: Css,
    pub marks: Css,
    pub edge: Css,
    pub shadow: Css,
}

impl Look {
    pub const DEFAULT: Look = Look {
        background: Css::hex(0xf7f7f7),
        dot: Css::hex(0xe3e3e3),
        marks: Css::hex(0x8a8a8a),
        edge: Css::rgba(0, 0, 0, 0.08),
        shadow: Css::rgba(0, 0, 0, 0.06),
    };

    pub fn of(theme: &Theme) -> Look {
        let raw = theme.raw;
        Look {
            background: raw.stage,
            dot: raw.stage_dot,
            marks: raw.muted,
            edge: raw.paper_edge,
            shadow: raw.paper_shadow,
        }
    }
}

pub fn skia_color(css: Css) -> Color {
    Color::from_rgba8(
        (css.rgb >> 16) as u8,
        (css.rgb >> 8) as u8,
        css.rgb as u8,
        (css.alpha * 255.0).round().clamp(0.0, 255.0) as u8,
    )
}

fn paint(css: Css) -> Paint<'static> {
    let mut paint = Paint::default();
    paint.set_color(skia_color(css));
    paint.anti_alias = true;
    paint
}

fn straight(pixmap: &Pixmap) -> Pixels {
    let rgba = pixmap
        .pixels()
        .iter()
        .flat_map(|p| {
            let c = p.demultiply();
            [c.red(), c.green(), c.blue(), c.alpha()]
        })
        .collect();
    Pixels::from_rgba(pixmap.width(), pixmap.height(), rgba)
}

pub fn dot_cell(dpr: f64) -> u32 {
    (16.0 * dpr).round().max(2.0) as u32
}

pub fn checker_cell(dpr: f64) -> u32 {
    (6.0 * dpr).round().max(1.0) as u32
}

fn dots(look: Look, dpr: f64) -> Pixmap {
    let cell = dot_cell(dpr);
    let mut pixmap = Pixmap::new(cell, cell).expect("dot cell is at least 2 px");
    pixmap.fill(skia_color(look.background));
    let half = cell as f32 / 2.0;
    if let Some(circle) = PathBuilder::from_circle(half, half, dpr as f32) {
        pixmap.fill_path(
            &circle,
            &paint(look.dot),
            tiny_skia::FillRule::Winding,
            Transform::identity(),
            None,
        );
    }
    pixmap
}

fn checker(look: Look, dpr: f64) -> Pixmap {
    let cell = checker_cell(dpr);
    let mut pixmap = Pixmap::new(cell * 2, cell * 2).expect("checker cell is at least 1 px");
    pixmap.fill(skia_color(look.background));
    let c = cell as f32;
    let mut edge = paint(look.edge);
    edge.anti_alias = false;
    for (x, y) in [(0.0, 0.0), (c, c)] {
        if let Some(rect) = Rect::from_xywh(x, y, c, c) {
            pixmap.fill_rect(rect, &edge, Transform::identity(), None);
        }
    }
    pixmap
}

#[derive(Clone, Debug)]
pub struct Patterns {
    pub dot_cell: u32,
    pub dots: Pixels,
    pub checker_cell: u32,
    pub checker: Pixels,
}

impl Patterns {
    pub fn new(look: Look, dpr: f64) -> Patterns {
        Patterns {
            dot_cell: dot_cell(dpr),
            dots: straight(&dots(look, dpr)),
            checker_cell: checker_cell(dpr) * 2,
            checker: straight(&checker(look, dpr)),
        }
    }
}
