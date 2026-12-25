use std::io::{Cursor, Read};

use mappd_model::doc::{Paint, Shape, ShapeKind};
use mappd_model::wire::clip::{Clip, ClipError, VERSION};
use mappd_model::wire::demo::Demo;
use mappd_model::wire::project::{
    ELEMENTS_ENTRY, MANIFEST_ENTRY, Manifest, ProjectError, asset_entry, parse_lines, write_lines,
};

const SAMPLE_ZIP: &[u8] = include_bytes!("../../../fixtures/sample.mappd");
const SAMPLE_MANIFEST: &str = include_str!("../../../fixtures/sample/mappd.json");
const SAMPLE_LINES: &str = include_str!("../../../fixtures/sample/elements.jsonl");
const CLIP: &str = include_str!("../../../fixtures/clip.json");
const CLIP_PLAIN: &str = include_str!("../../../fixtures/clip-plain.json");
const CLIP_HTML: &str = include_str!("../../../fixtures/clip.html");
const DEMO: &[u8] = include_bytes!("../../theme/assets/starry-night.bin");

fn zip_entry(name: &str) -> Vec<u8> {
    let mut archive = zip::ZipArchive::new(Cursor::new(SAMPLE_ZIP)).expect("sample is a zip");
    let mut file = archive.by_name(name).expect("entry exists");
    let mut out = Vec::new();
    file.read_to_end(&mut out).expect("entry reads");
    out
}

#[test]
fn extracted_sample_matches_the_zip() {
    assert_eq!(zip_entry(MANIFEST_ENTRY), SAMPLE_MANIFEST.as_bytes());
    assert_eq!(zip_entry(ELEMENTS_ENTRY), SAMPLE_LINES.as_bytes());
}

#[test]
fn manifest_round_trips_byte_for_byte() {
    let manifest = Manifest::parse(SAMPLE_MANIFEST.as_bytes()).expect("manifest parses");
    assert_eq!(manifest.name, "Plan B");
    assert_eq!(manifest.format, 2);
    assert_eq!(manifest.shapes, 122);
    assert_eq!(manifest.canvas.color, Paint::rgb(0xfafafa));
    let image = &manifest.images[0];
    assert_eq!(zip_entry(&asset_entry(&image.hash)).len(), image.bytes);
    assert_eq!(manifest.to_json(), SAMPLE_MANIFEST);
}

#[test]
fn manifest_rebuilt_from_parts_matches() {
    let manifest = Manifest::parse(SAMPLE_MANIFEST.as_bytes()).expect("manifest parses");
    let shapes = parse_lines(SAMPLE_LINES, manifest.shapes).expect("lines parse");
    let rebuilt = Manifest::new(
        manifest.name.clone(),
        manifest.canvas.clone(),
        manifest.grid.clone(),
        manifest.camera,
        &shapes,
        manifest.images.clone(),
    );
    assert_eq!(rebuilt, manifest);
}

#[test]
fn shape_lines_round_trip_byte_for_byte() {
    let shapes = parse_lines(SAMPLE_LINES, 122).expect("lines parse");
    let kinds = [
        ShapeKind::Rect,
        ShapeKind::Circle,
        ShapeKind::Path,
        ShapeKind::Text,
        ShapeKind::Image,
    ];
    for kind in kinds {
        assert!(
            shapes.iter().any(|s| s.kind() == kind),
            "sample has a {kind:?}"
        );
    }
    assert!(shapes.iter().any(Shape::is_turned));
    assert_eq!(write_lines(&shapes), SAMPLE_LINES);
}

#[test]
fn manifest_errors_are_typed() {
    assert_eq!(
        Manifest::parse(br#"{"kind":"other"}"#),
        Err(ProjectError::NotProject("no mappd header".to_owned()))
    );
    let newer = SAMPLE_MANIFEST.replace("\"format\":2", "\"format\":3");
    assert_eq!(
        Manifest::parse(newer.as_bytes()),
        Err(ProjectError::Newer(3))
    );
    assert!(matches!(
        parse_lines(SAMPLE_LINES, 5),
        Err(ProjectError::Broken(_))
    ));
}

#[test]
fn clips_round_trip_byte_for_byte() {
    for json in [CLIP, CLIP_PLAIN] {
        let clip = Clip::parse(json).expect("clip parses");
        assert_eq!(clip.to_json(), json);
    }
    let turned = Clip::parse(CLIP).expect("clip parses");
    assert_eq!(turned.version, VERSION);
    assert_eq!(turned.assets.len(), 1);
}

#[test]
fn clip_html_carries_the_json() {
    let clip = Clip::from_html(CLIP_HTML)
        .expect("html has a clip")
        .expect("clip parses");
    assert_eq!(clip.to_json(), CLIP);
    assert_eq!(clip.to_html("hello <b> & \"you\""), CLIP_HTML);
}

#[test]
fn newer_clips_are_refused() {
    let newer = CLIP.replace("\"version\":3", "\"version\":4");
    assert_eq!(Clip::parse(&newer), Err(ClipError::Newer(4)));
}

#[test]
fn starry_night_demo_layout_reads() {
    let demo = Demo::parse(DEMO).expect("demo parses");
    assert!(demo.width > 0 && demo.height > 0);
    assert_eq!(
        demo.rects,
        demo.cols * usize::from(demo.height).div_ceil(usize::from(demo.cell))
    );
    let marks: Vec<_> = demo.marks().collect();
    assert_eq!(marks.len(), demo.marks);
    assert!(marks.iter().all(|m| m.layer > 0 && m.radius >= 0.0));
    assert!(matches!(demo.base_fill(0), Paint::Color(_)));
}
