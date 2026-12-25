use mappd_transfer::grid::GridNotice;
use mappd_workspace::notice::{grid_notice_text, grouped, load_notes, load_notice, repair_notice};
use mappd_workspace::workspace::demo_name;

#[test]
fn groups_counts_like_the_web_locale() {
    assert_eq!(grouped(0), "0");
    assert_eq!(grouped(999), "999");
    assert_eq!(grouped(1000), "1,000");
    assert_eq!(grouped(1_234_567), "1,234,567");
    assert_eq!(demo_name(50_000), "Demo 50,000");
}

#[test]
fn words_the_load_notices() {
    assert_eq!(
        repair_notice(1),
        "Fixed 1 point type that did not match its handles"
    );
    assert_eq!(
        repair_notice(2000),
        "Fixed 2,000 point types that did not match their handles"
    );
    assert_eq!(
        grid_notice_text(GridNotice::RowsCut(1)),
        "Cut 1 row past the grid limit."
    );
    assert_eq!(
        load_notes(2, &[GridNotice::Unreadable]),
        [
            "Named 2 shapes that had no name.",
            "The name grid could not be read, so it was reset."
        ]
    );
    assert_eq!(load_notice(0, &[]), None);
    assert_eq!(
        load_notice(1, &["Named 1 shape that had no name.".to_owned()]).as_deref(),
        Some("Fixed 1 point type that did not match its handles Named 1 shape that had no name.")
    );
}
