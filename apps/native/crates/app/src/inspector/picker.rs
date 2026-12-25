use std::f32::consts::FRAC_PI_2;

use mappd_theme::layout::CssLayout;
use mappd_theme::{Css, Icon, Theme, border, motion, radius, sp, typography};
use mappd_ui::button::Button;
use mappd_ui::chip::Chip;
use mappd_ui::field::{FieldLook, field_box};
use mappd_ui::focus::FocusRing;
use mappd_ui::menu::MenuSelect;
use rune::{
    Align, Color, Curve, Drag, El, Key, KeyEvent, Phase, Shadow, Side, TextEdit, Transition, Tx,
    Vec2, col, el, row, text, text_input,
};

use super::color::{
    ColorMode, Hsva, SWATCHES, format_color, hex_to_rgba, hsv_to_hex, hsv_to_rgb, js_round,
    parse_color_text, rgb_to_hsv, rgba_to_hex,
};
use super::commit::ColorTarget;
use super::view::{checker, swatch, swatch_rows};
use super::{picker_emit, with_picker};
use crate::shell::App;

pub const WIDTH: f32 = 252.0;
pub const PAD: f32 = 8.0;
pub const INNER: f32 = WIDTH - 2.0 * PAD;
pub const PAD_HEIGHT: f32 = 150.0;
pub const BAR_HEIGHT: f32 = 10.0;
pub const BAR_WIDTH: f32 = INNER - 28.0 - 8.0 - 12.0;
pub const THUMB: f32 = 14.0;
pub const THUMB_DRAG: f32 = 18.0;
const ROW_INSET: f32 = 14.0;
pub const GAP: f32 = 8.0;
pub const LIFT: f32 = 12.0;
const CHIP_TOP: f32 = 5.0;
const FALLBACK_HUE: f64 = 220.0;
const MAX_HUE: f64 = 359.99;
const MODE_WIDTH: f32 = 68.0;
const ALPHA_WIDTH: f32 = 64.0;
const BUBBLE_ROOM: f32 = 80.0;
const BUBBLE_HEIGHT: f32 = 26.0;
const POP_SCALE: f32 = 0.96;
const CHIP: f32 = 16.0;
const HEIGHT_GUESS: f32 = 360.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Area {
    Pad,
    Hue,
    Alpha,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum DragPhase {
    Start,
    Move,
    End,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PickerProps {
    pub value: Option<String>,
    pub allow_none: bool,
    pub disabled: bool,
    pub label: &'static str,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Emit {
    Picked { value: String, session: Option<u32> },
    Close,
}

#[derive(Clone, Debug)]
pub struct Picker {
    pub target: ColorTarget,
    hue: f64,
    live: Option<Hsva>,
    drag: Option<Area>,
    session: u32,
    mode: ColorMode,
    mode_open: bool,
    draft: Option<String>,
    draft_edit: TextEdit,
    alpha_draft: Option<String>,
    alpha_edit: TextEdit,
    error: bool,
    pub(super) height: f32,
}

fn moved(color: Hsva, area: Area, x: f64, y: f64) -> Hsva {
    match area {
        Area::Pad => Hsva {
            s: x,
            v: 1.0 - y,
            ..color
        },
        Area::Hue => Hsva {
            h: MAX_HUE.min(x * 360.0),
            ..color
        },
        Area::Alpha => Hsva { a: x, ..color },
    }
}

fn nudged(color: Hsva, area: Area, key: &Key, shift: bool) -> Option<Hsva> {
    let step = if shift { 10.0 } else { 1.0 };
    let sign = match key {
        Key::Right | Key::Up => 1.0,
        Key::Left | Key::Down => -1.0,
        _ => return None,
    };
    let unit = |value: f64| value.clamp(0.0, 1.0);
    Some(match area {
        Area::Hue => Hsva {
            h: MAX_HUE.min(0.0_f64.max(color.h + sign * step)),
            ..color
        },
        Area::Alpha => Hsva {
            a: unit(color.a + sign * step / 100.0),
            ..color
        },
        Area::Pad if matches!(key, Key::Left | Key::Right) => Hsva {
            s: unit(color.s + sign * step / 100.0),
            ..color
        },
        Area::Pad => Hsva {
            v: unit(color.v + sign * step / 100.0),
            ..color
        },
    })
}

fn alpha_of(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    let body = trimmed.strip_suffix('%').unwrap_or(trimmed).trim();
    let value = if body.is_empty() {
        0.0
    } else {
        super::color::js_number_of(body)?
    };
    (0.0..=100.0).contains(&value).then_some(value / 100.0)
}

fn percent(alpha: f64) -> String {
    mappd_model::wire::json::js_number(js_round(alpha * 100.0))
}

fn grey_keeps(hsv: Hsva, hue: f64) -> f64 {
    if hsv.s > 0.0 { hsv.h } else { hue }
}

impl Picker {
    pub fn new(target: ColorTarget, props: &PickerProps) -> Picker {
        let hsv = props.value.as_deref().and_then(hex_to_rgba).map(rgb_to_hsv);
        Picker {
            target,
            hue: hsv.map_or(FALLBACK_HUE, |hsv| grey_keeps(hsv, FALLBACK_HUE)),
            live: None,
            drag: None,
            session: 0,
            mode: ColorMode::Hex,
            mode_open: false,
            draft: None,
            draft_edit: TextEdit::new(""),
            alpha_draft: None,
            alpha_edit: TextEdit::new(""),
            error: false,
            height: 0.0,
        }
    }

    pub fn color_of(&self, props: &PickerProps) -> Option<Hsva> {
        if let Some(live) = self.live {
            return Some(live);
        }
        let hsv = rgb_to_hsv(hex_to_rgba(props.value.as_deref()?)?);
        Some(Hsva {
            h: if hsv.s > 0.0 && hsv.v > 0.0 {
                hsv.h
            } else {
                self.hue
            },
            ..hsv
        })
    }

    fn start_color(&self, props: &PickerProps) -> Hsva {
        self.color_of(props).unwrap_or(Hsva {
            h: self.hue,
            s: 1.0,
            v: 1.0,
            a: 1.0,
        })
    }

    pub fn mode(&self) -> ColorMode {
        self.mode
    }

    pub fn error(&self) -> bool {
        self.error
    }

    pub fn dragging(&self) -> Option<Area> {
        self.drag
    }

    pub fn text(&self, props: &PickerProps) -> String {
        match (&self.draft, self.color_of(props)) {
            (Some(draft), _) => draft.clone(),
            (None, Some(color)) => format_color(self.mode, hsv_to_rgb(color)),
            (None, None) => String::new(),
        }
    }

    pub fn alpha_text(&self, props: &PickerProps) -> String {
        match (&self.alpha_draft, self.color_of(props)) {
            (Some(draft), _) => draft.clone(),
            (None, Some(color)) => percent(color.a),
            (None, None) => String::new(),
        }
    }

    pub fn dragged(
        &mut self,
        props: &PickerProps,
        area: Area,
        x: f64,
        y: f64,
        phase: DragPhase,
    ) -> Option<Emit> {
        if props.disabled {
            return None;
        }
        let base = match (phase, self.live) {
            (DragPhase::Start, _) | (_, None) => self.start_color(props),
            (_, Some(live)) => live,
        };
        let next = moved(base, area, x, y);
        let emit = Emit::Picked {
            value: hsv_to_hex(next),
            session: Some(self.session),
        };
        self.draft = None;
        self.error = false;
        if phase == DragPhase::End {
            self.live = None;
            self.drag = None;
            self.hue = next.h;
            self.session += 1;
        } else {
            self.live = Some(next);
            self.drag = Some(area);
        }
        Some(emit)
    }

    pub fn nudge(
        &mut self,
        props: &PickerProps,
        area: Area,
        key: &Key,
        shift: bool,
    ) -> Option<Emit> {
        if props.disabled {
            return None;
        }
        let next = nudged(self.start_color(props), area, key, shift)?;
        self.hue = next.h;
        self.draft = None;
        self.error = false;
        Some(Emit::Picked {
            value: hsv_to_hex(next),
            session: Some(self.session),
        })
    }

    pub fn update_draft(&mut self, value: String) {
        self.draft = Some(value);
        self.error = false;
    }

    pub fn commit_draft(&mut self, props: &PickerProps) -> Option<Emit> {
        let draft = self.draft.clone()?;
        if props.disabled || draft.trim().is_empty() {
            self.draft = None;
            self.error = false;
            return None;
        }
        let alpha = self.color_of(props).map_or(1.0, |c| c.a);
        let Some(rgba) = parse_color_text(self.mode, &draft, alpha) else {
            self.error = true;
            return None;
        };
        let hsv = rgb_to_hsv(rgba);
        self.draft = None;
        self.error = false;
        self.hue = grey_keeps(hsv, self.hue);
        self.session += 1;
        Some(Emit::Picked {
            value: rgba_to_hex(rgba),
            session: None,
        })
    }

    pub fn cancel_draft(&mut self) -> Option<Emit> {
        if self.draft.is_none() && !self.error {
            return Some(Emit::Close);
        }
        self.draft = None;
        self.error = false;
        None
    }

    pub fn update_alpha(&mut self, value: String) {
        self.alpha_draft = Some(value);
    }

    pub fn commit_alpha(&mut self, props: &PickerProps) -> Option<Emit> {
        let draft = self.alpha_draft.take()?;
        let color = self.color_of(props)?;
        let alpha = alpha_of(&draft)?;
        if props.disabled {
            return None;
        }
        self.session += 1;
        Some(Emit::Picked {
            value: hsv_to_hex(Hsva { a: alpha, ..color }),
            session: None,
        })
    }

    pub fn cancel_alpha(&mut self) -> Option<Emit> {
        match self.alpha_draft.take() {
            Some(_) => None,
            None => Some(Emit::Close),
        }
    }

    pub fn pick_mode(&mut self, mode: ColorMode) {
        self.mode = mode;
        self.draft = None;
        self.error = false;
    }

    pub fn swatch(&mut self, props: &PickerProps, hex: &str) -> Option<Emit> {
        if props.disabled {
            return None;
        }
        let current = self.color_of(props);
        let rgba = hex_to_rgba(hex)?;
        let value = rgba_to_hex(super::color::Rgba {
            a: current.map_or(1.0, |c| c.a),
            ..rgba
        });
        self.hue = grey_keeps(rgb_to_hsv(rgba), self.hue);
        self.draft = None;
        self.error = false;
        self.session += 1;
        Some(Emit::Picked {
            value,
            session: None,
        })
    }

    pub fn no_color(&mut self, props: &PickerProps) -> Option<Emit> {
        if props.disabled || props.value.as_deref() == Some("none") {
            return None;
        }
        self.draft = None;
        self.error = false;
        self.session += 1;
        Some(Emit::Picked {
            value: "none".to_owned(),
            session: None,
        })
    }
}

fn open_picker(app: &mut App) -> Option<&mut Picker> {
    app.inspector.picker.as_mut()
}

fn css_color(hex: &str) -> Color {
    hex_to_rgba(hex).map_or(Color::TRANSPARENT, |c| {
        Css::rgba(
            js_round(c.r) as u8,
            js_round(c.g) as u8,
            js_round(c.b) as u8,
            c.a as f32,
        )
        .color()
    })
}

fn hue_stops() -> Vec<(f32, Color)> {
    (0..=12)
        .map(|i| {
            let h = f64::from(i) * 30.0;
            let hex = hsv_to_hex(Hsva {
                h: if i == 12 { 0.0 } else { h },
                s: 1.0,
                v: 1.0,
                a: 1.0,
            });
            (i as f32 / 12.0, css_color(&hex))
        })
        .collect()
}

fn white_to_hue(pure: &str) -> Vec<(f32, Color)> {
    let Some(end) = hex_to_rgba(pure) else {
        return Vec::new();
    };
    (0..=8)
        .map(|i| {
            let t = f64::from(i) / 8.0;
            let mix = |to: f64| 255.0 + (to - 255.0) * t;
            let hex = rgba_to_hex(super::color::Rgba {
                r: mix(end.r),
                g: mix(end.g),
                b: mix(end.b),
                a: 1.0,
            });
            (t as f32, css_color(&hex))
        })
        .collect()
}

fn mark(size: f32, fill: Color, drag: bool) -> El {
    let shade = if drag { 0.35 } else { 0.3 };
    el().size(size, size)
        .radius(radius::FULL)
        .fill(fill)
        .border(border::THICK, Color::WHITE)
        .box_shadow(Shadow {
            x: 0.0,
            y: 0.0,
            blur: 0.0,
            spread: 1.0,
            color: Css::rgba(0, 0, 0, 0.25).color(),
            inset: false,
        })
        .box_shadow(Shadow {
            x: 0.0,
            y: if drag { 2.0 } else { 1.0 },
            blur: if drag { 6.0 } else { 3.0 },
            spread: 0.0,
            color: Css::rgba(0, 0, 0, shade).color(),
            inset: false,
        })
        .inert()
}

fn area_drag(area: Area) -> impl Fn(&mut App, &mut Drag, &mut Tx) + 'static {
    move |s: &mut App, d: &mut Drag, _tx: &mut Tx| {
        let unit = |at: f32, size: f32| {
            if size == 0.0 {
                0.0
            } else {
                f64::from((at / size).clamp(0.0, 1.0))
            }
        };
        let x = unit(d.x, d.w);
        let y = unit(d.y, d.h);
        let phase = match d.phase {
            Phase::Down => DragPhase::Start,
            Phase::Move => DragPhase::Move,
            Phase::Up => DragPhase::End,
        };
        with_picker(s, |p, props| p.dragged(props, area, x, y, phase));
    }
}

fn area_key(area: Area) -> impl Fn(&mut App, &KeyEvent, &mut Tx) -> bool + 'static {
    move |s: &mut App, ev: &KeyEvent, _tx: &mut Tx| {
        if !matches!(ev.key, Key::Left | Key::Right | Key::Up | Key::Down) {
            return false;
        }
        let shift = ev.mods.shift;
        with_picker(s, |p, props| p.nudge(props, area, &ev.key, shift));
        true
    }
}

fn slider(t: &Theme, key: String, label: String, value: f64, max: f64, unit: &str) -> El {
    let shown = js_round(value);
    el().key(key)
        .role("slider")
        .label(label)
        .a11y_value(format!("{shown}{unit}"))
        .range_value(shown, 0.0, max)
        .focusable(true)
        .focus_ring_web(t)
}

fn edge() -> Shadow {
    Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: 1.0,
        color: Css::rgba(0, 0, 0, 0.08).color(),
        inset: true,
    }
}

fn bubble(fill: Color, ink: Color, label: String, below: bool) -> El {
    let arrow = el()
        .absolute(
            BUBBLE_ROOM / 2.0 - 4.0,
            if below { -3.0 } else { BUBBLE_HEIGHT - 5.0 },
        )
        .size(8.0, 8.0)
        .radius(1.0)
        .fill(fill)
        .rotate(std::f32::consts::FRAC_PI_4);
    let face = row()
        .h(BUBBLE_HEIGHT)
        .px(sp(2.0))
        .items_center()
        .radius(radius::MD)
        .fill(fill)
        .box_shadow(Shadow {
            x: 0.0,
            y: 4.0,
            blur: 12.0,
            spread: -2.0,
            color: Css::rgba(0, 0, 0, 0.25).color(),
            inset: false,
        })
        .child(
            text(label)
                .font(typography::style(
                    typography::size::SM,
                    typography::weight::MEDIUM,
                ))
                .color(ink),
        );
    row()
        .w(BUBBLE_ROOM)
        .justify_center()
        .child(arrow)
        .child(face)
        .inert()
}

pub fn view(t: &Theme, picker: &Picker, props: &PickerProps) -> El {
    let c = &t.colors;
    let color = picker.color_of(props);
    let none = props.value.as_deref() == Some("none");
    let shown = color.unwrap_or(Hsva {
        h: picker.hue,
        s: 0.0,
        v: 0.0,
        a: 1.0,
    });
    let solid = hsv_to_hex(Hsva { a: 1.0, ..shown });
    let pure = hsv_to_hex(Hsva {
        h: shown.h,
        s: 1.0,
        v: 1.0,
        a: 1.0,
    });
    let (hue_hex, chip_hex) = match color {
        Some(_) => (pure.clone(), solid.clone()),
        None => ("#808080".to_owned(), "#d4d4d4".to_owned()),
    };
    let label = props.label;
    let key = format!("picker-{}", picker.target.key());
    let off = color.is_none();
    let mut pad = slider(
        t,
        format!("{key}-pad"),
        format!("{label} saturation and brightness"),
        shown.s * 100.0,
        100.0,
        "%",
    )
    .w_full()
    .h(PAD_HEIGHT)
    .radius(radius::LG)
    .linear_gradient(FRAC_PI_2, white_to_hue(&hue_hex))
    .cursor(rune::Cursor::Crosshair)
    .on_drag(area_drag(Area::Pad))
    .on_key(area_key(Area::Pad))
    .child(
        el().absolute(0.0, 0.0)
            .w_full()
            .h(PAD_HEIGHT)
            .radius(radius::LG)
            .gradient(Color::BLACK.alpha(0.0), Color::BLACK)
            .box_shadow(edge())
            .inert(),
    );
    if off {
        pad = pad.grayscale(1.0).layer_opacity(0.3);
    }
    if color.is_some() {
        pad = pad.child(mark(THUMB, css_color(&solid), false).absolute(
            shown.s as f32 * INNER - THUMB / 2.0,
            (1.0 - shown.v as f32) * PAD_HEIGHT - THUMB / 2.0,
        ));
    }
    let thumb = |area: Area, frac: f64, fill: Color| {
        let drag = picker.drag == Some(area);
        let size = if drag { THUMB_DRAG } else { THUMB };
        mark(size, fill, drag).absolute(
            frac as f32 * BAR_WIDTH - size / 2.0,
            BAR_HEIGHT / 2.0 - size / 2.0,
        )
    };
    let mut hue = slider(
        t,
        format!("{key}-hue"),
        format!("{label} hue"),
        shown.h,
        360.0,
        "°",
    )
    .w(BAR_WIDTH)
    .h(BAR_HEIGHT)
    .radius(radius::FULL)
    .linear_gradient(FRAC_PI_2, hue_stops())
    .box_shadow(edge())
    .cursor(rune::Cursor::Pointer)
    .on_drag(area_drag(Area::Hue))
    .on_key(area_key(Area::Hue));
    if picker.drag == Some(Area::Hue) {
        hue = hue.child(
            bubble(c.tip, c.tip_text, format!("{}°", js_round(shown.h)), false).absolute(
                (shown.h / 360.0) as f32 * BAR_WIDTH - BUBBLE_ROOM / 2.0,
                -(BUBBLE_HEIGHT + 10.0),
            ),
        );
    }
    if color.is_some() {
        hue = hue.child(thumb(Area::Hue, shown.h / 360.0, css_color(&pure)));
    }
    let chip_color = css_color(&chip_hex);
    let mut alpha = slider(
        t,
        format!("{key}-alpha"),
        format!("{label} opacity"),
        shown.a * 100.0,
        100.0,
        "%",
    )
    .w(BAR_WIDTH)
    .h(BAR_HEIGHT)
    .radius(radius::FULL)
    .clip_rounded(radius::FULL)
    .shape_with(move |[w, h], _| checker(w, h, Css::hex(0xd4d4d4).color(), Color::WHITE))
    .child(
        el().absolute(0.0, 0.0)
            .w(BAR_WIDTH)
            .h(BAR_HEIGHT)
            .radius(radius::FULL)
            .linear_gradient(FRAC_PI_2, [(0.0, chip_color.alpha(0.0)), (1.0, chip_color)])
            .box_shadow(edge())
            .inert(),
    )
    .cursor(rune::Cursor::Pointer);
    if off {
        alpha = alpha.layer_opacity(0.3).inert();
    } else {
        alpha = alpha
            .on_drag(area_drag(Area::Alpha))
            .on_key(area_key(Area::Alpha))
            .child(thumb(Area::Alpha, shown.a, Color::WHITE.alpha(0.0)));
    }
    let bars = col().grow(1.0).gap(sp(2.5)).px(6.0).child(hue).child(alpha);
    let dropper = Button::icon(
        format!("{key}-drop"),
        Icon::Pipette,
        "This browser can't pick from the screen",
    )
    .disabled(true)
    .build(t);
    let mode = MenuSelect::new(format!("{key}-mode"), "Color format", picker.mode.key())
        .option("hex", "Hex")
        .option("rgb", "RGB")
        .option("hsl", "HSL")
        .open(picker.mode_open, |s: &mut App, _| {
            if let Some(p) = open_picker(s) {
                p.mode_open = !p.mode_open;
            }
        })
        .on_pick(|s: &mut App, value: &str, _| {
            if let (Some(p), Some(mode)) = (open_picker(s), ColorMode::from_key(value)) {
                p.pick_mode(mode);
                p.mode_open = false;
            }
        })
        .build(t)
        .w(MODE_WIDTH);
    let inputs = row()
        .gap(6.0)
        .child(mode)
        .child(text_field(t, &key, picker, props))
        .child(alpha_field(t, &key, picker, props));
    let mut foot = row()
        .min_h(20.0)
        .mt(2.0)
        .mb(-4.0)
        .ml(2.0)
        .items_center()
        .justify_between()
        .child(
            text("Swatches")
                .font(typography::style(
                    typography::size::XS,
                    typography::weight::MEDIUM,
                ))
                .color(c.muted),
        );
    if props.allow_none {
        foot = foot.child(
            Chip::new(format!("{key}-none"))
                .label("No color")
                .pressed(none)
                .disabled(props.disabled)
                .tip("Clear the color")
                .on_press(|s: &mut App, _| with_picker(s, |p, props| p.no_color(props)))
                .build(t)
                .h(20.0),
        );
    }
    let cells = SWATCHES.map(|hex| {
        let pressed = color.is_some() && solid == hex;
        swatch(
            t,
            &format!("{key}-{hex}"),
            hex,
            pressed,
            props.disabled,
            hex,
            move |s: &mut App, _: &mut Tx| with_picker(s, |p, props| p.swatch(props, hex)),
        )
    });
    let grid = swatch_rows(cells, INNER)
        .role("group")
        .label("Swatches")
        .pt(2.0)
        .pb(4.0);
    let close = |s: &mut App, _: &mut Tx| picker_emit(s, Some(Emit::Close));
    let tall = if picker.height > 0.0 {
        picker.height
    } else {
        HEIGHT_GUESS
    };
    let place = col()
        .anchored(
            format!("color-row-{}", picker.target.key()),
            Side::Left,
            Align::Start,
            GAP + ROW_INSET,
        )
        .offset(0.0, CHIP_TOP - LIFT);
    place
        .key(key)
        .role("dialog")
        .label(format!("{label} color"))
        .w(WIDTH)
        .padding(PAD)
        .gap(sp(2.5))
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .anchored_flip(false)
        .anchored_margin(GAP)
        .modal_tx(true, close)
        .on_layout(|s: &mut App, [_, _, _, h]: [f32; 4]| super::picker_measured(s, h))
        .transition(Transition::scale_anchor(
            POP_SCALE,
            Vec2 {
                x: 1.0,
                y: (LIFT + CHIP / 2.0) / tall,
            },
        ))
        .transition_motion(
            Curve::tween(
                motion::dur::POP.as_secs_f32(),
                motion::ease::OUT_QUINT.easing(),
            ),
            Curve::Instant,
        )
        .child(pad)
        .child(row().items_center().gap(GAP).child(dropper).child(bars))
        .child(inputs)
        .child(foot)
        .child(grid)
}

fn text_field(t: &Theme, key: &str, picker: &Picker, props: &PickerProps) -> El {
    let c = &t.colors;
    let mut edit = picker.draft_edit.clone();
    let shown = picker.text(props);
    if picker.draft.is_none() && edit.text != shown {
        edit.replace_text(shown);
    }
    let placeholder = match (props.value.as_deref(), picker.color_of(props)) {
        (Some("none"), _) => "None",
        (_, None) => "Mixed",
        _ => "",
    };
    let font = typography::style(typography::size::SM, typography::weight::NORMAL);
    let look = if picker.error {
        FieldLook::Error
    } else {
        FieldLook::Rest
    };
    let input = text_input(&edit, font)
        .key(format!("{key}-text"))
        .label(format!("{} in {}", props.label, picker.mode.label()))
        .color(c.text)
        .placeholder(placeholder, c.muted)
        .on_edit_opt(|s: &mut App| s.inspector.picker.as_mut().map(|p| &mut p.draft_edit))
        .on_input_change(|s: &mut App, _| {
            if let Some(p) = open_picker(s) {
                let value = p.draft_edit.text.clone();
                p.update_draft(value);
            }
        })
        .on_focus_change(|s: &mut App, focused, _| {
            if !focused {
                with_picker(s, |p, props| p.commit_draft(props));
            }
        })
        .on_input_key(|s: &mut App, ev: &KeyEvent, _| match ev.key {
            Key::Enter => {
                with_picker(s, |p, props| p.commit_draft(props));
                true
            }
            Key::Escape => {
                with_picker(s, |p, _| p.cancel_draft());
                true
            }
            _ => false,
        })
        .read_only(props.disabled)
        .single_line()
        .grow(1.0)
        .w(0.0)
        .min_w(0.0);
    let mut field = field_box(t, look)
        .h(mappd_theme::controls::field::H)
        .gap(6.0)
        .grow(1.0)
        .w(0.0);
    if picker.mode == ColorMode::Hex {
        field = field.child(text("#").font(font).color(c.muted).a11y_hidden());
    }
    field = field.child(input);
    if picker.error {
        field = field.child(error_bubble(t, picker.mode.error()));
    }
    field
}

fn error_bubble(t: &Theme, message: &str) -> El {
    row()
        .absolute(0.0, mappd_theme::controls::field::H + 8.0)
        .w_full()
        .justify_center()
        .role("alert")
        .child(bubble(t.colors.bad, Color::WHITE, message.to_owned(), true))
}

fn alpha_field(t: &Theme, key: &str, picker: &Picker, props: &PickerProps) -> El {
    let c = &t.colors;
    let color = picker.color_of(props);
    let mut edit = picker.alpha_edit.clone();
    let shown = picker.alpha_text(props);
    if picker.alpha_draft.is_none() && edit.text != shown {
        edit.replace_text(shown);
    }
    let font = typography::style(typography::size::SM, typography::weight::NORMAL);
    let look = if color.is_none() {
        FieldLook::Disabled
    } else {
        FieldLook::Rest
    };
    let input = text_input(&edit, font)
        .key(format!("{key}-opacity"))
        .label(format!("{} opacity in percent", props.label))
        .color(c.text)
        .placeholder("–", c.muted)
        .on_edit_opt(|s: &mut App| s.inspector.picker.as_mut().map(|p| &mut p.alpha_edit))
        .on_input_change(|s: &mut App, _| {
            if let Some(p) = open_picker(s) {
                let value = p.alpha_edit.text.clone();
                p.update_alpha(value);
            }
        })
        .on_focus_change(|s: &mut App, focused, _| {
            if !focused {
                with_picker(s, |p, props| p.commit_alpha(props));
            }
        })
        .on_input_key(|s: &mut App, ev: &KeyEvent, _| match ev.key {
            Key::Enter => {
                with_picker(s, |p, props| p.commit_alpha(props));
                true
            }
            Key::Escape => {
                with_picker(s, |p, _| p.cancel_alpha());
                true
            }
            _ => false,
        })
        .read_only(props.disabled || color.is_none())
        .single_line()
        .grow(1.0)
        .w(0.0)
        .min_w(0.0);
    field_box(t, look)
        .h(mappd_theme::controls::field::H)
        .gap(6.0)
        .w(ALPHA_WIDTH)
        .child(input)
        .child(text("%").font(font).color(c.muted).a11y_hidden())
}
