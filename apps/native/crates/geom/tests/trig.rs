use mappd_geom::num::{cos, sin};

fn parse(word: &str) -> f64 {
    f64::from_bits(u64::from_str_radix(word, 16).expect("hex bits"))
}

#[test]
fn sin_and_cos_match_v8_bit_for_bit() {
    let fixture = include_str!("fixtures/trig.txt");
    let mut misses = Vec::new();
    for line in fixture.lines() {
        let [x, want_sin, want_cos] = line.split(' ').map(parse).collect::<Vec<_>>()[..] else {
            panic!("bad fixture line {line}");
        };
        let (got_sin, got_cos) = (sin(x), cos(x));
        if got_sin.to_bits() != want_sin.to_bits() || got_cos.to_bits() != want_cos.to_bits() {
            misses.push((x, got_sin, want_sin, got_cos, want_cos));
        }
    }
    assert!(fixture.lines().count() > 6000);
    assert!(
        misses.is_empty(),
        "{} misses, first {:?}",
        misses.len(),
        &misses[..misses.len().min(5)]
    );
}

#[test]
fn sin_and_cos_of_non_finite_angles_are_nan() {
    for x in [f64::INFINITY, f64::NEG_INFINITY, f64::NAN] {
        assert!(sin(x).is_nan());
        assert!(cos(x).is_nan());
    }
}
