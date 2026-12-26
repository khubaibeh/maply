#[path = "../tests/all/support/starry.rs"]
mod starry;

use std::time::Duration;

use mappd_fake_engine::FakeEngine;
use mappd_model::engine::{Engine, Slice};
use mappd_stage::camera::View;
use mappd_stage::look::Look;
use mappd_stage::port::Port;
use mappd_stage::stage::Stage;
use mappd_stage::view::{StageHost, view};
use mappd_theme::{Scheme, Theme};
use rune::prefs::Prefs;
use rune::{AppSpec, Cx, El, Tx};

#[derive(Clone, Copy, PartialEq, Eq)]
enum Start {
    Fit,
    Actual,
}

struct Snap {
    engine: Box<dyn Engine>,
    stage: Stage,
    prefs: Prefs,
    scheme: Scheme,
    start: Start,
    placed: bool,
}

impl StageHost for Snap {
    fn stage(&self) -> &Stage {
        &self.stage
    }

    fn stage_parts(&mut self) -> (&mut Stage, &mut dyn Engine) {
        (&mut self.stage, self.engine.as_mut())
    }
}

fn init() -> Snap {
    Snap {
        engine: Box::new(FakeEngine::new(starry::starry_night(), None)),
        stage: Stage::new(Port::renderer(), None, Look::DEFAULT),
        prefs: Prefs::memory(),
        scheme: Scheme::Light,
        start: Start::Fit,
        placed: false,
    }
}

fn place(s: &mut Snap) {
    let viewport = s.stage.viewport();
    let engine = s.engine.as_mut();
    match s.start {
        Start::Fit => s.stage.fit(engine),
        Start::Actual => {
            let frame = engine.doc().canvas.frame.rect();
            let center = frame.center();
            s.stage.move_view(
                engine,
                View {
                    x: center.x - viewport.width / 2.0,
                    y: center.y - viewport.height / 2.0,
                    zoom: 1.0,
                },
            );
        }
    }
}

fn poll(s: &mut Snap, seconds: f64, tx: &mut Tx) -> bool {
    s.stage.set_look(Look::of(Theme::get(s.scheme)));
    let mut changes = s.engine.take_changes();
    if !s.placed && s.stage.viewport().width > 1.0 {
        place(s);
        s.placed = true;
        changes.merge(s.engine.take_changes());
        changes.insert(Slice::Camera);
    }
    let polled = s.stage.poll(
        s.engine.as_mut(),
        changes,
        Duration::from_secs_f64(seconds.max(0.0)),
        &mut s.prefs,
    );
    if let Some(wake) = polled.wake {
        tx.wake_after(wake);
    }
    polled.changed || !changes.is_empty()
}

fn snap_view(s: &Snap, cx: &mut Cx<Snap>) -> El {
    view(s, cx.window_size(), [])
}

type Scene = (&'static str, fn(&mut Snap));

const SCENES: &[Scene] = &[
    ("fit-light", |s| {
        s.scheme = Scheme::Light;
        s.start = Start::Fit;
    }),
    ("fit-dark", |s| {
        s.scheme = Scheme::Dark;
        s.start = Start::Fit;
    }),
    ("zoom1-light", |s| {
        s.scheme = Scheme::Light;
        s.start = Start::Actual;
    }),
    ("zoom1-dark", |s| {
        s.scheme = Scheme::Dark;
        s.start = Start::Actual;
    }),
];

fn main() {
    AppSpec {
        scenes: SCENES,
        poll: Some(poll),
        ..AppSpec::without_init("stage-snap", (1280.0, 800.0), snap_view)
    }
    .with_init(init)
    .settle_ready(Duration::from_secs(120), |s| {
        s.placed && s.stage.is_settled()
    })
    .run();
}
