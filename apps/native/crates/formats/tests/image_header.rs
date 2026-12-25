use mappd_formats::image_header::{IMAGE_PIXEL_LIMIT, ImageHeader, ImageType, read_image_header};

fn sized(kind: ImageType, width: f64, height: f64) -> Option<ImageHeader> {
    Some(ImageHeader {
        kind,
        width,
        height,
    })
}

fn padded(head: &[u8], size: usize) -> Vec<u8> {
    let mut bytes = head.to_vec();
    bytes.resize(size, 0);
    bytes
}

#[test]
fn reads_svg_sizes_like_the_web_app() {
    let cases: [(&str, Option<(f64, f64)>); 23] = [
        ("<svg width=\"10\" height=\"20\"></svg>", Some((10.0, 20.0))),
        (
            "\u{feff}<?xml version=\"1.0\"?>\n<!-- a --><!DOCTYPE svg PUBLIC \"x\" \"y\">\n<svg xmlns=\"http://www.w3.org/2000/svg\" width='1.5e1px' height=\" 7 \">",
            Some((15.0, 7.0)),
        ),
        ("<svg viewBox=\"0 0 30 40\">", Some((30.0, 40.0))),
        (
            "<svg viewBox=\"0,0,30,40\" width=\"5\">",
            Some((30.0, 40.0)),
        ),
        ("<svg viewBox=\",1,2,3\">", Some((2.0, 3.0))),
        ("<svg viewBox=\"0 0 0x10 8\">", Some((16.0, 8.0))),
        ("<svg viewBox=\"0 0 30\">", Some((300.0, 150.0))),
        ("<svg width=\"5.\" height=\"5\">", Some((300.0, 150.0))),
        ("<svg width=\"50%\" height=\"5\">", Some((300.0, 150.0))),
        ("<svg>", Some((300.0, 150.0))),
        ("<svg\twidth=\"3\"\nheight=\"4\"/>", Some((3.0, 4.0))),
        ("<svgx><svg width=\"3\" height=\"4\">", None),
        ("text <svg width=\"3\" height=\"4\">", None),
        (
            "<!-- a --> junk <!-- b --><svg width=\"3\" height=\"4\">",
            Some((3.0, 4.0)),
        ),
        ("<svg width=\"0\" height=\"4\">", None),
        ("<svg width=\"3\" height=\"4\"", None),
        ("<?xml?><svg width=\"3\" height=\"4\">", Some((3.0, 4.0))),
        ("<svg viewBox=\" 1 2 3 4 \" width=\"x\">", Some((3.0, 4.0))),
        ("<svg viewBox=\"0 0 Infinity 4\">", Some((300.0, 150.0))),
        ("<svg viewBox=\"0 0 -5 4\">", None),
        (
            "<svg data-width=\"9\" width=\"3\" height=\"4\">",
            Some((3.0, 4.0)),
        ),
        ("<html><svg width=\"3\" height=\"4\">", None),
        ("", None),
    ];
    for (text, expected) in cases {
        let found = read_image_header(text.as_bytes());
        assert_eq!(
            found,
            expected.and_then(|(width, height)| sized(ImageType::Svg, width, height)),
            "{text:?}"
        );
    }
}

#[test]
fn reads_png_and_gif_sizes() {
    let png = [
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
    ];
    let mut full = png.to_vec();
    full.extend_from_slice(&[0, 0, 1, 0, 0x80, 0, 0, 3]);
    assert_eq!(
        read_image_header(&padded(&full, 33)),
        sized(ImageType::Png, 256.0, 2_147_483_651.0)
    );
    assert_eq!(read_image_header(&png), None);
    let mut zero = png.to_vec();
    zero.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0, 3]);
    assert_eq!(read_image_header(&padded(&zero, 33)), None);
    assert_eq!(
        read_image_header(&[0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x2c, 0x01, 0xc8, 0x00]),
        sized(ImageType::Gif, 300.0, 200.0)
    );
    assert_eq!(read_image_header(b"GIF87a"), None);
}

#[test]
fn walks_jpeg_markers() {
    let jpeg = [
        0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xff, 0xc2, 0, 17, 8, 0x01, 0x2c, 0x02, 0x58, 3,
    ];
    assert_eq!(
        read_image_header(&jpeg),
        sized(ImageType::Jpeg, 600.0, 300.0)
    );
    assert_eq!(
        read_image_header(&[0xff, 0xd8, 0xff, 0xd9, 0, 0, 0, 0]),
        None
    );
    assert_eq!(
        read_image_header(&[0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 10]),
        None
    );
}

#[test]
fn reads_webp_variants() {
    let riff = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50];
    let with = |tail: &[u8]| padded(&[&riff[..], tail].concat(), 30);
    let lossy = with(&[
        0x56, 0x50, 0x38, 0x20, 0, 0, 0, 0, 0, 0, 0, 0x9d, 0x01, 0x2a, 0x40, 0xc1, 0x20, 0x00,
    ]);
    assert_eq!(
        read_image_header(&lossy),
        sized(ImageType::Webp, 320.0, 32.0)
    );
    let lossless = with(&[
        0x56, 0x50, 0x38, 0x4c, 0, 0, 0, 0, 0x2f, 0x63, 0xc0, 0x31, 0xf0,
    ]);
    assert_eq!(
        read_image_header(&lossless),
        sized(ImageType::Webp, 100.0, 200.0)
    );
    let extended = with(&[
        0x56, 0x50, 0x38, 0x58, 0, 0, 0, 0, 0, 0, 0, 0, 0x1f, 0x03, 0x00, 0xff, 0x00, 0x01,
    ]);
    assert_eq!(
        read_image_header(&extended),
        sized(ImageType::Webp, 800.0, 65_792.0)
    );
    assert_eq!(read_image_header(&padded(&riff, 20)), None);
    assert_eq!(read_image_header(&[1, 2, 3, 4]), None);
}

#[test]
fn names_the_image_types() {
    let mimes: Vec<&str> = ImageType::ALL.iter().map(|kind| kind.mime()).collect();
    assert_eq!(
        mimes,
        [
            "image/png",
            "image/jpeg",
            "image/gif",
            "image/webp",
            "image/svg+xml"
        ]
    );
    assert_eq!(ImageType::parse("image/webp"), Some(ImageType::Webp));
    assert_eq!(ImageType::parse("image/bmp"), None);
    assert_eq!(IMAGE_PIXEL_LIMIT, 268_435_456);
}
