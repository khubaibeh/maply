use std::time::{Duration, Instant};

use mappd_formats::xml::{XmlNode, parse_xml};

const SVG_NODES: usize = 2_000_000;
const BAD_TAIL: &str = "<rect x=\"1\" x=\"2\"/>";

fn document(pairs: usize, tail: &str) -> String {
    let mut text = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\">");
    for i in 0..pairs {
        text.push_str(&format!(
            "<rect id=\"r{i}\" x=\"{i}\" y=\"2\" width=\"3\" height=\"4\" fill=\"#fff\"/>\n<text>é {i}</text>"
        ));
    }
    text.push_str(tail);
    text.push_str("</svg>");
    text
}

fn fastest(text: &str) -> Duration {
    (0..3)
        .map(|_| {
            let start = Instant::now();
            let _ = parse_xml(text, SVG_NODES);
            start.elapsed()
        })
        .min()
        .unwrap()
}

fn assert_linear(tail: &str) {
    let small = fastest(&document(25_000, tail));
    let large = fastest(&document(50_000, tail));
    println!(
        "50k elements: {:.1} ms, 100k elements: {:.1} ms",
        small.as_secs_f64() * 1000.0,
        large.as_secs_f64() * 1000.0
    );
    assert!(large < small * 3, "{small:?} then {large:?}");
}

#[test]
fn parses_100k_elements_in_linear_time() {
    let root = parse_xml(&document(50_000, ""), SVG_NODES).unwrap();
    let elements = root
        .children
        .iter()
        .filter(|node| matches!(node, XmlNode::Element(_)))
        .count();
    assert_eq!(elements, 100_000);
    assert_linear("");
}

#[test]
fn reports_a_late_error_at_its_utf16_offset_in_linear_time() {
    let text = document(50_000, BAD_TAIL);
    let at = text.find(BAD_TAIL).unwrap() + "<rect x=\"1\"".len();
    let expected = text[..at].encode_utf16().count();
    let error = parse_xml(&text, SVG_NODES).unwrap_err();
    assert_eq!(
        error.to_string(),
        format!("xml syntax: bad attribute x at {expected}")
    );
    assert_linear(BAD_TAIL);
}
