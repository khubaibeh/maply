mod support;

use std::sync::OnceLock;

use mappd_raster::{Filter, Fonts, Layers, Scale, Scene, TileSpec, Typesetter, render_tile};
use support::{crate_dir, diff, load_fixture, premultiplied, premultiply};

struct Limits {
    mean: f64,
    over: f64,
}

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(Fonts::load_system)
}

fn read_png(path: &std::path::Path) -> Vec<u8> {
    let decoder = png::Decoder::new(std::io::BufReader::new(
        std::fs::File::open(path).expect("open reference png"),
    ));
    let mut reader = decoder.read_info().expect("read png header");
    let mut buf = vec![0; reader.output_buffer_size().expect("png size")];
    let info = reader.next_frame(&mut buf).expect("decode png");
    assert_eq!(info.color_type, png::ColorType::Rgba);
    buf.truncate(info.buffer_size());
    buf
}

fn write_png(path: &std::path::Path, rgba: &[u8]) {
    let file = std::fs::File::create(path).expect("create output png");
    let mut encoder = png::Encoder::new(std::io::BufWriter::new(file), 512, 512);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut w| w.write_image_data(rgba))
        .expect("write output png");
}

fn check(name: &str, limits: Limits) {
    let fixture = load_fixture(name);
    let mut scene = Scene::new();
    for item in fixture.items {
        scene.put(item);
    }
    let index = scene.snapshot();
    let mut text = Typesetter::new(fonts());
    let out_dir = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("pixels");
    std::fs::create_dir_all(&out_dir).expect("create pixel output dir");
    let mut failures = Vec::new();
    for (step, col, row) in fixture.tiles {
        let spec = TileSpec {
            scale: Scale::from_step(step),
            col,
            row,
        };
        let source = Layers {
            index: &index,
            assets: &fixture.assets,
            filter: &Filter::All,
        };
        let bitmap = render_tile(&source, spec, &mut text);
        let file = format!("{name}_{step}_{col}_{row}.png");
        write_png(&out_dir.join(&file), bitmap.rgba());
        let expected = premultiply(&read_png(&crate_dir().join("tests/refs").join(&file)));
        let d = diff(&premultiplied(&bitmap), &expected, 48);
        println!(
            "{file}: max {} mean {:.3} over {:.5}",
            d.max, d.mean, d.over
        );
        if d.mean > limits.mean || d.over > limits.over {
            failures.push(format!("{file}: mean {:.3} over {:.5}", d.mean, d.over));
        }
    }
    assert!(failures.is_empty(), "pixel drift: {failures:?}");
}

#[test]
fn shapes_match_web() {
    check(
        "shapes",
        Limits {
            mean: 0.5,
            over: 0.002,
        },
    );
}

#[test]
fn tiny_elements_match_web() {
    check(
        "tiny",
        Limits {
            mean: 1.0,
            over: 0.002,
        },
    );
}

#[test]
fn images_match_web() {
    check(
        "images",
        Limits {
            mean: 2.0,
            over: 0.001,
        },
    );
}

#[test]
fn text_matches_web() {
    check(
        "text",
        Limits {
            mean: 1.5,
            over: 0.012,
        },
    );
}

#[test]
fn starry_night_matches_web() {
    check(
        "starry",
        Limits {
            mean: 2.0,
            over: 0.001,
        },
    );
}

#[test]
fn edge_cases_match_web() {
    check(
        "edges",
        Limits {
            mean: 0.5,
            over: 0.002,
        },
    );
}
