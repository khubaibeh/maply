use std::rc::Rc;

use mappd_theme::{Icon, Theme, border, layout::CssLayout, radius, sp, typography};
use rune::{
    Align, Drag, El, Key, KeyEvent, Phase, Shadow, Side, TextEdit, Tx, el, row, text, text_input,
};

use crate::glyph::glyph;
use crate::tip::Tip;

pub const HEIGHT: f32 = 26.0;
pub const RING: f32 = 3.0;
pub const SCRUB_PIXELS: f32 = 2.0;
pub const WIDE_TAG: f32 = 42.0;
const TAG_MIN: f32 = 10.0;
const AREA_MIN: f32 = 48.0;
const LIST_MIN: f32 = 160.0;
const LIST_MAX: f32 = 320.0;
const LIST_GAP: f32 = 2.0;
const DASH: f32 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FieldLook {
    Rest,
    Focus,
    Error,
    ErrorFocus,
    Disabled,
}

impl FieldLook {
    pub fn from_open(open: bool) -> FieldLook {
        match open {
            true => FieldLook::Focus,
            false => FieldLook::Rest,
        }
    }
}

pub fn field_box(t: &Theme, look: FieldLook) -> El {
    let c = &t.colors;
    let base = row()
        .px(sp(2.0) + border::HAIRLINE)
        .gap(sp(2.0))
        .items_center()
        .min_w(0.0)
        .radius(radius::MD);
    let inset = Shadow {
        x: 0.0,
        y: 1.0,
        blur: 1.0,
        spread: 0.0,
        color: c.f_in,
        inset: true,
    };
    let ring = |color| Shadow {
        x: 0.0,
        y: 0.0,
        blur: 0.0,
        spread: RING,
        color,
        inset: false,
    };
    match look {
        FieldLook::Rest => base
            .fill(c.fface)
            .border_gradient(border::HAIRLINE, c.f_top, c.f_bot)
            .box_shadow(inset),
        FieldLook::Focus => base
            .fill(c.fface)
            .border(border::HAIRLINE, c.ff_line)
            .box_shadow(inset)
            .box_shadow(ring(c.ff_ring)),
        FieldLook::Error => base
            .fill(c.fface)
            .border(border::HAIRLINE, c.fe_line)
            .box_shadow(inset),
        FieldLook::ErrorFocus => base
            .fill(c.fface)
            .border(border::HAIRLINE, c.fe_line)
            .box_shadow(inset)
            .box_shadow(ring(c.fe_ring)),
        FieldLook::Disabled => base
            .border(border::HAIRLINE, c.border_strong)
            .border_dash(DASH, DASH),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FieldKind {
    Text,
    Number,
    Area,
}

#[derive(Clone, Debug, PartialEq)]
pub enum FieldEvent {
    Committed(String),
    Scrubbed { value: String, session: u32 },
    Undo,
    Redo,
    Leave,
    Drafted(String),
    Picked(String),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Props {
    pub value: String,
    pub kind: FieldKind,
    pub step: f64,
    pub disabled: bool,
    pub options: Vec<String>,
    pub listed: bool,
}

impl Props {
    pub fn new(value: impl Into<String>, kind: FieldKind) -> Props {
        Props {
            value: value.into(),
            kind,
            step: 1.0,
            disabled: false,
            options: Vec::new(),
            listed: false,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Scrub {
    x: f32,
    base: f64,
    last: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Handled {
    Pass,
    Took,
}

#[derive(Clone, Debug)]
pub struct FieldState {
    pub edit: TextEdit,
    draft: Option<String>,
    scrub: Option<Scrub>,
    scrubs: u32,
    active: Option<usize>,
    focused: bool,
}

impl Default for FieldState {
    fn default() -> FieldState {
        FieldState {
            edit: TextEdit::new(""),
            draft: None,
            scrub: None,
            scrubs: 0,
            active: None,
            focused: false,
        }
    }
}

pub fn eval_number(raw: &str) -> Option<f64> {
    let clean: Vec<char> = raw
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| if c == ',' { '.' } else { c })
        .collect();
    if clean.is_empty() {
        return None;
    }
    let mut parser = Parser {
        text: &clean,
        at: 0,
    };
    let value = parser.sum()?;
    (parser.at == clean.len() && value.is_finite()).then_some(value)
}

struct Parser<'a> {
    text: &'a [char],
    at: usize,
}

impl Parser<'_> {
    fn peek(&self) -> Option<char> {
        self.text.get(self.at).copied()
    }

    fn atom(&mut self) -> Option<f64> {
        match self.peek()? {
            sign @ ('-' | '+') => {
                self.at += 1;
                let inner = self.atom()?;
                Some(if sign == '-' { -inner } else { inner })
            }
            '(' => {
                self.at += 1;
                let inner = self.sum()?;
                (self.peek() == Some(')')).then(|| {
                    self.at += 1;
                    inner
                })
            }
            _ => self.number(),
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.at;
        while self.peek().is_some_and(|c| c.is_ascii_digit()) {
            self.at += 1;
        }
        self.at - start
    }

    fn number(&mut self) -> Option<f64> {
        let start = self.at;
        let whole = self.digits();
        if self.peek() == Some('.') {
            self.at += 1;
            let frac = self.digits();
            if whole == 0 && frac == 0 {
                self.at = start;
                return None;
            }
        } else if whole == 0 {
            return None;
        }
        let mantissa = self.at;
        if matches!(self.peek(), Some('e' | 'E')) {
            self.at += 1;
            if matches!(self.peek(), Some('+' | '-')) {
                self.at += 1;
            }
            if self.digits() == 0 {
                self.at = mantissa;
            }
        }
        let literal: String = self.text[start..self.at].iter().collect();
        literal.parse().ok()
    }

    fn product(&mut self) -> Option<f64> {
        let mut left = self.atom()?;
        while let Some(op @ ('*' | '/')) = self.peek() {
            self.at += 1;
            let right = self.atom()?;
            left = if op == '*' {
                left * right
            } else {
                left / right
            };
        }
        Some(left)
    }

    fn sum(&mut self) -> Option<f64> {
        let mut left = self.product()?;
        while let Some(op @ ('+' | '-')) = self.peek() {
            self.at += 1;
            let right = self.product()?;
            left = if op == '+' {
                left + right
            } else {
                left - right
            };
        }
        Some(left)
    }
}

fn round2(value: f64) -> f64 {
    let rounded = (value * 100.0 + 0.5).floor() / 100.0;
    if rounded == 0.0 { 0.0 } else { rounded }
}

pub fn format_number(value: f64) -> String {
    format!("{}", round2(value))
}

pub fn step_option(key: &Key, active: Option<usize>, count: usize) -> Option<usize> {
    match (key, count) {
        (_, 0) => None,
        (Key::Down, _) => Some(active.map_or(0, |i| (i + 1) % count)),
        (Key::Up, _) => Some(match active {
            None | Some(0) => count - 1,
            Some(i) => i - 1,
        }),
        _ => None,
    }
}

fn settle(kind: FieldKind, draft: &str) -> Option<String> {
    match kind {
        FieldKind::Number => eval_number(draft).map(format_number),
        FieldKind::Text | FieldKind::Area => Some(draft.to_owned()),
    }
}

impl FieldState {
    pub fn shown<'a>(&'a self, props: &'a Props) -> &'a str {
        self.draft.as_deref().unwrap_or(&props.value)
    }

    pub fn draft(&self) -> Option<&str> {
        self.draft.as_deref()
    }

    pub fn active(&self) -> Option<usize> {
        self.active
    }

    pub fn is_scrubbing(&self) -> bool {
        self.scrub.is_some()
    }

    pub fn is_focused(&self) -> bool {
        self.focused
    }

    pub fn list_open(&self, props: &Props) -> bool {
        props.listed
            && !props.options.is_empty()
            && self.draft.as_deref().is_some_and(|d| d != props.value)
    }

    fn set_draft(&mut self, value: String) {
        if self.edit.text != value {
            self.edit.replace_text(value.clone());
        }
        self.draft = Some(value);
    }

    fn clear(&mut self) {
        self.draft = None;
        self.active = None;
    }

    pub fn focus(&mut self, props: &Props) {
        self.focused = true;
        if self.draft.is_none() {
            self.set_draft(props.value.clone());
        }
    }

    pub fn blur(&mut self, props: &Props) -> Option<FieldEvent> {
        self.focused = false;
        let draft = self.draft.clone()?;
        if draft == props.value {
            self.draft = None;
            return None;
        }
        if props.disabled {
            return None;
        }
        self.draft = None;
        settle(props.kind, &draft)
            .filter(|v| *v != props.value)
            .map(FieldEvent::Committed)
    }

    pub fn typed(&mut self, props: &Props) -> Option<FieldEvent> {
        let value = self.edit.text.clone();
        self.draft = Some(value.clone());
        self.active = None;
        props.listed.then_some(FieldEvent::Drafted(value))
    }

    pub fn pick(&mut self, props: &Props, index: usize) -> Option<FieldEvent> {
        self.clear();
        let value = props.options.get(index)?.clone();
        (!props.disabled).then_some(FieldEvent::Picked(value))
    }

    pub fn scrub_start(&mut self, props: &Props, x: f32) {
        if props.kind != FieldKind::Number || props.disabled {
            return;
        }
        let Some(base) = eval_number(self.shown(props)) else {
            return;
        };
        self.scrub = Some(Scrub {
            x,
            base,
            last: round2(base),
        });
        self.scrubs += 1;
    }

    pub fn scrub_move(&mut self, props: &Props, x: f32, shift: bool) -> Option<FieldEvent> {
        let scrub = self.scrub.as_mut()?;
        let steps = ((x - scrub.x) / SCRUB_PIXELS).trunc() as f64;
        let scale = if shift { 10.0 } else { 1.0 };
        let next = round2(scrub.base + steps * props.step * scale);
        if next == scrub.last {
            return None;
        }
        scrub.last = next;
        let value = format_number(next);
        self.set_draft(value.clone());
        Some(FieldEvent::Scrubbed {
            value,
            session: self.scrubs,
        })
    }

    pub fn scrub_end(&mut self) {
        if self.scrub.take().is_some() {
            self.draft = None;
        }
    }

    pub fn key(&mut self, props: &Props, ev: &KeyEvent) -> (Handled, Option<FieldEvent>) {
        let draft = self.shown(props).to_owned();
        let clean = draft == props.value;
        let command = (ev.mods.cmd || ev.mods.ctrl) && !ev.mods.alt;
        let listed = self.list_open(props);
        match &ev.key {
            Key::Escape if !clean => {
                self.set_draft(props.value.clone());
                (Handled::Took, None)
            }
            Key::Escape => {
                self.draft = None;
                (Handled::Took, Some(FieldEvent::Leave))
            }
            Key::Text(letter) if command && clean => {
                let event = match letter.to_lowercase().as_str() {
                    "z" if ev.mods.shift => FieldEvent::Redo,
                    "z" => FieldEvent::Undo,
                    "y" => FieldEvent::Redo,
                    _ => return (Handled::Pass, None),
                };
                self.draft = None;
                (Handled::Took, Some(event))
            }
            _ if props.disabled => (Handled::Pass, None),
            Key::Up | Key::Down if listed => {
                if let Some(next) = step_option(&ev.key, self.active, props.options.len()) {
                    self.active = Some(next);
                }
                (Handled::Took, None)
            }
            Key::Enter if listed && self.active.is_some_and(|i| i < props.options.len()) => {
                let index = self.active.unwrap_or_default();
                (Handled::Took, self.pick(props, index))
            }
            Key::Enter if props.kind != FieldKind::Area || command => {
                self.clear();
                let event = (!clean)
                    .then(|| settle(props.kind, &draft))
                    .flatten()
                    .filter(|v| *v != props.value)
                    .map(FieldEvent::Committed);
                (Handled::Took, event)
            }
            Key::Up | Key::Down if props.kind == FieldKind::Number => {
                let Some(base) = eval_number(&draft) else {
                    return (Handled::Took, None);
                };
                let sign = if ev.key == Key::Up { 1.0 } else { -1.0 };
                let scale = if ev.mods.shift { 10.0 } else { 1.0 };
                let next = format_number(base + sign * props.step * scale);
                self.set_draft(next.clone());
                (Handled::Took, Some(FieldEvent::Committed(next)))
            }
            Key::Enter => (Handled::Pass, None),
            _ => (Handled::Pass, None),
        }
    }
}

type Access<S> = fn(&mut S) -> &mut FieldState;
type Sink<S> = Rc<dyn Fn(&mut S, FieldEvent, &mut Tx)>;

pub struct Field {
    key: String,
    label: String,
    props: Props,
    placeholder: String,
    tag: String,
    unit: String,
    wide_tag: bool,
    max_len: Option<usize>,
    tip: Option<String>,
    invalid: bool,
}

impl Field {
    pub fn new(key: impl Into<String>, label: impl Into<String>, props: Props) -> Field {
        Field {
            key: key.into(),
            label: label.into(),
            props,
            placeholder: String::new(),
            tag: String::new(),
            unit: String::new(),
            wide_tag: false,
            max_len: None,
            tip: None,
            invalid: false,
        }
    }

    pub fn placeholder(mut self, placeholder: impl Into<String>) -> Field {
        self.placeholder = placeholder.into();
        self
    }

    pub fn tag(mut self, tag: impl Into<String>) -> Field {
        self.tag = tag.into();
        self
    }

    pub fn wide_tag(mut self) -> Field {
        self.wide_tag = true;
        self
    }

    pub fn unit(mut self, unit: impl Into<String>) -> Field {
        self.unit = unit.into();
        self
    }

    pub fn max_len(mut self, n: usize) -> Field {
        self.max_len = Some(n);
        self
    }

    pub fn tip(mut self, tip: impl Into<String>) -> Field {
        self.tip = Some(tip.into());
        self
    }

    pub fn invalid(mut self, invalid: bool) -> Field {
        self.invalid = invalid;
        self
    }

    pub fn input_key(&self) -> String {
        format!("{}-input", self.key)
    }

    pub fn build<S: 'static>(
        self,
        t: &Theme,
        state: &FieldState,
        access: Access<S>,
        sink: impl Fn(&mut S, FieldEvent, &mut Tx) + 'static,
    ) -> El {
        let c = &t.colors;
        let sink: Sink<S> = Rc::new(sink);
        let input_key = self.input_key();
        let props = Rc::new(self.props);
        let area = props.kind == FieldKind::Area;
        let look = match (props.disabled, self.invalid, state.focused) {
            (true, _, _) => FieldLook::Disabled,
            (false, true, true) => FieldLook::ErrorFocus,
            (false, true, false) => FieldLook::Error,
            (false, false, true) => FieldLook::Focus,
            (false, false, false) => FieldLook::Rest,
        };
        let ink = if props.disabled { c.text_2 } else { c.text };
        let size = match area {
            true => typography::size::BASE,
            false => typography::size::SM,
        };
        let line = typography::style(size, typography::weight::NORMAL);
        let mut edit = state.edit.clone();
        if state.draft.is_none() && edit.text != props.value {
            edit.replace_text(props.value.clone());
        }
        let on_focus = {
            let props = props.clone();
            let sink = sink.clone();
            move |s: &mut S, focused: bool, tx: &mut Tx| {
                let field = access(s);
                match focused {
                    true => field.focus(&props),
                    false => {
                        if let Some(event) = field.blur(&props) {
                            sink(s, event, tx);
                        }
                    }
                }
            }
        };
        let on_change = {
            let props = props.clone();
            let sink = sink.clone();
            move |s: &mut S, tx: &mut Tx| {
                if let Some(event) = access(s).typed(&props) {
                    sink(s, event, tx);
                }
            }
        };
        let on_key = {
            let props = props.clone();
            let sink = sink.clone();
            move |s: &mut S, ev: &KeyEvent, tx: &mut Tx| {
                let (handled, event) = access(s).key(&props, ev);
                if let Some(event) = event {
                    sink(s, event, tx);
                }
                handled == Handled::Took
            }
        };
        let mut input = text_input(&edit, line)
            .key(input_key.clone())
            .label(self.label.clone())
            .color(ink)
            .placeholder(self.placeholder.clone(), c.muted)
            .on_edit(move |s: &mut S| &mut access(s).edit)
            .on_focus_change(on_focus)
            .on_input_change(on_change)
            .on_input_key(on_key)
            .read_only(props.disabled)
            .grow(1.0)
            .w(0.0)
            .min_w(0.0);
        input = match area {
            true => input.min_h(AREA_MIN).return_inserts_newline(true),
            false => input.single_line(),
        };
        if let Some(n) = self.max_len {
            input = input.max_len(n);
        }
        let mut field = field_box(t, look).key(self.key.clone());
        if !self.tag.is_empty() {
            field = field.child(tag(
                t,
                &self.tag,
                self.wide_tag,
                &props,
                state,
                access,
                sink.clone(),
            ));
        }
        field = field.child(input);
        if !self.unit.is_empty() {
            field = field.child(
                text(self.unit.clone())
                    .font(line)
                    .color(c.muted)
                    .a11y_hidden(),
            );
        }
        if area {
            field = field.items_start().px(10.0).py(7.0);
        } else {
            field = field.h(HEIGHT);
        }
        if state.list_open(&props) {
            field = field.child(option_list(
                t,
                &self.key,
                &input_key,
                &props,
                state.active,
                access,
                sink,
            ));
        }
        let tip = self.tip.unwrap_or(self.label);
        field.tip(&tip)
    }
}

fn tag<S: 'static>(
    t: &Theme,
    tag: &str,
    wide: bool,
    props: &Rc<Props>,
    state: &FieldState,
    access: Access<S>,
    sink: Sink<S>,
) -> El {
    let c = &t.colors;
    let scrubbable = props.kind == FieldKind::Number && !props.disabled;
    let label = text(tag.to_owned())
        .font(typography::style(
            typography::size::SM,
            typography::weight::NORMAL,
        ))
        .color(if state.is_scrubbing() {
            c.text
        } else {
            c.muted
        })
        .min_w(if wide { WIDE_TAG } else { TAG_MIN })
        .a11y_hidden();
    if !scrubbable {
        return label;
    }
    let props = props.clone();
    el().hover_group_pointer()
        .child(label.group_color(c.text))
        .cursor(rune::Cursor::ResizeEw)
        .on_drag(move |s: &mut S, d: &mut Drag, tx: &mut Tx| {
            let field = access(s);
            match d.phase {
                Phase::Down => field.scrub_start(&props, d.x),
                Phase::Move => {
                    let shift = tx.mods().shift;
                    if let Some(event) = field.scrub_move(&props, d.start_x + d.dx, shift) {
                        sink(s, event, tx);
                    }
                }
                Phase::Up => field.scrub_end(),
            }
        })
}

fn option_list<S: 'static>(
    t: &Theme,
    key: &str,
    anchor: &str,
    props: &Rc<Props>,
    active: Option<usize>,
    access: Access<S>,
    sink: Sink<S>,
) -> El {
    let c = &t.colors;
    let list_key = format!("{key}-list");
    let mut list = rune::col()
        .key(list_key.clone())
        .role("listbox")
        .label("Free keys")
        .min_w(LIST_MIN)
        .max_w(LIST_MAX)
        .padding(sp(1.0))
        .radius(radius::XXL)
        .fill(c.raised)
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .anchored(anchor.to_owned(), Side::Bottom, Align::Start, LIST_GAP)
        .anchored_flip_align(false);
    for (index, option) in props.options.iter().enumerate() {
        let props = props.clone();
        let sink = sink.clone();
        let on = active == Some(index);
        let row = row()
            .key(format!("{list_key}-{index}"))
            .role("option")
            .a11y_selected(on)
            .h(crate::menu::ITEM_HEIGHT)
            .px(sp(2.0))
            .gap(sp(2.0))
            .items_center()
            .radius(radius::MD)
            .hover_fill(c.hover)
            .child(glyph(Icon::Link).color(c.muted))
            .child(
                text(option.clone())
                    .font(typography::style(
                        typography::size::BASE,
                        typography::weight::NORMAL,
                    ))
                    .color(c.text)
                    .wrap()
                    .max_lines(1)
                    .shrink()
                    .min_w(0.0),
            )
            .on_press(move |s: &mut S, tx: &mut Tx| {
                if let Some(event) = access(s).pick(&props, index) {
                    sink(s, event, tx);
                }
            });
        list = list.child(if on { row.fill(c.hover) } else { row });
    }
    el().child(list)
}
