use mappd_fake_engine::sample_document;
use mappd_formats::zip::{ZipLimits, open_zip};
use mappd_model::doc::{Frame, Paint, Shape, ShapeKind};
use mappd_model::wire::project::{
    ELEMENTS_ENTRY, FORMAT, ImageEntry, MANIFEST_ENTRY, Manifest, write_lines,
};
use mappd_transfer::clip::{AssetCache, decode_clip};
use mappd_transfer::images::sha256;
use mappd_transfer::project::{encode_lines, parse_project, write_project};
use mappd_transfer::shape::KeepModes;
use mappd_transfer::svg_export::{SvgBackground, SvgInput, export_svg};
use mappd_transfer::svg_import::parse_svg;

use crate::common::{SplitLines, fixture, png};

const LIMITS: ZipLimits = ZipLimits {
    file_bytes: 1 << 30,
    entries: 100,
    entry_bytes: 1 << 29,
    total_bytes: 1 << 31,
};

fn entries(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let archive = open_zip(bytes, LIMITS).expect("zip opens");
    archive
        .entries()
        .iter()
        .map(|entry| {
            (
                entry.name.clone(),
                archive.read(entry).expect("entry reads"),
            )
        })
        .collect()
}

fn read_image(hash: &str) -> Option<Vec<u8>> {
    let image = png(2, 3);
    (sha256(&image) == hash).then_some(image)
}

#[test]
fn reads_and_rewrites_the_model_sample_project() {
    let bytes = fixture("sample.mappd");
    let parsed = parse_project(&bytes, |_| false, &KeepModes).expect("parses");
    let lines = String::from_utf8(fixture("sample/elements.jsonl")).expect("utf-8");
    assert_eq!(
        encode_lines(
            parsed
                .document
                .elements
                .iter()
                .map(|element| &element.shape)
        ),
        lines
    );
    assert_eq!(parsed.images.len(), 1);
    let again = write_project(&parsed.document, parsed.camera, read_image).expect("writes");
    assert_eq!(entries(&again.bytes), entries(&bytes));
}

#[test]
fn writes_the_fake_engine_sample_like_the_web() {
    let (document, camera) = sample_document();
    let written = write_project(&document, camera, read_image).expect("writes");
    assert!(written.missing.is_empty());
    let found = entries(&written.bytes);
    assert_eq!(
        found[0],
        ("mappd.json".to_owned(), fixture("sample/mappd.json"))
    );
    assert_eq!(
        found[1],
        (
            "elements.jsonl".to_owned(),
            fixture("sample/elements.jsonl")
        )
    );
    let back = parse_project(&written.bytes, |_| false, &KeepModes).expect("parses");
    let shapes: Vec<&Shape> = back
        .document
        .elements
        .iter()
        .map(|element| &element.shape)
        .collect();
    let before: Vec<&Shape> = document
        .elements
        .iter()
        .map(|element| &element.shape)
        .collect();
    assert_eq!(shapes, before);
}

#[test]
fn sends_the_sample_through_svg_and_back() {
    let (document, _) = sample_document();
    let shapes: Vec<Shape> = document
        .elements
        .iter()
        .map(|element| element.shape.clone())
        .collect();
    let input = SvgInput {
        name: &document.name,
        canvas: &document.canvas,
        shapes: &shapes,
        area: document.canvas.frame,
        background: SvgBackground::Canvas,
    };
    let out = export_svg(&input, read_image, &SplitLines);
    assert!(out.missing.is_empty());
    let back = parse_svg(out.text.as_bytes(), |_| false, &KeepModes).expect("parses");
    assert_eq!(back.name, document.name);
    assert_eq!(back.canvas, document.canvas);
    assert_eq!(back.images.len(), 0);
    let exported: Vec<&Shape> = shapes
        .iter()
        .filter(|shape| {
            shape.base().visible
                || matches!(shape, Shape::Rect(rect) if rect.bindable)
                || matches!(shape, Shape::Circle(circle) if circle.bindable)
                || matches!(shape, Shape::Path(path) if path.bindable)
        })
        .collect();
    assert_eq!(encode_lines(back.shapes.iter()), encode_lines(exported));
}

#[test]
fn sends_the_sample_through_the_clipboard_and_back() {
    let (document, _) = sample_document();
    let mut cache = AssetCache::new();
    cache.remember(&sha256(&png(2, 3)), png(2, 3), "image/png");
    let out = cache.encode_clip(
        "tok",
        &document.elements,
        Frame::new(0.0, 0.0, 1.0, 1.0),
        "",
    );
    let payload = decode_clip(&out.json, &KeepModes).expect("decodes");
    assert_eq!(payload.assets.len(), 1);
    let shapes: Vec<&Shape> = payload
        .elements
        .iter()
        .map(|element| &element.shape)
        .collect();
    let before: Vec<&Shape> = document
        .elements
        .iter()
        .map(|element| &element.shape)
        .collect();
    assert_eq!(shapes, before);
}

#[test]
fn the_extracted_sample_matches_the_zip() {
    let found = entries(&fixture("sample.mappd"));
    let entry = |name: &str| {
        found
            .iter()
            .find(|(entry, _)| entry == name)
            .map(|(_, bytes)| bytes.clone())
            .expect("entry exists")
    };
    assert_eq!(entry(MANIFEST_ENTRY), fixture("sample/mappd.json"));
    assert_eq!(entry(ELEMENTS_ENTRY), fixture("sample/elements.jsonl"));
}

#[test]
fn model_writers_match_the_sample_bytes() {
    let parsed = parse_project(&fixture("sample.mappd"), |_| false, &KeepModes).expect("parses");
    let shapes: Vec<Shape> = parsed
        .document
        .elements
        .iter()
        .map(|element| element.shape.clone())
        .collect();
    let images = parsed
        .images
        .iter()
        .map(|image| ImageEntry {
            hash: image.hash.clone(),
            kind: image.kind,
            bytes: image.bytes.len(),
        })
        .collect();
    let manifest = Manifest::new(
        parsed.document.name.clone(),
        parsed.document.canvas.clone(),
        parsed.document.grid.clone(),
        parsed.camera,
        &shapes,
        images,
    );
    assert_eq!(manifest.name, "Plan B");
    assert_eq!(manifest.format, FORMAT);
    assert_eq!(manifest.shapes, 122);
    assert_eq!(manifest.canvas.color, Paint::rgb(0xfafafa));
    assert_eq!(
        manifest.to_json().into_bytes(),
        fixture("sample/mappd.json")
    );
    for kind in [
        ShapeKind::Rect,
        ShapeKind::Circle,
        ShapeKind::Path,
        ShapeKind::Text,
        ShapeKind::Image,
    ] {
        assert!(
            shapes.iter().any(|s| s.kind() == kind),
            "sample has a {kind:?}"
        );
    }
    assert!(shapes.iter().any(Shape::is_turned));
    assert_eq!(
        write_lines(&shapes).into_bytes(),
        fixture("sample/elements.jsonl")
    );
}
