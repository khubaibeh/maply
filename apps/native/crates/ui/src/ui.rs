use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::time::Duration;

use mappd_theme::Theme;
use mappd_theme::controls::tip as tok;
use std::rc::Rc;

use rune::{Cx, El, Key, KeyEvent, Provided, RegionToken, RetainedRegion, Tx, WheelHandler, el};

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

#[derive(Clone, Debug, PartialEq)]
struct Shown {
    key: String,
    delay: f64,
}

#[derive(Debug)]
pub(crate) struct Hub {
    tip: Option<Shown>,
    shown_at: f64,
    hidden_at: f64,
    input: InputKind,
    anchors: HashMap<String, (String, TipSide)>,
    tracked: HashSet<String>,
    late_anchors: HashMap<String, (String, TipSide)>,
    late_tracked: HashSet<String>,
    building: bool,
    hovered: HashSet<String>,
    focused: HashSet<String>,
    layer: RegionToken,
}

impl Hub {
    fn new(layer: RegionToken) -> Hub {
        Hub {
            tip: None,
            shown_at: 0.0,
            hidden_at: f64::NEG_INFINITY,
            input: InputKind::Pointer,
            anchors: HashMap::new(),
            tracked: HashSet::new(),
            late_anchors: HashMap::new(),
            late_tracked: HashSet::new(),
            building: false,
            hovered: HashSet::new(),
            focused: HashSet::new(),
            layer,
        }
    }
}

impl Hub {
    fn show(&mut self, key: &str, delay: f64, now: f64) {
        self.tip = Some(Shown {
            key: key.to_owned(),
            delay,
        });
        self.shown_at = now + delay;
    }

    fn enter(&mut self, key: &str, now: f64) {
        let delay = if now - self.hidden_at < tok::WARM_SECS {
            0.0
        } else {
            tok::DELAY_SECS
        };
        self.show(key, delay, now);
    }

    fn hide(&mut self, now: f64) -> bool {
        let Some(_) = self.tip.take() else {
            return false;
        };
        if now >= self.shown_at {
            self.hidden_at = now;
        }
        true
    }

    fn leave(&mut self, key: &str, now: f64) {
        if self.tip.as_ref().is_some_and(|tip| tip.key == key) {
            self.hide(now);
        }
    }

    fn redraw_tip(&self, tx: &mut Tx) {
        tx.invalidate_region(self.layer.clone());
    }

    fn press(&mut self) {
        self.tip = None;
        self.hidden_at = f64::NEG_INFINITY;
        self.input = InputKind::Pointer;
    }

    fn key(&mut self, event: &KeyEvent, tx: &mut Tx) {
        if !matches!(event.key, Key::Modifier { .. } | Key::CapsLock) {
            self.input = InputKind::Key;
        }
        if event.key == Key::Escape && self.hide(tx.clock()) {
            self.redraw_tip(tx);
        }
    }

    fn begin(&mut self) {
        self.anchors.clear();
        self.tracked.clear();
        self.building = true;
    }

    fn finish(&mut self) {
        self.building = false;
        let (tracked, late) = (&self.tracked, &self.late_tracked);
        self.hovered
            .retain(|key| tracked.contains(key) || late.contains(key));
        self.focused
            .retain(|key| tracked.contains(key) || late.contains(key));
    }

    fn anchor(&mut self, key: &str, text: &str, side: TipSide) {
        let anchors = if self.building {
            &mut self.anchors
        } else {
            &mut self.late_anchors
        };
        if anchors.len() >= LATE_LIMIT && !self.building {
            anchors.clear();
        }
        anchors.insert(key.to_owned(), (text.to_owned(), side));
    }

    fn track(&mut self, key: &str) {
        let tracked = if self.building {
            &mut self.tracked
        } else {
            &mut self.late_tracked
        };
        if tracked.len() >= LATE_LIMIT && !self.building {
            tracked.clear();
        }
        tracked.insert(key.to_owned());
    }

    fn open(&mut self) -> Option<OpenTip> {
        let shown = self.tip.as_ref()?;
        match self
            .anchors
            .get(&shown.key)
            .or_else(|| self.late_anchors.get(&shown.key))
        {
            Some((text, side)) => Some(OpenTip {
                key: shown.key.clone(),
                text: text.clone(),
                side: *side,
                delay: shown.delay,
            }),
            None => {
                self.tip = None;
                None
            }
        }
    }
}

type Shared = Provided<RefCell<Hub>>;

const LATE_LIMIT: usize = 4096;

thread_local! {
    static LAST: RefCell<Option<Shared>> = const { RefCell::new(None) };
}

fn hub() -> Option<Shared> {
    rune::provided::<RefCell<Hub>>().or_else(|| LAST.with(|last| last.borrow().clone()))
}

fn refresh(tx: &mut Tx) {
    tx.animated();
    tx.wake_after(Duration::ZERO);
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
    hub.borrow_mut().anchor(key, text, side);
    let (hover_hub, focus_hub, press_hub) = (hub.clone(), hub.clone(), hub);
    let (hover_key, focus_key) = (key.to_owned(), key.to_owned());
    el.description(text.to_owned())
        .on_hover_change_any(move |on, tx| {
            let now = tx.clock();
            let mut hub = hover_hub.borrow_mut();
            if on {
                hub.enter(&hover_key, now);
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
                hub.show(&focus_key, 0.0, now);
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

fn tracked(hub: &Shared, key: &str) {
    hub.borrow_mut().track(key);
}

pub(crate) fn track_hover(el: El, key: &str) -> El {
    let Some(hub) = hub() else {
        return el;
    };
    tracked(&hub, key);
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
    tracked(&hub, key);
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

    fn key(&self, event: &KeyEvent, tx: &mut Tx) {
        if let Some(hub) = &self.0 {
            hub.borrow_mut().key(event, tx);
        }
    }

    fn hide(&self, tx: &mut Tx) {
        if let Some(hub) = &self.0 {
            let mut hub = hub.borrow_mut();
            if hub.hide(tx.clock()) {
                hub.redraw_tip(tx);
            }
        }
    }
}

pub(crate) fn observe_keys<S: 'static>(el: El, watch: &InputWatch) -> El {
    let watch = watch.clone();
    el.on_key_preview::<S>(move |_, event, tx| {
        watch.key(event, tx);
        false
    })
}

fn observe_input<S: 'static>(el: El) -> El {
    let watch = InputWatch::now();
    let (press, wheel, blur) = (watch.clone(), watch.clone(), watch.clone());
    observe_keys::<S>(el, &watch)
        .on_any_press::<S>(move |_, _, _, tx| {
            press.press();
            refresh(tx);
        })
        .on_wheel_handler(WheelHandler::new(move |_: &mut S, _, tx: &mut Tx| {
            wheel.hide(tx);
            false
        }))
        .on_window_focus::<S>(move |_, focused, tx| {
            if !focused {
                blur.hide(tx);
            }
        })
}

#[derive(Clone, Debug)]
pub struct Ui(Shared, Rc<RetainedRegion>);

impl Default for Ui {
    fn default() -> Ui {
        let layer = RetainedRegion::new();
        Ui(
            Provided::new(RefCell::new(Hub::new(layer.token()))),
            Rc::new(layer),
        )
    }
}

impl Ui {
    pub fn new() -> Ui {
        Ui::default()
    }

    pub fn input_kind(&self) -> InputKind {
        self.0.borrow().input
    }

    pub fn key(&self, event: &KeyEvent, tx: &mut Tx) {
        self.0.borrow_mut().key(event, tx);
    }

    pub fn view<S: 'static>(
        &self,
        t: &'static Theme,
        cx: &mut Cx<S>,
        build: impl FnOnce(&mut Cx<S>) -> El,
    ) -> El {
        LAST.with(|last| *last.borrow_mut() = Some(self.0.clone()));
        cx.provide(&self.0, |cx| {
            self.0.borrow_mut().begin();
            let root = build(cx);
            self.0.borrow_mut().finish();
            let hub = self.0.clone();
            let layer = self
                .1
                .view::<S>("mappd-tip-layer", move |_, _| {
                    let open = hub.borrow_mut().open();
                    el().w_full().h_full().children(tip_layer(t, open))
                })
                .absolute(0.0, 0.0)
                .w_full()
                .h_full()
                .inert();
            observe_input::<S>(el().w_full().h_full().child(root).child(layer))
        })
    }
}
