use std::cell::RefCell;
use std::collections::HashSet;
use std::time::Duration;

use mappd_theme::Theme;
use mappd_theme::controls::tip as tok;
use rune::{Cx, El, Key, KeyEvent, Provided, Tx, el};

use crate::tip::{TipSide, tip_layer};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum InputKind {
    #[default]
    Pointer,
    Key,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct OpenTip {
    pub key: String,
    pub text: String,
    pub side: TipSide,
    pub delay: f64,
}

#[derive(Debug)]
pub(crate) struct Hub {
    tip: Option<OpenTip>,
    shown_at: f64,
    hidden_at: f64,
    input: InputKind,
    hovered: HashSet<String>,
    focused: HashSet<String>,
}

impl Default for Hub {
    fn default() -> Hub {
        Hub {
            tip: None,
            shown_at: 0.0,
            hidden_at: f64::NEG_INFINITY,
            input: InputKind::Pointer,
            hovered: HashSet::new(),
            focused: HashSet::new(),
        }
    }
}

impl Hub {
    fn show(&mut self, key: &str, text: &str, side: TipSide, delay: f64, now: f64) {
        self.tip = Some(OpenTip {
            key: key.to_owned(),
            text: text.to_owned(),
            side,
            delay,
        });
        self.shown_at = now + delay;
    }

    fn enter(&mut self, key: &str, text: &str, side: TipSide, now: f64) {
        let delay = if now - self.hidden_at < tok::WARM_SECS {
            0.0
        } else {
            tok::DELAY_SECS
        };
        self.show(key, text, side, delay, now);
    }

    fn hide(&mut self, now: f64) {
        if self.tip.take().is_some() && now >= self.shown_at {
            self.hidden_at = now;
        }
    }

    fn leave(&mut self, key: &str, now: f64) {
        if self.tip.as_ref().is_some_and(|tip| tip.key == key) {
            self.hide(now);
        }
    }

    fn press(&mut self) {
        self.tip = None;
        self.hidden_at = f64::NEG_INFINITY;
        self.input = InputKind::Pointer;
    }

    fn key(&mut self, event: &KeyEvent, now: f64) {
        if !matches!(event.key, Key::Modifier { .. } | Key::CapsLock) {
            self.input = InputKind::Key;
        }
        if event.key == Key::Escape {
            self.hide(now);
        }
    }
}

type Shared = Provided<RefCell<Hub>>;

fn hub() -> Option<Shared> {
    rune::provided::<RefCell<Hub>>()
}

fn refresh(tx: &mut Tx) {
    tx.animated();
    tx.wake_after(Duration::ZERO);
}

pub(crate) fn open_tip() -> Option<OpenTip> {
    hub().and_then(|hub| hub.borrow().tip.clone())
}

pub(crate) fn is_hovered(key: &str) -> bool {
    hub().is_some_and(|hub| hub.borrow().hovered.contains(key))
}

pub(crate) fn has_focus_within(key: &str) -> bool {
    hub().is_some_and(|hub| hub.borrow().focused.contains(key))
}

pub(crate) fn with_tip(el: El, key: &str, text: &str, side: TipSide) -> El {
    let Some(hub) = hub() else {
        return el;
    };
    let (hover_hub, focus_hub, press_hub) = (hub.clone(), hub.clone(), hub);
    let (hover_key, focus_key) = (key.to_owned(), key.to_owned());
    let (hover_text, focus_text) = (text.to_owned(), text.to_owned());
    el.description(text.to_owned())
        .on_hover_change_any(move |on, tx| {
            let now = tx.clock();
            let mut hub = hover_hub.borrow_mut();
            if on {
                hub.enter(&hover_key, &hover_text, side, now);
            } else {
                hub.leave(&hover_key, now);
            }
            drop(hub);
            refresh(tx);
        })
        .on_focus_change_any(move |on, tx| {
            let now = tx.clock();
            let mut hub = focus_hub.borrow_mut();
            if on && tx.focus_visible() {
                hub.show(&focus_key, &focus_text, side, 0.0, now);
            } else if !on {
                hub.leave(&focus_key, now);
            }
            drop(hub);
            refresh(tx);
        })
        .on_pressing_change_any(move |on, tx| {
            if on {
                press_hub.borrow_mut().press();
                refresh(tx);
            }
        })
}

pub(crate) fn track_hover(el: El, key: &str) -> El {
    let Some(hub) = hub() else {
        return el;
    };
    let key = key.to_owned();
    el.on_hover_change_any(move |on, tx| {
        let mut hub = hub.borrow_mut();
        if on {
            hub.hovered.insert(key.clone());
        } else {
            hub.hovered.remove(&key);
        }
        drop(hub);
        refresh(tx);
    })
}

pub(crate) fn track_focus_within(el: El, key: &str) -> El {
    let Some(hub) = hub() else {
        return el;
    };
    let key = key.to_owned();
    el.on_focus_within_change_any(move |on, tx| {
        let mut hub = hub.borrow_mut();
        if on {
            hub.focused.insert(key.clone());
        } else {
            hub.focused.remove(&key);
        }
        drop(hub);
        refresh(tx);
    })
}

#[derive(Clone, Debug)]
pub(crate) struct InputWatch(Option<Shared>);

impl InputWatch {
    pub fn now() -> InputWatch {
        InputWatch(hub())
    }

    pub fn kind(&self) -> InputKind {
        self.0
            .as_ref()
            .map_or(InputKind::Pointer, |hub| hub.borrow().input)
    }

    pub fn settle(&self, tx: &mut Tx) {
        if self.kind() == InputKind::Key {
            tx.instant();
        }
    }

    pub fn press(&self) {
        if let Some(hub) = &self.0 {
            hub.borrow_mut().press();
        }
    }

    fn key(&self, event: &KeyEvent, now: f64) {
        if let Some(hub) = &self.0 {
            hub.borrow_mut().key(event, now);
        }
    }
}

pub(crate) fn observe_keys<S: 'static>(el: El, watch: &InputWatch) -> El {
    let watch = watch.clone();
    el.on_key_preview::<S>(move |_, event, tx| {
        watch.key(event, tx.clock());
        refresh(tx);
        false
    })
}

fn observe_input<S: 'static>(el: El) -> El {
    let watch = InputWatch::now();
    let press = watch.clone();
    observe_keys::<S>(el, &watch).on_any_press::<S>(move |_, _, _, tx| {
        press.press();
        refresh(tx);
    })
}

#[derive(Clone, Debug)]
pub struct Ui(Shared);

impl Default for Ui {
    fn default() -> Ui {
        Ui(Provided::new(RefCell::new(Hub::default())))
    }
}

impl Ui {
    pub fn new() -> Ui {
        Ui::default()
    }

    pub fn input_kind(&self) -> InputKind {
        self.0.borrow().input
    }

    pub fn view<S: 'static>(
        &self,
        t: &Theme,
        cx: &mut Cx<S>,
        build: impl FnOnce(&mut Cx<S>) -> El,
    ) -> El {
        cx.provide(&self.0, |cx| {
            let root = build(cx);
            let layer = tip_layer(t, open_tip());
            let escape = layer.is_some().then(|| {
                let hub = self.0.clone();
                el().key("mappd-tip-escape")
                    .absolute(0.0, 0.0)
                    .size(0.0, 0.0)
                    .on_escape::<S>(move |_, tx| hub.borrow_mut().hide(tx.clock()))
            });
            observe_input::<S>(
                el().w_full()
                    .h_full()
                    .child(root)
                    .children(layer)
                    .children(escape),
            )
        })
    }
}
