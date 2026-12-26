mod support {
    pub mod edited;
    pub mod record;
    pub mod starry;
}

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use kurbo::{Point, Size};
use mappd_model::doc::{
    Base, Canvas, Document, Element, ElementId, Frame, ImageShape, ImageType, NameGrid, Paint,
    RectShape, Shape,
};
use mappd_model::engine::{Action, Engine, SelectIntent};
use mappd_raster::{AssetId, IN_FLIGHT, PER_JOB, Variant};
use mappd_stage::camera::View;
use mappd_stage::images::{AssetBytes, AssetSource, Unreadable};
use mappd_stage::look::Look;
use mappd_stage::port::Mode;
use mappd_stage::saver::{
    CAMERA_SAVE, CameraSaver, CameraStore, camera_key, parse_camera, read_camera,
};
use mappd_stage::stage::{DRAWING_STOPPED, Resize, Stage};
use rune::WheelEvent;
use support::edited::Edited;
use support::record::{Sent, Shared, port};

#[derive(Default)]
struct Store(HashMap<String, String>);

impl CameraStore for Store {
    fn read(&self, key: &str) -> Option<String> {
        self.0.get(key).cloned()
    }

    fn write(&mut self, key: &str, value: &str) {
        self.0.insert(key.to_owned(), value.to_owned());
    }

    fn forget(&mut self, key: &str) {
        self.0.remove(key);
    }
}

fn base() -> Base {
    Base {
        name: String::new(),
        locked: false,
        visible: true,
    }
}

fn rect(i: usize, fill: u32) -> Element {
    Element {
        id: ElementId(format!("e{i}")),
        order_key: format!("{i:08}"),
        shape: Shape::Rect(RectShape {
            base: base(),
            origin: Point::new((i % 40) as f64 * 25.0, (i / 40) as f64 * 25.0),
            size: Size::new(20.0, 20.0),
            fill: Paint::rgb(fill),
            stroke: Paint::None,
            stroke_width: 0.0,
            bindable: true,
            rotation: None,
        }),
    }
}

fn doc(elements: Vec<Element>) -> Document {
    Document {
        name: "grid".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, 1000.0, 1000.0),
            color: Paint::rgb(0xffffff),
        },
        grid: NameGrid::default(),
        elements,
    }
}

fn grid(count: usize, fill: u32) -> Document {
    doc((0..count).map(|i| rect(i, fill)).collect())
}

struct Rig {
    engine: Edited,
    stage: Stage,
    log: Shared,
    store: Store,
}

impl Rig {
    fn new(document: Document, assets: Option<Box<dyn AssetSource>>) -> Rig {
        let (port, log) = port(true);
        let mut stage = Stage::new(port, assets, Look::DEFAULT);
        stage.set_viewport(1000.0, 800.0, 1.0);
        Rig {
            engine: Edited::new(document),
            stage,
            log,
            store: Store::default(),
        }
    }

    fn poll(&mut self, now: Duration) {
        let changes = self.engine.take_changes();
        self.stage
            .poll(&mut self.engine, changes, now, &mut self.store);
    }

    fn settle(&mut self, now: Duration) {
        let started = Instant::now();
        loop {
            self.poll(now);
            if self.stage.is_settled() {
                return;
            }
            assert!(
                started.elapsed() < Duration::from_secs(60),
                "stage did not settle"
            );
            std::thread::sleep(Duration::from_millis(1));
        }
    }

    fn overviews(&self) -> usize {
        self.log
            .borrow()
            .sent
            .iter()
            .filter(|s| matches!(s, Sent::Overview))
            .count()
    }

    fn tile_specs(&self) -> Vec<(usize, mappd_raster::TileSpec)> {
        self.log
            .borrow()
            .sent
            .iter()
            .enumerate()
            .filter_map(|(at, s)| match s {
                Sent::Tiles { variant, specs, .. } if *variant == Variant::BASE => {
                    Some(specs.iter().map(move |spec| (at, *spec)))
                }
                _ => None,
            })
            .flatten()
            .collect()
    }
}

#[test]
fn tile_requests_stay_under_the_cap() {
    let mut rig = Rig::new(grid(1200, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    let log = rig.log.borrow();
    let tiles: Vec<_> = log
        .sent
        .iter()
        .filter_map(|s| match s {
            Sent::Tiles { specs, before, .. } => Some((specs.len(), *before)),
            _ => None,
        })
        .collect();
    assert!(!tiles.is_empty());
    for (len, before) in tiles {
        assert!(len <= PER_JOB);
        assert!(before < IN_FLIGHT);
    }
    drop(log);
    assert!(rig.stage.tile_count() > 0);
    assert!(rig.stage.frame().exact);
}

#[test]
fn overview_refreshes_at_most_every_half_second() {
    let mut rig = Rig::new(grid(400, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    assert_eq!(rig.overviews(), 1);
    rig.engine.edit(grid(400, 0xcc3366));
    rig.settle(Duration::from_millis(100));
    rig.poll(Duration::from_millis(400));
    assert_eq!(rig.overviews(), 1);
    rig.poll(Duration::from_millis(700));
    assert_eq!(rig.overviews(), 2);
}

#[test]
fn installs_reset_the_raster() {
    let mut rig = Rig::new(grid(40, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    assert_eq!(rig.engine.load(grid(20, 0xcc3366)), 2);
    rig.settle(Duration::from_millis(100));
    let resets: Vec<u64> = rig
        .log
        .borrow()
        .sent
        .iter()
        .filter_map(|s| match s {
            Sent::Reset { generation, .. } => Some(*generation),
            _ => None,
        })
        .collect();
    assert_eq!(resets, vec![1, 2]);
}

#[test]
fn empty_overviews_are_not_asked_again() {
    let mut rig = Rig::new(grid(0, 0), None);
    rig.settle(Duration::ZERO);
    assert_eq!(rig.overviews(), 1);
    rig.settle(Duration::from_secs(2));
    rig.settle(Duration::from_secs(4));
    assert_eq!(rig.overviews(), 1);
}

#[derive(Clone, Default)]
struct Gate(Arc<(Mutex<bool>, Condvar)>);

impl Gate {
    fn open(&self) {
        let (lock, cond) = &*self.0;
        *lock.lock().unwrap_or_else(|e| e.into_inner()) = true;
        cond.notify_all();
    }
}

struct Gated {
    gate: Gate,
    png: Vec<u8>,
}

impl AssetSource for Gated {
    fn load(&self, _id: &str) -> Result<Option<AssetBytes>, Unreadable> {
        let (lock, cond) = &*self.gate.0;
        let mut open = lock.lock().unwrap_or_else(|e| e.into_inner());
        while !*open {
            open = cond.wait(open).unwrap_or_else(|e| e.into_inner());
        }
        Ok(Some(AssetBytes {
            kind: ImageType::Png,
            bytes: self.png.clone(),
        }))
    }
}

fn png() -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, 2, 2);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().expect("png header");
    writer.write_image_data(&[200; 16]).expect("png data");
    writer.finish().expect("png end");
    out
}

#[test]
fn landed_images_stale_every_tile() {
    let gate = Gate::default();
    let mut elements: Vec<Element> = (0..50).map(|i| rect(i, 0x22aa44)).collect();
    elements.push(Element {
        id: ElementId("pic".to_owned()),
        order_key: "zz".to_owned(),
        shape: Shape::Image(ImageShape {
            base: base(),
            origin: Point::new(100.0, 100.0),
            size: Size::new(200.0, 200.0),
            asset_id: Some("photo".to_owned()),
            crop: Frame::new(0.0, 0.0, 1.0, 1.0),
            bindable: Default::default(),
            rotation: None,
        }),
    });
    let source = Gated {
        gate: gate.clone(),
        png: png(),
    };
    let mut rig = Rig::new(doc(elements), Some(Box::new(source)));
    let started = Instant::now();
    let mut quiet = 0;
    while quiet < 20 {
        let before = rig.tile_specs().len();
        rig.poll(Duration::ZERO);
        let idle = rig.stage.port().in_flight() == 0 && rig.stage.mirror().is_idle() && before > 0;
        quiet = if idle && rig.tile_specs().len() == before {
            quiet + 1
        } else {
            0
        };
        assert!(
            started.elapsed() < Duration::from_secs(60),
            "tiles did not land"
        );
        std::thread::sleep(Duration::from_millis(1));
    }
    let first: HashSet<_> = rig.tile_specs().into_iter().map(|(_, s)| s).collect();
    gate.open();
    rig.settle(Duration::ZERO);
    let landed = rig
        .log
        .borrow()
        .sent
        .iter()
        .position(|s| *s == Sent::Asset(AssetId::new("photo")))
        .expect("image sent to the renderer");
    let again: HashSet<_> = rig
        .tile_specs()
        .into_iter()
        .filter(|(at, _)| *at > landed)
        .map(|(_, s)| s)
        .collect();
    assert!(first.is_subset(&again));
}

#[test]
fn worker_failure_falls_back_then_reports() {
    let mut rig = Rig::new(grid(100, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    rig.log.borrow_mut().fail_next = true;
    rig.poll(Duration::ZERO);
    assert!(rig.stage.take_notices().is_empty());
    rig.settle(Duration::ZERO);
    assert!(
        rig.log
            .borrow()
            .sent
            .iter()
            .any(|s| matches!(s, Sent::Reset { .. }))
    );
    rig.log.borrow_mut().fail_next = true;
    rig.poll(Duration::ZERO);
    assert_eq!(rig.stage.take_notices(), vec![DRAWING_STOPPED.to_owned()]);
    assert!(rig.stage.port().is_broken());
    assert_eq!(rig.log.borrow().made, vec![Mode::Pool, Mode::Single]);
    assert_eq!(rig.stage.port().in_flight(), 0);
}

#[test]
fn camera_ops_respect_the_ladder_and_fit() {
    let mut rig = Rig::new(grid(1600, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    rig.stage.fit(&mut rig.engine);
    let fit = View::of(rig.engine.camera());
    assert!((fit.zoom - 800.0 / 1100.0).abs() < 1e-9);
    rig.stage.zoom_to(&mut rig.engine, 1.0);
    rig.stage
        .zoom_step(&mut rig.engine, mappd_stage::camera::Direction::In);
    assert_eq!(rig.engine.camera().zoom, 1.5);
    rig.stage.pan_by(&mut rig.engine, 1.0e6, 0.0);
    let held = View::of(rig.engine.camera());
    assert!(held.x > -1.0e6);
}

fn close(a: View, b: View) -> bool {
    (a.x - b.x).abs() < 1e-6 && (a.y - b.y).abs() < 1e-6 && (a.zoom - b.zoom).abs() < 1e-9
}

fn panned_rig() -> (Rig, View) {
    let mut rig = Rig::new(grid(1600, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    rig.stage.fit(&mut rig.engine);
    rig.stage.zoom_to(&mut rig.engine, 1.0);
    rig.stage.pan_by(&mut rig.engine, 30.0, 20.0);
    let view = View::of(rig.engine.camera());
    (rig, view)
}

#[test]
fn window_resizes_refit_a_fitted_view() {
    let mut rig = Rig::new(grid(1600, 0x3366cc), None);
    rig.settle(Duration::ZERO);
    rig.stage.fit(&mut rig.engine);
    rig.stage
        .resize(&mut rig.engine, 1200.0, 900.0, 1.0, Resize::Window);
    let view = View::of(rig.engine.camera());
    assert!((view.zoom - 900.0 / 1100.0).abs() < 1e-9);
    assert!((view.x - (500.0 - 600.0 / view.zoom)).abs() < 1e-6);
    assert!((view.y - (500.0 - 450.0 / view.zoom)).abs() < 1e-6);
}

#[test]
fn window_resizes_keep_the_center_of_a_panned_view() {
    let (mut rig, before) = panned_rig();
    rig.stage
        .resize(&mut rig.engine, 1200.0, 900.0, 1.0, Resize::Window);
    let after = View::of(rig.engine.camera());
    let want = View {
        x: before.x - 100.0,
        y: before.y - 50.0,
        zoom: 1.0,
    };
    assert!(close(after, want), "{after:?} != {want:?}");
    assert_eq!(rig.stage.viewport().width, 1200.0);
}

#[test]
fn layout_resizes_leave_the_camera() {
    let (mut rig, before) = panned_rig();
    rig.stage
        .resize(&mut rig.engine, 700.0, 800.0, 1.0, Resize::Layout);
    assert!(close(View::of(rig.engine.camera()), before));
    assert_eq!(rig.stage.viewport().width, 700.0);
}

#[test]
fn layout_tells_window_resizes_from_panel_changes() {
    let (mut rig, before) = panned_rig();
    rig.stage
        .layout(&mut rig.engine, 1000.0, 800.0, 1.0, (1000.0, 800.0));
    rig.stage
        .layout(&mut rig.engine, 700.0, 800.0, 1.0, (1000.0, 800.0));
    assert!(close(View::of(rig.engine.camera()), before));
    rig.stage
        .layout(&mut rig.engine, 900.0, 800.0, 1.0, (1200.0, 800.0));
    let want = View {
        x: before.x - 100.0,
        ..before
    };
    let after = View::of(rig.engine.camera());
    assert!(close(after, want), "{after:?} != {want:?}");
}

#[test]
fn window_changes_wait_for_a_stage_change() {
    let (mut rig, before) = panned_rig();
    rig.stage
        .layout(&mut rig.engine, 1000.0, 800.0, 1.0, (1000.0, 800.0));
    rig.stage
        .layout(&mut rig.engine, 1000.0, 800.0, 1.0, (1200.0, 800.0));
    assert!(close(View::of(rig.engine.camera()), before));
    rig.stage
        .layout(&mut rig.engine, 1200.0, 800.0, 1.0, (1200.0, 800.0));
    let want = View {
        x: before.x - 100.0,
        ..before
    };
    let after = View::of(rig.engine.camera());
    assert!(close(after, want), "{after:?} != {want:?}");
}

#[test]
fn shift_wheel_pans_sideways() {
    let (mut rig, before) = panned_rig();
    let mut wheel = WheelEvent::default();
    wheel.dy = 30.0;
    wheel.mods.shift = true;
    rig.stage.wheel(&mut rig.engine, &wheel);
    let shifted = View::of(rig.engine.camera());
    rig.engine.move_camera(before.camera());
    let mut side = WheelEvent::default();
    side.dx = 30.0;
    rig.stage.wheel(&mut rig.engine, &side);
    let sideways = View::of(rig.engine.camera());
    assert!(close(shifted, sideways), "{shifted:?} != {sideways:?}");
    assert!((shifted.y - before.y).abs() < 1e-9);
    assert!((shifted.x - before.x).abs() > 1.0);
    rig.engine.move_camera(before.camera());
    let mut both = WheelEvent::default();
    both.dx = 10.0;
    both.dy = 30.0;
    both.mods.shift = true;
    rig.stage.wheel(&mut rig.engine, &both);
    let normal = View::of(rig.engine.camera());
    assert!((normal.y - before.y).abs() > 1.0);
}

#[test]
fn selection_fits_do_not_clamp_to_the_world() {
    let mut far = rect(0, 0x3366cc);
    far.id = ElementId("far".to_owned());
    if let Shape::Rect(shape) = &mut far.shape {
        shape.base.visible = false;
        shape.origin = Point::new(3000.0, 3000.0);
    }
    let mut document = grid(40, 0x3366cc);
    document.elements.push(far);
    let mut rig = Rig::new(document, None);
    rig.settle(Duration::ZERO);
    rig.engine
        .dispatch(Action::Select(SelectIntent::Set(vec![ElementId(
            "far".to_owned(),
        )])))
        .expect("select");
    rig.stage.fit_selection(&mut rig.engine);
    let view = View::of(rig.engine.camera());
    let want = View {
        x: 3010.0 - 500.0 / 8.0,
        y: 3010.0 - 400.0 / 8.0,
        zoom: 8.0,
    };
    assert!(close(view, want), "{view:?} != {want:?}");
}

#[test]
fn camera_saves_after_half_a_second() {
    let mut store = Store::default();
    let mut saver = CameraSaver::new();
    let view = View {
        x: 1.0,
        y: 2.0,
        zoom: 3.0,
    };
    saver.note(&mut store, "p1", view, Duration::ZERO);
    assert_eq!(
        saver.tick(&mut store, Duration::from_millis(400)),
        Some(Duration::from_millis(100))
    );
    assert!(read_camera(&store, "p1").is_none());
    assert_eq!(saver.tick(&mut store, CAMERA_SAVE), None);
    assert_eq!(read_camera(&store, "p1"), Some(view));
    let moved = View {
        x: 9.0,
        y: 8.0,
        zoom: 0.5,
    };
    saver.note(&mut store, "p1", moved, Duration::from_secs(1));
    saver.note(&mut store, "p2", view, Duration::from_secs(1));
    assert_eq!(read_camera(&store, "p1"), Some(moved));
    assert!(!store.0.contains_key(&camera_key("p2")));
}

#[test]
fn saved_cameras_parse_strictly() {
    assert_eq!(
        parse_camera(r#"{"x":1,"y":2,"zoom":500}"#),
        Some(View {
            x: 1.0,
            y: 2.0,
            zoom: 64.0
        })
    );
    assert_eq!(parse_camera(r#"{"x":1,"y":2,"zoom":0}"#), None);
    assert_eq!(parse_camera(r#"{"x":1,"y":2}"#), None);
    assert_eq!(parse_camera("nope"), None);
}

#[test]
fn starry_night_settles_at_fit() {
    let mut rig = Rig::new(support::starry::starry_night(), None);
    rig.poll(Duration::ZERO);
    rig.stage.fit(&mut rig.engine);
    let started = Instant::now();
    rig.settle(Duration::ZERO);
    let elapsed = started.elapsed();
    eprintln!(
        "starry-night fit: {} items, {} tiles, settled in {elapsed:?}",
        rig.stage.mirror().len(),
        rig.stage.tile_count()
    );
    assert!(rig.stage.frame().exact);
}
