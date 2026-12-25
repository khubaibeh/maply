use mappd_model::doc::ImageType;
use mappd_model::doc::{Canvas, Frame, Shape};
use mappd_transfer::images::{StoredImage, sha256};
use mappd_transfer::project::encode_lines;
use mappd_transfer::shape::KeepModes;
use mappd_transfer::svg_export::{
    IdProblemName, SvgBackground, SvgInput, export_svg, id_problem_names, write_svg,
};
use mappd_transfer::svg_import::{ParsedSvg, SvgFailure, SvgReadError, parse_svg};
use serde_json::json;

use crate::common::{SplitLines, png, shape, shapes_of, text};

const NAME: &str = "Plan \"B\" \\ <1>";

fn canvas() -> Canvas {
    Canvas {
        frame: Frame::new(0.0, 0.0, 800.0, 600.0),
        color: "#fafafa".parse().expect("paint"),
    }
}

fn svg_text(shapes: &[Shape], images: &[StoredImage]) -> String {
    let canvas = canvas();
    let input = SvgInput {
        name: NAME,
        canvas: &canvas,
        shapes,
        area: Frame::new(-10.0, -10.0, 900.0, 700.0),
        background: SvgBackground::Canvas,
    };
    write_svg(&input, images, &SplitLines)
}

fn photo() -> StoredImage {
    let bytes = png(20, 10);
    StoredImage {
        hash: sha256(&bytes),
        kind: ImageType::Png,
        bytes,
    }
}

fn parse(text: &str) -> Result<ParsedSvg, SvgReadError> {
    parse_svg(text.as_bytes(), |_| false, &KeepModes)
}

fn failure(text: &str) -> &'static str {
    match parse(text) {
        Ok(_) => "ok",
        Err(SvgReadError::Svg(error)) => error.reason.as_str(),
        Err(SvgReadError::ShapeTooBig(_)) => "too-big-shape",
    }
}

fn detail(text: &str) -> String {
    match parse(text) {
        Err(SvgReadError::Svg(error)) => error.detail,
        other => panic!("expected an svg error, got {other:?}"),
    }
}

fn visible_lines(shapes: &[Shape]) -> String {
    encode_lines(shapes.iter().filter(|shape| shape.base().visible))
}

fn replace_first_x(text: &str) -> String {
    let at = text.find(" x=\"").expect("an x") + 4;
    let end = at + text[at..].find('"').expect("closing quote");
    let value = &text[at..end];
    assert!(value.bytes().all(|b| b.is_ascii_digit() || b == b'.'));
    format!("{}{value}.0{}", &text[..at], &text[end..])
}

#[test]
fn writes_byte_for_byte_what_the_web_writes() {
    let image = photo();
    for (name, images) in [
        ("svg-all", vec![image.clone()]),
        ("svg-five", vec![]),
        ("svg-photo", vec![image.clone()]),
        ("svg-ids", vec![]),
    ] {
        let shapes = shapes_of(&text(&format!("{name}.jsonl")));
        assert_eq!(
            svg_text(&shapes, &images),
            text(&format!("{name}.svg")),
            "{name}"
        );
    }
}

#[test]
fn reads_back_every_visible_shape_exactly() {
    let image = photo();
    let shapes = shapes_of(&text("svg-all.jsonl"));
    let svg = svg_text(&shapes, std::slice::from_ref(&image));
    let out = parse(&svg).expect("parses");
    assert_eq!(out.name, NAME);
    assert_eq!(out.canvas, canvas());
    assert_eq!(
        out.images
            .iter()
            .map(|stored| stored.hash.clone())
            .collect::<Vec<_>>(),
        vec![image.hash]
    );
    assert_eq!(out.repaired, 0);
    assert_eq!(encode_lines(out.shapes.iter()), visible_lines(&shapes));
    assert!(svg.contains("viewBox=\"5 5 1 5\""));
    assert!(svg.contains("data-mappd-role=\"stroke-line\""));
    assert!(!svg.contains("hidden"));
    assert_eq!(
        encode_lines(parse(&text("svg-all.svg")).expect("parses").shapes.iter()),
        visible_lines(&shapes)
    );
}

#[test]
fn tells_a_foreign_svg_from_a_changed_one() {
    let svg = svg_text(&shapes_of(&text("svg-five.jsonl")), &[]);
    assert_eq!(
        failure("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"1\" height=\"1\"/></svg>"),
        "foreign"
    );
    assert_eq!(failure("not xml"), "foreign");
    assert_eq!(
        failure(&svg.replacen("data-mappd-format=\"1\"", "data-mappd-format=\"2\"", 1)),
        "newer"
    );
    assert_eq!(
        failure(&svg.replacen("</svg>", "<script>alert(1)</script></svg>", 1)),
        "changed"
    );
    assert_eq!(
        failure(&svg.replacen(" fill=\"", " onclick=\"x\" fill=\"", 1)),
        "changed"
    );
    assert_eq!(failure(&replace_first_x(&svg)), "changed");
    assert_eq!(
        failure(&svg.replacen("<?xml", "<!DOCTYPE svg [<!ENTITY a \"b\">]><?xml", 1)),
        "foreign"
    );
    assert_eq!(failure(&svg), "ok");
}

#[test]
fn rejects_an_image_that_is_not_inline_data_or_does_not_match_its_hash() {
    let image = photo();
    let svg = svg_text(
        &shapes_of(&text("svg-photo.jsonl")),
        std::slice::from_ref(&image),
    );
    assert_eq!(failure(&svg), "ok");
    let at = svg.find("href=\"data:").expect("inline data") + 6;
    let end = at + svg[at..].find('"').expect("closing quote");
    let remote = format!("{}https://example.com/a.png{}", &svg[..at], &svg[end..]);
    assert_eq!(failure(&remote), "changed");
    let zeros = svg.replacen(
        &format!("mappd-img-{}\"", image.hash),
        &format!("mappd-img-{}\"", "0".repeat(64)),
        1,
    );
    assert_eq!(failure(&zeros), "changed");
    assert_eq!(detail(&zeros), "image hash differs");
}

fn rect(name: &str, visible: bool, bindable: bool) -> Shape {
    shape(json!({
        "type": "rect", "name": name, "locked": false, "visible": visible, "x": 1, "y": 2, "width": 3, "height": 4,
        "fill": "#000000", "stroke": "none", "strokeWidth": 0, "bindable": bindable
    }))
}

fn id_shapes() -> Vec<Shape> {
    vec![
        rect("door_1", true, true),
        rect("dup", true, true),
        rect("dup", true, true),
        rect("gate", false, true),
        rect("ghost", false, false),
        rect("bad name", true, true),
        rect("mappd-x", true, true),
        rect("zone&1", true, true),
        rect("loose", true, false),
        shape(json!({
            "type": "text", "name": "label", "locked": false, "visible": true, "x": 0, "y": 0, "width": 10, "height": 10,
            "text": "", "fontSize": 12, "fill": "none", "bindable": false
        })),
    ]
}

#[test]
fn gives_error_free_bindable_shapes_their_name_as_id_and_keeps_hidden_bindable_shapes() {
    let shapes = id_shapes();
    let svg = svg_text(&shapes, &[]);
    assert!(svg.contains("<rect id=\"door_1\""));
    assert!(svg.contains("<rect id=\"gate\""));
    assert!(svg.contains("display=\"none\""));
    assert!(svg.contains("<rect id=\"zone&amp;1\""));
    assert_eq!(svg.matches("data-name=\"dup\"").count(), 2);
    assert!(svg.contains("<rect data-name=\"bad name\""));
    assert!(svg.contains("<rect data-name=\"mappd-x\""));
    assert!(svg.contains("<rect data-name=\"loose\""));
    assert!(svg.contains("<text data-name=\"label\""));
    assert!(!svg.contains("ghost"));
    assert!(!svg.contains("mappd-shape-"));
    let out = parse(&svg).expect("parses");
    let kept: Vec<Shape> = shapes
        .iter()
        .filter(|shape| shape.base().name.as_deref() != Some("ghost"))
        .cloned()
        .collect();
    assert_eq!(encode_lines(out.shapes.iter()), encode_lines(kept.iter()));
    assert_eq!(
        failure(&svg.replacen(
            "<rect id=\"door_1\"",
            "<rect id=\"door_1\" data-name=\"x\"",
            1
        )),
        "changed"
    );
    assert_eq!(
        failure(&svg.replacen("<rect id=\"door_1\"", "<rect", 1)),
        "changed"
    );
    assert_eq!(
        failure(&svg.replacen("<rect id=\"door_1\"", "<rect id=\"door 1\"", 1)),
        "changed"
    );
    assert_eq!(
        failure(&svg.replacen(
            "<rect data-name=\"loose\"",
            "<rect id=\"mappd-shape-7\" data-name=\"loose\"",
            1
        )),
        "ok"
    );
    assert_eq!(
        failure(&svg.replacen("display=\"none\"", "display=\"block\"", 1)),
        "changed"
    );
}

#[test]
fn lists_the_names_that_cannot_become_ids() {
    let names = id_problem_names(&id_shapes());
    let expected =
        [("dup", 2), ("bad name", 1), ("mappd-x", 1)].map(|(name, count)| IdProblemName {
            name: name.to_owned(),
            count,
        });
    assert_eq!(names, expected);
}

#[test]
fn export_reports_images_it_could_not_read() {
    let image = photo();
    let shapes = shapes_of(&text("svg-photo.jsonl"));
    let canvas = canvas();
    let input = SvgInput {
        name: NAME,
        canvas: &canvas,
        shapes: &shapes,
        area: Frame::new(-10.0, -10.0, 900.0, 700.0),
        background: SvgBackground::Canvas,
    };
    let found = export_svg(
        &input,
        |hash| (hash == image.hash).then(|| image.bytes.clone()),
        &SplitLines,
    );
    assert_eq!(found.text, text("svg-photo.svg"));
    assert!(found.missing.is_empty());
    let lost = export_svg(&input, |_| None, &SplitLines);
    assert_eq!(lost.missing, vec!["photo".to_owned()]);
    assert!(lost.text.contains("data-mappd-role=\"missing-image\""));
    let back = parse(&lost.text).expect("parses");
    let Shape::Image(image) = &back.shapes[0] else {
        panic!("image")
    };
    assert_eq!(image.asset_id, None);
}

#[test]
fn transparent_export_has_no_background() {
    let shapes = shapes_of(&text("svg-five.jsonl"));
    let canvas = canvas();
    let input = SvgInput {
        name: NAME,
        canvas: &canvas,
        shapes: &shapes,
        area: Frame::new(-10.0, -10.0, 900.0, 700.0),
        background: SvgBackground::Transparent,
    };
    let svg = write_svg(&input, &[], &SplitLines);
    assert!(!svg.contains("data-mappd-role=\"background\""));
    assert_eq!(
        encode_lines(parse(&svg).expect("parses").shapes.iter()),
        text("svg-five.jsonl")
    );
}

#[test]
fn names_the_first_change_it_finds() {
    let svg = svg_text(&shapes_of(&text("svg-five.jsonl")), &[]);
    assert_eq!(
        detail(&svg.replacen("</svg>", "<script>alert(1)</script></svg>", 1)),
        "unknown element script"
    );
    assert_eq!(
        detail(&svg.replacen(" fill=\"", " onclick=\"x\" fill=\"", 1)),
        "rect has onclick"
    );
    assert_eq!(detail(&replace_first_x(&svg)), "rect x differs");
    assert_eq!(
        detail(&svg.replacen("data-mappd-locked=\"false\"", "data-mappd-locked=\"no\"", 1)),
        "bad flag no"
    );
    assert_eq!(
        detail(&svg.replacen("</svg>", "<clipPath/></svg>", 1)),
        "unknown element clipPath"
    );
    let too_big = vec![b' '; 268_435_457];
    assert!(
        matches!(parse_svg(&too_big, |_| false, &KeepModes), Err(SvgReadError::Svg(error)) if error.reason == SvgFailure::TooBig && error.detail == "268435457 bytes")
    );
    assert!(
        matches!(parse_svg(&[0xff], |_| false, &KeepModes), Err(SvgReadError::Svg(error)) if error.detail == "not UTF-8 text")
    );
}
