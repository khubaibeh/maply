use mappd_formats::xml::{
    XmlElement, XmlFailure, XmlNode, attribute, content, drop_forbidden, escape_data,
    has_forbidden, parse_xml, unescape_data,
};

const SVG_NODES: usize = 2_000_000;

fn detail(text: &str) -> String {
    let error = parse_xml(text, SVG_NODES).unwrap_err();
    assert_eq!(error.reason, XmlFailure::Syntax);
    error.detail
}

fn element(node: &XmlNode) -> &XmlElement {
    match node {
        XmlNode::Element(element) => element,
        XmlNode::Text(text) => panic!("expected an element, got text {text:?}"),
    }
}

#[test]
fn rejects_text_that_is_not_xml() {
    assert_eq!(detail("not xml"), "text outside the root at 0");
}

#[test]
fn rejects_a_doctype_before_the_declaration() {
    let text = "<!DOCTYPE svg [<!ENTITY a \"b\">]><?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"></svg>";
    assert_eq!(detail(text), "bad tag at 0");
}

#[test]
fn parses_a_plain_svg() {
    let text = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!-- made -->\n<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 10 10\"><rect width=\"1\" height=\"1\"/></svg>\n";
    let root = parse_xml(text, SVG_NODES).unwrap();
    assert_eq!(root.name, "svg");
    assert_eq!(root.attribute("viewBox"), Some("0 0 10 10"));
    assert_eq!(root.children.len(), 1);
    let rect = element(&root.children[0]);
    assert_eq!(rect.name, "rect");
    assert_eq!(
        rect.attributes,
        [
            ("width".to_string(), "1".to_string()),
            ("height".to_string(), "1".to_string())
        ]
    );
}

#[test]
fn keeps_a_script_element_for_the_caller_to_judge() {
    let root = parse_xml("<svg><script>alert(1)</script></svg>", SVG_NODES).unwrap();
    let script = element(&root.children[0]);
    assert_eq!(script.name, "script");
    assert_eq!(script.children, [XmlNode::Text("alert(1)".into())]);
}

#[test]
fn decodes_entities_and_newlines() {
    let root = parse_xml(
        "<a t=\"x&amp;y&#10;z&#x41;\r\nq\tw\">1 &lt; 2\r\n3\r4 &quot;&apos;&gt;</a>",
        SVG_NODES,
    )
    .unwrap();
    assert_eq!(root.attribute("t"), Some("x&y\nzA q w"));
    assert_eq!(root.children, [XmlNode::Text("1 < 2\n3\n4 \"'>".into())]);
    assert_eq!(
        parse_xml("<a>&#128512;</a>", SVG_NODES).unwrap().children,
        [XmlNode::Text("\u{1f600}".into())]
    );
}

#[test]
fn reports_positions_in_utf16_units() {
    assert_eq!(detail("<a>\u{1f600}&bad;</a>"), "bad text at 3");
    assert_eq!(detail("<a>\u{1f600}</b>"), "bad close tag at 5");
    assert_eq!(detail("<a x=\"1\" x=\"2\"/>"), "bad attribute x at 8");
    assert_eq!(detail("<a x=\"&#0;\"/>"), "bad attribute x at 2");
    assert_eq!(detail("<a x=1/>"), "bad tag end at 2");
    assert_eq!(detail("<a><!-- x -- y --></a>"), "bad comment at 3");
    assert_eq!(detail("<a>&#X41;</a>"), "bad text at 3");
    assert_eq!(detail("<a>& b</a>"), "bad text at 3");
}

#[test]
fn checks_the_root() {
    assert_eq!(detail(""), "unclosed root");
    assert_eq!(detail("<a><b></b>"), "unclosed root");
    assert_eq!(detail("<a/><b/>"), "content after the root");
    assert_eq!(detail("<a/>x"), "content after the root");
    assert!(parse_xml("\u{feff}<a/> <!-- end -->\n", SVG_NODES).is_ok());
    assert_eq!(detail("<a>\u{1}</a>"), "forbidden character");
}

#[test]
fn caps_the_element_count() {
    let error = parse_xml("<a><b/><c/></a>", 2).unwrap_err();
    assert_eq!(
        (error.reason, error.detail.as_str()),
        (XmlFailure::TooMany, "over 2 elements")
    );
    assert!(parse_xml("<a><b/></a>", 2).is_ok());
}

#[test]
fn escapes_attribute_and_content_text() {
    assert_eq!(
        attribute("a&b<c>d\"e'f\ng\th\ri"),
        "a&amp;b&lt;c&gt;d&quot;e'f&#10;g&#9;h&#13;i"
    );
    assert_eq!(
        content("a&b<c>d\"e\ng\th\ri\u{1}\u{fffe}j"),
        "a&amp;b&lt;c&gt;d\"e\ng\th&#13;ij"
    );
}

#[test]
fn finds_and_drops_forbidden_characters() {
    assert!(has_forbidden("a\u{0}b"));
    assert!(has_forbidden("\u{ffff}"));
    assert!(!has_forbidden("a\tb\nc\r\u{1f600}"));
    assert_eq!(drop_forbidden("a\u{8}\u{b}\u{c}\u{e}\u{1f}b"), "ab");
}

#[test]
fn escapes_data_both_ways() {
    let raw = "a\\b\u{0}c\u{1f}\u{ffff}\u{1f600}";
    let escaped = escape_data(raw);
    assert_eq!(escaped, "a\\\\b\\u0000c\\u001f\\uffff\u{1f600}");
    assert_eq!(unescape_data(&escaped).as_deref(), Some(raw));
    assert_eq!(
        unescape_data("\\ud83d\\ude00").as_deref(),
        Some("\u{1f600}")
    );
    assert_eq!(unescape_data("\\\\\\u0041").as_deref(), Some("\\A"));
    assert_eq!(unescape_data("\\u00AB"), None);
    assert_eq!(unescape_data("\\x"), None);
    assert_eq!(unescape_data("\\u12"), None);
    assert_eq!(unescape_data("\\\\\\"), None);
}
