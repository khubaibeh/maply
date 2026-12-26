use mappd_fake_engine::FakeEngine;
use mappd_model::doc::Document;
use mappd_model::engine::{Engine, GestureIntent};
use mappd_store::error::Problem;
use mappd_store::records::View;
use mappd_workspace::install::{INSTALL_SLICE, Install, Step, install};

use kurbo::Point;

#[test]
fn installs_and_moves_the_camera() {
    let mut engine = FakeEngine::sample();
    let view = View {
        x: 4.0,
        y: 5.0,
        zoom: 2.0,
    };
    let generation = install(&mut engine, Document::new_untitled(), Some(view)).expect("installs");
    assert_eq!(engine.stamp().generation, generation);
    assert_eq!(engine.camera().pan, Point::new(4.0, 5.0));
    assert_eq!(engine.camera().zoom, 2.0);
}

#[test]
fn a_busy_engine_rejects_the_install() {
    let mut engine = FakeEngine::sample();
    engine
        .start_gesture(GestureIntent::Move { at: Point::ZERO })
        .expect("gesture starts");
    let mut job = Install::new(Document::new_untitled(), None);
    let failed = loop {
        match job.step(&mut engine, INSTALL_SLICE) {
            Step::Working => continue,
            Step::Installed(_) => panic!("a busy engine must refuse"),
            Step::Failed(error) => break error,
        }
    };
    assert_eq!(failed.problem, Problem::InstallRejected);
    assert_eq!(failed.detail, "busy");
    assert_eq!(job.tries(), 1);
}

#[test]
fn a_closed_engine_rejects_the_install() {
    let mut engine = FakeEngine::sample();
    engine.close();
    let error = install(&mut engine, Document::new_untitled(), None).expect_err("closed");
    assert_eq!(error.detail, "closed");
}
