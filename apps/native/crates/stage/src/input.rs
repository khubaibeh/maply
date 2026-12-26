use mappd_model::engine::Engine;
use rune::{Key, KeyEvent, MagnifyEvent, WheelEvent};

use crate::camera::{Direction, WHEEL_STEP_LIMIT, wheel_zoom_factor};
use crate::stage::Stage;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ViewKind {
    Fit,
    In,
    Out,
    Actual,
    Selection,
}

pub fn view_key(event: &KeyEvent) -> Option<ViewKind> {
    let mods = event.mods;
    if mods.alt {
        return None;
    }
    match &event.key {
        Key::Command(c) => match c {
            '=' | '+' => Some(ViewKind::In),
            '-' => Some(ViewKind::Out),
            '0' if !mods.shift => Some(ViewKind::Actual),
            _ => None,
        },
        Key::Text(text) if !mods.cmd => match text.as_str() {
            "+" | "=" => Some(ViewKind::In),
            "-" | "_" => Some(ViewKind::Out),
            ")" => Some(ViewKind::Actual),
            "!" => Some(ViewKind::Fit),
            "@" => Some(ViewKind::Selection),
            _ => None,
        },
        _ => None,
    }
}

pub fn is_space(event: &KeyEvent) -> bool {
    matches!(&event.key, Key::Text(t) if t == " ") && !event.mods.cmd
}

pub fn magnify_factor(event: &MagnifyEvent) -> f64 {
    let delta = f64::from(event.delta);
    let factor = if event.wheel && event.ticks.is_none() {
        (2.0 * delta).exp()
    } else {
        1.0 + delta
    };
    factor.clamp(1.0 / WHEEL_STEP_LIMIT, WHEEL_STEP_LIMIT)
}

impl Stage {
    pub fn apply_view(&mut self, engine: &mut dyn Engine, kind: ViewKind) {
        match kind {
            ViewKind::Fit => self.fit(engine),
            ViewKind::In => self.zoom_step(engine, Direction::In),
            ViewKind::Out => self.zoom_step(engine, Direction::Out),
            ViewKind::Actual => self.zoom_to(engine, 1.0),
            ViewKind::Selection => self.fit_selection(engine),
        }
    }

    pub fn wheel(&mut self, engine: &mut dyn Engine, event: &WheelEvent) -> bool {
        let (x, y) = (f64::from(event.x), f64::from(event.y));
        if event.mods.cmd || event.mods.ctrl {
            self.zoom_by(engine, wheel_zoom_factor(-f64::from(event.dy)), x, y);
        } else {
            let (dx, dy) = (f64::from(event.dx), f64::from(event.dy));
            let sideways = event.mods.shift && dx == 0.0;
            self.pan_by(
                engine,
                if sideways { dy } else { dx },
                if sideways { 0.0 } else { dy },
            );
        }
        true
    }

    pub fn magnify(&mut self, engine: &mut dyn Engine, event: &MagnifyEvent) -> bool {
        self.zoom_by(
            engine,
            magnify_factor(event),
            f64::from(event.x),
            f64::from(event.y),
        );
        true
    }

    pub fn key(&mut self, engine: &mut dyn Engine, event: &KeyEvent) -> bool {
        if is_space(event) {
            if self.space() {
                return true;
            }
            self.set_space(true);
            return self.space();
        }
        match view_key(event) {
            Some(kind) => {
                self.apply_view(engine, kind);
                true
            }
            None => false,
        }
    }

    pub fn key_up(&mut self, event: &KeyEvent) -> bool {
        if is_space(event) && self.space() {
            self.set_space(false);
            return true;
        }
        false
    }
}
