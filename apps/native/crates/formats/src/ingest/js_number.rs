fn scientific(value: f64, precision: usize) -> (Vec<u8>, i32) {
    let text = format!("{:.*e}", precision, value);
    let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
    let digits = mantissa
        .bytes()
        .filter(u8::is_ascii_digit)
        .map(|b| b - b'0')
        .collect();
    (digits, exponent.parse().unwrap_or(0))
}

fn exact_enough(value: f64, places: usize) -> (Vec<u8>, i32) {
    let (digits, exponent) = scientific(value, places + 40);
    let tie = digits[places] == 5 && digits[places + 1..].iter().all(|d| *d == 0);
    if tie {
        scientific(value, 1100)
    } else {
        (digits, exponent)
    }
}

fn round_significant(value: f64, places: usize) -> (Vec<u8>, i32) {
    let (mut digits, mut exponent) = exact_enough(value, places);
    let up = digits[places] >= 5;
    digits.truncate(places);
    if up {
        let mut at = places;
        loop {
            if at == 0 {
                digits.insert(0, 1);
                digits.truncate(places);
                exponent += 1;
                break;
            }
            at -= 1;
            if digits[at] == 9 {
                digits[at] = 0;
            } else {
                digits[at] += 1;
                break;
            }
        }
    }
    (digits, exponent)
}

fn digit_text(digits: &[u8]) -> String {
    digits.iter().map(|d| char::from(b'0' + d)).collect()
}

fn sign(value: f64) -> &'static str {
    if value < 0.0 { "-" } else { "" }
}

fn exponent_text(exponent: i32) -> String {
    if exponent < 0 {
        format!("e-{}", -exponent)
    } else {
        format!("e+{exponent}")
    }
}

fn special(value: f64) -> Option<String> {
    if value.is_nan() {
        Some("NaN".into())
    } else if value.is_infinite() {
        Some(if value < 0.0 { "-Infinity" } else { "Infinity" }.into())
    } else {
        None
    }
}

pub(crate) fn to_string(value: f64) -> String {
    if let Some(text) = special(value) {
        return text;
    }
    if value == 0.0 {
        return "0".into();
    }
    let text = format!("{:e}", value.abs());
    let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
    let digits: String = mantissa.chars().filter(char::is_ascii_digit).collect();
    let k = digits.len() as i32;
    let n = exponent.parse::<i32>().unwrap_or(0) + 1;
    let body = if k <= n && n <= 21 {
        format!("{digits}{}", "0".repeat((n - k) as usize))
    } else if 0 < n && n <= 21 {
        format!("{}.{}", &digits[..n as usize], &digits[n as usize..])
    } else if -6 < n && n <= 0 {
        format!("0.{}{digits}", "0".repeat((-n) as usize))
    } else {
        let fraction = if k > 1 {
            format!(".{}", &digits[1..])
        } else {
            String::new()
        };
        format!("{}{fraction}{}", &digits[..1], exponent_text(n - 1))
    };
    format!("{}{body}", sign(value))
}

pub(crate) fn to_fixed(value: f64, places: usize) -> String {
    let size = value.abs();
    if !value.is_finite() || size >= 1e21 {
        return to_string(value);
    }
    let (_, exponent) = scientific(size, 40);
    let keep = i64::from(exponent) + 1 + places as i64;
    let whole = if keep < 0 {
        "0".to_string()
    } else if keep == 0 {
        let (digits, _) = exact_enough(size, 0);
        if digits[0] >= 5 {
            "1".to_string()
        } else {
            "0".to_string()
        }
    } else {
        let (digits, rounded) = round_significant(size, keep as usize);
        let total = (i64::from(rounded) + 1 + places as i64) as usize;
        let mut text = digit_text(&digits);
        text.extend(std::iter::repeat_n('0', total.saturating_sub(digits.len())));
        text
    };
    let padded = if whole.len() <= places {
        format!("{}{whole}", "0".repeat(places + 1 - whole.len()))
    } else {
        whole
    };
    let split = padded.len() - places;
    let fraction = if places > 0 {
        format!(".{}", &padded[split..])
    } else {
        String::new()
    };
    format!("{}{}{fraction}", sign(value), &padded[..split])
}

pub(crate) fn to_precision(value: f64, places: usize) -> String {
    if let Some(text) = special(value) {
        return text;
    }
    let (digits, exponent) = if value == 0.0 {
        (vec![0; places], 0)
    } else {
        round_significant(value.abs(), places)
    };
    let text = digit_text(&digits);
    let body = if exponent < -6 || exponent >= places as i32 {
        let fraction = if places > 1 {
            format!(".{}", &text[1..])
        } else {
            String::new()
        };
        format!("{}{fraction}{}", &text[..1], exponent_text(exponent))
    } else if exponent >= 0 {
        let split = exponent as usize + 1;
        if places > split {
            format!("{}.{}", &text[..split], &text[split..])
        } else {
            text
        }
    } else {
        format!("0.{}{text}", "0".repeat((-exponent - 1) as usize))
    };
    format!("{}{body}", sign(value))
}

pub(crate) fn to_exponential(value: f64, places: usize) -> String {
    if let Some(text) = special(value) {
        return text;
    }
    let (digits, exponent) = if value == 0.0 {
        (vec![0; places + 1], 0)
    } else {
        round_significant(value.abs(), places + 1)
    };
    let text = digit_text(&digits);
    let fraction = if places > 0 {
        format!(".{}", &text[1..])
    } else {
        String::new()
    };
    format!(
        "{}{}{fraction}{}",
        sign(value),
        &text[..1],
        exponent_text(exponent)
    )
}

pub(crate) fn round(value: f64) -> f64 {
    let floor = value.floor();
    let whole = if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    };
    if whole == 0.0 {
        0.0_f64.copysign(value)
    } else {
        whole
    }
}

pub(crate) fn log10(value: f64) -> f64 {
    log(value) * std::f64::consts::LOG10_E
}

fn log(value: f64) -> f64 {
    const LN2_HI: f64 = f64::from_bits(0x3fe6_2e42_fee0_0000);
    const LN2_LO: f64 = f64::from_bits(0x3dea_39ef_3579_3c76);
    const TWO54: f64 = f64::from_bits(0x4350_0000_0000_0000);
    const LG1: f64 = f64::from_bits(0x3fe5_5555_5555_5593);
    const LG2: f64 = f64::from_bits(0x3fd9_9999_9997_fa04);
    const LG3: f64 = f64::from_bits(0x3fd2_4924_9422_9359);
    const LG4: f64 = f64::from_bits(0x3fcc_71c5_1d8e_78af);
    const LG5: f64 = f64::from_bits(0x3fc7_4664_96cb_03de);
    const LG6: f64 = f64::from_bits(0x3fc3_9a09_d078_c69f);
    const LG7: f64 = f64::from_bits(0x3fc2_f112_df3e_5244);

    let mut x = value;
    let bits = x.to_bits();
    let mut hx = (bits >> 32) as u32 as i32;
    let lx = bits as u32;
    let mut k: i32 = 0;
    if hx < 0x0010_0000 {
        if ((hx & 0x7fff_ffff) as u32 | lx) == 0 {
            return f64::NEG_INFINITY;
        }
        if hx < 0 {
            return f64::NAN;
        }
        k -= 54;
        x *= TWO54;
        hx = (x.to_bits() >> 32) as u32 as i32;
    }
    if hx >= 0x7ff0_0000 {
        return x + x;
    }
    k += (hx >> 20) - 1023;
    hx &= 0x000f_ffff;
    let i = (hx + 0x95f64) & 0x0010_0000;
    let high = (hx | (i ^ 0x3ff0_0000)) as u32;
    x = f64::from_bits((u64::from(high) << 32) | (x.to_bits() & 0xffff_ffff));
    k += i >> 20;
    let f = x - 1.0;
    let dk = f64::from(k);
    if (0x000f_ffff & (2 + hx)) < 3 {
        if f == 0.0 {
            return if k == 0 {
                0.0
            } else {
                dk * LN2_HI + dk * LN2_LO
            };
        }
        let r = f * f * (0.5 - f64::from_bits(0x3fd5_5555_5555_5555) * f);
        return if k == 0 {
            f - r
        } else {
            dk * LN2_HI - ((r - dk * LN2_LO) - f)
        };
    }
    let s = f / (2.0 + f);
    let z = s * s;
    let w = z * z;
    let t1 = w * (LG2 + w * (LG4 + w * LG6));
    let t2 = z * (LG1 + w * (LG3 + w * (LG5 + w * LG7)));
    let r = t2 + t1;
    if ((hx - 0x6147a) | (0x6b851 - hx)) > 0 {
        let hfsq = 0.5 * f * f;
        if k == 0 {
            f - (hfsq - s * (hfsq + r))
        } else {
            dk * LN2_HI - ((hfsq - (s * (hfsq + r) + dk * LN2_LO)) - f)
        }
    } else if k == 0 {
        f - s * (f - r)
    } else {
        dk * LN2_HI - ((s * (f - r) - dk * LN2_LO) - f)
    }
}

pub(crate) fn pow10(exponent: i32) -> f64 {
    libm::pow(10.0, f64::from(exponent))
}

pub(crate) fn is_int32(value: f64) -> bool {
    value.fract() == 0.0 && (-2_147_483_648.0..2_147_483_648.0).contains(&value)
}

pub(crate) fn to_int32(value: f64) -> i32 {
    if !value.is_finite() {
        return 0;
    }
    let wrapped = value.trunc().rem_euclid(4_294_967_296.0);
    if wrapped >= 2_147_483_648.0 {
        (wrapped - 4_294_967_296.0) as i32
    } else {
        wrapped as i32
    }
}

pub(crate) fn is_js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
                | '\u{2028}'
                | '\u{2029}'
                | '\u{202f}'
                | '\u{205f}'
                | '\u{3000}'
                | '\u{feff}'
    )
}

fn split_sign(text: &str) -> (f64, &str) {
    match text.as_bytes().first() {
        Some(b'-') => (-1.0, &text[1..]),
        Some(b'+') => (1.0, &text[1..]),
        _ => (1.0, text),
    }
}

fn digits_end(bytes: &[u8], from: usize) -> usize {
    from + bytes[from..]
        .iter()
        .take_while(|b| b.is_ascii_digit())
        .count()
}

pub(crate) fn parse_int(text: &str) -> f64 {
    let (sign, rest) = split_sign(text.trim_start_matches(is_js_space));
    let end = digits_end(rest.as_bytes(), 0);
    if end == 0 {
        return f64::NAN;
    }
    sign * rest[..end].parse::<f64>().unwrap_or(f64::NAN)
}

pub(crate) fn parse_float(text: &str) -> f64 {
    let (sign, rest) = split_sign(text.trim_start_matches(is_js_space));
    if rest.starts_with("Infinity") {
        return sign * f64::INFINITY;
    }
    let bytes = rest.as_bytes();
    let whole = digits_end(bytes, 0);
    let mut end = whole;
    if bytes.get(end) == Some(&b'.') {
        let fraction = digits_end(bytes, end + 1);
        if whole > 0 || fraction > end + 1 {
            end = fraction;
        }
    }
    if end == 0 {
        return f64::NAN;
    }
    if matches!(bytes.get(end), Some(b'e' | b'E')) {
        let mut at = end + 1;
        if matches!(bytes.get(at), Some(b'+' | b'-')) {
            at += 1;
        }
        let power = digits_end(bytes, at);
        if power > at {
            end = power;
        }
    }
    sign * rest[..end].parse::<f64>().unwrap_or(f64::NAN)
}

pub(crate) fn parse_number(text: &str) -> f64 {
    let trimmed = text.trim_matches(is_js_space);
    if trimmed.is_empty() {
        return 0.0;
    }
    let radix = |prefix: [&str; 2], base: u32| {
        prefix
            .iter()
            .find_map(|p| trimmed.strip_prefix(p))
            .map(|digits| u64::from_str_radix(digits, base).map_or(f64::NAN, |n| n as f64))
    };
    if let Some(value) = radix(["0x", "0X"], 16)
        .or_else(|| radix(["0o", "0O"], 8))
        .or_else(|| radix(["0b", "0B"], 2))
    {
        return value;
    }
    let unsigned = trimmed.trim_start_matches(['+', '-']);
    if unsigned == "Infinity" {
        return if trimmed.starts_with('-') {
            f64::NEG_INFINITY
        } else {
            f64::INFINITY
        };
    }
    let numeric = trimmed
        .bytes()
        .all(|b| b.is_ascii_digit() || matches!(b, b'.' | b'e' | b'E' | b'+' | b'-'));
    if numeric {
        trimmed.parse().unwrap_or(f64::NAN)
    } else {
        f64::NAN
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn parse(text: &str) -> f64 {
        match text {
            "NaN" => f64::NAN,
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            "-0" => -0.0,
            _ => text.parse().expect("number"),
        }
    }

    fn texts(value: &Value) -> Vec<String> {
        value
            .as_array()
            .expect("list")
            .iter()
            .map(|v| v.as_str().expect("text").to_string())
            .collect()
    }

    #[test]
    fn matches_v8_number_text() {
        let fixture: Value =
            serde_json::from_str(include_str!("../../tests/data/js_numbers.json")).expect("json");
        for view in fixture["views"].as_array().expect("views") {
            let shown = view[0].as_str().expect("text");
            let value = parse(shown);
            let label = shown.to_string();
            if shown != "-0" {
                assert_eq!(to_string(value), shown, "{label}");
            }
            let fixed: Vec<String> = [0, 1, 2, 3, 5, 10, 12, 20]
                .into_iter()
                .map(|d| to_fixed(value, d))
                .collect();
            assert_eq!(fixed, texts(&view[1]), "{label} toFixed");
            let precision: Vec<String> = [1, 2, 5, 6, 10, 16, 21]
                .into_iter()
                .map(|d| to_precision(value, d))
                .collect();
            assert_eq!(precision, texts(&view[2]), "{label} toPrecision");
            let exponential: Vec<String> = [0, 1, 2, 5, 10]
                .into_iter()
                .map(|d| to_exponential(value, d))
                .collect();
            assert_eq!(exponential, texts(&view[3]), "{label} toExponential");
            let rounded = round(value);
            let rounded_text = if rounded == 0.0 && rounded.is_sign_negative() {
                "-0".to_string()
            } else {
                to_string(rounded)
            };
            assert_eq!(
                rounded_text,
                view[4].as_str().expect("text"),
                "{label} round"
            );
            if let Some(magnitude) = view[5].as_f64() {
                assert_eq!(log10(value).floor(), magnitude, "{label} log");
            }
        }
        for pair in fixture["logs"].as_array().expect("logs") {
            let value = parse(pair[0].as_str().expect("text"));
            assert_eq!(to_string(value), pair[0].as_str().expect("text"));
            assert_eq!(
                to_string(log10(value)),
                pair[1].as_str().expect("text"),
                "log of {value}"
            );
        }
    }

    #[test]
    fn reads_numbers_like_js() {
        assert_eq!(parse_number(" 12 "), 12.0);
        assert_eq!(parse_number(""), 0.0);
        assert_eq!(parse_number("0x1A"), 26.0);
        assert_eq!(parse_number("-Infinity"), f64::NEG_INFINITY);
        assert!(parse_number("abc").is_nan());
        assert!(parse_number("inf").is_nan());
        assert!(parse_number("TRUE").is_nan());
        assert_eq!(parse_number("-5"), -5.0);
    }

    #[test]
    fn reads_number_prefixes_like_js() {
        assert_eq!(parse_int(" 12px"), 12.0);
        assert_eq!(parse_int("-7.9"), -7.0);
        assert_eq!(parse_int("0x10"), 0.0);
        assert!(parse_int("x1").is_nan());
        assert_eq!(parse_float("1.5e3x"), 1500.0);
        assert_eq!(parse_float(".5"), 0.5);
        assert_eq!(parse_float("1.e"), 1.0);
        assert_eq!(parse_float("-Infinityx"), f64::NEG_INFINITY);
        assert!(parse_float(".").is_nan());
        assert!(parse_float("e5").is_nan());
    }
}
