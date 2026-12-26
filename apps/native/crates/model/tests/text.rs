use mappd_model::text::grouped;

#[test]
fn counts_group_by_thousands() {
    assert_eq!(grouped(0), "0");
    assert_eq!(grouped(999), "999");
    assert_eq!(grouped(1000), "1,000");
    assert_eq!(grouped(50_000), "50,000");
    assert_eq!(grouped(1_234_567), "1,234,567");
}
