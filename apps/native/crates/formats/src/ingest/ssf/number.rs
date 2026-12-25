use std::sync::LazyLock;

use regex::{Captures, Regex};

use super::Unsupported;
use super::js_text::{char_at, fill, head, index_of, last_index_of, len, reverse, substr, tail};
use crate::ingest::js_number::{
    is_int32, log10, pow10, round, to_exponential, to_fixed, to_precision, to_string,
};

type Written = Result<String, Unsupported>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Whole,
    Fraction,
}

macro_rules! patterns {
    ($($name:ident = $source:expr;)*) => {
        $(static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($source).expect("valid pattern"));)*
    };
}

patterns! {
    ENGINEERING = r"^#+0.0E\+0$";
    LEADING_ZEROS_DIGIT = r"^0+([1-9])";
    LEADING_ZEROS_DOT = r"^0+\.";
    SPLIT_EXPONENT = r"^([+-]?)([0-9]*)\.([0-9]*)[Ee]";
    TWO_DIGIT_EXPONENT = r"E\+00$";
    ONE_DIGIT_EXPONENT = r"e[+-][0-9]$";
    FRACTION_FIXED = r"# (\?+)( ?)/( ?)([0-9]+)";
    DECIMAL = r"^#*0*\.([0#]+)";
    PHONE = r"\(###\) ###\\?-####";
    ZEROS = r"^00+$";
    HASH_QUESTION = r"^[#?]+$";
    HASH_ZERO = r"^#+0+$";
    NO_DOT = r"^([^.]+)$";
    DOT_END = r"\.$";
    DOT_DIGITS = r"\.([0-9]*)$";
    ZERO_DOT = r"^0\.";
    HASH_LEAD = r"^#+([0.])";
    ZERO_DOT_HASH = r"^(0*)\.(#*)$";
    TRIM_FRACTION = r"\.([0-9]*[1-9])0*$";
    DIGITS_ONLY = r"^(-?[0-9]*)$";
    THOUSANDS = r"^#{1,3},##0(\.?)$";
    THOUSANDS_DECIMAL = r"^#,##0\.([#0]*0)$";
    COMMA_LEAD = r"^#,#*,#0";
    COMMA_LEAD_STRIP = r"^#,#*,";
    DASHED = r"^([0#]+)(\\?-([0#]+))+$";
    FRACTION = r"^([#0?]+)( ?)/( ?)([#0?]+)";
    MIXED_FRACTION = r"^# ([#0?]+)( ?)/( ?)([#0?]+)";
    PLACES = r"^[#0?]+$";
    PLACES_DECIMAL = r"^([#0?]+)\.([#0]+)$";
    WHOLE_PLACES_DECIMAL = r"^([#0]+)\.([#0]+)$";
    TRAILING_ZEROS = r"([^0])0+$";
    ZERO_THOUSANDS = r"^00,000\.([#0]*0)$";
    ONE_THOUSAND = r"^[0-9],[0-9]{3}$";
    ALL_DIGITS = r"^[0-9]*$";
    TRAILING_DECIMAL = r"\.[0#?]*$";
}

fn replace_first(regex: &Regex, text: &str, with: impl Fn(&Captures) -> String) -> String {
    regex
        .replacen(text, 1, |caps: &Captures| with(caps))
        .into_owned()
}

fn group(caps: &Captures, index: usize) -> String {
    caps.get(index)
        .map_or(String::new(), |m| m.as_str().to_owned())
}

fn precision(value: f64, places: f64) -> Written {
    if !value.is_finite() {
        return Ok(to_string(value));
    }
    if !(1.0..=100.0).contains(&places) {
        return Err(Unsupported);
    }
    Ok(to_precision(value, places as usize))
}

fn exponential(value: f64, places: i64) -> Written {
    if !value.is_finite() {
        return Ok(to_string(value));
    }
    if !(0..=100).contains(&places) {
        return Err(Unsupported);
    }
    Ok(to_exponential(value, places as usize))
}

fn fixed(value: f64, places: i64) -> String {
    to_fixed(value, places as usize)
}

fn pad_left(text: String, width: i64, mark: char) -> String {
    format!("{}{text}", fill(mark, width - len(&text)))
}

fn pad0(value: f64, width: i64) -> String {
    pad_left(to_string(value), width, '0')
}

fn pad_space(value: f64, width: i64) -> String {
    pad_left(to_string(value), width, ' ')
}

fn rpad_space(value: f64, width: i64) -> String {
    let text = to_string(value);
    let pad = fill(' ', width - len(&text));
    format!("{text}{pad}")
}

fn pad0r(value: f64, width: i64) -> String {
    pad0(round(value), width)
}

fn hashq(text: &str) -> String {
    text.chars()
        .filter(|&c| c != '#')
        .map(|c| if c == '?' { ' ' } else { c })
        .collect()
}

fn rnd(value: f64, places: i64) -> String {
    let scale = pow10(places as i32);
    to_string(round(value * scale) / scale)
}

fn rounded_fraction(value: f64, places: i64) -> f64 {
    round((value - value.floor()) * pow10(places as i32))
}

fn dec(value: f64, places: i64) -> f64 {
    let digits = rounded_fraction(value, places);
    if places < len(&to_string(digits)) {
        0.0
    } else {
        digits
    }
}

fn carry(value: f64, places: i64) -> f64 {
    if places < len(&to_string(rounded_fraction(value, places))) {
        1.0
    } else {
        0.0
    }
}

fn flr(value: f64) -> String {
    if value < 2_147_483_647.0 && value > -2_147_483_648.0 {
        let whole = if value >= 0.0 { value } else { value - 1.0 };
        to_string(f64::from(crate::ingest::js_number::to_int32(whole)))
    } else {
        to_string(value.floor())
    }
}

fn commaify(text: &str) -> String {
    let size = len(text);
    if size <= 3 {
        return text.into();
    }
    let mut at = size % 3;
    let mut out = head(text, at);
    while at != size {
        if !out.is_empty() {
            out.push(',');
        }
        out.push_str(&substr(text, at, Some(3)));
        at += 3;
    }
    out
}

fn fraction(value: f64, limit: f64) -> (f64, f64) {
    let sign = if value < 0.0 { -1.0 } else { 1.0 };
    let mut rest = value * sign;
    let (mut p2, mut p1, mut p) = (0.0, 1.0, 0.0);
    let (mut q2, mut q1, mut q) = (1.0, 0.0, 0.0);
    while q1 < limit {
        let whole = rest.floor();
        p = whole * p1 + p2;
        q = whole * q1 + q2;
        if rest - whole < 0.000_000_05 {
            break;
        }
        rest = 1.0 / (rest - whole);
        (p2, p1) = (p1, p);
        (q2, q1) = (q1, q);
    }
    if q > limit {
        if q1 > limit {
            (q, p) = (q2, p2);
        } else {
            (q, p) = (q1, p1);
        }
    }
    (sign * p, q)
}

fn truthy(value: f64) -> bool {
    value != 0.0 && !value.is_nan()
}

fn thousands(format: &str, value: f64) -> Written {
    let size = len(format);
    let mut at = size - 1;
    while char_at(format, at - 1) == Some(',') {
        at -= 1;
    }
    write_num(&head(format, at), value / pow10((3 * (size - at)) as i32))
}

fn percent(format: &str, value: f64) -> Written {
    let stripped = format.replace('%', "");
    let marks = len(format) - len(&stripped);
    Ok(format!(
        "{}{}",
        write_num(&stripped, value * pow10((2 * marks) as i32))?,
        fill('%', marks)
    ))
}

fn exponent(format: &str, value: f64, kind: Kind) -> Written {
    let places = index_of(format, "E") - index_of(format, ".") - 1;
    let mut out;
    if ENGINEERING.is_match(format) {
        if value == 0.0 {
            return Ok("0.0E+0".into());
        }
        if value < 0.0 {
            return Ok(format!("-{}", exponent(format, -value, kind)?));
        }
        let mut period = index_of(format, ".");
        if period == -1 {
            period = index_of(format, "E");
        }
        let span = period as f64;
        let mut shift = log10(value).floor() % span;
        if shift < 0.0 {
            shift += span;
        }
        out = precision(
            value / pow10(shift as i32),
            places as f64 + 1.0 + (span + shift) % span,
        )?;
        if !out.contains('e') {
            let magnitude = log10(value).floor();
            if out.contains('.') {
                out = format!("{out}E+{}", to_string(magnitude - shift));
            } else {
                out = format!(
                    "{}.{}E+{}",
                    head(&out, 1),
                    tail(&out, 1),
                    to_string(magnitude - len(&out) as f64 + shift)
                );
            }
            if kind == Kind::Fraction {
                while head(&out, 2) == "0." {
                    out = format!(
                        "{}{}.{}",
                        head(&out, 1),
                        substr(&out, 2, Some(period)),
                        tail(&out, 2 + period)
                    );
                    out = replace_first(&LEADING_ZEROS_DIGIT, &out, |c| group(c, 1));
                    out = replace_first(&LEADING_ZEROS_DOT, &out, |_| "0.".into());
                }
            }
            out = out.replacen("+-", "-", 1);
        }
        let keep = ((span + shift) % span) as i64;
        let skip = shift as i64;
        out = replace_first(&SPLIT_EXPONENT, &out, |c| {
            let digits = group(c, 3);
            format!(
                "{}{}{}.{}E",
                group(c, 1),
                group(c, 2),
                head(&digits, keep),
                tail(&digits, skip)
            )
        });
    } else {
        out = exponential(value, places)?;
    }
    if TWO_DIGIT_EXPONENT.is_match(format) && ONE_DIGIT_EXPONENT.is_match(&out) {
        let size = len(&out);
        let last = tail(&out, size - 1);
        out = format!("{}0{last}", head(&out, size - 1));
    }
    if format.contains("E-") && out.contains("e+") {
        out = out.replacen("e+", "e", 1);
    }
    Ok(out.replacen('e', "E", 1))
}

fn fixed_fraction(caps: &Captures, size: f64, sign: &str) -> String {
    let marks = len(&group(caps, 1));
    let width = len(&group(caps, 4));
    let denominator: f64 = group(caps, 4).parse().unwrap_or(f64::NAN);
    let scaled = round(size * denominator);
    let base = (scaled / denominator).floor();
    let numerator = scaled - base * denominator;
    let whole = if base == 0.0 {
        String::new()
    } else {
        to_string(base)
    };
    let part = if numerator == 0.0 {
        fill(' ', marks + 1 + width)
    } else {
        format!(
            "{}{}/{}{}",
            pad_space(numerator, marks),
            group(caps, 2),
            group(caps, 3),
            pad0(denominator, width)
        )
    };
    format!("{sign}{whole} {part}")
}

fn whole_fixed_fraction(caps: &Captures, size: f64, sign: &str) -> String {
    let whole = if size == 0.0 {
        String::new()
    } else {
        to_string(size)
    };
    let pad = fill(' ', len(&group(caps, 1)) + 2 + len(&group(caps, 4)));
    format!("{sign}{whole}{pad}")
}

fn simple_fraction(caps: &Captures, size: f64, sign: &str) -> Written {
    let bottom = group(caps, 4);
    let reach = len(&bottom).min(7);
    let (numerator, denominator) = fraction(size, pow10(reach as i32) - 1.0);
    let mut top = write_num(&group(caps, 1), numerator)?;
    if top.ends_with(' ') {
        top = format!("{}0", head(&top, len(&top) - 1));
    }
    let mut under = rpad_space(denominator, reach);
    if len(&under) < len(&bottom) {
        under = format!(
            "{}{under}",
            hashq(&tail(&bottom, len(&bottom) - len(&under)))
        );
    }
    Ok(format!(
        "{sign}{top}{}/{}{under}",
        group(caps, 2),
        group(caps, 3)
    ))
}

fn mixed_fraction(caps: &Captures, size: f64, sign: &str) -> String {
    let left = group(caps, 2);
    let right = group(caps, 3);
    let reach = len(&group(caps, 1)).max(len(&group(caps, 4))).min(7);
    let (top, bottom) = fraction(size, pow10(reach as i32) - 1.0);
    let whole = (top / bottom).floor();
    let numerator = top - whole * bottom;
    let lead = if truthy(whole) {
        to_string(whole)
    } else if truthy(numerator) {
        String::new()
    } else {
        "0".into()
    };
    let part = if truthy(numerator) {
        format!(
            "{}{left}/{right}{}",
            pad_space(numerator, reach),
            rpad_space(bottom, reach)
        )
    } else {
        fill(' ', 2 * reach + 1 + len(&left) + len(&right))
    };
    format!("{sign}{lead} {part}")
}

fn places_decimal(format: &str, caps: &Captures, value: f64) -> String {
    let digits = fixed(value, len(&group(caps, 2)).min(10));
    let out = replace_first(&TRAILING_ZEROS, &digits, |c| group(c, 1));
    let dot = index_of(&out, ".");
    let left = index_of(format, ".") - dot;
    let right = len(format) - len(&out) - left;
    hashq(&format!(
        "{}{out}{}",
        head(format, left),
        tail(format, len(format) - right)
    ))
}

fn pad_hashes(format: &str, out: String) -> String {
    if len(&out) >= len(format) {
        out
    } else {
        format!("{}{out}", hashq(&head(format, len(format) - len(&out))))
    }
}

fn dashed(format: &str, out: &str) -> String {
    let digits: Vec<char> = reverse(out).chars().collect();
    let mut taken = 0;
    let filled: String = reverse(&format.replace('\\', ""))
        .chars()
        .filter_map(|c| match c {
            '0' | '#' if taken < digits.len() => {
                taken += 1;
                Some(digits[taken - 1])
            }
            '0' => Some('0'),
            '#' => None,
            other => Some(other),
        })
        .collect();
    reverse(&filled)
}

fn phone(out: &str) -> String {
    format!(
        "({}) {}-{}",
        head(out, 3),
        substr(out, 3, Some(3)),
        tail(out, 6)
    )
}

fn zero_thousands(grouped: &str) -> String {
    let padded = if ONE_THOUSAND.is_match(grouped) {
        format!("0{grouped}")
    } else {
        grouped.into()
    };
    replace_first(&ALL_DIGITS, &padded, |c| {
        let digits = group(c, 0);
        let lead = if len(&digits) < 3 {
            pad0(0.0, 3 - len(&digits))
        } else {
            String::new()
        };
        format!("00,{lead}{digits}")
    })
}

fn strip_zero_dot(text: String) -> String {
    replace_first(&ZERO_DOT, &text, |_| ".".into())
}

fn decimal_tail(out: String, hashes: &str) -> String {
    let out = replace_first(&NO_DOT, &out, |c| format!("{}.{hashes}", group(c, 1)));
    let out = replace_first(&DOT_END, &out, |_| format!(".{hashes}"));
    replace_first(&DOT_DIGITS, &out, |c| {
        let digits = group(c, 1);
        format!(".{digits}{}", fill('0', len(hashes) - len(&digits)))
    })
}

fn trimmed_point(out: String, zeros: &str) -> String {
    let out = replace_first(&TRIM_FRACTION, &out, |c| format!(".{}", group(c, 1)));
    let out = replace_first(&DIGITS_ONLY, &out, |c| format!("{}.", group(c, 1)));
    replace_first(&ZERO_DOT, &out, |_| {
        if zeros.is_empty() { "." } else { "0." }.into()
    })
}

fn shared_lead(format: &str, value: f64, kind: Kind) -> Option<Written> {
    if format.ends_with(',') {
        return Some(thousands(format, value));
    }
    if format.contains('%') {
        return Some(percent(format, value));
    }
    if format.contains('E') {
        return Some(exponent(format, value, kind));
    }
    let rest = format.strip_prefix('$')?;
    let rest = rest.strip_prefix(' ').unwrap_or(rest);
    let inner = match kind {
        Kind::Whole => write_whole(rest, value),
        Kind::Fraction => write_fraction(rest, value),
    };
    Some(inner.map(|text| format!("${text}")))
}

fn write_fraction(format: &str, value: f64) -> Written {
    if let Some(done) = shared_lead(format, value, Kind::Fraction) {
        return done;
    }
    let size = value.abs();
    let sign = if value < 0.0 { "-" } else { "" };
    if ZEROS.is_match(format) {
        return Ok(format!("{sign}{}", pad0r(size, len(format))));
    }
    if HASH_QUESTION.is_match(format) {
        let mut out = pad0r(value, 0);
        if out == "0" {
            out.clear();
        }
        return Ok(if len(&out) > len(format) {
            out
        } else {
            pad_hashes(format, out)
        });
    }
    if let Some(caps) = FRACTION_FIXED.captures(format) {
        return Ok(fixed_fraction(&caps, size, sign));
    }
    if HASH_ZERO.is_match(format) {
        return Ok(format!(
            "{sign}{}",
            pad0r(size, len(format) - index_of(format, "0"))
        ));
    }
    if let Some(caps) = DECIMAL.captures(format) {
        let places = group(&caps, 1);
        let out = decimal_tail(rnd(value, len(&places)), &hashq(&places));
        return Ok(if format.contains("0.") {
            out
        } else {
            strip_zero_dot(out)
        });
    }
    let format = replace_first(&HASH_LEAD, format, |c| group(c, 1));
    let format = format.as_str();
    if let Some(caps) = ZERO_DOT_HASH.captures(format) {
        let out = rnd(size, len(&group(&caps, 2)));
        return Ok(format!("{sign}{}", trimmed_point(out, &group(&caps, 1))));
    }
    if THOUSANDS.is_match(format) {
        return Ok(format!("{sign}{}", commaify(&pad0r(size, 0))));
    }
    if let Some(caps) = THOUSANDS_DECIMAL.captures(format) {
        if value < 0.0 {
            return Ok(format!("-{}", write_fraction(format, -value)?));
        }
        let places = len(&group(&caps, 1));
        let whole = to_string(value.floor() + carry(value, places));
        return Ok(format!(
            "{}.{}",
            commaify(&whole),
            pad0(dec(value, places), places)
        ));
    }
    if COMMA_LEAD.is_match(format) {
        return write_fraction(
            &replace_first(&COMMA_LEAD_STRIP, format, |_| String::new()),
            value,
        );
    }
    if DASHED.is_match(format) {
        let out = write_fraction(&format.replace(['\\', '-'], ""), value)?;
        return Ok(dashed(format, &out));
    }
    if PHONE.is_match(format) {
        return Ok(phone(&write_fraction("##########", value)?));
    }
    if let Some(caps) = FRACTION.captures(format) {
        return simple_fraction(&caps, size, sign);
    }
    if let Some(caps) = MIXED_FRACTION.captures(format) {
        return Ok(mixed_fraction(&caps, size, sign));
    }
    if PLACES.is_match(format) {
        return Ok(pad_hashes(format, pad0r(value, 0)));
    }
    if let Some(caps) = PLACES_DECIMAL.captures(format) {
        return Ok(places_decimal(format, &caps, value));
    }
    if let Some(caps) = ZERO_THOUSANDS.captures(format) {
        if value < 0.0 {
            return Ok(format!("-{}", write_fraction(format, -value)?));
        }
        let places = len(&group(&caps, 1));
        let digits = dec(value, places);
        return Ok(format!(
            "{}.{}",
            zero_thousands(&commaify(&flr(value))),
            pad0(digits, places)
        ));
    }
    match format {
        "###,##0.00" => write_fraction("#,##0.00", value),
        "###,###" | "##,###" | "#,###" => {
            let grouped = commaify(&pad0r(size, 0));
            Ok(if grouped == "0" {
                String::new()
            } else {
                format!("{sign}{grouped}")
            })
        }
        "###,###.00" => write_fraction("###,##0.00", value).map(strip_zero_dot),
        "#,###.00" => write_fraction("#,##0.00", value).map(strip_zero_dot),
        _ => Err(Unsupported),
    }
}

fn write_whole(format: &str, value: f64) -> Written {
    if let Some(done) = shared_lead(format, value, Kind::Whole) {
        return done;
    }
    let size = value.abs();
    let sign = if value < 0.0 { "-" } else { "" };
    if ZEROS.is_match(format) {
        return Ok(format!("{sign}{}", pad0(size, len(format))));
    }
    if HASH_QUESTION.is_match(format) {
        let out = if value == 0.0 {
            String::new()
        } else {
            to_string(value)
        };
        return Ok(if len(&out) > len(format) {
            out
        } else {
            pad_hashes(format, out)
        });
    }
    if let Some(caps) = FRACTION_FIXED.captures(format) {
        return Ok(whole_fixed_fraction(&caps, size, sign));
    }
    if HASH_ZERO.is_match(format) {
        return Ok(format!(
            "{sign}{}",
            pad0(size, len(format) - index_of(format, "0"))
        ));
    }
    if let Some(caps) = DECIMAL.captures(format) {
        let places = group(&caps, 1);
        let out = decimal_tail(to_string(value), &hashq(&places));
        return Ok(if format.contains("0.") {
            out
        } else {
            strip_zero_dot(out)
        });
    }
    let format = replace_first(&HASH_LEAD, format, |c| group(c, 1));
    let format = format.as_str();
    if let Some(caps) = ZERO_DOT_HASH.captures(format) {
        return Ok(format!(
            "{sign}{}",
            trimmed_point(to_string(size), &group(&caps, 1))
        ));
    }
    if THOUSANDS.is_match(format) {
        return Ok(format!("{sign}{}", commaify(&to_string(size))));
    }
    if let Some(caps) = THOUSANDS_DECIMAL.captures(format) {
        if value < 0.0 {
            return Ok(format!("-{}", write_whole(format, -value)?));
        }
        return Ok(format!(
            "{}.{}",
            commaify(&to_string(value)),
            fill('0', len(&group(&caps, 1)))
        ));
    }
    if COMMA_LEAD.is_match(format) {
        return write_whole(
            &replace_first(&COMMA_LEAD_STRIP, format, |_| String::new()),
            value,
        );
    }
    if DASHED.is_match(format) {
        let out = write_whole(&format.replace(['\\', '-'], ""), value)?;
        return Ok(dashed(format, &out));
    }
    if PHONE.is_match(format) {
        return Ok(phone(&write_whole("##########", value)?));
    }
    if let Some(caps) = FRACTION.captures(format) {
        return simple_fraction(&caps, size, sign);
    }
    if let Some(caps) = MIXED_FRACTION.captures(format) {
        return Ok(mixed_fraction(&caps, size, sign));
    }
    if PLACES.is_match(format) {
        return Ok(pad_hashes(format, to_string(value)));
    }
    if let Some(caps) = WHOLE_PLACES_DECIMAL.captures(format) {
        return Ok(places_decimal(format, &caps, value));
    }
    if let Some(caps) = ZERO_THOUSANDS.captures(format) {
        if value < 0.0 {
            return Ok(format!("-{}", write_whole(format, -value)?));
        }
        return Ok(format!(
            "{}.{}",
            zero_thousands(&commaify(&to_string(value))),
            pad0(0.0, len(&group(&caps, 1)))
        ));
    }
    match format {
        "###,###" | "##,###" | "#,###" => {
            let grouped = commaify(&to_string(size));
            Ok(if grouped == "0" {
                String::new()
            } else {
                format!("{sign}{grouped}")
            })
        }
        _ if TRAILING_DECIMAL.is_match(format) => {
            let dot = last_index_of(format, '.');
            Ok(format!(
                "{}{}",
                write_whole(&head(format, dot), value)?,
                hashq(&tail(format, dot))
            ))
        }
        _ => Err(Unsupported),
    }
}

pub(super) fn write_num(format: &str, value: f64) -> Written {
    if is_int32(value) {
        write_whole(format, value)
    } else {
        write_fraction(format, value)
    }
}
