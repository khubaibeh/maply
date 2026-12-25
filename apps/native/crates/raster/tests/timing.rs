mod support;

use std::num::NonZeroUsize;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use mappd_raster::{
    Apply, Camera, Chunk, FRAME_BYTES, Filter, Fonts, Job, Layers, Output, Renderer, Scene,
    TileSpec, Typesetter, Variant, VisibleRange, render_tile,
};
use support::{item, starry_night};

const WIDTH: f64 = 1600.0;
const HEIGHT: f64 = 1000.0;

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(Fonts::load_system)
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

fn summary(label: &str, mut times: Vec<Duration>) -> Duration {
    times.sort();
    let at = |q: f64| times[((times.len() - 1) as f64 * q).round() as usize];
    println!(
        "{label}: tiles {} p50 {:.1} ms p95 {:.1} ms max {:.1} ms",
        times.len(),
        ms(at(0.5)),
        ms(at(0.95)),
        ms(at(1.0))
    );
    at(0.95)
}

fn views(width: f64, height: f64) -> Vec<(&'static str, Camera)> {
    let fit = (WIDTH / width).min(HEIGHT / height);
    let center = |zoom: f64| Camera {
        x: width / 2.0 - WIDTH / zoom / 2.0,
        y: height / 2.0 - HEIGHT / zoom / 2.0,
        zoom,
    };
    vec![
        ("fit", center(fit)),
        ("zoom 1", center(1.0)),
        ("zoom 4", center(4.0)),
    ]
}

#[test]
fn starry_night_renders_headless_within_budget() {
    let start = Instant::now();
    let demo = starry_night();
    let parse = start.elapsed();
    let count = demo.shapes.len();
    let start = Instant::now();
    let mut scene = Scene::new();
    for (i, shape) in demo.shapes.into_iter().enumerate() {
        scene.put(item(i, shape));
    }
    let index = scene.snapshot();
    let build = start.elapsed();
    println!(
        "starry night: {count} items, parse {:.0} ms, index {:.0} ms",
        ms(parse),
        ms(build)
    );
    assert_eq!(count, 200_000);

    let assets = mappd_raster::Assets::new();
    let source = Layers {
        index: &index,
        assets: &assets,
        filter: &Filter::All,
    };
    let mut text = Typesetter::new(fonts());
    let mut worst = Duration::ZERO;
    for (label, camera) in views(demo.width, demo.height) {
        let range = VisibleRange::of(camera, WIDTH, HEIGHT, 1.0);
        let times: Vec<Duration> = range
            .tiles()
            .map(|spec| {
                let at = Instant::now();
                let bitmap = render_tile(&source, spec, &mut text);
                assert_eq!(bitmap.width(), 512);
                at.elapsed()
            })
            .collect();
        worst = worst.max(summary(
            &format!("one thread, {label} (scale step {})", range.scale.step()),
            times,
        ));
    }
    assert!(
        worst < Duration::from_secs(2),
        "p95 tile time {:.1} ms",
        ms(worst)
    );

    let workers =
        std::thread::available_parallelism().map_or(2, |n| n.get().saturating_sub(1).max(1));
    let mut renderer = Renderer::spawn(NonZeroUsize::new(workers).expect("one worker at least"));
    renderer.reset(1, 0);
    let items: Vec<_> = scene.items().cloned().collect();
    renderer.apply(Apply {
        generation: 1,
        revision: 1,
        chunk: Chunk::Last,
        put: items,
        remove: vec![],
        translate: None,
    });
    for (label, camera) in views(demo.width, demo.height) {
        let range = VisibleRange::of(camera, WIDTH, HEIGHT, 1.0);
        let specs: Vec<TileSpec> = range.tiles().collect();
        let wanted = specs.len();
        let at = Instant::now();
        renderer.tiles(Job(0), Variant::BASE, specs);
        let mut first = None;
        let mut got = 0;
        let mut frames = 0;
        let mut heaviest = 0;
        while got < wanted && at.elapsed() < Duration::from_secs(60) {
            std::thread::sleep(Duration::from_micros(16_667));
            let batch = renderer.deliver();
            if batch.is_empty() {
                continue;
            }
            first.get_or_insert(at.elapsed());
            frames += 1;
            let bytes: usize = batch
                .iter()
                .map(|o| match o {
                    Output::Tile { bitmap, .. } => bitmap.byte_len(),
                    _ => 0,
                })
                .sum();
            heaviest = heaviest.max(bytes);
            got += batch.len();
        }
        assert_eq!(got, wanted);
        assert!(heaviest <= FRAME_BYTES);
        println!(
            "pool of {workers}, {label}: {wanted} tiles, first {:.0} ms, all {:.0} ms, {frames} frames with tiles, max {:.1} MiB per frame",
            ms(first.unwrap_or_default()),
            ms(at.elapsed()),
            heaviest as f64 / 1_048_576.0
        );
    }
}
