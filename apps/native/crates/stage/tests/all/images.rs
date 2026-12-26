use mappd_model::doc::ImageType;
use mappd_raster::AssetProblem;
use mappd_stage::images::{
    AssetBytes, AssetSource, DecodeError, MISSING_NOTICE, UNREADABLE_NOTICE, Unreadable, decode,
    images_fit, notice, read_asset,
};

fn png(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().expect("png header");
    writer.write_image_data(rgba).expect("png data");
    writer.finish().expect("png end");
    out
}

struct Shelf;

impl AssetSource for Shelf {
    fn load(&self, id: &str) -> Result<Option<AssetBytes>, Unreadable> {
        match id {
            "red" => Ok(Some(AssetBytes {
                kind: ImageType::Png,
                bytes: png(1, 1, &[255, 0, 0, 255]),
            })),
            "junk" => Ok(Some(AssetBytes {
                kind: ImageType::Png,
                bytes: vec![1, 2, 3],
            })),
            "locked" => Err(Unreadable),
            _ => Ok(None),
        }
    }
}

#[test]
fn png_decodes_to_rgba() {
    let asset = AssetBytes {
        kind: ImageType::Png,
        bytes: png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 128]),
    };
    let image = decode(&asset).expect("decodes");
    assert_eq!((image.width(), image.height()), (2, 1));
}

#[test]
fn svg_does_not_decode() {
    let asset = AssetBytes {
        kind: ImageType::Svg,
        bytes: b"<svg/>".to_vec(),
    };
    assert_eq!(
        decode(&asset).err(),
        Some(DecodeError::Unsupported(ImageType::Svg))
    );
}

#[test]
fn broken_bytes_are_broken() {
    let asset = AssetBytes {
        kind: ImageType::Jpeg,
        bytes: vec![0; 16],
    };
    assert!(matches!(decode(&asset), Err(DecodeError::Broken(_))));
}

#[test]
fn reads_map_to_notices() {
    assert!(read_asset(&Shelf, "red").is_ok());
    assert_eq!(
        read_asset(&Shelf, "gone").err(),
        Some(AssetProblem::Missing)
    );
    assert_eq!(
        read_asset(&Shelf, "junk").err(),
        Some(AssetProblem::Unreadable)
    );
    assert_eq!(
        read_asset(&Shelf, "locked").err(),
        Some(AssetProblem::Unreadable)
    );
    assert_eq!(notice(AssetProblem::Missing), MISSING_NOTICE);
    assert_eq!(notice(AssetProblem::Unreadable), UNREADABLE_NOTICE);
}

#[test]
fn image_room_counts_unique_assets() {
    assert!(images_fit(["a", "b", "a"], 2));
    assert!(!images_fit(["a", "b", "c"], 2));
}
