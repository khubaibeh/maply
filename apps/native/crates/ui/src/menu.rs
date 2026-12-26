use std::rc::Rc;

use mappd_theme::controls::{field, menu as tok};
use mappd_theme::{Icon, Theme, border, layout::CssLayout, motion, radius, sp, typography};
use rune::{Align, Curve, El, ScrollSpec, Side, Transition, Tx, Vec2, col, el, memo, row, text};

use crate::glyph::glyph;
use crate::kbd::key_chips;
use crate::tip::{Tip, TipSide};
use crate::ui::{InputKind, InputWatch, observe_keys};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ItemTone {
    Normal,
    Danger,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mark {
    Blank,
    Icon(Icon),
    Check,
    Radio(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MenuAction {
    Cut,
    Copy,
    Paste,
    Duplicate,
    Delete,
    Front,
    Forward,
    Backward,
    Back,
    RotateRight,
    RotateLeft,
    ResetRotation,
    Zoom,
    Reveal,
    Focus,
    SelectAll,
    SelectType,
    Fit,
    EditPoints,
    Done,
    CopyPath,
    CutPath,
    DuplicatePath,
    DeleteFit,
    Rename,
    FixNames,
    AssignKeys,
    Lock { locked: bool },
    Hide { hidden: bool },
    Bindable { bound: bool },
    PointAdd,
    PointCurve,
    PointRetract,
    PointPullIn,
    PointPullOut,
    PointOpen,
    PointJoin,
    PointClose,
    PointContinue,
    PointDeleteSegments,
    PointDelete,
}

impl MenuAction {
    pub fn icon(self) -> Icon {
        match self {
            MenuAction::Cut | MenuAction::CutPath => Icon::Scissors,
            MenuAction::Copy | MenuAction::CopyPath => Icon::Copy,
            MenuAction::Paste => Icon::Clipboard,
            MenuAction::Duplicate | MenuAction::DuplicatePath => Icon::Duplicate,
            MenuAction::Delete | MenuAction::DeleteFit | MenuAction::PointDelete => Icon::Trash,
            MenuAction::Front => Icon::Front,
            MenuAction::Forward => Icon::Forward,
            MenuAction::Backward => Icon::Backward,
            MenuAction::Back => Icon::Back,
            MenuAction::RotateRight => Icon::Rotate,
            MenuAction::RotateLeft => Icon::RotateBack,
            MenuAction::ResetRotation => Icon::Replace,
            MenuAction::Zoom | MenuAction::Fit => Icon::Fit,
            MenuAction::Reveal | MenuAction::Focus => Icon::Crosshair,
            MenuAction::SelectAll => Icon::ListChecks,
            MenuAction::SelectType => Icon::Shapes,
            MenuAction::EditPoints | MenuAction::PointCurve | MenuAction::PointContinue => {
                Icon::Path
            }
            MenuAction::Done => Icon::Done,
            MenuAction::Rename => Icon::Pencil,
            MenuAction::FixNames => Icon::Wand,
            MenuAction::AssignKeys | MenuAction::PointJoin => Icon::Link,
            MenuAction::Lock { locked: true } => Icon::Unlock,
            MenuAction::Lock { locked: false } => Icon::Lock,
            MenuAction::Hide { hidden: true } => Icon::Eye,
            MenuAction::Hide { hidden: false } => Icon::EyeOff,
            MenuAction::Bindable { bound: false } => Icon::Link,
            MenuAction::Bindable { bound: true } => Icon::Unlink,
            MenuAction::PointAdd => Icon::Plus,
            MenuAction::PointRetract => Icon::Minimize,
            MenuAction::PointPullIn => Icon::MoveLeft,
            MenuAction::PointPullOut => Icon::MoveRight,
            MenuAction::PointOpen | MenuAction::PointDeleteSegments => Icon::Scissors,
            MenuAction::PointClose => Icon::CircleDashed,
        }
    }

    pub fn tone(self) -> ItemTone {
        match self {
            MenuAction::Delete | MenuAction::DeleteFit | MenuAction::PointDelete => {
                ItemTone::Danger
            }
            _ => ItemTone::Normal,
        }
    }
}

type Handler<S> = Rc<dyn Fn(&mut S, &mut Tx)>;
type Pick<S> = Rc<dyn Fn(&mut S, &str, &mut Tx)>;

pub struct MenuItem<S> {
    key: String,
    label: String,
    mark: Mark,
    hint: Option<String>,
    keys: Vec<String>,
    tone: ItemTone,
    disabled: bool,
    tip: Option<String>,
    tip_side: TipSide,
    press: Option<Handler<S>>,
}

impl<S: 'static> MenuItem<S> {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> MenuItem<S> {
        MenuItem {
            key: key.into(),
            label: label.into(),
            mark: Mark::Blank,
            hint: None,
            keys: Vec::new(),
            tone: ItemTone::Normal,
            disabled: false,
            tip: None,
            tip_side: TipSide::Left,
            press: None,
        }
    }

    pub fn action(key: impl Into<String>, label: impl Into<String>, action: MenuAction) -> Self {
        MenuItem::new(key, label)
            .mark(Mark::Icon(action.icon()))
            .tone(action.tone())
    }

    pub fn mark(mut self, mark: Mark) -> Self {
        self.mark = mark;
        self
    }

    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }

    pub fn keys<K: Into<String>>(mut self, keys: impl IntoIterator<Item = K>) -> Self {
        self.keys = keys.into_iter().map(Into::into).collect();
        self
    }

    pub fn tone(mut self, tone: ItemTone) -> Self {
        self.tone = tone;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn tip(mut self, tip: impl Into<String>) -> Self {
        self.tip = Some(tip.into());
        self
    }

    pub fn tip_side(mut self, side: TipSide) -> Self {
        self.tip_side = side;
        self
    }

    pub fn on_press(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.press = Some(Rc::new(f));
        self
    }

    fn build(self, t: &Theme, fit: &Fit, close: &Handler<S>) -> El {
        let c = &t.colors;
        let (ink, icon_ink) = match (self.disabled, self.tone) {
            (_, ItemTone::Danger) => (c.bad, c.bad),
            (true, ItemTone::Normal) => (c.faint, c.faint),
            (false, ItemTone::Normal) => (c.text, c.muted),
        };
        let slot = match self.mark {
            Mark::Blank => el(),
            Mark::Icon(icon) => glyph(icon).color(icon_ink),
            Mark::Check | Mark::Radio(true) => glyph(Icon::Check)
                .key(format!("{}-tick", self.key))
                .color(c.text),
            Mark::Radio(false) => el(),
        }
        .w(tok::CHECK)
        .h(tok::CHECK)
        .a11y_hidden();
        let label = text(self.label.clone())
            .font(typography::style(
                typography::size::BASE,
                typography::weight::NORMAL,
            ))
            .color(ink);
        let label = match fit {
            Fit::Content | Fit::Fixed { .. } => label.grow(1.0),
            Fit::Select { .. } => label.wrap().max_lines(1).grow(1.0).shrink().min_w(0.0),
        };
        let item = row()
            .key(self.key)
            .role(match self.mark {
                Mark::Check | Mark::Radio(_) => "menuitemradio",
                _ => "menuitem",
            })
            .label(self.label)
            .checked(matches!(self.mark, Mark::Check | Mark::Radio(true)))
            .h(tok::ITEM_H)
            .px(sp(2.0))
            .gap(sp(2.0))
            .items_center()
            .radius(radius::MD)
            .focus_highlight(c.hover)
            .child(slot)
            .child(label);
        let item = match self.hint {
            Some(hint) => item.child(
                text(hint)
                    .font(typography::style(
                        typography::size::SM,
                        typography::weight::NORMAL,
                    ))
                    .color(c.muted)
                    .pl(sp(4.0)),
            ),
            None => item,
        };
        let item = match self.keys.is_empty() {
            true => item,
            false => item.child(key_chips(t, &self.keys).grow(0.0)),
        };
        let item = match &self.tip {
            Some(tip) => item.tip_on(tip, self.tip_side),
            None => item,
        };
        match (self.disabled, self.press) {
            (true, _) => item.disabled(true),
            (false, press) => {
                let close = close.clone();
                item.focusable(true)
                    .press_on_return()
                    .on_press(move |s: &mut S, tx: &mut Tx| {
                        if let Some(press) = &press {
                            press(s, tx);
                        }
                        close(s, tx);
                    })
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Place {
    Under { anchor: String },
    Point { at: [f32; 2], above: f32 },
}

#[derive(Clone, Debug, Default, PartialEq)]
pub enum Dismiss {
    #[default]
    Modal,
    PassThrough {
        keep: Option<String>,
    },
}

enum Entry<S> {
    Item(MenuItem<S>),
    Sep,
    Header(String),
}

enum Fit {
    Content,
    Fixed { width: f32 },
    Select { width: f32 },
}

pub struct Menu<S> {
    key: String,
    label: String,
    place: Place,
    align: Align,
    offset: f32,
    dismiss: Dismiss,
    fit: Fit,
    back: Option<String>,
    close: Handler<S>,
    entries: Vec<Entry<S>>,
}

fn contains(rect: Option<[f32; 4]>, x: f32, y: f32) -> bool {
    rect.is_some_and(|[rx, ry, w, h]| x >= rx && y >= ry && x <= rx + w && y <= ry + h)
}

fn header_height() -> f32 {
    tok::HEADER_PT + typography::size::XS * typography::ROOT_LINE_HEIGHT + tok::HEADER_PB
}

fn origin(place: &Place, align: Align, offset: f32, key: &str, side: Side, size: [f32; 2]) -> Vec2 {
    let [w, h] = size;
    let x = match align {
        Align::Start => 0.0,
        Align::Center => 0.5,
        Align::End => 1.0,
    };
    match place {
        Place::Under { .. } if side == Side::Top => Vec2 {
            x,
            y: 1.0 + offset / h,
        },
        Place::Under { .. } => Vec2 { x, y: -offset / h },
        Place::Point { at: [x, _], .. } => {
            let left = memo::layout(key).map_or_else(
                || {
                    let room = memo::window_size().map_or(f32::MAX, |(ww, _)| ww - tok::MARGIN - w);
                    x.min(room).max(tok::MARGIN)
                },
                |rect| rect[0],
            );
            Vec2 {
                x: (x - left).clamp(0.0, w) / w,
                y: if side == Side::Top { 1.0 } else { 0.0 },
            }
        }
    }
}

fn placed_side(place: &Place, offset: f32, key: &str, h: f32) -> Side {
    if let Some((side, _)) = memo::anchor_placement(key) {
        return side;
    }
    let (top, bottom, gap) = match place {
        Place::Under { anchor } => match memo::layout(anchor) {
            Some([_, y, _, ah]) => (y, y + ah, offset),
            None => return Side::Bottom,
        },
        Place::Point { at: [_, y], above } => (above.min(*y), *y, 0.0),
    };
    match memo::window_size() {
        Some((_, wh))
            if bottom + gap + h + tok::MARGIN > wh && top - gap - h - tok::MARGIN >= 0.0 =>
        {
            Side::Top
        }
        _ => Side::Bottom,
    }
}

impl<S: 'static> Menu<S> {
    pub fn new(
        key: impl Into<String>,
        label: impl Into<String>,
        place: Place,
        close: impl Fn(&mut S, &mut Tx) + 'static,
    ) -> Menu<S> {
        Menu {
            key: key.into(),
            label: label.into(),
            place,
            align: Align::Start,
            offset: tok::SIDE_OFFSET,
            dismiss: Dismiss::Modal,
            fit: Fit::Content,
            back: None,
            close: Rc::new(close),
            entries: Vec::new(),
        }
    }

    pub fn item(mut self, item: MenuItem<S>) -> Self {
        self.entries.push(Entry::Item(item));
        self
    }

    pub fn sep(mut self) -> Self {
        self.entries.push(Entry::Sep);
        self
    }

    pub fn header(mut self, label: impl Into<String>) -> Self {
        self.entries.push(Entry::Header(label.into()));
        self
    }

    pub fn align(mut self, align: Align) -> Self {
        self.align = align;
        self
    }

    pub fn offset(mut self, offset: f32) -> Self {
        self.offset = offset;
        self
    }

    pub fn dismiss(mut self, dismiss: Dismiss) -> Self {
        self.dismiss = dismiss;
        self
    }

    pub fn width(mut self, width: f32) -> Self {
        self.fit = Fit::Fixed { width };
        self
    }

    pub fn focus_back(mut self, key: impl Into<String>) -> Self {
        self.back = Some(key.into());
        self
    }

    fn select(mut self, width: f32) -> Self {
        self.fit = Fit::Select { width };
        self
    }

    fn rest_height(&self) -> f32 {
        let full = 2.0 * (sp(1.0) + border::HAIRLINE)
            + self
                .entries
                .iter()
                .map(|entry| match entry {
                    Entry::Item(_) => tok::ITEM_H,
                    Entry::Sep => border::HAIRLINE + 2.0 * sp(1.0),
                    Entry::Header(_) => header_height(),
                })
                .sum::<f32>();
        match self.fit {
            Fit::Content | Fit::Fixed { .. } => full,
            Fit::Select { .. } => full.min(tok::SELECT_MAX_H),
        }
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let watch = InputWatch::now();
        let size = memo::layout_size(&self.key).unwrap_or_else(|| {
            let w = match self.fit {
                Fit::Content => tok::MIN_W,
                Fit::Fixed { width } | Fit::Select { width } => width,
            };
            [w, self.rest_height()]
        });
        let side = placed_side(&self.place, self.offset, &self.key, size[1]);
        let anchor = origin(&self.place, self.align, self.offset, &self.key, side, size);
        let close: Handler<S> = {
            let close = self.close.clone();
            let watch = watch.clone();
            Rc::new(move |s: &mut S, tx: &mut Tx| {
                watch.settle(tx);
                close(s, tx);
            })
        };
        let mut list = col().focus_group().focus_group_wrap(true);
        let first = self.entries.iter().find_map(|entry| match entry {
            Entry::Item(item) if !item.disabled => Some(item.key.clone()),
            _ => None,
        });
        for entry in self.entries {
            list = list.child(match entry {
                Entry::Item(item) => item.build(t, &self.fit, &close),
                Entry::Sep => el()
                    .h(border::HAIRLINE)
                    .mx(-sp(1.0))
                    .my(sp(1.0))
                    .fill(c.border)
                    .a11y_hidden(),
                Entry::Header(label) => text(label)
                    .font(typography::style(
                        typography::size::XS,
                        typography::weight::MEDIUM,
                    ))
                    .color(c.muted)
                    .pt(tok::HEADER_PT)
                    .px(sp(2.0))
                    .pb(tok::HEADER_PB)
                    .role("presentation"),
            });
        }
        let motion = match watch.kind() {
            InputKind::Key => Transition::none(),
            InputKind::Pointer => Transition::scale_anchor(tok::POP_SCALE, anchor),
        };
        let popup = match self.fit {
            Fit::Content | Fit::Fixed { .. } => row(),
            Fit::Select { .. } => col(),
        }
        .key(self.key.clone())
        .role("menu")
        .label(self.label)
        .padding(sp(1.0))
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .transition(motion)
        .transition_motion(
            Curve::tween(
                motion::dur::POP.as_secs_f32(),
                motion::ease::OUT_QUINT.easing(),
            ),
            Curve::tween(
                motion::dur::POP_OUT.as_secs_f32(),
                motion::ease::OUT_QUINT.easing(),
            ),
        );
        let popup = match self.dismiss {
            Dismiss::Modal => {
                let dismiss = close.clone();
                let watch = watch.clone();
                popup
                    .modal_tx(true, move |s: &mut S, tx: &mut Tx| dismiss(s, tx))
                    .on_any_press::<S>(move |_, _, _, _| watch.press())
            }
            Dismiss::PassThrough { keep } => {
                let keep_rect = keep.as_deref().and_then(memo::window_layout);
                let (escape, outside) = (close.clone(), close.clone());
                let watch = watch.clone();
                let ring = watch.kind() == InputKind::Key;
                let popup = popup
                    .on_mount_any(move |tx| {
                        if let Some(first) = &first {
                            tx.focus_when_shown(first.clone(), ring);
                        }
                    })
                    .on_escape::<S>(move |s, tx| escape(s, tx))
                    .on_any_press::<S>(move |s, _, p, tx| {
                        watch.press();
                        let inside = p.x >= 0.0 && p.y >= 0.0 && p.x <= p.w && p.y <= p.h;
                        if !inside && !contains(keep_rect, p.window_x, p.window_y) {
                            outside(s, tx);
                        }
                    });
                match self.back.or(keep) {
                    Some(back) => popup.focus_return(back),
                    None => popup,
                }
            }
        };
        let popup = observe_keys::<S>(popup, &watch);
        let popup = match self.fit {
            Fit::Content => popup.child(
                list.child(
                    el().w(tok::MIN_W - 2.0 * sp(1.0))
                        .h(0.0)
                        .inert()
                        .a11y_hidden(),
                ),
            ),
            Fit::Fixed { width } => popup.w(width).child(list.grow(1.0)),
            Fit::Select { width } => popup
                .min_w(width)
                .max_w(tok::SELECT_MAX_W)
                .max_h(tok::SELECT_MAX_H)
                .child(
                    col()
                        .w_full()
                        .shrink()
                        .min_h(0.0)
                        .scroll(ScrollSpec {
                            stick_bottom: false,
                        })
                        .child(list),
                ),
        };
        let fits = matches!(self.fit, Fit::Select { .. });
        match (self.place, fits) {
            (Place::Under { anchor }, false) => popup.focus_return(anchor.clone()).anchored(
                anchor,
                Side::Bottom,
                self.align,
                self.offset,
            ),
            (Place::Under { anchor }, true) => popup.focus_return(anchor.clone()).anchored_fit(
                anchor,
                Side::Bottom,
                self.align,
                self.offset,
            ),
            (Place::Point { at: [x, y], above }, _) => popup.anchored_rect(
                [x, above.min(y), 0.0, (y - above).max(0.0)],
                Side::Bottom,
                Align::Start,
                0.0,
            ),
        }
        .anchored_margin(tok::MARGIN)
        .anchored_flip_align(false)
    }
}

pub struct SelectOption {
    pub value: String,
    pub label: String,
}

pub struct MenuSelect<S> {
    key: String,
    label: String,
    options: Vec<SelectOption>,
    value: String,
    align: Align,
    open: bool,
    toggle: Handler<S>,
    pick: Pick<S>,
}

impl<S: 'static> MenuSelect<S> {
    pub fn new(
        key: impl Into<String>,
        label: impl Into<String>,
        value: impl Into<String>,
    ) -> MenuSelect<S> {
        MenuSelect {
            key: key.into(),
            label: label.into(),
            options: Vec::new(),
            value: value.into(),
            align: Align::Start,
            open: false,
            toggle: Rc::new(|_, _| {}),
            pick: Rc::new(|_, _, _| {}),
        }
    }

    pub fn option(mut self, value: impl Into<String>, label: impl Into<String>) -> Self {
        self.options.push(SelectOption {
            value: value.into(),
            label: label.into(),
        });
        self
    }

    pub fn align(mut self, align: Align) -> Self {
        self.align = align;
        self
    }

    pub fn open(mut self, open: bool, toggle: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.open = open;
        self.toggle = Rc::new(toggle);
        self
    }

    pub fn on_pick(mut self, pick: impl Fn(&mut S, &str, &mut Tx) + 'static) -> Self {
        self.pick = Rc::new(pick);
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let shown = self
            .options
            .iter()
            .find(|o| o.value == self.value)
            .map_or(String::new(), |o| o.label.clone());
        let toggle = self.toggle.clone();
        let trigger = crate::field::field_box(t, crate::field::FieldLook::from_open(self.open))
            .key(self.key.clone())
            .h(field::H)
            .role("combobox")
            .label(self.label.clone())
            .expanded(self.open)
            .w_full()
            .pl(sp(2.0))
            .pr(6.0)
            .focusable(true)
            .press_on_return()
            .on_press(move |s: &mut S, tx: &mut Tx| toggle(s, tx))
            .child(
                text(shown)
                    .font(typography::style(
                        typography::size::SM,
                        typography::weight::NORMAL,
                    ))
                    .color(c.text)
                    .wrap()
                    .max_lines(1)
                    .grow(1.0)
                    .shrink()
                    .min_w(0.0),
            )
            .child(glyph(Icon::Chevron).color(c.muted));
        if !self.open {
            return trigger;
        }
        let width = memo::layout_size(&self.key).map_or(0.0, |[w, _]| w);
        let close = self.toggle.clone();
        let mut menu = Menu::new(
            format!("{}-menu", self.key),
            self.label,
            Place::Under {
                anchor: self.key.clone(),
            },
            move |s: &mut S, tx: &mut Tx| close(s, tx),
        )
        .align(self.align)
        .offset(tok::SELECT_OFFSET)
        .select(width);
        for option in self.options {
            let pick = self.pick.clone();
            let value = option.value.clone();
            let mark = match option.value == self.value {
                true => Mark::Check,
                false => Mark::Blank,
            };
            menu = menu.item(
                MenuItem::new(format!("{}-{}", self.key, option.value), option.label)
                    .mark(mark)
                    .on_press(move |s: &mut S, tx: &mut Tx| pick(s, &value, tx)),
            );
        }
        el().w_full().child(trigger).child(menu.build(t))
    }
}
