use mappd_app::inspector::color::{
    ColorMode, Hsva, Rgba, format_color, hex_to_rgba, hsv_to_hex, hsv_to_rgb, js_number_of,
    js_round, parse_color, parse_color_text, rgb_to_hsv, rgba_to_hex, shown,
};
use mappd_model::doc::Paint;

fn rgba(r: f64, g: f64, b: f64, a: f64) -> Rgba {
    Rgba { r, g, b, a }
}

fn hsva(h: f64, s: f64, v: f64, a: f64) -> Hsva {
    Hsva { h, s, v, a }
}

#[test]
fn hex_reads_six_or_eight_digits() {
    assert_eq!(hex_to_rgba("#88aaff"), Some(rgba(136.0, 170.0, 255.0, 1.0)));
    assert_eq!(hex_to_rgba("#FFFFFF"), Some(rgba(255.0, 255.0, 255.0, 1.0)));
    assert_eq!(
        hex_to_rgba(" #00000080 "),
        Some(rgba(0.0, 0.0, 0.0, 0.5019607843137255))
    );
    assert_eq!(hex_to_rgba("#b3261e"), Some(rgba(179.0, 38.0, 30.0, 1.0)));
    assert_eq!(
        hex_to_rgba("#0f766e00"),
        Some(rgba(15.0, 118.0, 110.0, 0.0))
    );
    for bad in ["#12345", "#1234567", "88aaff", "#gggggg"] {
        assert_eq!(hex_to_rgba(bad), None, "{bad}");
    }
}

#[test]
fn hex_writes_alpha_only_below_opaque() {
    let cases = [
        (rgba(136.0, 170.0, 255.0, 1.0), "#88aaff"),
        (rgba(0.5, 254.5, 300.0, 0.5), "#01ffff80"),
        (rgba(-3.0, 127.49, 128.5, 0.999), "#007f81"),
        (rgba(10.0, 20.0, 30.0, 0.002), "#0a141e01"),
        (rgba(255.0, 255.0, 255.0, 0.0), "#ffffff00"),
    ];
    for (color, hex) in cases {
        assert_eq!(rgba_to_hex(color), hex);
    }
}

#[test]
fn hsv_matches_the_web_floats() {
    let cases = [
        (
            rgba(136.0, 170.0, 255.0, 1.0),
            hsva(222.85714285714286, 0.4666666666666667, 1.0, 1.0),
        ),
        (rgba(0.0, 0.0, 0.0, 1.0), hsva(0.0, 0.0, 0.0, 1.0)),
        (
            rgba(255.0, 0.0, 128.0, 1.0),
            hsva(329.88235294117646, 1.0, 1.0, 1.0),
        ),
        (
            rgba(29.0, 78.0, 216.0, 0.4),
            hsva(
                224.27807486631016,
                0.8657407407407407,
                0.8470588235294118,
                0.4,
            ),
        ),
    ];
    for (color, hsv) in cases {
        assert_eq!(rgb_to_hsv(color), hsv);
    }
    let back = [
        (
            hsva(220.0, 0.5, 0.8, 1.0),
            rgba(102.0, 136.00000000000003, 204.0, 1.0),
            "#6688cc",
        ),
        (
            hsva(-30.0, 1.0, 1.0, 1.0),
            rgba(255.0, 0.0, 127.5, 1.0),
            "#ff0080",
        ),
        (
            hsva(359.99, 0.25, 0.6, 0.5),
            rgba(153.0, 114.74999999999999, 114.756375, 0.5),
            "#99737380",
        ),
        (
            hsva(720.0, 0.0, 0.5, 1.0),
            rgba(127.5, 127.5, 127.5, 1.0),
            "#808080",
        ),
        (
            hsva(300.0, 1.0, 0.5, 1.0),
            rgba(127.5, 0.0, 127.5, 1.0),
            "#800080",
        ),
    ];
    for (hsv, color, hex) in back {
        assert_eq!(hsv_to_rgb(hsv), color);
        assert_eq!(hsv_to_hex(hsv), hex);
    }
}

#[test]
fn format_follows_each_mode() {
    let cases = [
        (
            rgba(136.0, 170.0, 255.0, 1.0),
            ["88aaff", "136, 170, 255", "223, 100%, 77%"],
        ),
        (
            rgba(0.5, 254.5, 300.0, 0.5),
            ["01ffff", "1, 255, 300", "189, 143%, 59%"],
        ),
        (
            rgba(-3.0, 127.49, 128.5, 0.999),
            ["007f81", "-3, 127, 129", "180, 105%, 25%"],
        ),
        (
            rgba(10.0, 20.0, 30.0, 0.002),
            ["0a141e", "10, 20, 30", "210, 50%, 8%"],
        ),
        (
            rgba(255.0, 255.0, 255.0, 0.0),
            ["ffffff", "255, 255, 255", "0, 0%, 100%"],
        ),
        (
            rgba(29.0, 78.0, 216.0, 0.4),
            ["1d4ed8", "29, 78, 216", "224, 76%, 48%"],
        ),
        (rgba(0.0, 0.0, 0.0, 1.0), ["000000", "0, 0, 0", "0, 0%, 0%"]),
    ];
    for (color, texts) in cases {
        for (mode, text) in ColorMode::ALL.into_iter().zip(texts) {
            assert_eq!(format_color(mode, color), text, "{mode:?}");
        }
    }
}

#[test]
fn text_parses_like_the_web() {
    let hex = ColorMode::Hex;
    let rgb = ColorMode::Rgb;
    let hsl = ColorMode::Hsl;
    let cases = [
        (hex, "abc", Some(rgba(170.0, 187.0, 204.0, 0.5))),
        (hex, "#ABC", Some(rgba(170.0, 187.0, 204.0, 0.5))),
        (hex, " 88aaff ", Some(rgba(136.0, 170.0, 255.0, 0.5))),
        (hex, "88aaff80", None),
        (hex, "xyz", None),
        (hex, "#12", None),
        (rgb, "10, 20, 30", Some(rgba(10.0, 20.0, 30.0, 0.5))),
        (rgb, "10 20 30", Some(rgba(10.0, 20.0, 30.0, 0.5))),
        (rgb, "10,20", None),
        (rgb, "0x10, 1e2, .5", Some(rgba(16.0, 100.0, 0.5, 0.5))),
        (rgb, "256, 0, 0", None),
        (rgb, "-1, 0, 0", None),
        (rgb, "1, 2, %", Some(rgba(1.0, 2.0, 0.0, 0.5))),
        (rgb, "a, b, c", None),
        (rgb, "1,,2,,3", Some(rgba(1.0, 2.0, 3.0, 0.5))),
        (
            hsl,
            "220, 50%, 40%",
            Some(rgba(51.0, 85.00000000000003, 153.00000000000003, 0.5)),
        ),
        (hsl, "-30 100 50", Some(rgba(255.0, 0.0, 127.5, 0.5))),
        (hsl, "0, 101%, 50%", None),
        (hsl, "400, 0, 100", Some(rgba(255.0, 255.0, 255.0, 0.5))),
        (hsl, "10, 20, 30, 40", None),
    ];
    for (mode, text, expected) in cases {
        assert_eq!(
            parse_color_text(mode, text, 0.5),
            expected,
            "{mode:?} {text}"
        );
    }
}

#[test]
fn numbers_follow_js_number() {
    assert_eq!(js_number_of(""), Some(0.0));
    assert_eq!(js_number_of("0x1F"), Some(31.0));
    assert_eq!(js_number_of("0b101"), Some(5.0));
    assert_eq!(js_number_of("0o17"), Some(15.0));
    assert_eq!(js_number_of("+5"), Some(5.0));
    assert_eq!(js_number_of("1.e2"), Some(100.0));
    for bad in ["0x", "-0x10", "1e", ".", "inf", "Infinity", "1e999", "1_0"] {
        assert_eq!(js_number_of(bad), None, "{bad}");
    }
}

#[test]
fn rounding_matches_math_round() {
    assert_eq!(js_round(2.5), 3.0);
    assert_eq!(js_round(-2.5), -2.0);
    assert_eq!(js_round(-0.4), 0.0);
    assert!(js_round(-0.4).is_sign_positive());
    assert_eq!(shown(12.345), "12.35");
    assert_eq!(shown(1.005), "1");
    assert_eq!(shown(-0.001), "0");
    assert_eq!(shown(40.0), "40");
}

#[test]
fn paint_reads_short_long_and_none() {
    let paint = |hex: &str| hex.parse::<Paint>().ok();
    assert_eq!(parse_color("none"), Some(Paint::None));
    assert_eq!(parse_color(" Transparent "), Some(Paint::None));
    assert_eq!(parse_color("#ABC"), paint("#aabbcc"));
    assert_eq!(parse_color("88aaff"), paint("#88aaff"));
    assert_eq!(parse_color("#88aaffff"), paint("#88aaff"));
    assert_eq!(parse_color("#88aaff80"), paint("#88aaff80"));
    for bad in ["", "#12", "red", "#88aaff8"] {
        assert_eq!(parse_color(bad), None, "{bad}");
    }
}
