use super::js_text::{fill, head, index_of, len, substr, tail};
use super::{DateSystem, Unsupported};
use crate::ingest::js_number::{parse_number, round, to_int32, to_precision, to_string};

const DAYS: [(&str, &str); 7] = [
    ("Sun", "Sunday"),
    ("Mon", "Monday"),
    ("Tue", "Tuesday"),
    ("Wed", "Wednesday"),
    ("Thu", "Thursday"),
    ("Fri", "Friday"),
    ("Sat", "Saturday"),
];

const MONTHS: [(&str, &str, &str); 12] = [
    ("J", "Jan", "January"),
    ("F", "Feb", "February"),
    ("M", "Mar", "March"),
    ("A", "Apr", "April"),
    ("M", "May", "May"),
    ("J", "Jun", "June"),
    ("J", "Jul", "July"),
    ("A", "Aug", "August"),
    ("S", "Sep", "September"),
    ("O", "Oct", "October"),
    ("N", "Nov", "November"),
    ("D", "Dec", "December"),
];

const LAST_SERIAL: f64 = 2_958_465.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Calendar {
    Gregorian,
    Hijri,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Clock {
    Twelve,
    TwentyFour,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Part {
    Year,
    Buddhist,
    Month,
    Minute,
    Day,
    Hour,
    Second,
    Era,
    Absolute,
    Gannen,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct DateCode {
    pub(super) serial: f64,
    pub(super) fraction: f64,
    pub(super) year: f64,
    pub(super) month: f64,
    pub(super) day: f64,
    pub(super) hour: f64,
    pub(super) minute: f64,
    pub(super) second: f64,
    pub(super) weekday: f64,
}

fn cut_digits(text: &str) -> String {
    if text.contains('.') {
        head(text, if head(text, 2) == "0." { 17 } else { 16 })
    } else {
        format!("{}{}", head(text, 15), fill('0', len(text) - 15))
    }
}

fn normalize(value: f64) -> f64 {
    let text = to_precision(value, 16);
    let mark = index_of(&text, "e");
    if mark > -1 {
        let mantissa = cut_digits(&head(&text, mark));
        parse_number(&format!("{mantissa}{}", tail(&text, mark)))
    } else {
        parse_number(&cut_digits(&text))
    }
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let shifted = (month + 9) % 12;
    let of_year = (153 * shifted + 2) / 5 + day - 1;
    let of_cycle = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_cycle - 719_468
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let of_era = days - era * 146_097;
    let of_cycle = (of_era - of_era / 1460 + of_era / 36_524 - of_era / 146_096) / 365;
    let of_year = of_era - (365 * of_cycle + of_cycle / 4 - of_cycle / 100);
    let shifted = (5 * of_year + 2) / 153;
    let day = of_year - (153 * shifted + 2) / 5 + 1;
    let month = if shifted < 10 { shifted + 3 } else { shifted - 9 };
    let year = of_cycle + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

pub(super) fn parse_date_code(
    value: f64,
    system: DateSystem,
    calendar: Calendar,
) -> Option<DateCode> {
    if value > LAST_SERIAL || value < 0.0 {
        return None;
    }
    let value = normalize(value);
    let whole = f64::from(to_int32(value));
    let mut date = whole;
    let mut time = (86_400.0 * (value - whole)).floor();
    let mut serial = whole;
    let mut fraction = 86_400.0 * (value - whole) - time;
    if fraction.abs() < 1e-6 {
        fraction = 0.0;
    }
    if system == DateSystem::Excel1904 {
        date += 1462.0;
    }
    if fraction > 0.9999 {
        fraction = 0.0;
        time += 1.0;
        if time == 86_400.0 {
            time = 0.0;
            date += 1.0;
            serial += 1.0;
        }
    }
    let hijri = calendar == Calendar::Hijri;
    let (year, month, day, weekday) = if date == 60.0 {
        if hijri {
            (1317, 10, 29, 3)
        } else {
            (1900, 2, 29, 3)
        }
    } else if date == 0.0 {
        if hijri {
            (1317, 8, 29, 6)
        } else {
            (1900, 1, 0, 6)
        }
    } else {
        if date > 60.0 {
            date -= 1.0;
        }
        let days = days_from_civil(1900, 1, 1) + date as i64 - 1;
        let (year, month, day) = civil_from_days(days);
        let weekday = (days + 4).rem_euclid(7);
        if hijri {
            let weekday = if days <= 0 { (weekday + 6) % 7 } else { weekday };
            (year - 581, month, day, weekday)
        } else if date < 60.0 {
            (year, month, day, (weekday + 6) % 7)
        } else {
            (year, month, day, weekday)
        }
    };
    let second = time % 60.0;
    time = (time / 60.0).floor();
    let minute = time % 60.0;
    time = (time / 60.0).floor();
    Some(DateCode {
        serial,
        fraction,
        year: year as f64,
        month: month as f64,
        day: day as f64,
        hour: time,
        minute,
        second,
        weekday: weekday as f64,
    })
}

fn pad0(value: f64, width: i64) -> String {
    let text = to_string(value);
    format!("{}{text}", fill('0', width - len(&text)))
}

fn second_text(code: &DateCode, pattern: &str, subsecond: i64) -> Result<String, Unsupported> {
    if !matches!(pattern, "s" | "ss" | ".0" | ".00" | ".000") {
        return Err(Unsupported);
    }
    if code.fraction == 0.0 && matches!(pattern, "s" | "ss") {
        return Ok(pad0(code.second, len(pattern)));
    }
    let scale = match subsecond {
        3 => 1000.0,
        2.. => 100.0,
        1 => 10.0,
        _ => 1.0,
    };
    let mut ticks = round(scale * (code.second + code.fraction));
    if ticks >= 60.0 * scale {
        ticks = 0.0;
    }
    if pattern == "s" {
        return Ok(if ticks == 0.0 {
            "0".into()
        } else {
            to_string(ticks / scale)
        });
    }
    let text = pad0(ticks, 2 + subsecond);
    if pattern == "ss" {
        return Ok(head(&text, 2));
    }
    Ok(format!(".{}", substr(&text, 2, Some(len(pattern) - 1))))
}

fn absolute_text(code: &DateCode, pattern: &str, subsecond: i64) -> Result<String, Unsupported> {
    let hours = code.serial * 24.0 + code.hour;
    let value = match pattern {
        "[h]" | "[hh]" => hours,
        "[m]" | "[mm]" => hours * 60.0 + code.minute,
        "[s]" | "[ss]" => {
            let seconds = if subsecond == 0 {
                round(code.second + code.fraction)
            } else {
                code.second
            };
            (hours * 60.0 + code.minute) * 60.0 + seconds
        }
        _ => return Err(Unsupported),
    };
    Ok(pad0(value, if len(pattern) == 3 { 1 } else { 2 }))
}

fn short_width(pattern: &str) -> Result<i64, Unsupported> {
    match len(pattern) {
        width @ (1 | 2) => Ok(width),
        _ => Err(Unsupported),
    }
}

pub(super) fn write_date(
    part: Part,
    pattern: &str,
    code: &DateCode,
    subsecond: i64,
    clock: Clock,
) -> Result<String, Unsupported> {
    let width = len(pattern);
    let month = || MONTHS[(code.month - 1.0) as usize];
    let weekday = || DAYS[code.weekday as usize];
    Ok(match part {
        Part::Year | Part::Buddhist => {
            let year = if part == Part::Buddhist {
                code.year + 543.0
            } else {
                code.year
            };
            if width <= 2 {
                pad0(year % 100.0, 2)
            } else {
                pad0(year % 10_000.0, 4)
            }
        }
        Part::Month => match width {
            1 | 2 => pad0(code.month, width),
            3 => month().1.into(),
            5 => month().0.into(),
            _ => month().2.into(),
        },
        Part::Day => match width {
            1 | 2 => pad0(code.day, width),
            3 => weekday().0.into(),
            _ => weekday().1.into(),
        },
        Part::Hour => {
            let width = short_width(pattern)?;
            match clock {
                Clock::Twelve => pad0(1.0 + (code.hour + 11.0) % 12.0, width),
                Clock::TwentyFour => pad0(code.hour, width),
            }
        }
        Part::Minute => pad0(code.minute, short_width(pattern)?),
        Part::Second => second_text(code, pattern, subsecond)?,
        Part::Absolute => absolute_text(code, pattern, subsecond)?,
        Part::Era => pad0(code.year, 1),
        Part::Gannen => pattern.into(),
    })
}
