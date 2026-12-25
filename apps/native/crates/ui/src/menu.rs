use std::rc::Rc;

use mappd_theme::{Icon, Theme, border, layout::CssLayout, motion, radius, sp, typography};
use rune::{Align, Curve, El, ScrollSpec, Side, Transition, Tx, Vec2, col, el, row, text};

use crate::glyph::glyph;

pub const MIN_WIDTH: f32 = 230.0;
pub const SELECT_MAX: f32 = 320.0;
pub const ITEM_HEIGHT: f32 = 28.0;
pub const CHECK_SLOT: f32 = 14.0;
pub const UNDER_GAP: f32 = 2.0;
const POP_SCALE: f32 = 0.96;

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
    tone: ItemTone,
    disabled: bool,
    press: Option<Handler<S>>,
}

impl<S: 'static> MenuItem<S> {
    pub fn new(key: impl Into<String>, label: impl Into<String>) -> MenuItem<S> {
        MenuItem {
            key: key.into(),
            label: label.into(),
            mark: Mark::Blank,
            hint: None,
            tone: ItemTone::Normal,
            disabled: false,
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

    pub fn tone(mut self, tone: ItemTone) -> Self {
        self.tone = tone;
        self
    }

    pub fn disabled(mut self, disabled: bool) -> Self {
        self.disabled = disabled;
        self
    }

    pub fn on_press(mut self, f: impl Fn(&mut S, &mut Tx) + 'static) -> Self {
        self.press = Some(Rc::new(f));
        self
    }

    fn build(self, t: &Theme, close: &Handler<S>) -> El {
        let c = &t.colors;
        let (ink, icon_ink) = match (self.disabled, self.tone) {
            (_, ItemTone::Danger) => (c.bad, c.bad),
            (true, ItemTone::Normal) => (c.faint, c.faint),
            (false, ItemTone::Normal) => (c.text, c.muted),
        };
        let slot = match self.mark {
            Mark::Blank => el(),
            Mark::Icon(icon) => glyph(icon).color(icon_ink),
            Mark::Check => glyph(Icon::Check).color(c.text),
        }
        .w(CHECK_SLOT)
        .h(CHECK_SLOT)
        .a11y_hidden();
        let label = text(self.label.clone())
            .font(typography::style(
                typography::size::BASE,
                typography::weight::NORMAL,
            ))
            .color(ink)
            .wrap()
            .max_lines(1)
            .grow(1.0)
            .shrink()
            .min_w(0.0);
        let item = row()
            .key(self.key)
            .role(match self.mark {
                Mark::Check => "menuitemradio",
                _ => "menuitem",
            })
            .label(self.label)
            .checked(self.mark == Mark::Check)
            .h(ITEM_HEIGHT)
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

enum Fit {
    Content,
    Select { width: f32 },
}

pub struct Menu<S> {
    key: String,
    label: String,
    place: Place,
    fit: Fit,
    close: Handler<S>,
    items: Vec<MenuItem<S>>,
    seps: Vec<usize>,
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
            fit: Fit::Content,
            close: Rc::new(close),
            items: Vec::new(),
            seps: Vec::new(),
        }
    }

    pub fn item(mut self, item: MenuItem<S>) -> Self {
        self.items.push(item);
        self
    }

    pub fn sep(mut self) -> Self {
        self.seps.push(self.items.len());
        self
    }

    fn select(mut self, width: f32) -> Self {
        self.fit = Fit::Select { width };
        self
    }

    pub fn build(self, t: &Theme) -> El {
        let c = &t.colors;
        let close = self.close.clone();
        let dismiss = self.close.clone();
        let mut list = col().focus_group().focus_group_wrap(true);
        for (i, item) in self.items.into_iter().enumerate() {
            if self.seps.contains(&i) && i > 0 {
                list = list.child(
                    el().h(border::HAIRLINE)
                        .w_full()
                        .my(sp(1.0))
                        .fill(c.border)
                        .a11y_hidden(),
                );
            }
            list = list.child(item.build(t, &close));
        }
        let popup = col()
            .key(self.key)
            .role("menu")
            .label(self.label)
            .padding(sp(1.0))
            .radius(radius::XXL)
            .fill(c.raised)
            .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
            .shadows(&t.shadows.pop)
            .modal_tx(true, move |s: &mut S, tx: &mut Tx| dismiss(s, tx))
            .transition(Transition::scale_anchor(POP_SCALE, Vec2 { x: 0.0, y: 0.0 }))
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
        let popup = match self.fit {
            Fit::Content => popup.min_w(MIN_WIDTH).child(list),
            Fit::Select { width } => popup
                .min_w(width)
                .max_w(SELECT_MAX)
                .max_h(SELECT_MAX)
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
                Align::Start,
                UNDER_GAP,
            ),
            (Place::Under { anchor }, true) => popup.focus_return(anchor.clone()).anchored_fit(
                anchor,
                Side::Bottom,
                Align::Start,
                UNDER_GAP,
            ),
            (Place::Point { at: [x, y], above }, _) => popup.anchored_rect(
                [x, above.min(y), 0.0, (y - above).max(0.0)],
                Side::Bottom,
                Align::Start,
                0.0,
            ),
        }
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
    width: f32,
    options: Vec<SelectOption>,
    value: String,
    open: bool,
    toggle: Handler<S>,
    pick: Pick<S>,
}

impl<S: 'static> MenuSelect<S> {
    pub fn new(
        key: impl Into<String>,
        label: impl Into<String>,
        width: f32,
        value: impl Into<String>,
    ) -> MenuSelect<S> {
        MenuSelect {
            key: key.into(),
            label: label.into(),
            width,
            options: Vec::new(),
            value: value.into(),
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
            .h(crate::field::HEIGHT)
            .role("combobox")
            .label(self.label.clone())
            .expanded(self.open)
            .w(self.width)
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
        let close = self.toggle.clone();
        let mut menu = Menu::new(
            format!("{}-menu", self.key),
            self.label,
            Place::Under {
                anchor: self.key.clone(),
            },
            move |s: &mut S, tx: &mut Tx| close(s, tx),
        )
        .select(self.width);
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
        el().child(trigger).child(menu.build(t))
    }
}
