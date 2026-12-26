mod date;
mod eval;
mod general;
mod js_text;
mod number;
mod table;

use std::sync::LazyLock;

use regex::{Captures, Regex};

use self::js_text::index_of;
use crate::ingest::js_number::parse_number;

pub(crate) use self::general::general_number;
pub(crate) use self::table::FormatTable;

static CONDITION_START: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[=<>]").expect("valid pattern"));
static CONDITION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\[(=|>[=]?|<[>=]?)(-?[0-9]+(?:\.[0-9]*)?)\]").expect("valid pattern")
});
static ABSOLUTE_TIME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[HhMmSs\x{0E0A}\x{0E19}\x{0E17}]*\]").expect("valid pattern"));

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Value<'a> {
    Number(f64),
    Text(&'a str),
    Bool(bool),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum DateSystem {
    Excel1900,
    Excel1904,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Unsupported;

fn is_general_at(chars: &[char], at: usize) -> bool {
    chars.len() >= at + 7
        && chars[at..at + 7]
            .iter()
            .zip("general".chars())
            .all(|(c, want)| c.to_ascii_lowercase() == want)
}

fn is_general(format: &str) -> bool {
    is_general_at(&format.chars().collect::<Vec<_>>(), 0)
}

fn general(value: Value) -> String {
    match value {
        Value::Text(text) => text.to_owned(),
        Value::Bool(flag) => if flag { "TRUE" } else { "FALSE" }.into(),
        Value::Number(number) => general_number(number),
    }
}

fn is_date(format: &str) -> bool {
    let chars: Vec<char> = format.chars().collect();
    let size = chars.len();
    let at = |index: usize| chars.get(index).copied();
    let upper = |from: usize, count: usize| {
        chars
            .iter()
            .skip(from)
            .take(count)
            .collect::<String>()
            .to_uppercase()
    };
    let mut i = 0;
    while i < size {
        match chars[i] {
            'G' => {
                if is_general_at(&chars, i) {
                    i += 6;
                }
                i += 1;
            }
            '"' => {
                i += 1;
                while i < size && chars[i] != '"' {
                    i += 1;
                }
                i += 1;
            }
            '\\' | '_' => i += 2,
            '@' => i += 1,
            'B' | 'b' | 'M' | 'D' | 'Y' | 'H' | 'S' | 'E' | 'm' | 'd' | 'y' | 'h' | 's' | 'e'
            | 'g' => return true,
            'A' | 'a' | '上' => {
                if upper(i, 3) == "A/P" || upper(i, 5) == "AM/PM" || upper(i, 5) == "上午/下午"
                {
                    return true;
                }
                i += 1;
            }
            '[' => {
                let mut text = String::from('[');
                loop {
                    let current = at(i);
                    i += 1;
                    if current == Some(']') || i >= size {
                        break;
                    }
                    text.push(chars[i]);
                }
                if ABSOLUTE_TIME.is_match(&text) {
                    return true;
                }
            }
            '.' | '0' | '#' => loop {
                if i >= size {
                    break;
                }
                i += 1;
                match at(i) {
                    None => {}
                    Some(c) if "0#?.,E+-%".contains(c) => {}
                    Some('\\')
                        if at(i + 1) == Some('-')
                            && at(i + 2).is_none_or(|c| matches!(c, '0' | '#')) => {}
                    Some(_) => break,
                }
            },
            '?' => {
                i += 1;
                while at(i) == Some('?') {
                    i += 1;
                }
            }
            '*' => {
                i += 1;
                if matches!(at(i), Some(' ' | '*')) {
                    i += 1;
                }
            }
            '1'..='9' => {
                i += 1;
                while i < size && chars[i].is_ascii_digit() {
                    i += 1;
                }
            }
            _ => i += 1,
        }
    }
    false
}

fn split_sections(format: &str) -> Result<Vec<String>, Unsupported> {
    let chars: Vec<char> = format.chars().collect();
    let mut out = Vec::new();
    let mut quoted = false;
    let mut start = 0;
    let mut i = 0;
    while i < chars.len() {
        match chars[i] {
            '"' => quoted = !quoted,
            '_' | '*' | '\\' => i += 1,
            ';' => {
                out.push(chars[start..i].iter().collect());
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    out.push(chars[start.min(chars.len())..].iter().collect());
    if quoted {
        return Err(Unsupported);
    }
    Ok(out)
}

fn meets(value: f64, condition: Option<&Captures>) -> bool {
    let Some(condition) = condition else {
        return false;
    };
    let threshold: f64 = condition[2].parse().unwrap_or(f64::NAN);
    match &condition[1] {
        "=" => value == threshold,
        ">" => value > threshold,
        "<" => value < threshold,
        "<>" => value != threshold,
        ">=" => value >= threshold,
        "<=" => value <= threshold,
        _ => false,
    }
}

fn choose_section(format: &str, value: Value) -> Result<(usize, String), Unsupported> {
    let parts = split_sections(format)?;
    let count = parts.len();
    let last = &parts[count - 1];
    let has_text = index_of(last, "@") > -1;
    let sections = if count < 4 && has_text {
        count - 1
    } else {
        count
    };
    if count > 4 {
        return Err(Unsupported);
    }
    let Value::Number(number) = value else {
        let section = if count == 4 || has_text {
            last.clone()
        } else {
            "@".into()
        };
        return Ok((4, section));
    };
    let number = if number.is_finite() { number } else { 0.0 };
    let general = || "General".to_owned();
    let p = |index: usize| parts[index].clone();
    let four: [String; 4] = match (count, has_text) {
        (1, true) => [general(), general(), general(), p(0)],
        (1, false) => [p(0), p(0), p(0), "@".into()],
        (2, true) => [p(0), p(0), p(0), p(1)],
        (2, false) => [p(0), p(1), p(0), "@".into()],
        (3, true) => [p(0), p(1), p(0), p(2)],
        (3, false) => [p(0), p(1), p(2), "@".into()],
        _ => [p(0), p(1), p(2), p(3)],
    };
    let by_sign = if number > 0.0 {
        &four[0]
    } else if number < 0.0 {
        &four[1]
    } else {
        &four[2]
    };
    if !four[0].contains('[') && !four[1].contains('[') {
        return Ok((sections, by_sign.clone()));
    }
    if CONDITION_START.is_match(&four[0]) || CONDITION_START.is_match(&four[1]) {
        let first = CONDITION.captures(&four[0]);
        let second = CONDITION.captures(&four[1]);
        let chosen = if meets(number, first.as_ref()) {
            &four[0]
        } else if meets(number, second.as_ref()) {
            &four[1]
        } else if first.is_some() && second.is_some() {
            &four[2]
        } else {
            &four[1]
        };
        return Ok((sections, chosen.clone()));
    }
    Ok((sections, by_sign.clone()))
}

pub(crate) fn format(code: &str, value: Value, system: DateSystem) -> Result<String, Unsupported> {
    if is_general(code) {
        return Ok(general(value));
    }
    let (sections, section) = choose_section(code, value)?;
    if is_general(&section) {
        return Ok(general(value));
    }
    let value = match value {
        Value::Bool(flag) => Value::Text(if flag { "TRUE" } else { "FALSE" }),
        Value::Text("") => return Ok(String::new()),
        other => {
            let number = match other {
                Value::Number(number) => number,
                Value::Text(text) => parse_number(text),
                Value::Bool(_) => 0.0,
            };
            if number.is_nan() && section.contains('0') {
                return Ok("#NUM!".into());
            }
            if !number.is_finite() && section.contains('0') {
                return Ok("#DIV/0!".into());
            }
            other
        }
    };
    eval::eval(&section, value, system, sections)
}

#[cfg(test)]
mod tests {
    use super::{DateSystem, Value, format};
    use crate::ingest::js_number::parse_number;

    #[test]
    fn matches_sheetjs_format_text() {
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/data/ssf.json")).expect("json");
        let mut misses = Vec::new();
        let cases = cases.as_array().expect("cases");
        for case in cases {
            let code = case[0].as_str().expect("code");
            let raw = case[2].as_str().expect("value");
            let value = match case[1].as_str().expect("kind") {
                "n" if raw == "-0" => Value::Number(-0.0),
                "n" => Value::Number(parse_number(raw)),
                "b" => Value::Bool(raw == "true"),
                _ => Value::Text(raw),
            };
            let system = if case[3].as_bool().expect("system") {
                DateSystem::Excel1904
            } else {
                DateSystem::Excel1900
            };
            let want = case[4].as_str();
            let got = format(code, value, system).ok();
            if got.as_deref() != want {
                misses.push(format!("{code:?} {raw:?} want {want:?} got {got:?}"));
            }
        }
        assert!(
            misses.is_empty(),
            "{} of {} differ:\n{}",
            misses.len(),
            cases.len(),
            misses
                .iter()
                .take(60)
                .cloned()
                .collect::<Vec<_>>()
                .join("\n")
        );
    }
}
