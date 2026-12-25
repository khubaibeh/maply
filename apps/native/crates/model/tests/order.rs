use std::cmp::Ordering;

use mappd_index::order::JsOrder;
use mappd_model::doc::ElementId;

#[test]
fn element_ids_order_by_utf16_code_units_as_js_does() {
    let astral = ElementId("\u{1F600}".to_owned());
    let private = ElementId("\u{FF5E}".to_owned());
    assert_eq!(astral.cmp(&private), Ordering::Greater);
    assert_eq!(astral.js_cmp(&private), Ordering::Less);
    assert_eq!(astral.js_cmp(&astral), Ordering::Equal);
}
