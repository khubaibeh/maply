use kurbo::Point;
use mappd_demos::{
    STARRY_NIGHT_NAME, make_elements, make_turned_elements, random, smooth_curve, starry_night,
};
use mappd_model::doc::{Segment, Shape, ShapeKind};
use mappd_theme::STARRY_NIGHT_DEMO;
use mappd_transfer::project::encode_lines;
use sha2::{Digest, Sha256};

fn data(name: &str) -> String {
    std::fs::read_to_string(
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("tests/data")
            .join(name),
    )
    .expect("fixture exists")
}

fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn random_matches_the_web_xorshift() {
    let mut rand = random(1);
    let first = rand();
    assert!((0.0..1.0).contains(&first));
    let mut zero = random(0);
    let mut one = random(1);
    assert_eq!(zero(), one());
}

#[test]
fn demo_elements_match_the_web_byte_for_byte() {
    for (count, seed) in [(5, 1), (12, 9), (300, 3), (400, 7)] {
        let elements = make_elements(count, seed, 10_000.0);
        let lines = encode_lines(elements.iter().map(|element| &element.shape));
        assert_eq!(
            lines,
            data(&format!("demo-{count}-{seed}.jsonl")),
            "demo {count} {seed}"
        );
    }
}

#[test]
fn demo_elements_get_ids_keys_and_counted_names() {
    let elements = make_elements(300, 3, 10_000.0);
    assert_eq!(elements[0].id.0, "e0");
    assert_eq!(elements[299].id.0, "e299");
    assert!(
        elements
            .windows(2)
            .all(|pair| pair[0].order_key < pair[1].order_key)
    );
    let texts: Vec<&str> = elements
        .iter()
        .filter(|element| element.shape.kind() == ShapeKind::Text)
        .map(|element| element.shape.base().name.as_str())
        .collect();
    assert_eq!(texts.first(), Some(&"txt_1"));
}

#[test]
fn turned_demo_adds_turns_and_empty_images() {
    let elements = make_turned_elements(300, 3, 10_000.0);
    let image = elements
        .iter()
        .enumerate()
        .find_map(|(i, element)| match &element.shape {
            Shape::Image(image) => Some((i, image)),
            _ => None,
        })
        .expect("an image");
    assert_eq!(image.0 % 13, 0);
    assert_eq!(image.1.base.name, format!("img_{}", image.0));
    assert_eq!(image.1.asset_id, None);
    assert!(image.1.rotation.is_some());
    assert!(
        elements
            .iter()
            .any(|element| matches!(&element.shape, Shape::Rect(rect) if rect.rotation.is_some()))
    );
}

#[test]
fn smooth_curve_closes_home_with_an_alias_cubic() {
    let at = [
        Point::new(0.0, 0.0),
        Point::new(10.0, 0.0),
        Point::new(10.0, 10.0),
    ];
    let path = smooth_curve(&at, true);
    let segments: Vec<Segment> = path.nodes.iter().map(|node| node.segment).collect();
    assert_eq!(
        segments,
        [
            Segment::Move,
            Segment::Cubic,
            Segment::Cubic,
            Segment::Cubic,
            Segment::Close
        ]
    );
    assert_eq!(path.nodes[3].meta, 4);
    let open = smooth_curve(&at, false);
    assert_eq!(
        open.nodes.last().map(|node| node.segment),
        Some(Segment::Quad)
    );
}

#[test]
fn starry_night_matches_the_web_lines() {
    let expected = data("starry.json");
    let document = starry_night(STARRY_NIGHT_DEMO).expect("demo builds");
    assert_eq!(document.name, STARRY_NIGHT_NAME);
    assert_eq!(document.elements.len(), 200_000);
    assert_eq!(document.canvas.frame.size.width, 3200.0);
    assert_eq!(document.canvas.frame.size.height, 2528.0);
    assert_eq!(document.canvas.color.to_string(), "#595f71");
    assert_eq!(document.grid.headers, ["name"]);
    let lines = encode_lines(document.elements.iter().map(|element| &element.shape));
    assert!(expected.contains(&digest(lines.as_bytes())));
}

#[test]
fn a_broken_demo_file_fails() {
    assert!(starry_night(b"not gzip").is_err());
}
