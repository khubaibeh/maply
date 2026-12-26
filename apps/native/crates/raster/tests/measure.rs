use std::sync::OnceLock;

use mappd_raster::{Fonts, Typesetter};

fn fonts() -> &'static Fonts {
    static FONTS: OnceLock<Fonts> = OnceLock::new();
    FONTS.get_or_init(Fonts::load_system)
}

#[test]
fn an_auto_box_fits_the_widest_line_plus_two() {
    let mut text = Typesetter::new(fonts());
    let one = text.measure_box("Hello", 16.0, None);
    assert_eq!(one.height, 20.0);
    assert!(one.width > 2.0);
    assert_eq!(one.width.fract(), 0.0);
    let two = text.measure_box("Hello\nHello there", 16.0, None);
    assert_eq!(two.height, 40.0);
    assert!(two.width > one.width);
}

#[test]
fn an_empty_box_keeps_one_line() {
    let mut text = Typesetter::new(fonts());
    let size = text.measure_box("", 13.0, None);
    assert_eq!(size.width, 2.0);
    assert_eq!(size.height, 17.0);
}

#[test]
fn a_wrapped_box_keeps_its_width_and_grows_down() {
    let mut text = Typesetter::new(fonts());
    let size = text.measure_box("one two three four five six seven", 16.0, Some(60.0));
    assert_eq!(size.width, 60.0);
    assert!(size.height > 20.0);
    assert_eq!(size.height % 20.0, 0.0);
}
