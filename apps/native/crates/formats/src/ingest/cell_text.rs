use calamine::{CellErrorType, Data, ExcelDateTime, ExcelDateTimeType};
use super::js_number::to_precision;
use super::ssf::general_number;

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

