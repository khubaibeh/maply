use calamine::{CellErrorType, Data, ExcelDateTime, ExcelDateTimeType};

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
        scientific(value, 800)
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

fn js_exponent(exponent: i32) -> String {
    if exponent < 0 {
        format!("e-{}", -exponent)
    } else {
        format!("e+{exponent}")
    }
}

fn js_to_string_large(value: f64) -> String {
    let text = format!("{value:e}");
    let (mantissa, exponent) = text.split_once('e').unwrap_or((&text, "0"));
    format!("{mantissa}{}", js_exponent(exponent.parse().unwrap_or(0)))
}

fn to_fixed(value: f64, places: usize) -> String {
    let size = value.abs();
    if size >= 1e21 {
        return js_to_string_large(value);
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

fn to_precision(value: f64, places: usize) -> String {
    let (digits, exponent) = round_significant(value.abs(), places);
    let text = digit_text(&digits);
    let body = if exponent < -6 || exponent >= places as i32 {
        let fraction = if places > 1 {
            format!(".{}", &text[1..])
        } else {
            String::new()
        };
        format!("{}{fraction}{}", &text[..1], js_exponent(exponent))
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

fn to_exponential(value: f64, places: usize) -> String {
    let (digits, exponent) = round_significant(value.abs(), places + 1);
    let text = digit_text(&digits);
    format!(
        "{}{}.{}{}",
        sign(value),
        &text[..1],
        &text[1..],
        js_exponent(exponent)
    )
}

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
    let magnitude = (value.abs().ln() * std::f64::consts::LOG10_E).floor();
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

fn general_number(value: f64) -> String {
    let small_integer =
        value.fract() == 0.0 && (-2_147_483_648.0..2_147_483_648.0).contains(&value);
    if small_integer {
        format!("{}", value as i64)
    } else {
        general_fraction(value)
    }
}

fn trim_significant(value: f64) -> f64 {
    let text = to_precision(value, 16);
    let (mantissa, exponent) = match text.find('e') {
        Some(mark) => text.split_at(mark),
        None => (text.as_str(), ""),
    };
    let trimmed = if mantissa.contains('.') {
        let keep = if mantissa.starts_with("0.") { 17 } else { 16 };
        mantissa.chars().take(keep).collect::<String>()
    } else {
        let head: String = mantissa.chars().take(15).collect();
        format!("{head}{}", "0".repeat(mantissa.len().saturating_sub(15)))
    };
    format!("{trimmed}{exponent}").parse().unwrap_or(value)
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn short_date(serial: f64, from_1904: bool) -> String {
    if !(0.0..=2_958_465.0).contains(&serial) {
        return String::new();
    }
    let serial = trim_significant(serial);
    let mut date = serial.trunc() as i64;
    let seconds = 86_400.0 * (serial - serial.trunc());
    let mut time = seconds.floor() as i64;
    let mut rest = seconds - seconds.floor();
    if rest.abs() < 1e-6 {
        rest = 0.0;
    }
    if from_1904 {
        date += 1462;
    }
    if rest > 0.9999 {
        time += 1;
        if time == 86_400 {
            date += 1;
        }
    }
    let (year, month, day) = match date {
        60 => (1900, 2, 29),
        0 => (1900, 1, 0),
        _ => civil_from_days(-25_567 + if date > 60 { date - 2 } else { date - 1 }),
    };
    format!("{month}/{day}/{:02}", year % 100)
}

fn error_text(error: &CellErrorType) -> String {
    match error {
        CellErrorType::GettingData => "#GETTING_DATA".into(),
        other => other.to_string(),
    }
}

fn date_text(stamp: &ExcelDateTime) -> String {
    if stamp.is_duration() {
        return general_number(stamp.as_f64());
    }
    let from_1904 = *stamp == ExcelDateTime::new(stamp.as_f64(), ExcelDateTimeType::DateTime, true);
    short_date(stamp.as_f64(), from_1904)
}

pub fn cell_text(cell: &Data) -> String {
    match cell {
        Data::Empty => String::new(),
        Data::String(text) | Data::DateTimeIso(text) | Data::DurationIso(text) => text.clone(),
        Data::Float(value) => general_number(*value),
        Data::Int(value) => general_number(*value as f64),
        Data::Bool(true) => "TRUE".into(),
        Data::Bool(false) => "FALSE".into(),
        Data::Error(error) => error_text(error),
        Data::DateTime(stamp) => date_text(stamp),
    }
}

#[cfg(test)]
mod tests {
    use super::general_number;

    #[test]
    fn formats_numbers_like_the_sheetjs_general_format() {
        let pairs: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/data/numbers.json")).unwrap();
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
