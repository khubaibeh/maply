use kurbo::Point;
use mappd_formats::zip::{ZipInput, ZipLimits, ZipMethod, open_zip, write_zip};
use mappd_model::doc::{Camera, Canvas, Document, Frame, NameGrid, Paint};
use mappd_model::wire::project::file_stem;
use mappd_transfer::grid::GridNotice;
use mappd_transfer::images::sha256;
use mappd_transfer::project::{
    ParsedProject, ProjectFailure, ProjectFileError, ProjectReadError, encode_lines, parse_project,
    write_project,
};
use mappd_transfer::shape::KeepModes;
use serde_json::{Value, json};

use crate::common::{data, elements, png, shapes_of, text};

fn snapshot() -> Document {
    Document {
        name: "Plan B".to_owned(),
        canvas: Canvas {
            frame: Frame::new(0.0, 0.0, 800.0, 600.0),
            color: "#fafafa".parse().expect("paint"),
        },
        grid: NameGrid {
            headers: vec!["name".to_owned(), "room".to_owned()],
            rows: vec![vec!["rect_1".to_owned(), "kitchen".to_owned()]],
        },
        elements: elements(shapes_of(&text("project.jsonl"))),
    }
}

fn camera() -> Camera {
    Camera {
        pan: Point::new(10.0, -4.0),
        zoom: 2.0,
    }
}

fn parse(bytes: &[u8]) -> Result<ParsedProject, ProjectReadError> {
    parse_project(bytes, |_| false, &KeepModes)
}

fn failure(bytes: &[u8]) -> ProjectFileError {
    match parse(bytes) {
        Err(ProjectReadError::File(error)) => error,
        other => panic!("expected a file error, got {other:?}"),
    }
}

fn written() -> Vec<u8> {
    let image = png(2, 3);
    let hash = sha256(&image);
    let out = write_project(&snapshot(), Some(camera()), |key| {
        (key == hash).then(|| image.clone())
    })
    .expect("writes");
    assert!(out.missing.is_empty());
    out.bytes
}

fn header() -> Value {
    json!({
        "kind": "mappd-project",
        "format": 1,
        "app": "test",
        "name": "n",
        "canvas": { "x": 0, "y": 0, "width": 10, "height": 10, "color": "none" },
        "grid": { "headers": ["name"], "rows": [] },
        "shapes": 0,
        "images": []
    })
}

fn with(changes: Value) -> Value {
    let mut value = header();
    for (key, item) in changes.as_object().expect("object") {
        value[key] = item.clone();
    }
    value
}

fn zip_of(manifest: &Value, lines: &str) -> Vec<u8> {
    let manifest = manifest.to_string();
    write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: manifest.as_bytes(),
            method: ZipMethod::Deflate,
        },
        ZipInput {
            name: "elements.jsonl",
            data: lines.as_bytes(),
            method: ZipMethod::Deflate,
        },
    ])
    .expect("zip writes")
}

const OPEN: ZipLimits = ZipLimits {
    file_bytes: 1 << 30,
    entries: 100,
    entry_bytes: 1 << 29,
    total_bytes: 1 << 31,
};

fn entries(bytes: &[u8]) -> Vec<(String, Vec<u8>)> {
    let archive = open_zip(bytes, OPEN).expect("zip opens");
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

#[test]
fn keeps_every_shape_the_header_and_the_images_through_a_round_trip() {
    let image = png(2, 3);
    let hash = sha256(&image);
    let out = parse(&written()).expect("parses");
    let document = snapshot();
    assert_eq!(out.document.name, "Plan B");
    assert_eq!(out.document.canvas, document.canvas);
    assert_eq!(out.document.grid, document.grid);
    assert_eq!(out.camera, Some(camera()));
    assert_eq!(
        out.images
            .iter()
            .map(|image| image.hash.clone())
            .collect::<Vec<_>>(),
        vec![hash]
    );
    assert_eq!(out.images[0].bytes, image);
    assert_eq!(out.repaired, 0);
    assert_eq!(out.named, 0);
    let ids: Vec<String> = out
        .document
        .elements
        .iter()
        .map(|element| element.id.0.clone())
        .collect();
    assert_eq!(
        ids,
        (0..document.elements.len())
            .map(|i| format!("e{i}"))
            .collect::<Vec<_>>()
    );
    assert_eq!(
        encode_lines(out.document.elements.iter().map(|element| &element.shape)),
        text("project.jsonl")
    );
    let keys: Vec<&String> = out
        .document
        .elements
        .iter()
        .map(|element| &element.order_key)
        .collect();
    let mut sorted = keys.clone();
    sorted.sort();
    assert_eq!(keys, sorted);
}

#[test]
fn writes_the_same_entries_as_the_web() {
    assert_eq!(entries(&written()), entries(&data("project.mappd")));
}

#[test]
fn reads_a_web_project() {
    let out = parse(&data("project.mappd")).expect("parses");
    assert_eq!(out.document.name, "Plan B");
    assert_eq!(out.camera, Some(camera()));
    assert_eq!(out.document.grid, snapshot().grid);
    assert_eq!(
        encode_lines(out.document.elements.iter().map(|element| &element.shape)),
        text("project.jsonl")
    );
}

#[test]
fn stops_on_a_newer_format_a_foreign_file_and_a_wrong_shape_count() {
    let newer = failure(&zip_of(&with(json!({ "format": 3 })), ""));
    let foreign = failure(&zip_of(&json!({ "kind": "other" }), ""));
    let count = failure(&zip_of(&with(json!({ "shapes": 2 })), "{}\n"));
    let empty = failure(&[0; 64]);
    assert_eq!(
        [newer.reason, foreign.reason, count.reason, empty.reason],
        [
            ProjectFailure::Newer,
            ProjectFailure::NotProject,
            ProjectFailure::Broken,
            ProjectFailure::NotProject
        ]
    );
    assert_eq!(newer.detail, "format 3");
    assert_eq!(foreign.detail, "no mappd header");
    assert_eq!(count.detail, "1 shapes, header says 2");
}

#[test]
fn rejects_a_changed_image_a_bad_crc_and_an_entry_that_unpacks_past_its_size() {
    let good = written();
    let at = good
        .windows(4)
        .position(|window| window == b"IHDR")
        .expect("png header");
    let mut changed = good.clone();
    changed[at + 15] = 7;
    let mut bomb = write_zip(&[ZipInput {
        name: "mappd.json",
        data: &[0; 4096],
        method: ZipMethod::Deflate,
    }])
    .expect("zip writes");
    let central = bomb.len() - 22 - (46 + "mappd.json".len());
    bomb[central + 24..central + 28].copy_from_slice(&16u32.to_le_bytes());
    assert_eq!(
        [failure(&changed).reason, failure(&bomb).reason],
        [ProjectFailure::Broken, ProjectFailure::TooBig]
    );
}

#[test]
fn rejects_duplicate_entry_names() {
    let one = header().to_string();
    let zip = write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: one.as_bytes(),
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "mappd.json",
            data: one.as_bytes(),
            method: ZipMethod::Store,
        },
    ])
    .expect("zip writes");
    assert_eq!(failure(&zip).reason, ProjectFailure::Broken);
}

#[test]
fn keeps_safe_file_names() {
    assert_eq!(file_stem("Plan B: v2"), "Plan_B_v2");
    assert_eq!(file_stem("üï ä"), "mappd-project");
    assert_eq!(file_stem("a-b_c"), "a-b_c");
}

#[test]
fn names_each_header_problem_like_the_web() {
    let cases = [
        (with(json!({ "format": 0 })), "bad format"),
        (with(json!({ "format": 1.5 })), "bad format"),
        (with(json!({ "name": 4 })), "bad header"),
        (
            with(
                json!({ "canvas": { "x": 0, "y": 0, "width": -1, "height": 1, "color": "none" } }),
            ),
            "bad header",
        ),
        (
            with(json!({ "camera": { "x": 0, "y": 0, "zoom": 0 } })),
            "bad camera",
        ),
        (with(json!({ "shapes": -1 })), "bad header"),
        (
            with(json!({ "images": [{ "hash": "x", "type": "image/png", "bytes": 1 }] })),
            "bad header",
        ),
    ];
    for (manifest, detail) in cases {
        let error = failure(&zip_of(&manifest, ""));
        assert_eq!(
            (error.reason, error.detail.as_str()),
            (ProjectFailure::Broken, detail)
        );
    }
}

#[test]
fn names_each_shape_problem_like_the_web() {
    let one = with(json!({ "shapes": 1 }));
    let cases = [("{", "shape 1 is not JSON"), ("{}", "shape 1 is not valid")];
    for (lines, detail) in cases {
        assert_eq!(failure(&zip_of(&one, lines)).detail, detail);
    }
    let manifest = one.to_string();
    let bad = write_zip(&[
        ZipInput {
            name: "mappd.json",
            data: manifest.as_bytes(),
            method: ZipMethod::Store,
        },
        ZipInput {
            name: "elements.jsonl",
            data: &[0xff, 0xfe],
            method: ZipMethod::Store,
        },
    ])
    .expect("zip writes");
    assert_eq!(failure(&bad).detail, "shapes are not text");
    let no_json = write_zip(&[ZipInput {
        name: "mappd.json",
        data: b"nope",
        method: ZipMethod::Store,
    }])
    .expect("zip writes");
    assert_eq!(failure(&no_json).detail, "mappd.json is not JSON");
    let no_manifest = write_zip(&[ZipInput {
        name: "other",
        data: b"",
        method: ZipMethod::Store,
    }])
    .expect("zip writes");
    assert_eq!(
        (failure(&no_manifest).reason, failure(&no_manifest).detail),
        (ProjectFailure::NotProject, "no mappd.json".to_owned())
    );
}

#[test]
fn names_missing_and_mismatched_images() {
    let image = png(2, 3);
    let hash = sha256(&image);
    let manifest =
        with(json!({ "images": [{ "hash": hash, "type": "image/png", "bytes": 33 }] })).to_string();
    let asset = format!("assets/{hash}");
    let lines = b"";
    let build = |bytes: Option<&[u8]>| {
        let mut inputs = vec![
            ZipInput {
                name: "mappd.json",
                data: manifest.as_bytes(),
                method: ZipMethod::Store,
            },
            ZipInput {
                name: "elements.jsonl",
                data: lines,
                method: ZipMethod::Store,
            },
        ];
        if let Some(bytes) = bytes {
            inputs.push(ZipInput {
                name: &asset,
                data: bytes,
                method: ZipMethod::Store,
            });
        }
        write_zip(&inputs).expect("zip writes")
    };
    assert_eq!(failure(&build(None)).detail, format!("{asset} is missing"));
    assert_eq!(
        failure(&build(Some(&image[..32]))).detail,
        format!("{hash} has the wrong size")
    );
    let mut other = image.clone();
    other[32] = 1;
    assert_eq!(
        failure(&build(Some(&other))).detail,
        format!("{hash} has the wrong hash")
    );
    assert!(parse(&build(Some(&image))).is_ok());
}

#[test]
fn names_nameless_shapes_and_drops_unknown_images() {
    let lines = concat!(
        r#"{"type":"rect","locked":false,"visible":true,"x":0,"y":0,"width":1,"height":1,"fill":"none","stroke":"none","strokeWidth":0,"bindable":true}"#,
        "\n",
        r#"{"type":"image","name":"photo","locked":false,"visible":true,"x":0,"y":0,"width":1,"height":1,"assetId":"abc","crop":{"x":0,"y":0,"width":1,"height":1},"bindable":false}"#,
        "\n"
    );
    let out = parse(&zip_of(&with(json!({ "shapes": 2 })), lines)).expect("parses");
    assert_eq!(out.named, 1);
    assert_eq!(
        out.document.elements[0].shape.base().name.as_deref(),
        Some("rect_1")
    );
    let mappd_model::doc::Shape::Image(image) = &out.document.elements[1].shape else {
        panic!("image")
    };
    assert_eq!(image.asset_id, None);
    let kept = parse_project(
        &zip_of(&with(json!({ "shapes": 2 })), lines),
        |hash| hash == "abc",
        &KeepModes,
    )
    .expect("parses");
    let mappd_model::doc::Shape::Image(image) = &kept.document.elements[1].shape else {
        panic!("image")
    };
    assert_eq!(image.asset_id.as_deref(), Some("abc"));
    assert_eq!(out.document.canvas.color, Paint::None);
}

#[test]
fn reports_the_grid_repairs_it_made() {
    let missing = parse(&zip_of(&with(json!({ "grid": null })), "")).expect("parses");
    assert_eq!(missing.grid_notices, vec![GridNotice::Unreadable]);
    assert_eq!(missing.document.grid.headers, vec!["name".to_owned()]);
    let grid = json!({ "headers": ["", "room"], "rows": [[" a ", "x", "extra"], [1.5, true]] });
    let out = parse(&zip_of(&with(json!({ "grid": grid })), "")).expect("parses");
    assert_eq!(
        out.grid_notices,
        vec![GridNotice::CellsCut(1), GridNotice::KeysCleaned(1)]
    );
    assert_eq!(
        out.document.grid.headers,
        vec!["name".to_owned(), "room".to_owned()]
    );
    assert_eq!(
        out.document.grid.rows,
        vec![
            vec!["a".to_owned(), "x".to_owned()],
            vec!["1.5".to_owned(), "true".to_owned()]
        ]
    );
}
