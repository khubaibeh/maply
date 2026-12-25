use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use kurbo::Point;
use mappd_model::doc::{Element, ElementId, Frame, Shape};
use mappd_model::wire::clip::NEWER_NOTICE;
use mappd_transfer::clip::{
    AssetCache, ClipPayload, ClipRead, UNREADABLE_NOTICE, decode_clip, plain_text, read_clip_html,
    read_clip_json,
};
use mappd_transfer::shape::KeepModes;
use serde_json::{Value, json};

use crate::common::{fixture, shape, shapes_of, text};

fn element(id: &str, order_key: &str, value: Value) -> Element {
    Element {
        id: ElementId(id.to_owned()),
        order_key: order_key.to_owned(),
        shape: shape(value),
    }
}

fn rect() -> Element {
    element(
        "a",
        "a0",
        json!({
            "type": "rect", "name": "box_1", "locked": false, "visible": true, "x": 10, "y": 20, "width": 30, "height": 40,
            "fill": "#ffffff", "stroke": "#000000", "strokeWidth": 1, "bindable": true
        }),
    )
}

fn path() -> Element {
    element(
        "b",
        "a1",
        json!({
            "type": "path", "name": "path_1", "locked": false, "visible": true, "x": 5, "y": 6,
            "path": { "tags": [0, 1], "coords": [0, 0, 0, 0, 0, 0, 10, 20, 0, 0, 0, 0], "meta": [0, 0] },
            "closed": false, "fill": "none", "stroke": "#000000", "strokeWidth": 2, "bindable": false
        }),
    )
}

fn note() -> Element {
    element(
        "c",
        "a2",
        json!({
            "type": "text", "name": "text_1", "locked": false, "visible": true, "x": 0, "y": 0, "width": 50, "height": 30,
            "text": "line one\nline two", "fontSize": 24, "fill": "#111111", "bindable": false
        }),
    )
}

fn image() -> Element {
    element(
        "d",
        "a3",
        json!({
            "type": "image", "name": "image_1", "locked": false, "visible": true, "x": 0, "y": 0, "width": 4, "height": 4,
            "assetId": "hash-1", "crop": { "x": 0, "y": 0, "width": 1, "height": 1 }, "bindable": false
        }),
    )
}

fn bounds() -> Frame {
    Frame::new(0.0, 0.0, 100.0, 100.0)
}

fn decode(json: &str) -> Option<ClipPayload> {
    decode_clip(json, &KeepModes)
}

fn pasted(shape: &Element) -> Element {
    Element {
        id: ElementId("clip_0".to_owned()),
        order_key: String::new(),
        shape: shape.shape.clone(),
    }
}

fn version(json: &str) -> u64 {
    serde_json::from_str::<Value>(json).expect("json")["version"]
        .as_u64()
        .expect("version")
}

#[test]
fn round_trips_shapes_and_paths_through_json() {
    let cache = AssetCache::new();
    let shapes = [rect(), path()];
    let out = cache.encode_clip("t1", &shapes, bounds(), &plain_text(&shapes));
    let payload = decode(&out.json).expect("decodes");
    assert_eq!(payload.token, "t1");
    assert_eq!(payload.elements[0], pasted(&rect()));
    let Shape::Path(back) = &payload.elements[1].shape else {
        panic!("path")
    };
    assert_eq!(back.path.nodes.len(), 2);
    assert_eq!(back.path.nodes[1].points[0], Point::new(10.0, 20.0));
}

#[test]
fn writes_version_3_only_for_a_turned_shape_and_keeps_its_angle() {
    let cache = AssetCache::new();
    let mut value = serde_json::to_value(&rect().shape).expect("serializes");
    value["rotation"] = json!(37.5);
    let turned = element("a", "a0", value);
    let plain = cache.encode_clip("t7", &[rect()], bounds(), "");
    let out = cache.encode_clip("t8", &[rect(), turned], bounds(), "");
    assert_eq!(version(&plain.json), 2);
    assert_eq!(version(&out.json), 3);
    let back = decode(&out.json).expect("decodes").elements;
    assert_eq!(back[0].shape.rotation(), None);
    assert_eq!(back[1].shape.rotation(), Some(37.5));
}

#[test]
fn rejects_colours_sizes_crops_and_font_sizes_the_app_never_writes() {
    let cache = AssetCache::new();
    let clip = |element: &Value| {
        json!({ "kind": "mappd-clip", "version": 2, "token": "x", "box": { "x": 0, "y": 0, "width": 100, "height": 100 }, "elements": [element], "assets": {} }).to_string()
    };
    let good: Value = serde_json::from_str(
        &cache
            .encode_clip("t8", &[rect(), note(), image()], bounds(), "")
            .json,
    )
    .expect("json");
    let (r, t, i) = (
        &good["elements"][0],
        &good["elements"][1],
        &good["elements"][2],
    );
    let with = |base: &Value, key: &str, item: Value| {
        let mut out = base.clone();
        out[key] = item;
        out
    };
    assert!(decode(&clip(r)).is_some());
    for fill in ["#fff", "red", "#FFFFFF", "url(#a)", ""] {
        assert!(
            decode(&clip(&with(r, "fill", json!(fill)))).is_none(),
            "{fill}"
        );
    }
    assert!(decode(&clip(&with(r, "width", json!(-1)))).is_none());
    assert!(decode(&clip(&with(r, "strokeWidth", Value::Null))).is_none());
    assert!(decode(&clip(&with(t, "fontSize", json!(0)))).is_none());
    assert!(decode(&clip(&with(t, "fill", json!("none")))).is_some());
    assert!(
        decode(&clip(&with(
            i,
            "crop",
            json!({ "x": 0, "y": 0, "width": 1.5, "height": 1 })
        )))
        .is_none()
    );
    assert!(
        decode(&clip(&with(
            i,
            "crop",
            json!({ "x": -0.1, "y": 0, "width": 1, "height": 1 })
        )))
        .is_none()
    );
}

#[test]
fn reads_the_clip_back_out_of_the_html_copy() {
    let cache = AssetCache::new();
    let out = cache.encode_clip("t2", &[note()], bounds(), &plain_text(&[note()]));
    match read_clip_html(&out.html, &KeepModes) {
        ClipRead::Clip(payload) => assert_eq!(payload.elements[0], pasted(&note())),
        other => panic!("expected a clip, got {other:?}"),
    }
    assert_eq!(read_clip_html("<p>hello</p>", &KeepModes), ClipRead::None);
}

#[test]
fn rejects_foreign_or_broken_json() {
    let cache = AssetCache::new();
    assert!(decode("not json").is_none());
    assert!(decode(&json!({ "kind": "other" }).to_string()).is_none());
    let mut out: Value =
        serde_json::from_str(&cache.encode_clip("t3", &[rect()], bounds(), "").json).expect("json");
    out["elements"][0]["x"] = json!("ten");
    assert!(decode(&out.to_string()).is_none());
}

#[test]
fn carries_image_bytes_and_stores_them_on_paste() {
    let mut cache = AssetCache::new();
    cache.remember("hash-1", vec![1, 2, 3], "image/png");
    let payload = decode(&cache.encode_clip("t4", &[image()], bounds(), "").json).expect("decodes");
    assert_eq!(payload.assets.keys().collect::<Vec<_>>(), vec!["hash-1"]);
    let mut stored = Vec::new();
    let elements = cache.import_assets(&payload, |bytes, _| {
        stored.extend_from_slice(bytes);
        Some("hash-2".to_owned())
    });
    assert_eq!(stored, vec![1, 2, 3]);
    let Shape::Image(image) = &elements[0].shape else {
        panic!("image")
    };
    assert_eq!(image.asset_id.as_deref(), Some("hash-2"));
}

#[test]
fn writes_byte_for_byte_what_the_web_writes() {
    let mut cache = AssetCache::new();
    cache.remember("hash-1", vec![1, 2, 3], "image/png");
    let shapes: Vec<Element> = shapes_of(&text("demo-12-9.jsonl"))
        .into_iter()
        .enumerate()
        .map(|(i, shape)| Element {
            id: ElementId(format!("e{i}")),
            order_key: format!("a{}", "123456789ABC".as_bytes()[i] as char),
            shape,
        })
        .collect();
    let out = cache.encode_clip("t9", &shapes, bounds(), "hi");
    assert_eq!(out.json, text("clip-demo.json"));
    assert_eq!(out.html, text("clip-demo.html"));
    assert_eq!(out.text, "hi");
}

fn reencode(json: &str, text: &str) -> (String, String) {
    let raw: Value = serde_json::from_str(json).expect("json");
    let payload = decode(json).expect("decodes");
    let mut cache = AssetCache::new();
    for (id, asset) in &payload.assets {
        cache.remember(
            id,
            STANDARD.decode(&asset.data).expect("base64"),
            &asset.mime,
        );
    }
    let elements: Vec<Element> = payload
        .elements
        .into_iter()
        .zip(raw["elements"].as_array().expect("elements"))
        .map(|(element, item)| Element {
            id: ElementId(item["id"].as_str().expect("id").to_owned()),
            order_key: item["orderKey"].as_str().expect("key").to_owned(),
            shape: element.shape,
        })
        .collect();
    let out = cache.encode_clip(&payload.token, &elements, payload.bounds, text);
    (out.json, out.html)
}

#[test]
fn reencodes_the_model_fixtures_unchanged() {
    let json = String::from_utf8(fixture("clip.json")).expect("utf-8");
    let html = String::from_utf8(fixture("clip.html")).expect("utf-8");
    assert_eq!(
        reencode(&json, "hello <b> & \"you\""),
        (json.clone(), html.clone())
    );
    let plain = String::from_utf8(fixture("clip-plain.json")).expect("utf-8");
    assert_eq!(reencode(&plain, "").0, plain);
    assert!(
        matches!(read_clip_html(&html, &KeepModes), ClipRead::Clip(payload) if payload.token == "tok-1")
    );
}

#[test]
fn tells_a_newer_clip_from_a_broken_one() {
    let newer = json!({ "kind": "mappd-clip", "version": 4 }).to_string();
    assert_eq!(
        read_clip_json(&newer, &KeepModes),
        ClipRead::Bad(NEWER_NOTICE)
    );
    assert_eq!(
        read_clip_json("{", &KeepModes),
        ClipRead::Bad(UNREADABLE_NOTICE)
    );
    assert_eq!(
        read_clip_json(
            &json!({ "kind": "mappd-clip", "version": 3 }).to_string(),
            &KeepModes
        ),
        ClipRead::Bad(UNREADABLE_NOTICE)
    );
}

#[test]
fn reads_a_legacy_clip_without_meta() {
    let mut value: Value = serde_json::from_str(
        &AssetCache::new()
            .encode_clip("t5", &[path()], bounds(), "")
            .json,
    )
    .expect("json");
    value["version"] = json!(1);
    value["elements"][0]["path"]
        .as_object_mut()
        .expect("path")
        .remove("meta");
    let payload = decode(&value.to_string()).expect("decodes");
    assert_eq!(payload.elements[0].id.0, "clip_0");
    value["version"] = json!(2);
    assert!(decode(&value.to_string()).is_none());
}

#[test]
fn keeps_clip_assets_inside_the_budget_and_the_cache() {
    let mb = 1024 * 1024;
    let image = |id: &str| {
        let mut value = serde_json::to_value(&self::image().shape).expect("serializes");
        value["assetId"] = json!(id);
        element("i", "a0", value)
    };
    let mut cache = AssetCache::new();
    cache.remember("a", vec![0; 8 * mb], "image/png");
    cache.remember("b", vec![0; 8 * mb], "image/png");
    let payload = decode(
        &cache
            .encode_clip("t6", &[image("a"), image("b")], bounds(), "")
            .json,
    )
    .expect("decodes");
    assert_eq!(payload.assets.keys().collect::<Vec<_>>(), vec!["a"]);
    for id in ["c", "d", "e", "f"] {
        cache.remember(id, vec![0; 10 * mb], "image/png");
    }
    let payload = decode(
        &cache
            .encode_clip("t6", &[image("a"), image("f")], bounds(), "")
            .json,
    )
    .expect("decodes");
    assert_eq!(payload.assets.keys().collect::<Vec<_>>(), vec!["f"]);
}

#[test]
fn plain_text_prefers_texts_and_falls_back_to_names() {
    assert_eq!(plain_text(&[rect(), note()]), "line one\nline two");
    assert_eq!(plain_text(&[rect(), path()]), "box_1\npath_1");
}

#[test]
fn a_shape_without_a_name_loads_with_the_default_name() {
    let cache = AssetCache::new();
    let mut out: Value =
        serde_json::from_str(&cache.encode_clip("t9", &[rect()], bounds(), "").json).expect("json");
    let item = out["elements"][0].as_object_mut().expect("element");
    item.remove("name");
    let payload = decode(&out.to_string()).expect("decodes");
    assert_eq!(payload.elements[0].shape.base().name, "rect_1");
    out["elements"][0]["name"] = json!(7);
    let payload = decode(&out.to_string()).expect("decodes");
    assert_eq!(payload.elements[0].shape.base().name, "rect_1");
}
