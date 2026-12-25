use std::collections::{BTreeSet, HashSet};

use mappd_names::names::{
    ElementKind, IssueLevel, NAME_LIMIT, NameIssue, NameIssues, NamePass, TakenNames, clean_name,
    next_free_name, sanitize_name,
};

fn issues(name: &str) -> Vec<NameIssue> {
    NameIssues::of(name).iter().collect()
}

#[test]
fn turns_any_name_into_one_with_no_error() {
    assert_eq!(sanitize_name("door 1", "rect_1"), "door-1");
    assert_eq!(sanitize_name("Café crème", "rect_1"), "Cafe-creme");
    assert_eq!(sanitize_name("1st floor", "rect_1"), "_1st-floor");
    assert_eq!(sanitize_name("mappd-x", "rect_1"), "_mappd-x");
    assert_eq!(sanitize_name("  ", "rect_1"), "rect_1");
    assert_eq!(sanitize_name("日本", "circle_1"), "circle_1");
    assert_eq!(sanitize_name("a .. b", "rect_1"), "a-b");
    assert_eq!(sanitize_name(" -a- ", "rect_1"), "a");
    let long = "x".repeat(400);
    for raw in ["", "a b", "mappd-1", "-x", "1 2", "ü ö", long.as_str()] {
        let name = sanitize_name(raw, "rect_1");
        assert_eq!(issues(&name), []);
        assert!(name.encode_utf16().count() <= NAME_LIMIT);
    }
}

#[test]
fn never_hands_out_one_name_twice_in_a_pass() {
    let mut pass = NamePass::new(HashSet::from(["rect_1".to_owned()]));
    let names: Vec<String> = (0..50).map(|_| pass.take("rect_1")).collect();
    assert_eq!(names.iter().collect::<HashSet<_>>().len(), 50);
    assert_eq!(names[0], "rect_2");
    assert!(!names.contains(&"rect_1".to_owned()));
    assert_eq!(pass.take("gate"), "gate");
    assert_eq!(pass.take("gate"), "gate_1");
}

#[test]
fn lists_issues_in_the_web_order_with_levels() {
    assert_eq!(issues(""), [NameIssue::Empty]);
    assert_eq!(issues("rect_1"), []);
    assert_eq!(issues("a b"), [NameIssue::Spaces]);
    assert_eq!(issues("mappd-a"), [NameIssue::Reserved]);
    assert_eq!(issues("1a"), [NameIssue::StartsWithNumber]);
    assert_eq!(issues("-a"), [NameIssue::StartsWithHyphen]);
    assert_eq!(issues("a.b"), [NameIssue::InvalidSymbols]);
    assert_eq!(issues("a\u{a0}b"), [NameIssue::Spaces]);
    assert_eq!(issues("a\u{feff}b"), [NameIssue::Spaces]);
    assert_eq!(issues("a\u{85}b"), [NameIssue::InvalidSymbols]);
    assert_eq!(
        issues("1 é"),
        [
            NameIssue::Spaces,
            NameIssue::StartsWithNumber,
            NameIssue::InvalidSymbols
        ]
    );
    assert_eq!(
        NameIssues::of("a")
            .with_duplicate()
            .iter()
            .collect::<Vec<_>>(),
        [NameIssue::Duplicate]
    );
    assert!(NameIssues::of("a").with_duplicate().has_error());
    assert!(!NameIssues::of("1-é").has_error());
    assert!(NameIssues::of("a b").has_error());
    assert_eq!(NameIssue::Reserved.level(), IssueLevel::Error);
    assert_eq!(NameIssue::InvalidSymbols.level(), IssueLevel::Note);
    assert_eq!(NameIssue::StartsWithNumber.key(), "starts-with-number");
}

#[test]
fn cleans_controls_spaces_and_long_names() {
    assert_eq!(clean_name("  a\u{0}b\u{9f}\t "), "ab");
    assert_eq!(clean_name("\u{feff}a\u{3000}"), "a");
    let long = format!("{}  b", "a".repeat(255));
    assert_eq!(clean_name(&long), "a".repeat(255));
    let pair = format!("{}😀", "a".repeat(255));
    assert_eq!(clean_name(&pair), "a".repeat(255));
    let fits = format!("{}😀", "a".repeat(254));
    assert_eq!(clean_name(&fits), fits);
}

#[test]
fn finds_free_names_from_the_stem() {
    let taken = BTreeSet::from([
        "door".to_owned(),
        "door_1".to_owned(),
        "a_12".to_owned(),
        "_5".to_owned(),
    ]);
    assert_eq!(next_free_name("gate", &taken), "gate");
    assert_eq!(next_free_name("door", &taken), "door_2");
    assert_eq!(next_free_name("door_1", &taken), "door_2");
    assert_eq!(next_free_name("a_12", &taken), "a_1");
    assert_eq!(next_free_name("_5", &taken), "_5_1");
    for line_break in ['\n', '\r', '\u{2028}', '\u{2029}'] {
        let name = format!("a{line_break}b_2");
        let taken = HashSet::from([name.clone()]);
        assert_eq!(next_free_name(&name, &taken), format!("{name}_1"));
    }
    let long = "b".repeat(300);
    let taken = HashSet::from([long.clone()]);
    assert_eq!(
        next_free_name(&long, &taken),
        format!("{}_1", "b".repeat(NAME_LIMIT - 8))
    );
}

#[test]
fn holds_names_and_names_default_shapes() {
    let mut pass = NamePass::new(HashSet::<String>::new());
    pass.hold("gate");
    assert!(pass.has("gate"));
    assert_eq!(pass.take("gate"), "gate_1");
    assert_eq!(ElementKind::Text.default_name(), "txt_1");
    assert_eq!(ElementKind::Image.prefix(), "img");
}
