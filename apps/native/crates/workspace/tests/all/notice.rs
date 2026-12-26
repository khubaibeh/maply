use mappd_transfer::grid::GridNotice;
use mappd_workspace::notice::{grid_notice_text, load_notes, load_notice, repair_notice};
use mappd_workspace::workspace::demo_name;

#[test]
fn the_demo_name_groups_its_count() {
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
