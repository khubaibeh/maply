use std::borrow::Cow;

use resvg::{tiny_skia, usvg};

use crate::Kind;

const ARROW: &str = include_str!("../svg/cursor.svg");
const PLUS: &str = include_str!("../svg/cursor-plus.svg");
const PEN_NIB: &str = include_str!("../svg/pen-nib.svg");
const TEXT: &str = include_str!("../svg/cursor-text.svg");
const HAND: &str = include_str!("../svg/hand.svg");
const HAND_GRABBING: &str = include_str!("../svg/hand-grabbing.svg");
const ALL_SCROLL: &str = include_str!("../svg/all-scroll.svg");
const ARROW_HOR: &str = include_str!("../svg/arrow-hor.svg");
const ARROW_VERT: &str = include_str!("../svg/arrow-vert.svg");
const ARROW_OUT_1: &str = include_str!("../svg/arrow-out-1.svg");
const ARROW_OUT_2: &str = include_str!("../svg/arrow-out-2.svg");
const TURN: &str = include_str!("../svg/turn.svg");

const RING: &str =
    r#"<circle cx="206" cy="206" r="34" fill="white" stroke="black" stroke-width="16"/>"#;
const SLASH: &str = r#"<path d="M166 246L246 166" stroke="white" stroke-width="40" stroke-linecap="round"/><path d="M166 246L246 166" stroke="black" stroke-width="18" stroke-linecap="round"/>"#;
const CARET: &str = r#"<path d="M166 236L206 186L246 236" fill="none" stroke="white" stroke-width="40" stroke-linejoin="round"/><path d="M166 236L206 186L246 236" fill="none" stroke="black" stroke-width="18" stroke-linejoin="round"/>"#;

const MIRROR_X: &str = "matrix(-1 0 0 1 200 0)";
const MIRROR_Y: &str = "matrix(1 0 0 -1 0 200)";
const MIRROR_XY: &str = "matrix(-1 0 0 -1 200 200)";

pub(crate) fn source(kind: Kind) -> Cow<'static, str> {
    match kind {
        Kind::Default => ARROW.into(),
        Kind::Plus => PLUS.into(),
        Kind::Pen => PEN_NIB.into(),
        Kind::PenClose => badged(PEN_NIB, RING).into(),
        Kind::PenContinue => badged(PEN_NIB, SLASH).into(),
        Kind::PenLast => badged(PEN_NIB, CARET).into(),
        Kind::Text => TEXT.into(),
        Kind::Hand => HAND.into(),
        Kind::Grabbing => HAND_GRABBING.into(),
        Kind::AllScroll => ALL_SCROLL.into(),
        Kind::ResizeHorizontal => ARROW_HOR.into(),
        Kind::ResizeVertical => ARROW_VERT.into(),
        Kind::ResizeDiagonalDown => ARROW_OUT_1.into(),
        Kind::ResizeDiagonalUp => ARROW_OUT_2.into(),
        Kind::TurnNw => TURN.into(),
        Kind::TurnNe => flipped(TURN, MIRROR_X).into(),
        Kind::TurnSw => flipped(TURN, MIRROR_Y).into(),
        Kind::TurnSe => flipped(TURN, MIRROR_XY).into(),
    }
}

fn split(svg: &str) -> (&str, &str) {
    let body = svg
        .trim_end()
        .strip_suffix("</svg>")
        .expect("cursor svg ends with </svg>");
    let open = body
        .find("<svg")
        .and_then(|at| body[at..].find('>').map(|end| at + end + 1))
        .expect("cursor svg has an <svg> tag");
    body.split_at(open)
}

fn badged(svg: &str, badge: &str) -> String {
    let (open, inner) = split(svg);
    format!("{open}{inner}{badge}</svg>")
}

fn flipped(svg: &str, transform: &str) -> String {
    let (open, inner) = split(svg);
    format!(r#"{open}<g transform="{transform}">{inner}</g></svg>"#)
}

pub(crate) fn render(svg: &str, side: u32) -> Vec<u8> {
    let tree = usvg::Tree::from_str(svg, &usvg::Options::default(), &usvg::Resolvers::default())
        .expect("cursor svg parses");
    let mut pixmap = tiny_skia::Pixmap::new(side, side).expect("cursor side is positive");
    let size = tree.size();
    let transform =
        tiny_skia::Transform::from_scale(side as f32 / size.width(), side as f32 / size.height());
    resvg::render(&tree, transform, &mut pixmap.as_mut());
    pixmap
        .pixels()
        .iter()
        .flat_map(|pixel| {
            let color = pixel.demultiply();
            [color.red(), color.green(), color.blue(), color.alpha()]
        })
        .collect()
}
