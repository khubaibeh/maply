use mappd_model::engine::{Action, GridFilter, KeyOrder, KeyPlanInfo};
use mappd_model::text::grouped;
use mappd_stage::mapping::shape_rect;
use mappd_theme::{Icon, Theme, border, layout::CssLayout, motion, radius, sp, typography};
use mappd_ui::button::{Button, Look, Size};
use mappd_ui::field::{Field, FieldEvent, FieldKind, FieldState, Props};
use mappd_ui::glyph::glyph;
use mappd_ui::segment::{Segment, Segmented};
use rune::{Curve, Edge, El, Key, KeyEvent, Transition, Tx, col, row, text};

use crate::state::{App, Screen, ToastTone};

pub const LABEL: &str = "Assign keys";
pub const LAYER: &str = "assign-layer";
pub const ORDER: &str = "assign-order";
pub const START: &str = "assign-start";
pub const SUMMARY: &str = "assign-summary";
pub const HINT: &str = "assign-hint";
pub const APPLY: &str = "assign-apply";
pub const CANCEL: &str = "assign-cancel";
pub const CLOSE: &str = "assign-close";
pub const WIDTH: f32 = 300.0;
pub const BOTTOM: f32 = 16.0;
const SIDE: f32 = 16.0;
const LIFT: f32 = 24.0;
const ROUND: f32 = 16.0;
const BODY_GAP: f32 = 10.0;
const BODY_TOP: f32 = 4.0;
const BODY_SIDE: f32 = 14.0;
const FOOT_GAP: f32 = 6.0;
const FOOT_Y: f32 = 10.0;
const FOOT_X: f32 = 12.0;
const NOTE_Y: f32 = 6.0;
const NOTE_X: f32 = 10.0;
pub const LABEL_LIMIT: usize = 400;
const LABEL_SIZE: f32 = 11.0;
const LABEL_HALO: f32 = 3.0;
const LABEL_BOX_W: f32 = 240.0;
const LABEL_BOX_H: f32 = 16.0;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Panel {
    pub run: u64,
    pub open: bool,
    pub order: KeyOrder,
    pub start: String,
}

#[derive(Default)]
pub struct Assign {
    pub panel: Option<Panel>,
    pub field: FieldState,
    closing: Option<f64>,
}

impl Assign {
    pub fn shown(&self) -> bool {
        self.panel.is_some()
    }

    pub fn open(&self) -> Option<&Panel> {
        self.panel.as_ref().filter(|p| p.open)
    }

    pub fn tick(&mut self, now: f64) -> bool {
        let Some(panel) = &self.panel else {
            return false;
        };
        if panel.open {
            return false;
        }
        let due = *self
            .closing
            .get_or_insert(now + motion::dur::DRAWER_OUT.as_secs_f64());
        if now < due {
            return false;
        }
        self.panel = None;
        self.closing = None;
        true
    }

    pub fn due(&self) -> Option<f64> {
        self.closing
    }
}

pub fn panel_key(run: u64) -> String {
    format!("assign-keys-{run}")
}

pub fn start_row(raw: &str) -> usize {
    let raw = raw.trim();
    let raw = raw.strip_prefix('+').unwrap_or(raw);
    let digits: String = raw.chars().take_while(char::is_ascii_digit).collect();
    digits
        .parse::<usize>()
        .ok()
        .filter(|v| *v >= 1)
        .unwrap_or(1)
}

fn count(n: usize, one: &str, many: &str) -> String {
    format!("{} {}", grouped(n), if n == 1 { one } else { many })
}

pub fn assigned_text(plan: &KeyPlanInfo) -> String {
    let mut text = format!("Assigned {}.", count(plan.assigned, "key", "keys"));
    if plan.left > 0 {
        text.push_str(&format!(
            " {} no key.",
            count(plan.left, "shape got", "shapes got")
        ));
    }
    text
}

pub fn summary(plan: &KeyPlanInfo, start: usize) -> String {
    if !plan.active {
        return "Reading the grid…".to_owned();
    }
    if plan.shapes == 0 {
        return "Select bindable shapes to give them keys.".to_owned();
    }
    if plan.assigned == 0 {
        return format!(
            "{} picked. Keys go from row {} down.",
            count(plan.shapes, "shape", "shapes"),
            grouped(start)
        );
    }
    let first = plan.first.as_deref().unwrap_or_default();
    let last = match (plan.assigned > 1, plan.last.as_deref()) {
        (true, Some(last)) => format!(" to {last}"),
        _ => String::new(),
    };
    format!(
        "{} {first}{last}.",
        count(plan.assigned, "shape gets", "shapes get")
    )
}

pub fn left_note(plan: &KeyPlanInfo) -> Option<String> {
    (plan.active && plan.left > 0).then(|| {
        let keys = if plan.keys == 0 {
            "No keys are left.".to_owned()
        } else {
            format!(
                "Only {} left.",
                count(plan.keys, "free key is", "free keys are")
            )
        };
        format!(
            "{} no key. {keys}",
            count(plan.left, "shape gets", "shapes get")
        )
    })
}

pub fn skipped_note(plan: &KeyPlanInfo) -> Option<String> {
    (plan.active && plan.skipped > 0).then(|| {
        format!(
            "{} not bindable and keep {} name.",
            count(plan.skipped, "element is", "elements are"),
            if plan.skipped == 1 { "its" } else { "their" }
        )
    })
}

fn filter_name(filter: GridFilter) -> &'static str {
    match filter {
        GridFilter::All => "all",
        GridFilter::Missing => "missing",
        GridFilter::Bound => "bound",
        GridFilter::Conflict => "conflict",
        GridFilter::Issues => "issues",
    }
}

pub fn view_text(plan: &KeyPlanInfo) -> Option<String> {
    let mut parts = Vec::new();
    if plan.view_sorted {
        parts.push("sorted".to_owned());
    }
    if plan.view_filter != GridFilter::All {
        parts.push(format!("{} only", filter_name(plan.view_filter)));
    }
    if !plan.view_search.is_empty() {
        parts.push(format!("search “{}”", plan.view_search));
    }
    (!parts.is_empty()).then(|| format!("Names view: {}", parts.join(", ")))
}

fn preview(app: &mut App, order: KeyOrder, start: usize) {
    let _ = app.engine.dispatch(Action::PreviewKeys { order, start });
}

pub fn open(app: &mut App) {
    app.screen = Screen::Canvas;
    app.stage_menu = None;
    let run = match &app.assign.panel {
        None => Some(0),
        Some(panel) if panel.open => None,
        Some(panel) => Some(panel.run + 1),
    };
    if let Some(run) = run {
        app.assign.panel = Some(Panel {
            run,
            open: true,
            order: KeyOrder::View,
            start: "1".to_owned(),
        });
        app.assign.field = FieldState::default();
        app.assign.closing = None;
        app.focus = Some(panel_key(run));
    }
    preview(app, KeyOrder::View, 1);
}

pub fn choose(app: &mut App, order: KeyOrder) {
    let Some(panel) = app.assign.panel.as_mut().filter(|p| p.open) else {
        return;
    };
    if panel.order == order {
        return;
    }
    panel.order = order;
    let start = start_row(&panel.start);
    preview(app, order, start);
}

pub fn typed(app: &mut App, value: String) {
    let Some(panel) = app.assign.panel.as_mut().filter(|p| p.open) else {
        return;
    };
    let start = start_row(&value);
    let changed = start != start_row(&panel.start);
    panel.start = value;
    let order = panel.order;
    if changed {
        preview(app, order, start);
    }
}

pub fn apply(app: &mut App) {
    if app.assign.open().is_none() {
        return;
    }
    let plan = app.engine.key_plan();
    if app.read_only() || !plan.active || plan.assigned == 0 {
        return;
    }
    let _ = app.engine.dispatch(Action::ApplyKeys);
    close(app, Some(assigned_text(&plan)));
}

pub fn cancel(app: &mut App) {
    if app.assign.open().is_none() {
        return;
    }
    let _ = app.engine.dispatch(Action::ClearKeys);
    close(app, None);
}

fn close(app: &mut App, text: Option<String>) {
    if let Some(panel) = app.assign.panel.as_mut() {
        panel.open = false;
    }
    if let Some(text) = text {
        let now = app.now;
        app.notice(now, text, ToastTone::Ok, Some(LABEL.to_owned()));
    }
}

fn field_state(app: &mut App) -> &mut FieldState {
    &mut app.assign.field
}

fn field_event(app: &mut App, event: FieldEvent, _: &mut Tx) {
    match event {
        FieldEvent::Drafted(value) | FieldEvent::Committed(value) | FieldEvent::Picked(value) => {
            typed(app, value)
        }
        FieldEvent::Leave => cancel(app),
        FieldEvent::Undo | FieldEvent::Redo | FieldEvent::Scrubbed { .. } => {}
    }
}

pub fn layer(app: &App, t: &Theme) -> El {
    row()
        .key(LAYER)
        .pin(Some(0.0), None, Some(0.0), Some(BOTTOM))
        .px(SIDE)
        .justify_center()
        .children(app.assign.open().map(|panel| view(app, panel, t)))
}

fn note(t: &Theme, message: String) -> El {
    let c = &t.colors;
    row()
        .items_center()
        .gap(sp(2.0))
        .pt(NOTE_Y)
        .pb(NOTE_Y)
        .px(NOTE_X)
        .radius(radius::LG)
        .fill(c.warn_soft)
        .child(glyph(Icon::Warn).color(c.warn))
        .child(
            text(message)
                .font(typography::SM)
                .color(c.text)
                .wrap()
                .grow(1.0)
                .shrink()
                .min_w(0.0),
        )
}

fn paragraph(t: &Theme, key: &str, message: String) -> El {
    text(message)
        .key(key.to_owned())
        .font(typography::SM)
        .color(t.colors.muted)
        .wrap()
}

fn view(app: &App, panel: &Panel, t: &Theme) -> El {
    let c = &t.colors;
    let plan = app.engine.key_plan();
    let read_only = app.read_only();
    let start = start_row(&panel.start);
    let head = row()
        .items_center()
        .gap(sp(2.0))
        .pt(10.0)
        .pr(8.0)
        .pb(8.0)
        .pl(14.0)
        .child(
            row()
                .items_center()
                .gap(sp(2.0))
                .grow(1.0)
                .child(glyph(Icon::Link).color(c.muted))
                .child(
                    text(LABEL)
                        .role("heading")
                        .level(2)
                        .font(typography::style(
                            typography::size::BASE,
                            typography::weight::SEMIBOLD,
                        ))
                        .color(c.text),
                ),
        )
        .child(
            Button::icon(CLOSE, Icon::Close, "Close")
                .size(Size::Small)
                .no_tip()
                .on_press(|s: &mut App, _: &mut Tx| cancel(s))
                .build(t),
        );
    let order = Segmented::new(ORDER, "Key order")
        .segment(
            Segment::new("assign-order-view", "Names view order")
                .on_press(|s: &mut App, _: &mut Tx| choose(s, KeyOrder::View)),
        )
        .segment(
            Segment::new("assign-order-grid", "Grid order")
                .on_press(|s: &mut App, _: &mut Tx| choose(s, KeyOrder::Grid)),
        )
        .selected(Some(match panel.order {
            KeyOrder::View => 0,
            KeyOrder::Grid => 1,
        }))
        .build(t);
    let props = Props {
        listed: true,
        ..Props::new(panel.start.clone(), FieldKind::Text)
    };
    let field = Field::new(START, "Start at row", props)
        .tag("From row")
        .wide_tag()
        .build(t, &app.assign.field, field_state, field_event);
    let mut body = col()
        .gap(BODY_GAP)
        .pt(BODY_TOP)
        .px(BODY_SIDE)
        .pb(BODY_SIDE)
        .child(order)
        .child(field)
        .child(paragraph(t, SUMMARY, summary(&plan, start)))
        .children(left_note(&plan).map(|m| note(t, m)))
        .children(skipped_note(&plan).map(|m| note(t, m)));
    if plan.active && panel.order == KeyOrder::View {
        body = body.children(view_text(&plan).map(|m| paragraph(t, HINT, m)));
    }
    let foot = row()
        .justify_end()
        .gap(FOOT_GAP)
        .pt(FOOT_Y)
        .pb(FOOT_Y)
        .px(FOOT_X)
        .css_border_sides([border::HAIRLINE, 0.0, 0.0, 0.0], c.border)
        .child(
            Button::text(CANCEL, "Cancel")
                .size(Size::Small)
                .look(Look::Outline)
                .on_press(|s: &mut App, _: &mut Tx| cancel(s))
                .build(t),
        )
        .child(
            Button::text(APPLY, "Assign")
                .size(Size::Small)
                .look(Look::Solid)
                .disabled(read_only || !plan.active || plan.assigned == 0)
                .on_press(|s: &mut App, _: &mut Tx| apply(s))
                .build(t),
        );
    col()
        .key(panel_key(panel.run))
        .role("dialog")
        .label(LABEL)
        .focusable(true)
        .w_full()
        .max_w(WIDTH)
        .radius(ROUND)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .on_key(|s: &mut App, event: &KeyEvent, _: &mut Tx| {
            if event.key == Key::Escape {
                cancel(s);
                true
            } else {
                false
            }
        })
        .transition(
            Transition::move_edge(Edge::Bottom)
                .combined(Transition::offset(0.0, LIFT))
                .fade_last(0.01),
        )
        .transition_motion(
            Curve::tween(
                motion::dur::DRAWER.as_secs_f32(),
                motion::ease::DRAWER.easing(),
            ),
            Curve::tween(
                motion::dur::DRAWER_OUT.as_secs_f32(),
                motion::ease::DRAWER.easing(),
            ),
        )
        .child(head)
        .child(body)
        .child(foot)
}

pub fn key_label_key(index: usize) -> String {
    format!("assign-label-{index}")
}

pub fn key_labels(app: &App, t: &Theme) -> Vec<El> {
    if !app.engine.key_plan().active {
        return Vec::new();
    }
    let c = &t.colors;
    let view = app.stage.view(app.engine.as_ref());
    let viewport = app.stage.viewport();
    app.engine
        .key_pairs()
        .into_iter()
        .filter_map(|pair| {
            let element = app.engine.element(&pair.id)?;
            let at = view.to_screen(shape_rect(&element)?.center());
            let inside =
                at.x >= 0.0 && at.y >= 0.0 && at.x <= viewport.width && at.y <= viewport.height;
            inside.then_some((at, pair.name))
        })
        .take(LABEL_LIMIT)
        .enumerate()
        .map(|(index, (at, name))| {
            row()
                .key(key_label_key(index))
                .absolute(
                    at.x as f32 - LABEL_BOX_W / 2.0,
                    at.y as f32 - LABEL_BOX_H / 2.0,
                )
                .w(LABEL_BOX_W)
                .h(LABEL_BOX_H)
                .justify_center()
                .items_center()
                .a11y_hidden()
                .child(
                    text(name)
                        .font(typography::style(LABEL_SIZE, typography::weight::SEMIBOLD))
                        .color(c.accent)
                        .text_stroke(LABEL_HALO, c.raised),
                )
        })
        .collect()
}
