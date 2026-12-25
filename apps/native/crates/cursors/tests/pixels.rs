use std::fs::File;
use std::io::BufWriter;
use std::path::PathBuf;

use mappd_cursors::{Bitmap, Cursors, Kind, Scale};

const SCALES: [(f32, &str); 3] = [(1.0, "100"), (1.5, "150"), (2.0, "200")];
const TOLERANCE: u8 = 2;

fn reference(kind: Kind, tag: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests")
        .join("refs")
        .join(format!("{kind:?}-{tag}.png"))
}

fn write_png(path: &PathBuf, bitmap: &Bitmap) {
    let file = BufWriter::new(File::create(path).expect("create reference"));
    let mut encoder = png::Encoder::new(file, bitmap.width, bitmap.height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder
        .write_header()
        .and_then(|mut w| w.write_image_data(&bitmap.rgba))
        .expect("write reference");
}

fn read_png(path: &PathBuf) -> (u32, u32, Vec<u8>) {
    let file = File::open(path).unwrap_or_else(|_| panic!("missing reference {}", path.display()));
    let mut reader = png::Decoder::new(std::io::BufReader::new(file))
        .read_info()
        .expect("png header");
    let mut data = vec![0; reader.output_buffer_size().expect("png size")];
    let info = reader.next_frame(&mut data).expect("png frame");
    assert_eq!(
        (info.color_type, info.bit_depth),
        (png::ColorType::Rgba, png::BitDepth::Eight)
    );
    data.truncate(info.buffer_size());
    (info.width, info.height, data)
}

#[test]
fn bitmaps_match_committed_references() {
    let bless = std::env::var_os("MAPPD_CURSORS_BLESS").is_some();
    let mut cursors = Cursors::new();
    for kind in Kind::ALL {
        for (factor, tag) in SCALES {
            let bitmap = cursors.bitmap(kind, Scale::parse(factor).expect("valid scale"));
            let path = reference(kind, tag);
            if bless {
                write_png(&path, &bitmap);
                continue;
            }
            let (width, height, rgba) = read_png(&path);
            assert_eq!(
                (width, height),
                (bitmap.width, bitmap.height),
                "{}",
                path.display()
            );
            let worst = rgba
                .iter()
                .zip(&bitmap.rgba)
                .map(|(a, b)| a.abs_diff(*b))
                .max()
                .unwrap_or_default();
            assert!(worst <= TOLERANCE, "{} differs by {worst}", path.display());
        }
    }
}

#[test]
fn bitmaps_are_not_blank() {
    let mut cursors = Cursors::new();
    for kind in Kind::ALL {
        let bitmap = cursors.bitmap(kind, Scale::parse(1.0).expect("valid scale"));
        let solid = bitmap
            .rgba
            .as_chunks::<4>()
            .0
            .iter()
            .filter(|p| p[3] >= 128)
            .count();
        assert!(solid > 20, "{kind:?} has {solid} solid pixels");
    }
}

#[test]
fn turn_cursors_mirror_each_other() {
    let mut cursors = Cursors::new();
    let scale = Scale::parse(2.0).expect("valid scale");
    let nw = cursors.bitmap(Kind::TurnNw, scale);
    let side = nw.width as usize;
    let at = |b: &Bitmap, x: usize, y: usize| b.rgba[(y * side + x) * 4 + 3];
    for (kind, mx, my) in [
        (Kind::TurnNe, true, false),
        (Kind::TurnSw, false, true),
        (Kind::TurnSe, true, true),
    ] {
        let other = cursors.bitmap(kind, scale);
        let total: u32 = (0..side)
            .flat_map(|y| (0..side).map(move |x| (x, y)))
            .map(|(x, y)| {
                let sx = if mx { side - 1 - x } else { x };
                let sy = if my { side - 1 - y } else { y };
                u32::from(at(&nw, sx, sy).abs_diff(at(&other, x, y)))
            })
            .sum();
        let mean = total as f32 / (side * side) as f32;
        assert!(mean < 1.0, "{kind:?} mirror differs by {mean} on average");
    }
}
