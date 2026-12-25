use std::rc::Rc;

use mappd_model::doc::ShapeKind;
use mappd_model::engine::{NodeMode, PointAction, PointEdit, PointsInfo, SelectionInfo};
use mappd_theme::{Icon, Theme, border, layout::CssLayout, motion, radius, typography};
use mappd_ui::bits::sep;
use mappd_ui::button::{Button, Size, Tone};
use mappd_ui::menu::{Dismiss, ItemTone, Menu, MenuItem, Place};
use mappd_ui::tip::TipSide;
use rune::{Curve, El, HasPopup, Transition, Tx, memo, row, text};

use crate::entries::{Item, Layout, Pick, WIDTH, pick, points_name, selection_name};

pub const MENU_KEY: &str = "stage-menu";
pub const MORE_KEY: &str = "selection-more";
pub const SELECTION_BAR_KEY: &str = "selection-bar";
pub const POINT_BAR_KEY: &str = "point-bar";
pub const BAR_BOTTOM: f32 = 14.0;
const ANCHOR_GAP: f32 = 4.0;
const BAR_PAD: f32 = 4.0;
const BAR_GAP: f32 = 2.0;
const NAME_PX: f32 = 8.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Open {
    At([f32; 2]),
    More,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Bar {
    Duplicate,
    Rotate,
    More,
    Point(PointEdit),
}

fn room(stage: &str) -> [f32; 4] {
    memo::window_layout(stage).unwrap_or_else(|| {
        let (w, h) = memo::window_size().unwrap_or((0.0, 0.0));
        [0.0, 0.0, w, h]
    })
}

pub fn menu_point(open: Open, stage: &str) -> [f32; 2] {
    let [rx, ry, _, _] = room(stage);
    match open {
        Open::At(at) => at,
        Open::More => match memo::window_layout(MORE_KEY) {
            Some([x, y, _, _]) => [x - rx, y - ry - ANCHOR_GAP],
            None => [0.0, 0.0],
        },
    }
}

pub struct StageMenu<'a> {
    pub layout: &'a Layout,
    pub read_only: bool,
    pub open: Open,
    pub stage: &'a str,
    pub back: &'a str,
}

impl StageMenu<'_> {
    pub fn build<S: 'static>(
        self,
        t: &Theme,
        on_pick: impl Fn(&mut S, Pick, &mut Tx) + 'static,
        close: impl Fn(&mut S, &mut Tx) + 'static,
    ) -> El {
        let [rx, ry, rw, rh] = room(self.stage);
        let at = menu_point(self.open, self.stage);
        let [left, top] = self.layout.place(at, [rw, rh]);
        let place = Place::Point {
            at: [rx + left, ry + top],
            above: ry + top,
        };
        let on_pick = Rc::new(on_pick);
        let mut menu = Menu::new(MENU_KEY, "Canvas actions", place, close)
            .dismiss(Dismiss::PassThrough {
                keep: Some(MORE_KEY.to_owned()),
            })
            .focus_back(self.back)
            .width(WIDTH);
        if let Some(title) = self.layout.title {
            menu = menu.header(title);
        }
        for (index, group) in self.layout.groups.iter().enumerate() {
            if index > 0 {
                menu = menu.sep();
            }
            for entry in group {
                let item: Item = entry.item;
                let on_pick = on_pick.clone();
                let mut built = MenuItem::new(item.key(), entry.label.clone())
                    .mark(entry.mark())
                    .tone(if entry.danger() {
                        ItemTone::Danger
                    } else {
                        ItemTone::Normal
                    })
                    .keys(entry.keys.iter().cloned())
                    .disabled(entry.disabled(self.read_only))
                    .on_press(move |s: &mut S, tx: &mut Tx| on_pick(s, pick(item, at), tx));
                if let Some(reason) = &entry.reason {
                    built = built.tip(reason.clone()).tip_side(TipSide::Left);
                }
                menu = menu.item(built);
            }
        }
        menu.build(t)
    }
}

fn float_up() -> Transition {
    let Some(from_y) = (match motion::FLOAT_UP.keyframes {
        motion::Keyframes::FloatUp { from_y } => Some(from_y),
        _ => None,
    }) else {
        return Transition::opacity();
    };
    Transition::asymmetric(
        Transition::offset(0.0, from_y).combined(Transition::opacity()),
        Transition::none(),
    )
}

fn bar(t: &Theme, key: &str, label: &str, name: String) -> El {
    let c = &t.colors;
    row()
        .key(key.to_owned())
        .role("toolbar")
        .label(label.to_owned())
        .items_center()
        .gap(BAR_GAP)
        .padding(BAR_PAD)
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .transition(float_up())
        .transition_motion(
            Curve::tween(
                motion::FLOAT_UP.duration.as_secs_f32(),
                motion::FLOAT_UP.easing.easing(),
            ),
            Curve::tween(0.0, motion::ease::LINEAR.easing()),
        )
        .child(
            text(name)
                .font(typography::style(
                    typography::size::SM,
                    typography::weight::NORMAL,
                ))
                .color(c.muted)
                .px(NAME_PX),
        )
        .child(sep(t).a11y_hidden())
}

fn press<S: 'static>(
    on: &Rc<dyn Fn(&mut S, Bar, &mut Tx)>,
    what: Bar,
) -> impl Fn(&mut S, &mut Tx) + 'static {
    let on = on.clone();
    move |s: &mut S, tx: &mut Tx| on(s, what, tx)
}

pub fn selection_bar<S: 'static>(
    t: &Theme,
    selection: &SelectionInfo,
    menu_open: bool,
    on: impl Fn(&mut S, Bar, &mut Tx) + 'static,
) -> El {
    let on: Rc<dyn Fn(&mut S, Bar, &mut Tx)> = Rc::new(on);
    let mut bar = bar(t, SELECTION_BAR_KEY, "Selection", selection_name(selection)).child(
        Button::text("selection-duplicate", "Duplicate")
            .lead(Icon::Copy)
            .size(Size::Small)
            .on_press(press(&on, Bar::Duplicate))
            .build(t),
    );
    if selection.kinds.iter().any(|k| *k != ShapeKind::Circle) {
        bar = bar.child(
            Button::text("selection-rotate", "Rotate")
                .lead(Icon::Rotate)
                .size(Size::Small)
                .tip("Rotate 90° right")
                .on_press(press(&on, Bar::Rotate))
                .build(t),
        );
    }
    let more = Button::icon(MORE_KEY, Icon::More, "More actions")
        .size(Size::Small)
        .on_press(press(&on, Bar::More));
    let more = if menu_open { more.no_tip() } else { more };
    bar.child(more.build(t).has_popup(HasPopup::Menu).expanded(menu_open))
}

pub fn point_bar<S: 'static>(
    t: &Theme,
    points: &PointsInfo,
    on: impl Fn(&mut S, Bar, &mut Tx) + 'static,
) -> El {
    let on: Rc<dyn Fn(&mut S, Bar, &mut Tx)> = Rc::new(on);
    let reason = |edit: PointEdit| points.disabled.get(&PointAction::Edit(edit)).cloned();
    let mode = |edit: PointEdit| {
        matches!(
            (edit, points.mode),
            (PointEdit::Smooth, Some(NodeMode::Smooth))
                | (PointEdit::Corner, Some(NodeMode::Corner))
        )
    };
    let edit = |edit: PointEdit, key: &str, icon: Icon, label: &str| {
        let reason = reason(edit);
        let button = Button::text(key, label)
            .lead(icon)
            .size(Size::Small)
            .pressed(mode(edit))
            .disabled(reason.is_some())
            .on_press(press(&on, Bar::Point(edit)));
        let button = match reason {
            Some(reason) if !reason.is_empty() => button.tip(reason),
            _ => button,
        };
        button.build(t)
    };
    bar(t, POINT_BAR_KEY, "Point", points_name(points))
        .child(edit(
            PointEdit::Smooth,
            "point-smooth",
            Icon::Path,
            "Smooth",
        ))
        .child(edit(
            PointEdit::Corner,
            "point-corner",
            Icon::CornerDownRight,
            "Corner",
        ))
        .child(
            Button::icon("point-delete", Icon::Trash, "Delete")
                .tone(Tone::Danger)
                .size(Size::Small)
                .disabled(reason(PointEdit::Delete).is_some())
                .on_press(press(&on, Bar::Point(PointEdit::Delete)))
                .build(t),
        )
}

pub struct Shown {
    pub on_canvas: bool,
    pub read_only: bool,
    pub select_tool: bool,
    pub toast: bool,
    pub assign: bool,
    pub ready: bool,
}

pub fn shows_selection_bar(
    shown: &Shown,
    selection: Option<&SelectionInfo>,
    points: Option<&PointsInfo>,
) -> bool {
    let Some(selection) = selection else {
        return false;
    };
    let image = selection.size == 1
        && selection.kinds.first() == Some(&ShapeKind::Image)
        && selection.primary.is_some();
    shown.on_canvas
        && selection.size > 0
        && !image
        && points.is_none()
        && !shown.read_only
        && shown.select_tool
        && !shown.toast
        && !shown.assign
        && shown.ready
}

pub fn shows_point_bar(shown: &Shown, points: Option<&PointsInfo>) -> bool {
    points.is_some_and(|p| {
        shown.on_canvas
            && p.anchors > 0
            && !p.fit_open
            && !shown.read_only
            && !shown.toast
            && shown.ready
    })
}
