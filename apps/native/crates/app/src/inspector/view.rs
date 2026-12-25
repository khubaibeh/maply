use mappd_model::doc::ShapeKind;
use mappd_model::engine::{
    AlignTo, BindStatus, Field as EngineField, FieldValue, HandleSide, NodeMode, PointAction,
    PointEdit, PointFlag, PointsInfo, Reorder, Scalar, SelectionInfo,
};
use mappd_names::names::{NAME_LIMIT, NameIssues};
use mappd_theme::layout::CssLayout;
use mappd_theme::{Css, Icon, Theme, border, radius, shell, sp, typography};
use mappd_ui::bits::{
    EmptyTone, Tone, badge, empty_icon, field_error, hint_text, list_empty, notice_button_size,
    num, suggest_chip, suggestions,
};
use mappd_ui::button::{Button, Look, Size, Tone as ButtonTone};
use mappd_ui::field::{Field, FieldKind, Props};
use mappd_ui::glyph::glyph;
use mappd_ui::segment::{ArrowButton, Segment, Segmented, arrow_group};
use mappd_ui::switch::{SwitchState, switch};
use mappd_ui::tip::{Tip, TipSide};
use rune::{Color, Cx, El, ScrollSpec, Shadow, Shape, Tx, col, el, row, text};

use super::color::{SWATCHES, paint_of, shown};
use super::commit::{ColorTarget, Target};
use super::{
    Request, access, add_row, add_rows, align, apply_fit, cancel_fit, done_points, edit_points,
    field_color, field_event, open_fit, picker, picker_props, point_edit, point_flag, read_only,
    remove, reorder, request, reset_rotation, set_bindable, set_locked, set_visible, state,
    suggestion, swatch as press_swatch, toggle_picker,
};
use crate::shell::App;

const SECTION_TOP: f32 = 12.0;
const SECTION_X: f32 = 14.0;
const SECTION_BOTTOM: f32 = 14.0;
const HEAD_MIN: f32 = 24.0;
const HEAD_GAP: f32 = 10.0;
const GAP: f32 = 6.0;
const CHIP: f32 = 16.0;
const CHIP_TOP: f32 = 5.0;
const CHIP_RIGHT: f32 = 6.0;
const SWATCH: f32 = 22.0;
const TILE: f32 = 24.0;
const TOGGLE_MIN: f32 = 28.0;
const NOTICE_MIN: f32 = 34.0;
const CHECK: f32 = 4.0;

#[cfg(target_os = "macos")]
const MOD_KEY: &str = "⌘";
#[cfg(target_os = "macos")]
const DELETE_KEY: &str = "⌫";
#[cfg(not(target_os = "macos"))]
const MOD_KEY: &str = "Ctrl";
#[cfg(not(target_os = "macos"))]
const DELETE_KEY: &str = "Del";

fn combo(a: &str, b: &str) -> String {
    if cfg!(target_os = "macos") {
        format!("{a}{b}")
    } else {
        format!("{a}+{b}")
    }
}

fn en_count(n: usize) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, d) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i).is_multiple_of(3) {
            out.push(',');
        }
        out.push(d);
    }
    out
}

pub fn checker(w: f32, h: f32, a: Color, b: Color) -> Shape {
    let mut shape = Shape::new().rect([0.0, 0.0, w, h], b);
    let cols = (w / CHECK).ceil() as usize;
    let rows = (h / CHECK).ceil() as usize;
    for r in 0..rows {
        for c in 0..cols {
            if (r + c) % 2 == 1 {
                shape = shape.rect([c as f32 * CHECK, r as f32 * CHECK, CHECK, CHECK], a);
            }
        }
    }
    shape
}

pub fn paint_color(hex: &str) -> Option<Color> {
    let paint = paint_of(hex)?;
    match paint {
        mappd_model::doc::Paint::None => None,
        mappd_model::doc::Paint::Color(rgba) => Some(match rgba.alpha {
            Some(a) => Color::srgba((rgba.rgb << 8) | u32::from(a)),
            None => Color::srgb(rgba.rgb),
        }),
    }
}

fn inset(spread: f32, y: f32, color: Color) -> Shadow {
    Shadow {
        x: 0.0,
        y,
        blur: 0.0,
        spread,
        color,
        inset: true,
    }
}

pub fn swatch(
    t: &Theme,
    key: &str,
    hex: &'static str,
    pressed: bool,
    disabled: bool,
    tip: &str,
    press: impl Fn(&mut App, &mut Tx) + 'static,
) -> El {
    let c = &t.colors;
    let fill = paint_color(hex).unwrap_or(Color::TRANSPARENT);
    let mut cell = el()
        .key(key.to_owned())
        .role("button")
        .label(hex)
        .size(SWATCH, SWATCH)
        .radius(radius::MD)
        .fill(fill)
        .box_shadow(inset(1.0, 0.0, c.sw_edge))
        .box_shadow(inset(0.0, 1.0, c.sw_shine))
        .checked(pressed)
        .hover_group_pointer()
        .focusable(!disabled)
        .press_on_return()
        .disabled(disabled)
        .tip(tip);
    if pressed {
        cell = cell
            .box_shadow(Shadow {
                x: 0.0,
                y: 1.0,
                blur: 2.0,
                spread: 0.0,
                color: c.sw_lift,
                inset: false,
            })
            .child(
                el().absolute(-3.0, -3.0)
                    .size(SWATCH + 6.0, SWATCH + 6.0)
                    .radius(9.0)
                    .border_gradient(border::HAIRLINE, c.sw_ring_top, c.sw_ring_bot)
                    .inert(),
            );
    } else if !disabled {
        cell = cell.child(
            el().absolute(-2.0 - border::FOCUS, -2.0 - border::FOCUS)
                .size(
                    SWATCH + 4.0 + 2.0 * border::FOCUS,
                    SWATCH + 4.0 + 2.0 * border::FOCUS,
                )
                .radius(radius::MD + 2.0 + border::FOCUS)
                .border(border::FOCUS, c.border_strong)
                .group_opacity(0.0, 1.0)
                .inert(),
        );
    }
    if disabled { cell } else { cell.on_press(press) }
}

pub fn swatch_rows(cells: [El; 16], width: f32) -> El {
    let mut cells = cells.into_iter();
    let mut rows = col().gap(10.0);
    for _ in 0..2 {
        let mut line = row();
        for cell in cells.by_ref().take(8) {
            line = line.child(row().w(width / 8.0).justify_center().child(cell));
        }
        rows = rows.child(line);
    }
    rows
}

fn heading(t: &Theme, title: impl Into<String>) -> El {
    text(title.into())
        .role("heading")
        .level(2)
        .font(typography::style(
            typography::size::BASE,
            typography::weight::SEMIBOLD,
        ))
        .color(t.colors.text)
        .wrap()
        .max_lines(1)
        .grow(1.0)
        .shrink()
        .min_w(0.0)
}

fn head(t: &Theme, title: impl Into<String>) -> El {
    row()
        .min_h(HEAD_MIN)
        .mb(HEAD_GAP)
        .gap(GAP)
        .items_center()
        .child(heading(t, title))
}

fn note(t: &Theme, content: impl Into<String>) -> El {
    text(content.into())
        .font(typography::SM)
        .color(t.colors.muted)
}

fn body() -> El {
    col().gap(GAP).min_w(0.0)
}

fn pair(a: El, b: El) -> El {
    row()
        .gap(GAP)
        .child(a.grow(1.0).w(0.0).min_w(0.0))
        .child(b.grow(1.0).w(0.0).min_w(0.0))
}

fn caption(t: &Theme, content: &str) -> El {
    text(content.to_uppercase())
        .font(
            typography::style(typography::size::XS, typography::weight::MEDIUM)
                .tracking(typography::size::XS * typography::tracking::CAPS_EM),
        )
        .color(t.colors.muted)
}

fn group(t: &Theme, title: &str) -> El {
    col()
        .gap(sp(1.0))
        .role("group")
        .label(title.to_owned())
        .child(caption(t, title))
}

fn sections(t: &Theme, list: Vec<El>) -> Vec<El> {
    let last = list.len().saturating_sub(1);
    list.into_iter()
        .enumerate()
        .map(|(i, section)| {
            let section = section
                .pt(SECTION_TOP)
                .px(SECTION_X)
                .pb(SECTION_BOTTOM)
                .w_full();
            if i == last {
                section
            } else {
                section.css_border_sides([0.0, 0.0, border::HAIRLINE, 0.0], t.colors.border)
            }
        })
        .collect()
}

struct Ctx<'a> {
    app: &'a App,
    t: &'a Theme,
    ro: bool,
}

impl Ctx<'_> {
    fn field(
        &self,
        key: impl Into<String>,
        target: Target,
        label: &str,
        props: Props,
        shape: impl FnOnce(Field) -> Field,
    ) -> El {
        shape(Field::new(key, label, props)).build(
            self.t,
            state(&self.app.inspector, target),
            access(target),
            move |s: &mut App, event, tx: &mut Tx| field_event(s, target, event, tx),
        )
    }

    fn number(
        &self,
        key: &str,
        target: Target,
        label: &str,
        value: String,
        disabled: bool,
        tag: &str,
    ) -> El {
        let props = Props {
            disabled,
            ..Props::new(value, FieldKind::Number)
        };
        self.field(key, target, label, props, |f| f.tag(tag))
    }

    fn color_row(
        &self,
        key: &str,
        target: ColorTarget,
        label: &'static str,
        shown: ColorValue,
        disabled: bool,
        tag: Tag,
    ) -> El {
        let (value, mixed) = match shown {
            ColorValue::Mixed => (None, true),
            ColorValue::Known(value) => (value, false),
        };
        let wide = tag == Tag::Wide;
        let t = self.t;
        let c = &t.colors;
        let open = self.app.inspector.picker() == Some(target) && !disabled;
        let props = Props {
            disabled,
            ..Props::new(
                if mixed {
                    String::new()
                } else {
                    value.clone().unwrap_or_default()
                },
                FieldKind::Text,
            )
        };
        let field = self.field(key, target.target(), label, props, |f| {
            let f = f
                .placeholder(if mixed { "Mixed" } else { "#000000" })
                .tag(label);
            if wide { f.wide_tag() } else { f }
        });
        let mut line = el()
            .key(format!("color-row-{}", target.key()))
            .w_full()
            .child(field.w_full());
        if open {
            line = line.child(
                el().absolute(0.0, 0.0)
                    .w_full()
                    .h(mappd_theme::controls::field::H)
                    .radius(radius::MD)
                    .border(border::HAIRLINE, c.ff_line)
                    .box_shadow(Shadow {
                        x: 0.0,
                        y: 0.0,
                        blur: 0.0,
                        spread: mappd_theme::controls::field::RING,
                        color: c.ff_ring,
                        inset: false,
                    })
                    .inert(),
            );
        }
        line = line.child(chip(
            t,
            target,
            label,
            value.as_deref(),
            mixed,
            disabled,
            open,
        ));
        if open
            && let (Some(picker), Some(props)) = (
                self.app.inspector.picker.as_ref(),
                picker_props(self.app.engine.as_ref(), target),
            )
        {
            line = line.portal(crate::shell::OVERLAYS, picker::view(t, picker, &props));
        }
        line
    }
}

fn chip(
    t: &Theme,
    target: ColorTarget,
    label: &str,
    value: Option<&str>,
    mixed: bool,
    disabled: bool,
    open: bool,
) -> El {
    let c = &t.colors;
    let fill = value.and_then(paint_color);
    let none = value == Some("none");
    let (a, b) = if mixed {
        (c.active, c.raised)
    } else {
        (Css::hex(0xd4d4d4).color(), Color::WHITE)
    };
    let bad = c.bad;
    let raised = c.raised;
    let art = move |[w, h]: [f32; 2], _scale: f32| {
        if none {
            return Shape::new().rect([0.0, 0.0, w, h], raised).line(
                [0.0, h],
                [w, 0.0],
                border::FOCUS,
                rune::LineCap::Butt,
                bad,
            );
        }
        let shape = checker(w, h, a, b);
        match fill.filter(|_| !mixed) {
            Some(color) => shape.rect([0.0, 0.0, w, h], color),
            None => shape,
        }
    };
    let tip = format!("Pick {}", label.to_lowercase());
    let chip = el()
        .key(format!("chip-{}", target.key()))
        .role("button")
        .label(tip.clone())
        .expanded(open)
        .size(CHIP, CHIP)
        .absolute_frac(1.0, 0.0)
        .offset(-(CHIP + CHIP_RIGHT), CHIP_TOP)
        .radius(4.0)
        .clip_rounded(4.0)
        .shape_with(art)
        .box_shadow(inset(1.0, 0.0, Css::rgba(127, 127, 127, 0.35).color()))
        .paint_order(mappd_theme::z::Z1)
        .focusable(!disabled)
        .press_on_return()
        .disabled(disabled)
        .cursor(if disabled {
            rune::Cursor::Default
        } else {
            rune::Cursor::Pointer
        });
    let chip = if open { chip } else { chip.tip(&tip) };
    if disabled {
        chip
    } else {
        chip.on_press(move |s: &mut App, _: &mut Tx| toggle_picker(s, target))
    }
}

fn panel_swatches(t: &Theme, current: Option<String>, disabled: bool, both: bool) -> El {
    let cells = SWATCHES.map(|hex| {
        let tip = if both {
            format!("{hex} · Shift-click for stroke")
        } else {
            hex.to_owned()
        };
        swatch(
            t,
            &format!("swatch-{hex}"),
            hex,
            current.as_deref() == Some(hex),
            disabled,
            &tip,
            move |s: &mut App, tx: &mut Tx| {
                let mods = tx.mods();
                press_swatch(s, hex, mods.shift || mods.alt);
            },
        )
    });
    swatch_rows(cells, shell::RIGHT - 2.0 * SECTION_X)
        .role("group")
        .label("Swatches")
        .pt(GAP)
        .pb(2.0)
}

fn aside(t: &Theme) -> El {
    let shadow = Shadow {
        x: -shell::GUTTER,
        y: 0.0,
        blur: 0.0,
        spread: 0.0,
        color: t.colors.chrome,
        inset: false,
    };
    col()
        .key("inspector")
        .role("complementary")
        .label("Properties")
        .w(shell::RIGHT)
        .h_full()
        .min_h(0.0)
        .mr(shell::GUTTER)
        .fill(t.colors.chrome)
        .box_shadow(shadow)
}

pub fn view(app: &App, t: &Theme, _cx: &mut Cx<App>) -> El {
    let engine = app.engine.as_ref();
    let panel = aside(t);
    if engine.mode() == mappd_model::engine::EngineMode::Loading {
        return panel;
    }
    let ctx = Ctx {
        app,
        t,
        ro: read_only(engine),
    };
    let selection = engine.selection();
    let list = if selection.size == 0 {
        canvas_sections(&ctx)
    } else {
        selection_sections(&ctx, &selection)
    };
    let content = sections(t, list)
        .into_iter()
        .fold(col().w_full(), El::child);
    panel.child(
        col()
            .w_full()
            .grow(1.0)
            .min_h(0.0)
            .scroll(ScrollSpec {
                stick_bottom: false,
            })
            .child(content),
    )
}

fn canvas_sections(ctx: &Ctx) -> Vec<El> {
    let t = ctx.t;
    let doc = ctx.app.engine.doc();
    let canvas = &doc.canvas;
    let size = canvas.frame.size;
    let w = ctx.field(
        "cw",
        Target::CanvasWidth,
        "Canvas width",
        Props {
            disabled: ctx.ro,
            ..Props::new(shown(size.width), FieldKind::Number)
        },
        |f| f.tag("W").unit("px"),
    );
    let h = ctx.field(
        "ch",
        Target::CanvasHeight,
        "Canvas height",
        Props {
            disabled: ctx.ro,
            ..Props::new(shown(size.height), FieldKind::Number)
        },
        |f| f.tag("H").unit("px"),
    );
    let color = ctx.color_row(
        "cc",
        ColorTarget::Canvas,
        "Color",
        ColorValue::Known(Some(canvas.color.to_string())),
        ctx.ro,
        Tag::Wide,
    );
    let mut first = col()
        .key("canvas-section")
        .role("region")
        .label("Canvas")
        .child(head(t, "Canvas"))
        .child(body().child(pair(w, h)).child(color));
    if doc.min_size.width > 0.0 || doc.min_size.height > 0.0 {
        first = first.child(hint_text(
            t,
            format!(
                "Content needs at least {} × {}.",
                shown(doc.min_size.width),
                shown(doc.min_size.height)
            ),
        ));
    }
    let empty = list_empty(
        t,
        "Nothing selected",
        Some("Click an element on the canvas or in the list to edit it.".to_owned()),
    )
    .px(sp(2.0))
    .py(sp(3.0));
    let empty = col()
        .items_center()
        .child(empty_icon(t, Icon::Select, EmptyTone::Plain).mt(sp(3.0)))
        .child(empty.pt(0.0));
    vec![first, col().key("empty-section").child(empty)]
}

fn kind_icon(kind: ShapeKind) -> Icon {
    match kind {
        ShapeKind::Rect => Icon::Rect,
        ShapeKind::Circle => Icon::Circle,
        ShapeKind::Path => Icon::Path,
        ShapeKind::Text => Icon::Text,
        ShapeKind::Image => Icon::Image,
    }
}

fn kind_name(kind: ShapeKind) -> &'static str {
    match kind {
        ShapeKind::Rect => "Rectangle",
        ShapeKind::Circle => "Circle",
        ShapeKind::Path => "Path",
        ShapeKind::Text => "Text",
        ShapeKind::Image => "Image",
    }
}

fn name_error(issue: &str) -> Option<&'static str> {
    match issue {
        "empty" => Some("A name is needed."),
        "spaces" => Some("No spaces."),
        "duplicate" => Some("Another element has this name."),
        "reserved" => Some("Names that start with mappd- are kept for the app."),
        _ => None,
    }
}

fn field_text(value: Option<&FieldValue>) -> String {
    match value {
        Some(FieldValue::Same(Scalar::Number(n))) => shown(*n),
        Some(FieldValue::Same(Scalar::Text(s))) => s.clone(),
        Some(FieldValue::Same(Scalar::Bool(b))) => b.to_string(),
        Some(FieldValue::Mixed) | None => String::new(),
    }
}

fn same_bool(value: Option<&FieldValue>, wanted: bool) -> bool {
    value == Some(&FieldValue::Same(Scalar::Bool(wanted)))
}

enum ColorValue {
    Mixed,
    Known(Option<String>),
}

fn color_value(value: &FieldValue) -> ColorValue {
    match value {
        FieldValue::Mixed => ColorValue::Mixed,
        FieldValue::Same(_) => ColorValue::Known(field_color(Some(value))),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tag {
    Short,
    Wide,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Ink {
    Plain,
    Muted,
}

struct Toggle<'a> {
    key: &'a str,
    label: &'a str,
    state: SwitchState,
    tip: &'a str,
    unavailable: bool,
    ink: Ink,
}

fn toggle_row(t: &Theme, toggle: Toggle, press: impl Fn(&mut App, &mut Tx) + 'static) -> El {
    let Toggle {
        key,
        label,
        state,
        tip,
        unavailable,
        ink,
    } = toggle;
    let muted = ink == Ink::Muted;
    let c = &t.colors;
    let mut line = row()
        .key(key.to_owned())
        .role("button")
        .label(label.to_owned())
        .min_h(TOGGLE_MIN)
        .gap(sp(2.0))
        .items_center()
        .justify_between()
        .w_full()
        .aria_disabled(unavailable)
        .focusable(true)
        .press_on_return()
        .child(text(label.to_owned()).font(typography::SM).color(if muted {
            c.muted
        } else {
            c.text
        }))
        .child(switch(t, &format!("{key}-switch"), state))
        .tip_on(tip, TipSide::Left);
    line = match state {
        SwitchState::Mixed => line.checked_mixed(),
        SwitchState::On => line.checked(true),
        SwitchState::Off => line.checked(false),
    };
    if unavailable {
        line.layer_opacity(mappd_theme::opacity::O45)
    } else {
        line.on_press(press)
    }
}

fn small(key: &str, label: &str) -> Button {
    Button::text(key.to_owned(), label.to_owned()).size(Size::Small)
}

fn icon_small(key: &str, icon: Icon, label: &str) -> Button {
    Button::icon(key.to_owned(), icon, label.to_owned()).size(Size::Small)
}

fn selection_sections(ctx: &Ctx, selection: &SelectionInfo) -> Vec<El> {
    let t = ctx.t;
    let engine = ctx.app.engine.as_ref();
    let ro = ctx.ro;
    let fields = &selection.fields;
    let get = |field: EngineField| fields.get(&field);
    let single = selection.size == 1;
    let kind = match selection.kinds.as_slice() {
        [only] => Some(*only),
        _ => None,
    };
    let locked = same_bool(get(EngineField::Locked), true);
    let lock_mixed = get(EngineField::Locked) == Some(&FieldValue::Mixed);
    let hidden = same_bool(get(EngineField::Visible), false);
    let frozen = ro || locked || lock_mixed;
    let points = Some(engine.points()).filter(|p| p.active);
    let binding = engine.binding();
    let bindable = get(EngineField::Bindable);
    let bind_on = same_bool(bindable, true);
    let bind_mixed = bindable == Some(&FieldValue::Mixed);
    let fill = get(EngineField::Fill);
    let stroke = get(EngineField::Stroke);
    let stroke_width = get(EngineField::StrokeWidth);
    let text_value = get(EngineField::Text);
    let font_size = get(EngineField::FontSize);
    let primary_key = selection
        .primary
        .as_ref()
        .map_or("none".to_owned(), |id| id.0.clone());
    let text_only = kind == Some(ShapeKind::Text);
    let name_errors: Vec<&str> = match &binding {
        Some(b) if single && !locked && Some(&b.id) == selection.primary.as_ref() => {
            b.issues.iter().filter_map(|i| name_error(i)).collect()
        }
        _ => Vec::new(),
    };
    let suggestions_list: Vec<String> = match &binding {
        Some(b) if !name_errors.is_empty() => b.suggestions.clone(),
        _ => Vec::new(),
    };
    let mut list = Vec::new();

    let lock_button = icon_small(
        "lock",
        if locked { Icon::Lock } else { Icon::Unlock },
        if locked { "Unlock" } else { "Lock" },
    )
    .pressed(locked)
    .disabled(ro)
    .on_press(move |s: &mut App, _| set_locked(s, !locked))
    .build(t);
    let side = if !single {
        note(t, format!("{} bindable", en_count(selection.bindable)))
    } else if locked {
        row().gap(sp(0.5)).mr(-sp(1.0)).child(lock_button)
    } else if !name_errors.is_empty() {
        badge(t, Some(Icon::Warn), "Name", Tone::Warn)
    } else {
        row()
            .gap(sp(0.5))
            .mr(-sp(1.0))
            .child(lock_button)
            .child(
                icon_small(
                    "visibility",
                    if hidden { Icon::EyeOff } else { Icon::Eye },
                    if hidden { "Show" } else { "Hide" },
                )
                .pressed(hidden)
                .disabled(ro)
                .on_press(move |s: &mut App, _| set_visible(s, hidden))
                .build(t),
            )
            .child(
                icon_small("delete", Icon::Trash, &format!("Delete  {DELETE_KEY}"))
                    .tone(ButtonTone::Danger)
                    .disabled(ro)
                    .on_press(|s: &mut App, _| remove(s))
                    .build(t),
            )
    };
    let tile = row()
        .size(TILE, TILE)
        .center()
        .radius(radius::MD)
        .fill(t.colors.hover)
        .a11y_hidden()
        .child(
            glyph(match (single, kind) {
                (true, Some(k)) => kind_icon(k),
                _ => Icon::Layers,
            })
            .color(t.colors.text),
        );
    let title = match (single, kind) {
        (true, Some(k)) => kind_name(k).to_owned(),
        _ => format!("{} elements", en_count(selection.size)),
    };
    let selection_head = row()
        .min_h(HEAD_MIN)
        .mb(HEAD_GAP)
        .gap(GAP)
        .items_center()
        .child(tile)
        .child(heading(t, title))
        .child(side);

    let name_key = if single {
        format!("name-{primary_key}")
    } else {
        format!("names-{}", selection.selection_revision)
    };
    let name_mixed = get(EngineField::Name) == Some(&FieldValue::Mixed);
    let options = match (&ctx.app.inspector.draft, &selection.primary) {
        (Some((id, draft)), Some(primary)) if single && id == primary => {
            engine.key_options(id, draft)
        }
        _ => Vec::new(),
    };
    let name_props = Props {
        disabled: ro,
        options,
        listed: single,
        ..Props::new(field_text(get(EngineField::Name)), FieldKind::Text)
    };
    let invalid = !name_errors.is_empty();
    let name_field = ctx.field(
        name_key,
        Target::Name,
        if single {
            "Element name"
        } else {
            "Name for the selected elements"
        },
        name_props,
        |f| {
            let f = f
                .tag("Name")
                .wide_tag()
                .placeholder(if name_mixed { "Mixed" } else { "Unnamed" })
                .max_len(NAME_LIMIT)
                .invalid(invalid);
            if single {
                f
            } else {
                f.tip("Type a base name to rename them base_1, base_2 and so on, in reading order")
            }
        },
    );

    let body_rows: Vec<El> = if locked {
        vec![lock_notice(t, ro)]
    } else if single {
        let mut rows = vec![name_field];
        if !name_errors.is_empty() {
            let tail = if suggestions_list.is_empty() {
                ""
            } else {
                " Try one of these:"
            };
            rows.push(field_error(t, format!("{}{tail}", name_errors.join(" "))).role("alert"));
        }
        if !suggestions_list.is_empty() {
            let chips = suggestions_list.iter().map(|name| {
                let pick = name.clone();
                suggest_chip(
                    t,
                    &format!("suggest-{name}"),
                    name.clone(),
                    move |s: &mut App, _| suggestion(s, &pick),
                )
                .tip(&format!("Rename to {name}"))
            });
            rows.push(suggestions(chips).role("group").label("Name suggestions"));
        }
        if bindable.is_some() {
            let state = if bind_mixed {
                SwitchState::Mixed
            } else if bind_on {
                SwitchState::On
            } else {
                SwitchState::Off
            };
            rows.push(toggle_row(
                t,
                Toggle {
                    key: "bind-toggle",
                    label: "Bindable",
                    state,
                    tip: "Bindable elements take the grid row whose key equals their name",
                    unavailable: ro,
                    ink: Ink::Muted,
                },
                move |s: &mut App, _| set_bindable(s, !bind_on),
            ));
        }
        if let Some(b) = &binding {
            match (b.status, b.row) {
                (BindStatus::Bound, Some(index)) => rows.push(bound_row(t, index)),
                (BindStatus::Unbound, _) => {
                    let bad = NameIssues::of(&b.name).has_error();
                    let id = b.id.clone();
                    rows.push(
                        row().min_h(TOGGLE_MIN).items_center().child(
                            small("add-row", "Add as row")
                                .lead(Icon::Plus)
                                .tip(if bad {
                                    "Fix the name first"
                                } else {
                                    "Add a row with this name"
                                })
                                .disabled(ro || bad)
                                .on_press(move |s: &mut App, _| add_row(s, id.clone()))
                                .build(t)
                                .ml(-sp(2.0)),
                        ),
                    );
                }
                _ => {}
            }
        }
        if let (Some(ShapeKind::Image), Some(primary)) = (kind, &selection.primary) {
            let replace = primary.clone();
            let crop = primary.clone();
            rows.push(
                row()
                    .gap(GAP)
                    .items_center()
                    .child(
                        small("replace", "Replace")
                            .look(Look::Outline)
                            .lead(Icon::Refresh)
                            .tip("Pick another image file")
                            .disabled(frozen)
                            .on_press(move |s: &mut App, _| {
                                request(s, Request::ReplaceImage(replace.clone()))
                            })
                            .build(t),
                    )
                    .child(
                        small("crop", "Crop")
                            .look(Look::Outline)
                            .lead(Icon::Crop)
                            .tip("Crop the image")
                            .disabled(frozen)
                            .on_press(move |s: &mut App, _| {
                                request(s, Request::CropImage(crop.clone()))
                            })
                            .build(t),
                    ),
            );
        }
        if kind == Some(ShapeKind::Path) && points.is_none() {
            let block = if locked {
                Some("locked")
            } else if hidden {
                Some("hidden")
            } else {
                None
            };
            rows.push(
                small("edit-points", "Edit points")
                    .look(Look::Outline)
                    .lead(Icon::Path)
                    .tip(block.unwrap_or("Edit points  Enter"))
                    .disabled(frozen || hidden)
                    .on_press(|s: &mut App, _| edit_points(s))
                    .build(t)
                    .w_full(),
            );
        }
        rows
    } else {
        let bind_kinds = selection
            .kinds
            .iter()
            .any(|k| matches!(k, ShapeKind::Rect | ShapeKind::Circle | ShapeKind::Path));
        let all = bind_on && !bind_mixed;
        let mut rows = Vec::new();
        if bind_kinds {
            let rowless = selection.rowless;
            rows.push(
                row()
                    .flex_wrap()
                    .items_center()
                    .gap(GAP)
                    .child(
                        small(
                            "bind-all",
                            if all {
                                "Make not bindable"
                            } else {
                                "Make bindable"
                            },
                        )
                        .look(Look::Outline)
                        .lead(if all { Icon::Unlink } else { Icon::Link })
                        .tip(if all {
                            "Stop these elements binding to rows"
                        } else {
                            "Let these elements bind to rows by name"
                        })
                        .disabled(ro)
                        .on_press(move |s: &mut App, _| set_bindable(s, !all))
                        .build(t),
                    )
                    .child(
                        small("add-rows", "Add as rows")
                            .look(Look::Outline)
                            .lead(Icon::Plus)
                            .tip(if rowless > 0 {
                                format!(
                                    "Add {} {} named after them",
                                    en_count(rowless),
                                    if rowless == 1 { "row" } else { "rows" }
                                )
                            } else {
                                "No bindable element here lacks a row".to_owned()
                            })
                            .disabled(ro || rowless == 0)
                            .on_press(|s: &mut App, _| add_rows(s))
                            .build(t),
                    ),
            );
        }
        rows.push(name_field);
        if bind_on || bind_mixed {
            rows.push(
                small("assign-keys", "Assign keys…")
                    .look(Look::Outline)
                    .lead(Icon::Link)
                    .tip("Give the selected shapes free keys from the grid, in reading order")
                    .disabled(ro)
                    .on_press(|s: &mut App, _| request(s, Request::AssignKeys))
                    .build(t)
                    .mt(sp(2.0))
                    .w_full(),
            );
        }
        rows
    };
    list.push(
        col()
            .key("selection-section")
            .role("region")
            .label("Selection")
            .child(selection_head)
            .child(body_rows.into_iter().fold(body(), El::child)),
    );

    if text_value.is_some() || font_size.is_some() {
        let size_field = font_size.map(|value| {
            let props = Props {
                disabled: frozen,
                ..Props::new(field_text(Some(value)), FieldKind::Number)
            };
            ctx.field("fs", Target::FontSize, "Font size", props, |f| {
                let f = f.placeholder("Mixed").tag("Size").unit("px");
                if text_only { f } else { f.wide_tag() }
            })
        });
        let mut text_body = body();
        if let Some(value) = text_value {
            let props = Props {
                disabled: frozen,
                ..Props::new(field_text(Some(value)), FieldKind::Area)
            };
            let mixed = *value == FieldValue::Mixed;
            text_body = text_body.child(ctx.field(
                format!("text-{primary_key}"),
                Target::Text,
                "Text content",
                props,
                |f| f.placeholder(if mixed { "Mixed" } else { "Text" }),
            ));
        }
        let side_fill = match (text_only, fill, stroke) {
            (true, Some(fill), None) => Some(fill),
            _ => None,
        };
        text_body = match (size_field, side_fill) {
            (Some(size), Some(fill)) => text_body.child(pair(
                size,
                ctx.color_row(
                    "fill",
                    ColorTarget::Fill,
                    "Fill",
                    color_value(fill),
                    frozen,
                    Tag::Short,
                ),
            )),
            (Some(size), None) => text_body.child(size),
            (None, _) => text_body,
        };
        list.push(
            col()
                .key("text-section")
                .role("region")
                .label("Text")
                .child(head(t, "Text"))
                .child(text_body),
        );
    }

    if let Some(info) = &points {
        list.push(points_section(ctx, info));
    }

    if let Some(bounds) = selection.bounds {
        let (w, h) = selection
            .own_size
            .map_or((bounds.width(), bounds.height()), |s| (s.width, s.height));
        let mut layout = col()
            .key("layout-section")
            .role("region")
            .label("Layout")
            .child(head(t, if points.is_none() { "Layout" } else { "Path" }))
            .child(
                col()
                    .gap(GAP)
                    .child(pair(
                        ctx.number("x", Target::X, "X position", shown(bounds.x0), frozen, "X"),
                        ctx.number("y", Target::Y, "Y position", shown(bounds.y0), frozen, "Y"),
                    ))
                    .child(pair(
                        ctx.number("w", Target::Width, "Width", shown(w), frozen, "W"),
                        ctx.number("h", Target::Height, "Height", shown(h), frozen, "H"),
                    )),
            );
        if let (Some(angle), None) = (selection.angle, &points) {
            let rotation = ctx.field(
                "r",
                Target::Rotation,
                "Rotation",
                Props {
                    disabled: frozen,
                    ..Props::new(shown(angle), FieldKind::Number)
                },
                |f| f.tag("R").unit("°"),
            );
            layout = layout.child(
                row()
                    .gap(GAP)
                    .items_center()
                    .mt(GAP)
                    .child(rotation.grow(1.0).w(0.0).min_w(0.0))
                    .child(
                        Button::icon("reset-rotation", Icon::RotateBack, "Reset rotation")
                            .disabled(frozen || angle == 0.0)
                            .on_press(|s: &mut App, _| reset_rotation(s))
                            .build(t),
                    ),
            );
        }
        list.push(layout);
    }

    list.push(arrange_section(t, single, frozen, ro));

    if (fill.is_some() || stroke.is_some()) && !(text_only && stroke.is_none()) {
        let mut look = body();
        if let Some(fill) = fill {
            look = look.child(ctx.color_row(
                "fill",
                ColorTarget::Fill,
                "Fill",
                color_value(fill),
                frozen,
                Tag::Wide,
            ));
        }
        if let Some(stroke) = stroke {
            look = look.child(ctx.color_row(
                "stroke",
                ColorTarget::Stroke,
                "Stroke",
                color_value(stroke),
                frozen,
                Tag::Wide,
            ));
        }
        if let Some(width) = stroke_width {
            let props = Props {
                disabled: frozen,
                step: 0.5,
                ..Props::new(field_text(Some(width)), FieldKind::Number)
            };
            look = look.child(
                ctx.field("sw", Target::StrokeWidth, "Stroke width", props, |f| {
                    f.placeholder("Mixed").tag("Width").wide_tag().unit("px")
                }),
            );
        }
        let current = match fill {
            None => field_color(stroke),
            Some(_) => field_color(fill),
        };
        look = look.child(panel_swatches(t, current, frozen, fill.is_some()));
        list.push(
            col()
                .key("appearance-section")
                .role("region")
                .label("Appearance")
                .child(head(t, "Appearance"))
                .child(look),
        );
    }
    list
}

fn lock_notice(t: &Theme, ro: bool) -> El {
    let c = &t.colors;
    row()
        .key("lock-notice")
        .min_h(NOTICE_MIN)
        .pt(5.0)
        .pr(5.0)
        .pb(5.0)
        .pl(10.0)
        .gap(sp(2.0))
        .items_center()
        .radius(radius::LG)
        .fill(c.surface)
        .css_border(border::HAIRLINE, c.border)
        .child(glyph(Icon::Lock).color(c.text_2))
        .child(
            text("Locked. Unlock to edit.")
                .font(typography::SM)
                .color(c.text_2)
                .wrap()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
        .child(notice_button_size(
            small("unlock", "Unlock")
                .look(Look::Outline)
                .disabled(ro)
                .on_press(|s: &mut App, _| set_locked(s, false))
                .build(t),
        ))
}

fn bound_row(t: &Theme, index: usize) -> El {
    let c = &t.colors;
    let label = format!("Bound to row {}", index + 1);
    row()
        .key("bind-row")
        .role("group")
        .label("Row")
        .min_h(TOGGLE_MIN)
        .gap(GAP)
        .items_center()
        .child(
            row()
                .size(20.0, 20.0)
                .ml(-3.0)
                .center()
                .radius(radius::SM)
                .hover_fill(c.hover)
                .hover_group_pointer()
                .focusable(true)
                .label(label.clone())
                .child(glyph(Icon::Link).color(c.text_2).group_color(c.text))
                .tip(&label),
        )
        .child(
            num(format!("Row {}", index + 1), typography::size::SM, c.text)
                .grow(1.0)
                .min_w(0.0),
        )
        .child(
            icon_small("show-row", Icon::Grid, "Show row in Names")
                .on_press(move |s: &mut App, _| request(s, Request::Row(index)))
                .build(t)
                .mr(-sp(1.0)),
        )
}

fn arrange_section(t: &Theme, single: bool, frozen: bool, ro: bool) -> El {
    let aligns = [
        (AlignTo::Left, Icon::AlignLeft, "Align left"),
        (AlignTo::Center, Icon::AlignCenter, "Align centers"),
        (AlignTo::Right, Icon::AlignRight, "Align right"),
        (AlignTo::Top, Icon::AlignTop, "Align top"),
        (AlignTo::Middle, Icon::AlignMiddle, "Align middles"),
        (AlignTo::Bottom, Icon::AlignBottom, "Align bottom"),
    ];
    let orders = [
        (
            Reorder::Front,
            Icon::Front,
            "Bring to front",
            combo(MOD_KEY, "]"),
        ),
        (
            Reorder::Forward,
            Icon::Forward,
            "Bring forward",
            "]".to_owned(),
        ),
        (
            Reorder::Backward,
            Icon::Backward,
            "Send backward",
            "[".to_owned(),
        ),
        (
            Reorder::Back,
            Icon::Back,
            "Send to back",
            combo(MOD_KEY, "["),
        ),
    ];
    let align_tray = aligns.into_iter().fold(
        arrow_group(t, "align", "Align"),
        |tray, (to, icon, label)| {
            let tip = if single {
                format!("{label} to the canvas")
            } else {
                label.to_owned()
            };
            tray.child(
                ArrowButton::new(format!("align-{to:?}").to_lowercase(), icon, tip)
                    .disabled(frozen)
                    .on_press(move |s: &mut App, _| align(s, to))
                    .build(t),
            )
        },
    );
    let order_tray = orders.into_iter().fold(
        arrow_group(t, "order", "Order"),
        |tray, (to, icon, label, keys)| {
            tray.child(
                ArrowButton::new(
                    format!("order-{to:?}").to_lowercase(),
                    icon,
                    format!("{label}  {keys}"),
                )
                .disabled(ro)
                .on_press(move |s: &mut App, _| reorder(s, to))
                .build(t),
            )
        },
    );
    col()
        .key("arrange-section")
        .role("region")
        .label("Align and order")
        .child(head(t, "Arrange"))
        .child(body().child(align_tray).child(order_tray))
}

const MODES: [(PointEdit, &str, &str); 3] = [
    (PointEdit::Corner, "Corner", "Make corner"),
    (PointEdit::Smooth, "Smooth", "Make smooth"),
    (PointEdit::Symmetric, "Symmetric", "Make symmetric"),
];

#[derive(Clone, Copy)]
enum PointButton {
    Edit(PointEdit),
    Continue,
    DeleteFit,
}

impl PointButton {
    fn action(self) -> PointAction {
        match self {
            PointButton::Edit(edit) => PointAction::Edit(edit),
            PointButton::Continue => PointAction::Continue,
            PointButton::DeleteFit => PointAction::DeleteFit,
        }
    }

    fn key(self) -> String {
        match self {
            PointButton::Edit(edit) => format!("pt-{edit:?}").to_lowercase(),
            PointButton::Continue => "pt-continue".to_owned(),
            PointButton::DeleteFit => "pt-delete-fit".to_owned(),
        }
    }

    fn press(self, s: &mut App) {
        match self {
            PointButton::Edit(edit) => point_edit(s, edit),
            PointButton::Continue => request(s, Request::Continue),
            PointButton::DeleteFit => open_fit(s),
        }
    }
}

const POINT_GROUPS: [(&str, &[(PointButton, &str)]); 4] = [
    (
        "Handles",
        &[
            (PointButton::Edit(PointEdit::Retract), "Retract"),
            (PointButton::Edit(PointEdit::PullIn), "Pull in"),
            (PointButton::Edit(PointEdit::PullOut), "Pull out"),
        ],
    ),
    (
        "Segment",
        &[
            (PointButton::Edit(PointEdit::Add), "Add point"),
            (PointButton::Edit(PointEdit::Curve), "Curve"),
            (PointButton::Edit(PointEdit::Straighten), "Straighten"),
            (
                PointButton::Edit(PointEdit::DeleteSegments),
                "Delete segment",
            ),
        ],
    ),
    (
        "Path",
        &[
            (PointButton::Edit(PointEdit::Open), "Open path"),
            (PointButton::Edit(PointEdit::Join), "Join"),
            (PointButton::Edit(PointEdit::Close), "Close path"),
            (PointButton::Continue, "Continue path"),
        ],
    ),
    (
        "Delete",
        &[
            (PointButton::Edit(PointEdit::Delete), "Delete"),
            (PointButton::DeleteFit, "Delete and fit…"),
        ],
    ),
];

const POINT_TOGGLES: [(PointFlag, PointAction, &str, &str, &str); 3] = [
    (
        PointFlag::BoxOn,
        PointAction::Transform,
        "transform",
        "Transform points",
        "Show one box around the selected points",
    ),
    (
        PointFlag::Independent,
        PointAction::Independent,
        "independent",
        "Independent",
        "Move one handle on its own  Alt",
    ),
    (
        PointFlag::IndependentBend,
        PointAction::IndependentBend,
        "independent-bend",
        "Bend one span",
        "Independent bend: bend only the grabbed segment  Alt",
    ),
];

fn points_section(ctx: &Ctx, info: &PointsInfo) -> El {
    let t = ctx.t;
    let c = &t.colors;
    let ro = ctx.ro;
    let reason = |action: PointAction| info.disabled.get(&action).cloned();
    let mut head_row = row()
        .min_h(HEAD_MIN)
        .mb(HEAD_GAP)
        .gap(GAP)
        .items_center()
        .child(heading(t, "Points"))
        .child(note(t, info.summary.clone()));
    if !info.fit_open {
        head_row = head_row.child(
            small("points-done", "Done")
                .look(Look::Solid)
                .tip("Finish editing points  Esc")
                .on_press(|s: &mut App, _| done_points(s))
                .build(t),
        );
    }
    let section = col()
        .key("points-section")
        .role("region")
        .label("Points")
        .child(head_row);
    if info.fit_open {
        let mut fit = col()
            .gap(GAP)
            .px(10.0)
            .py(8.0)
            .radius(radius::LG)
            .fill(c.surface)
            .css_border(border::HAIRLINE, c.border)
            .role("group")
            .label("Approximate curve fit")
            .child(
                text("Approximate curve fit")
                    .font(typography::style(
                        typography::size::SM,
                        typography::weight::SEMIBOLD,
                    ))
                    .color(c.text),
            )
            .child(
                text(if info.fit_fallback {
                    "No fit found, so a plain delete shows."
                } else {
                    "The curve refits through the points that stay."
                })
                .font(typography::SM)
                .color(c.text)
                .paragraph(),
            );
        if let Some(note_text) = &info.delete_note {
            fit = fit.child(
                text(note_text.clone())
                    .font(typography::SM)
                    .color(c.text)
                    .paragraph(),
            );
        }
        fit = fit.child(
            row()
                .gap(GAP)
                .items_center()
                .child(
                    small("fit-apply", "Apply")
                        .look(Look::Solid)
                        .tip("Apply  Enter")
                        .disabled(ro)
                        .on_press(|s: &mut App, _| apply_fit(s))
                        .build(t),
                )
                .child(
                    small("fit-cancel", "Cancel")
                        .look(Look::Outline)
                        .tip("Cancel  Esc")
                        .on_press(|s: &mut App, _| cancel_fit(s))
                        .build(t),
                ),
        );
        return section.child(body().child(fit));
    }
    let anchor = info.point.or(info.bounds.map(|b| b.origin()));
    let several = info.point.is_none() && info.bounds.is_some();
    let empty = info.anchors == 0 && info.segments == 0;
    let anchor_grid = anchor.map(|at| {
        let (lx, ly) = if several {
            ("Points box X", "Points box Y")
        } else {
            ("Point X", "Point Y")
        };
        pair(
            ctx.number("px", Target::PointX, lx, shown(at.x), ro, "X"),
            ctx.number("py", Target::PointY, ly, shown(at.y), ro, "Y"),
        )
    });
    let mut rows = body();
    let mut anchor_grid = anchor_grid;
    if !empty && let Some(grid) = anchor_grid.take() {
        rows = rows.child(grid);
    }
    if let Some((at, side)) = info.handle {
        rows = rows.child(
            col()
                .gap(sp(1.0))
                .child(caption(
                    t,
                    match side {
                        HandleSide::In => "In-handle",
                        HandleSide::Out => "Out-handle",
                    },
                ))
                .child(pair(
                    ctx.number("hx", Target::HandleX, "Handle X", shown(at.x), ro, "X"),
                    ctx.number("hy", Target::HandleY, "Handle Y", shown(at.y), ro, "Y"),
                )),
        );
    }
    if empty {
        rows = rows.child(hint_text(
            t,
            "Click a point or segment. Drag across empty space to pick several.",
        ));
    }
    if !empty && reason(PointAction::Edit(PointEdit::Corner)).is_none() {
        let selected = match info.mode {
            Some(NodeMode::Corner) => Some(0),
            Some(NodeMode::Smooth) => Some(1),
            Some(NodeMode::Symmetric) => Some(2),
            Some(NodeMode::Mixed) | None => None,
        };
        let control = MODES.into_iter().fold(
            Segmented::new("point-type", "Point type").selected(selected),
            |control, (edit, label, tip)| {
                let why = reason(PointAction::Edit(edit));
                let unavailable = why.is_some() || ro;
                control.segment(
                    Segment::new(format!("mode-{edit:?}").to_lowercase(), label)
                        .tip(why.unwrap_or_else(|| tip.to_owned()))
                        .unavailable(unavailable)
                        .on_press(move |s: &mut App, _| point_edit(s, edit)),
                )
            },
        );
        rows = rows.child(group(t, "Point").child(control.build(t)));
    }
    if !empty {
        for (title, actions) in POINT_GROUPS {
            if actions.iter().all(|(b, _)| reason(b.action()).is_some()) {
                continue;
            }
            let cols = if actions.len() == 3 { 3 } else { 2 };
            let mut grid = col().gap(sp(1.0));
            for chunk in actions.chunks(cols) {
                let mut line = row().gap(sp(1.0));
                for (button, label) in chunk {
                    let label = match button {
                        PointButton::Edit(PointEdit::Open) if info.breaks => "Break path",
                        _ => label,
                    };
                    line = line.child(point_button(t, *button, label, reason(button.action()), ro));
                }
                for _ in chunk.len()..cols {
                    line = line.child(el().grow(1.0).w(0.0));
                }
                grid = grid.child(line);
            }
            rows = rows.child(group(t, title).child(grid));
        }
    }
    if let Some(note_text) = &info.delete_note {
        rows = rows.child(hint_text(t, note_text.clone()));
    }
    let toggles = POINT_TOGGLES
        .into_iter()
        .fold(col(), |list, (flag, action, key, label, tip)| {
            let on = match flag {
                PointFlag::BoxOn => info.box_on,
                PointFlag::Independent => info.independent,
                PointFlag::IndependentBend => info.independent_bend,
            };
            let why = reason(action);
            let unavailable = why.is_some() || ro;
            list.child(toggle_row(
                t,
                Toggle {
                    key,
                    label,
                    state: if on {
                        SwitchState::On
                    } else {
                        SwitchState::Off
                    },
                    tip: why.as_deref().unwrap_or(tip),
                    unavailable,
                    ink: Ink::Plain,
                },
                move |s: &mut App, _| point_flag(s, flag, !on),
            ))
        });
    rows = rows.child(group(t, "Options").label("Point options").child(toggles));
    if empty && let Some(grid) = anchor_grid {
        rows = rows.child(grid);
    }
    section.child(rows)
}

fn point_button(t: &Theme, button: PointButton, label: &str, why: Option<String>, ro: bool) -> El {
    let c = &t.colors;
    let unavailable = why.is_some() || ro;
    let tip = why.unwrap_or_else(|| label.to_owned());
    let built = Button::text(button.key(), label.to_owned())
        .size(Size::Small)
        .tip(tip)
        .build(t)
        .px(7.0)
        .fill(c.raised)
        .border(border::HAIRLINE, c.border)
        .grow(1.0)
        .w(0.0)
        .min_w(0.0)
        .aria_disabled(unavailable);
    if unavailable {
        built.layer_opacity(mappd_theme::opacity::O40)
    } else {
        built.on_press(move |s: &mut App, _: &mut Tx| button.press(s))
    }
}
