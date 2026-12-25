use mappd_formats::zip::{ZipLimits, open_zip};
use mappd_model::doc::{Canvas, Frame};
use mappd_transfer::project::{encode_lines, parse_project, write_project};
use mappd_transfer::shape::KeepModes;
use mappd_transfer::svg_export::{SvgBackground, SvgInput, write_svg};
use serde_json::Value;

use crate::common::{SplitLines, digest, starry, text};

fn expected() -> Value {
    serde_json::from_str(&text("starry.json")).expect("digests are json")
}

fn field(value: &Value, key: &str) -> String {
    value[key].as_str().expect("string field").to_owned()
}

#[test]
fn starry_night_matches_the_web_lines_svg_and_project() {
    let expected = expected();
    let document = starry();
    assert_eq!(
        document.elements.len() as u64,
        expected["shapes"].as_u64().expect("count")
    );
    let shapes: Vec<_> = document
        .elements
        .iter()
        .map(|element| element.shape.clone())
        .collect();
    let lines = encode_lines(shapes.iter());
    assert_eq!(digest(lines.as_bytes()), field(&expected, "lines"));

    let canvas = Canvas {
        frame: Frame::new(0.0, 0.0, 800.0, 600.0),
        color: "#fafafa".parse().expect("paint"),
    };
    let input = SvgInput {
        name: "Plan \"B\" \\ <1>",
        canvas: &canvas,
        shapes: &shapes,
        area: Frame::new(-10.0, -10.0, 900.0, 700.0),
        background: SvgBackground::Transparent,
    };
    assert_eq!(
        digest(write_svg(&input, &[], &SplitLines).as_bytes()),
        field(&expected, "svg")
    );

    let written = write_project(&document, None, |_| None).expect("writes");
    let limits = ZipLimits {
        file_bytes: 1 << 30,
        entries: 10,
        entry_bytes: 1 << 29,
        total_bytes: 1 << 31,
    };
    let archive = open_zip(&written.bytes, limits).expect("opens");
    let manifest = archive
        .read(archive.entry("mappd.json").expect("manifest"))
        .expect("reads");
    assert_eq!(
        String::from_utf8(manifest).expect("utf-8"),
        field(&expected, "manifest")
    );
    let elements = archive
        .read(archive.entry("elements.jsonl").expect("elements"))
        .expect("reads");
    assert_eq!(digest(&elements), field(&expected, "elements"));

    let back = parse_project(&written.bytes, |_| false, &KeepModes).expect("parses");
    assert_eq!(back.document.name, "starry-night");
    assert_eq!(back.document.canvas, document.canvas);
    assert_eq!(
        encode_lines(back.document.elements.iter().map(|element| &element.shape)),
        lines
    );
}
