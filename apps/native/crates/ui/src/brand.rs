use mappd_theme::{motion, opacity};
use rune::{Curve, El, OwnedIcon, el, icon};

pub const SIZE: f32 = 22.0;
pub const TINTS: [&str; 7] = [
    "#f266a3", "#f07a3c", "#d48a12", "#2fa86a", "#1fa2b0", "#3d82f0", "#a35ee8",
];
const VIEW: f32 = 512.0;
const ROOM: f32 = 48.0;
const FLAP_FILL: &str = "#ececec";
const BOLT: &str = "M19.9 218 C86 199.3 329.4 100.3 205.5 228 C81.6 355.7 44.2 457.1 98.3 384 C152.3 310.9 185.3 265.6 316.9 164 C448.5 62.4 204.4 98.9 116.8 154 C29.3 209.1 212.7 47.1 227.2 2.7 C241.7 -41.8 -46.2 236.6 19.9 218 Z";
const FLAP: &str = "M512 327.7 H455.7 A128 128 0 0 0 327.7 455.7 V512 Z";
const PEEL: &str = "M0 0 H512 V327.7 L327.7 512 H0 Z";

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

pub fn tint(project: Option<&str>) -> &'static str {
    project.map_or(TINTS[0], |id| TINTS[fnv1a(id) as usize % TINTS.len()])
}

fn sticker(tint: &str, access: Access) -> String {
    let (ink, inner) = match access {
        Access::Edit => ("#fff", String::new()),
        Access::Read => (tint, " fill-opacity=\"0.28\"".to_owned()),
    };
    format!(
        "<rect width=\"512\" height=\"512\" rx=\"128\" fill=\"#fff\"/>\
         <rect x=\"38\" y=\"38\" width=\"436\" height=\"436\" rx=\"90\" fill=\"{tint}\"{inner}/>\
         <path transform=\"translate(112.7 96.5) scale(0.7848)\" d=\"{BOLT}\" fill=\"{ink}\" stroke=\"{ink}\" stroke-width=\"43.4\" stroke-linejoin=\"round\" fill-rule=\"evenodd\"/>"
    )
}

fn shadow(dx: f32, dy: f32, alpha: f32) -> String {
    format!(
        "<rect width=\"512\" height=\"512\" rx=\"128\" fill=\"#000\" fill-opacity=\"{alpha}\" transform=\"translate({dx} {dy})\"/>"
    )
}

fn rest(tint: &str, access: Access) -> String {
    format!(
        "<g transform=\"translate({ROOM} {ROOM}) rotate(-8 256 256)\">{}{}</g>",
        shadow(14.0, 26.0, 0.3),
        sticker(tint, access)
    )
}

fn lifted(tint: &str, access: Access) -> String {
    format!(
        "<defs><clipPath id=\"peel\"><path d=\"{PEEL}\"/></clipPath></defs>\
         <g transform=\"translate({ROOM} {ROOM}) translate(256 233) rotate(-2) scale(1.08) translate(-256 -256)\">\
         <g clip-path=\"url(#peel)\">{}</g>\
         <g clip-path=\"url(#peel)\">{}</g>\
         <path d=\"{FLAP}\" fill=\"{FLAP_FILL}\"/></g>",
        shadow(24.0, 58.0, 0.3 * 0.8),
        sticker(tint, access)
    )
}

fn art(name: String, body: String) -> OwnedIcon {
    OwnedIcon::from_parts(name, VIEW + 2.0 * ROOM, body)
}

pub fn brand(project: Option<&str>, access: Access) -> El {
    let tint = tint(project);
    let size = SIZE * (VIEW + 2.0 * ROOM) / VIEW;
    let room = SIZE * ROOM / VIEW;
    let fade = || {
        Curve::tween(
            motion::dur::POP.as_secs_f32(),
            motion::ease::OUT_QUINT.easing(),
        )
    };
    let face = |body: String, kind: &str, rest: f32, hover: f32| {
        icon(
            art(format!("mappd-brand-{kind}-{tint}-{access:?}"), body),
            size,
        )
        .pin(Some(-room), Some(-room), None, None)
        .group_opacity(rest, hover)
        .inert()
    };
    el().key(format!("brand-{tint}-{access:?}"))
        .role("img")
        .label("mappd")
        .w(SIZE)
        .h(SIZE)
        .hover_group_pointer()
        .hover_motion(fade(), fade())
        .child(face(rest(tint, access), "rest", opacity::O100, 0.0))
        .child(face(lifted(tint, access), "lift", 0.0, opacity::O100))
}
