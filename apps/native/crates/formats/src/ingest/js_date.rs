use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::js_number::parse_int;
use super::ssf::DateSystem;

const DAY_MS: f64 = 86_400_000.0;

static CLOCK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([0-9]+):([0-9]+)(:[0-9]+)?(\.[0-9]+)?$").expect("valid pattern")
});
static DAY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([0-9]+)-([0-9]+)-([0-9]+)$").expect("valid pattern"));
static STAMP: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^([0-9]+)-([0-9]+)-([0-9]+)[T ]([0-9]+):([0-9]+)(:[0-9]+)?(\.[0-9]+)?$")
        .expect("valid pattern")
});
static ISO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^([+-][0-9]{6}|[0-9]{4})(?:-([0-9]{2})(?:-([0-9]{2}))?)?(?:T([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.([0-9]+))?)?)?(Z|[+-][0-9]{2}:[0-9]{2})?$",
    )
    .expect("valid pattern")
});

pub(crate) fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let of_era = year - era * 400;
    let shifted = (month + 9) % 12;
    let of_year = (153 * shifted + 2) / 5 + day - 1;
    let of_cycle = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_cycle - 719_468
}

fn day_ms(year: i64, month: i64, day: i64) -> f64 {
    days_from_civil(year, month, day) as f64 * DAY_MS
}

fn clip(time: f64) -> f64 {
    if time.is_finite() && time.abs() <= 8.64e15 {
        time + 0.0
    } else {
        f64::NAN
    }
}

fn utc(parts: [f64; 7]) -> f64 {
    if parts.iter().any(|part| !part.is_finite()) {
        return f64::NAN;
    }
    let [year, month, day, hour, minute, second, milli] = parts.map(f64::trunc);
    let year = if (0.0..=99.0).contains(&year) {
        1900.0 + year
    } else {
        year
    };
    let whole_year = year + (month / 12.0).floor();
    if whole_year.abs() > 400_000.0 || day.abs() > 1e9 {
        return f64::NAN;
    }
    let start = day_ms(whole_year as i64, month.rem_euclid(12.0) as i64 + 1, 1);
    let time = hour * 3_600_000.0 + minute * 60_000.0 + second * 1000.0 + milli;
    clip(start + (day - 1.0) * DAY_MS + time)
}

fn number(found: &Captures, at: usize) -> f64 {
    found
        .get(at)
        .map_or(f64::NAN, |part| part.as_str().parse().unwrap_or(f64::NAN))
}

fn tail_int(found: &Captures, at: usize) -> f64 {
    found
        .get(at)
        .map_or(0.0, |part| parse_int(&part.as_str()[1..]))
}

fn milli(found: &Captures, at: usize) -> f64 {
    found.get(at).map_or(0.0, |part| {
        let padded = format!("{}000", part.as_str());
        parse_int(&padded[1..4])
    })
}

fn or_zero(value: f64) -> f64 {
    if value.is_nan() { 0.0 } else { value }
}

fn iso(text: &str) -> f64 {
    let Some(found) = ISO.captures(text) else {
        return f64::NAN;
    };
    let year_text = &found[1];
    if year_text == "-000000" {
        return f64::NAN;
    }
    let part = |at: usize, missing: f64| {
        found
            .get(at)
            .map_or(missing, |p| p.as_str().parse().unwrap_or(f64::NAN))
    };
    let (month, day) = (part(2, 1.0), part(3, 1.0));
    let (hour, minute, second) = (part(4, 0.0), part(5, 0.0), part(6, 0.0));
    let milli = found.get(7).map_or(0.0, |p| {
        format!("{}00", p.as_str())[..3].parse().unwrap_or(0.0)
    });
    let midnight = hour == 24.0 && minute == 0.0 && second == 0.0 && milli == 0.0;
    if !(1.0..=12.0).contains(&month)
        || !(1.0..=31.0).contains(&day)
        || (hour > 23.0 && !midnight)
        || minute > 59.0
        || second > 59.0
    {
        return f64::NAN;
    }
    let offset = match found.get(8).map(|p| p.as_str()) {
        None | Some("Z") => 0.0,
        Some(zone) => {
            let sign = if zone.starts_with('-') { -1.0 } else { 1.0 };
            let hours: f64 = zone[1..3].parse().unwrap_or(0.0);
            let minutes: f64 = zone[4..6].parse().unwrap_or(0.0);
            if hours > 23.0 || minutes > 59.0 {
                return f64::NAN;
            }
            sign * (hours * 60.0 + minutes) * 60_000.0
        }
    };
    let year: f64 = year_text.parse().unwrap_or(f64::NAN);
    let start = day_ms(year as i64, month as i64, 1);
    clip(
        start
            + (day - 1.0) * DAY_MS
            + hour * 3_600_000.0
            + minute * 60_000.0
            + second * 1000.0
            + milli
            - offset,
    )
}

pub(crate) fn parse_date(text: &str, system: DateSystem) -> f64 {
    if let Some(found) = CLOCK.captures(text) {
        let base = match system {
            DateSystem::Excel1900 => day_ms(1899, 12, 31),
            DateSystem::Excel1904 => day_ms(1904, 1, 1),
        };
        let seconds =
            (parse_int(&found[1]) * 60.0 + parse_int(&found[2])) * 60.0 + tail_int(&found, 3);
        return clip(base + seconds * 1000.0 + milli(&found, 4));
    }
    if let Some(found) = DAY.captures(text) {
        return utc([
            number(&found, 1),
            number(&found, 2) - 1.0,
            number(&found, 3),
            0.0,
            0.0,
            0.0,
            0.0,
        ]);
    }
    if let Some(found) = STAMP.captures(text) {
        return utc([
            number(&found, 1),
            number(&found, 2) - 1.0,
            number(&found, 3),
            number(&found, 4),
            number(&found, 5),
            or_zero(tail_int(&found, 6)),
            found.get(7).map_or(0.0, |part| {
                let padded = format!("{}0000", part.as_str());
                or_zero(parse_int(&padded[1..4]))
            }),
        ]);
    }
    iso(text)
}

pub(crate) fn date_number(time: f64, system: DateSystem) -> f64 {
    let days = (time - day_ms(1899, 12, 30)) / DAY_MS;
    match system {
        DateSystem::Excel1904 => {
            let days = days - 1462.0;
            if days < -1402.0 { days - 1.0 } else { days }
        }
        DateSystem::Excel1900 => {
            if days < 60.0 {
                days - 1.0
            } else {
                days
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_dates_like_sheetjs() {
        let serial = |text: &str| {
            date_number(
                parse_date(text, DateSystem::Excel1900),
                DateSystem::Excel1900,
            )
        };
        assert_eq!(serial("2023-03-15"), 45000.0);
        assert_eq!(serial("2023-03-15T12:00:00"), 45000.5);
        assert_eq!(serial("2023-03-15T12:00:00.000Z"), 45000.5);
        assert_eq!(serial("1900-03-01"), 61.0);
        assert_eq!(serial("12:00"), 0.5);
        assert!(serial("soon").is_nan());
        let late = date_number(
            parse_date("1904-01-02", DateSystem::Excel1904),
            DateSystem::Excel1904,
        );
        assert_eq!(late, 1.0);
    }
}
