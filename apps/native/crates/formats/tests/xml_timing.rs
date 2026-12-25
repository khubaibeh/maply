use std::time::{Duration, Instant};

use mappd_formats::xml::{XmlNode, parse_xml};

const SVG_NODES: usize = 2_000_000;

fn document(count: usize, tail: &str) -> String {
    let mut text = String::from("<svg xmlns=\"http://www.w3.org/2000/svg\">");
    for i in 0..count {
        text.push_str(&format!(
            "<rect id=\"r{i}\" x=\"{i}\" y=\"2\" width=\"3\" height=\"4\" fill=\"#fff\"/>\n<text>é {i}</text>"
        ));
    }
    text.push_str(tail);
    text.push_str("</svg>");
    text
}

fn budget() -> Duration {
    let scale = if cfg!(debug_assertions) { 10 } else { 1 };
    Duration::from_millis(500) * scale
}

#[test]
fn parses_100k_elements_in_linear_time() {
    let text = document(50_000, "");
    let start = Instant::now();
    let root = parse_xml(&text, SVG_NODES).unwrap();
    let spent = start.elapsed();
    println!(
        "parse 100k elements: {:.1} ms",
        spent.as_secs_f64() * 1000.0
    );
    let elements = root
        .children
        .iter()
        .filter(|node| matches!(node, XmlNode::Element(_)))
        .count();
    assert_eq!(elements, 100_000);
    assert!(spent < budget());
}

#[test]
fn reports_a_late_error_at_its_utf16_offset() {
    let text = document(50_000, "<rect x=\"1\" x=\"2\"/>");
    let at = text.find("<rect x=\"1\" x=\"2\"/>").unwrap() + "<rect x=\"1\"".len();
    let expected = text[..at].encode_utf16().count();
    let start = Instant::now();
    let error = parse_xml(&text, SVG_NODES).unwrap_err();
    assert!(start.elapsed() < budget());
    assert_eq!(
        error.to_string(),
        format!("xml syntax: bad attribute x at {expected}")
    );
}
