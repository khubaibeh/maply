use mappd_model::doc::Paint;
use mappd_model::wire::demo::Demo;

const DEMO: &[u8] = include_bytes!("../../theme/assets/starry-night.bin");

#[test]
fn starry_night_demo_layout_reads() {
    let demo = Demo::parse(DEMO).expect("demo parses");
    assert!(demo.width > 0 && demo.height > 0);
    assert_eq!(
        demo.rects,
        demo.cols * usize::from(demo.height).div_ceil(usize::from(demo.cell))
    );
    let marks: Vec<_> = demo.marks().collect();
    assert_eq!(marks.len(), demo.marks);
    assert!(marks.iter().all(|m| m.layer > 0 && m.radius >= 0.0));
    assert!(matches!(demo.base_fill(0), Paint::Color(_)));
}
