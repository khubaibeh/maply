use kurbo::{Point, Rect};
use mappd_model::engine::{Action, Engine};
use mappd_raster::Typesetter;

use crate::create::{Made, Snapped};
use crate::text::{Measure, TextDone};

pub fn canvas_of(engine: &dyn Engine) -> Rect {
    engine.doc().canvas.frame.rect()
}

pub fn snap_with(engine: &dyn Engine, zoom: f64) -> impl Fn(Point) -> Snapped + '_ {
    move |at| {
        let hit = engine.snap_point(at, zoom);
        Snapped {
            at: hit.at,
            x: hit.x.is_some(),
            y: hit.y.is_some(),
        }
    }
}

impl Made {
    pub fn action(self) -> Option<Action> {
        match self {
            Made::Add { shape, label } => Some(Action::Add {
                shapes: vec![shape],
                label,
            }),
            Made::Nothing | Made::PlaceImage { .. } | Made::StartText { .. } => None,
        }
    }
}

impl TextDone {
    pub fn action(self) -> Option<Action> {
        match self {
            TextDone::Nothing => None,
            TextDone::Add { shape, label } => Some(Action::Add {
                shapes: vec![shape],
                label,
            }),
            TextDone::Edit {
                id,
                text,
                top,
                size,
                label,
            } => Some(Action::EditText {
                id,
                text,
                top,
                size,
                label,
            }),
        }
    }
}

impl Measure for Typesetter {
    fn measure(&mut self, text: &str, size: f64, wrap: Option<f64>) -> kurbo::Size {
        self.measure_box(text, size, wrap)
    }
}
