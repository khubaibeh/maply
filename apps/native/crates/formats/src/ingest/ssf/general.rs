use crate::ingest::js_number::{
    is_int32, log10, to_exponential, to_fixed, to_precision, to_string,
};

fn strip_decimal(text: String) -> String {
    let Some(dot) = text.find('.') else {
        return text;
    };
    let tail = &text[dot + 1..];
    if !tail.bytes().all(|b| b.is_ascii_digit()) {
        return text;
    }
    if tail.bytes().all(|b| b == b'0') {
        return text[..dot].to_string();
    }
    text.trim_end_matches('0').to_string()
}

fn normalize_exponent(text: String) -> String {
    let Some(mark) = text.find('E') else {
        return text;
    };
    let (mantissa, exponent) = text.split_at(mark);
    let mantissa = match mantissa.find('.') {
        Some(dot) if mantissa[dot + 1..].bytes().all(|b| b == b'0') => &mantissa[..dot],
        Some(_) => mantissa.trim_end_matches('0'),
        None => mantissa,
    };
    let bytes = exponent.as_bytes();
    let short = bytes.len() == 3 && matches!(bytes[1], b'+' | b'-') && bytes[2].is_ascii_digit();
    if short {
        format!("{mantissa}{}0{}", &exponent[..2], &exponent[2..])
    } else {
        format!("{mantissa}{exponent}")
    }
}

fn small_exponent(value: f64) -> String {
    let width = if value < 0.0 { 12 } else { 11 };
    let fixed = strip_decimal(to_fixed(value, 12));
    if fixed.len() <= width {
        return fixed;
    }
    let precise = to_precision(value, 10);
    if precise.len() <= width {
        return precise;
    }
    to_exponential(value, 5)
}

fn large_exponent(value: f64) -> String {
    let width = if value < 0.0 { 12 } else { 11 };
    let fixed = strip_decimal(to_fixed(value, 11));
    if fixed.len() > width || fixed == "0" || fixed == "-0" {
        to_precision(value, 6)
    } else {
        fixed
    }
}

fn general_fraction(value: f64) -> String {
    if value.is_nan() {
        return "#NUM!".into();
    }
    if value.is_infinite() {
        return "#DIV/0!".into();
    }
    let magnitude = log10(value.abs()).floor();
    let text = if (-4.0..=-1.0).contains(&magnitude) {
        to_precision(value, (10.0 + magnitude) as usize)
    } else if magnitude.abs() <= 9.0 {
        small_exponent(value)
    } else if magnitude == 10.0 {
        to_fixed(value, 10).chars().take(12).collect()
    } else {
        large_exponent(value)
    };
    strip_decimal(normalize_exponent(text.to_uppercase()))
}

pub(crate) fn general_number(value: f64) -> String {
    if is_int32(value) {
        to_string(value)
    } else {
        general_fraction(value)
    }
}

#[cfg(test)]
mod tests {
    use super::general_number;

    #[test]
    fn formats_numbers_like_the_sheetjs_general_format() {
        let pairs: serde_json::Value =
            serde_json::from_str(include_str!("../../../tests/data/numbers.json")).unwrap();
        for pair in pairs.as_array().unwrap() {
            let value: f64 = pair[0].as_str().unwrap().parse().unwrap();
            assert_eq!(
                general_number(value),
                pair[1].as_str().unwrap(),
                "{value:e}"
            );
        }
        assert_eq!(general_number(-0.0), "0");
        assert_eq!(general_number(f64::NAN), "#NUM!");
        assert_eq!(general_number(f64::INFINITY), "#DIV/0!");
    }
}
