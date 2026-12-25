use mappd_model::doc::{Document, UNTITLED};
use mappd_model::engine::{HISTORY_BYTES, HISTORY_ENTRIES, PAYLOAD_BYTES};

#[test]
fn untitled_document_matches_the_web_defaults() {
    let doc = Document::new_untitled();
    assert_eq!(doc.name, UNTITLED);
    assert_eq!(doc.name, "Untitled");
    let frame = doc.canvas.frame;
    assert_eq!(
        (
            frame.origin.x,
            frame.origin.y,
            frame.size.width,
            frame.size.height
        ),
        (0.0, 0.0, 1920.0, 1080.0)
    );
    assert_eq!(doc.canvas.color.to_string(), "#ffffff");
    assert_eq!(doc.grid.headers, ["name"]);
    assert!(doc.grid.rows.is_empty());
    assert!(doc.elements.is_empty());
}

#[test]
fn history_limits_match_the_web() {
    assert_eq!(HISTORY_ENTRIES, 200);
    assert_eq!(HISTORY_BYTES, 67_108_864);
    assert_eq!(PAYLOAD_BYTES, 33_554_432);
}
