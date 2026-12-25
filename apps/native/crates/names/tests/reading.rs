use mappd_names::reading::{Rect, reading_order};

fn at(x: f64, y: f64, height: f64) -> Rect {
    Rect {
        x,
        y,
        width: 10.0,
        height,
    }
}

#[test]
fn reads_lines_top_to_bottom_and_left_to_right() {
    let placed = [
        ("c", at(40.0, 4.0, 10.0)),
        ("a", at(0.0, 0.0, 10.0)),
        ("d", at(0.0, 30.0, 10.0)),
        ("b", at(20.0, -3.0, 10.0)),
    ];
    assert_eq!(reading_order(placed), ["a", "b", "c", "d"]);
    assert_eq!(reading_order(Vec::<(u32, Rect)>::new()), Vec::<u32>::new());
    let same = [(1, at(0.0, 0.0, 10.0)), (2, at(0.0, 0.0, 10.0))];
    assert_eq!(reading_order(same), [1, 2]);
    let drift = [
        (1, at(0.0, 0.0, 10.0)),
        (2, at(10.0, 5.0, 10.0)),
        (3, at(20.0, 10.0, 10.0)),
        (4, at(30.0, 15.0, 10.0)),
    ];
    assert_eq!(reading_order(drift), [1, 2, 3, 4]);
    let tall = [
        (1, at(50.0, 0.0, 40.0)),
        (2, at(0.0, 18.0, 4.0)),
        (3, at(20.0, 16.0, 4.0)),
    ];
    assert_eq!(reading_order(tall), [2, 3, 1]);
}
