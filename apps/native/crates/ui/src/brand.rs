use std::f32::consts::{FRAC_PI_4, SQRT_2};

use mappd_theme::controls::brand as tok;
use mappd_theme::{Css, motion, opacity};
use rune::{Curve, El, OwnedIcon, el, icon};

use crate::ui::{is_hovered, track_hover};

pub const SIZE: f32 = tok::SIZE;
const BOLT: &str = "M19.9 218 C86 199.3 329.4 100.3 205.5 228 C81.6 355.7 44.2 457.1 98.3 384 C152.3 310.9 185.3 265.6 316.9 164 C448.5 62.4 204.4 98.9 116.8 154 C29.3 209.1 212.7 47.1 227.2 2.7 C241.7 -41.8 -46.2 236.6 19.9 218 Z";
const FLAP: &str = "M512 327.7 H455.7 A128 128 0 0 0 327.7 455.7 V512 Z";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Access {
    Edit,
    Read,
}

pub fn fnv1a(id: &str) -> u32 {
    id.encode_utf16().fold(2_166_136_261u32, |hash, unit| {
        (hash ^ u32::from(unit)).wrapping_mul(16_777_619)
    })
}

pub fn tint(project: Option<&str>) -> Css {
    project.map_or(tok::TINTS[0], |id| {
        tok::TINTS[fnv1a(id) as usize % tok::TINTS.len()]
    })
}

fn sticker_art(tint: &str, access: Access) -> String {
    let paper = tok::STICKER.css_hex();
    let (ink, inner) = match access {
        Access::Edit => (paper.clone(), String::new()),
        Access::Read => (
            tint.to_owned(),
            format!(" fill-opacity=\"{}\"", tok::READ_OPACITY),
        ),
    };
    format!(
        "<rect width=\"512\" height=\"512\" rx=\"128\" fill=\"{paper}\"/>\
         <rect x=\"38\" y=\"38\" width=\"436\" height=\"436\" rx=\"90\" fill=\"{tint}\"{inner}/>\
         <path transform=\"translate(112.7 96.5) scale(0.7848)\" d=\"{BOLT}\" fill=\"{ink}\" stroke=\"{ink}\" stroke-width=\"43.4\" stroke-linejoin=\"round\" fill-rule=\"evenodd\"/>"
    )
}

fn shadow_art() -> String {
    format!(
        "<rect width=\"512\" height=\"512\" rx=\"128\" fill=\"#000\" fill-opacity=\"{}\"/>",
        tok::SHADOW_OPACITY
    )
}

fn flap_art() -> String {
    format!("<path d=\"{FLAP}\" fill=\"{}\"/>", tok::FLAP.css_hex())
}

fn art(name: String, body: String) -> El {
    icon(OwnedIcon::from_parts(name, tok::VIEW, body), SIZE)
        .size(SIZE, SIZE)
        .inert()
}

fn pop() -> Curve {
    Curve::tween(
        motion::dur::POP.as_secs_f32(),
        motion::ease::OUT_QUINT.easing(),
    )
}

fn unit(v: f32) -> f32 {
    v * SIZE / tok::VIEW
}

fn peeled(content: El, at: (f32, f32), lifted: bool) -> El {
    let cut = if lifted { 1.0 - tok::PEEL_AT } else { 0.0 };
    let line = 2.0 * SIZE - SIZE * cut;
    let side = 2.0 * SIZE * SQRT_2;
    let centre = line / 2.0 - SIZE;
    let corner = centre - side / 2.0;
    let window = el()
        .absolute(corner, corner)
        .size(side, side)
        .rotate(FRAC_PI_4)
        .clip_rounded(0.0)
        .frame_motion(pop())
        .inert()
        .child(
            el().absolute(0.0, 0.0)
                .size(side, side)
                .rotate(-FRAC_PI_4)
                .inert()
                .child(content.absolute(-corner, -corner).frame_motion(pop())),
        );
    el().absolute(unit(at.0), unit(at.1))
        .size(SIZE, SIZE)
        .frame_motion(pop())
        .inert()
        .child(window)
}

pub fn brand(key: &str, project: Option<&str>, access: Access) -> El {
    let tint = tint(project).css_hex();
    let lifted = is_hovered(key);
    let (tilt, lift, grow, shadow_at, shade) = if lifted {
        (
            tok::LIFT_TILT_DEG,
            unit(tok::LIFT_Y),
            tok::LIFT_SCALE,
            tok::SHADOW_LIFT_AT,
            tok::SHADOW_LIFT_OPACITY,
        )
    } else {
        (tok::TILT_DEG, 0.0, 1.0, tok::SHADOW_AT, opacity::O100)
    };
    let shadow = peeled(
        art("mappd-brand-shadow".to_owned(), shadow_art()),
        shadow_at,
        lifted,
    )
    .opacity(shade)
    .opacity_motion(pop());
    let face = peeled(
        art(
            format!("mappd-brand-{tint}-{access:?}"),
            sticker_art(&tint, access),
        ),
        (0.0, 0.0),
        lifted,
    );
    let flap = art("mappd-brand-flap".to_owned(), flap_art())
        .absolute(0.0, 0.0)
        .origin(1.0, 1.0)
        .scale(if lifted { 1.0 } else { 0.0 })
        .scale_motion(pop());
    let turn = el()
        .key(format!("{key}-turn"))
        .absolute(0.0, lift)
        .size(SIZE, SIZE)
        .rotate(tilt.to_radians())
        .rotate_motion(pop())
        .scale(grow)
        .scale_motion(pop())
        .frame_motion(pop())
        .inert()
        .child(shadow)
        .child(face)
        .child(flap);
    let mark = el()
        .key(key.to_owned())
        .role("img")
        .label("mappd")
        .w(SIZE)
        .h(SIZE)
        .child(turn);
    track_hover(mark, key)
}
