use std::sync::LazyLock;

use regex::Regex;

use super::date::{Calendar, Clock, DateCode, Part, parse_date_code, write_date};
use super::js_text::{char_at, index_of, len, substr, tail};
use super::number::write_num;
use super::{DateSystem, Unsupported, Value, general, is_date, is_general_at};
use crate::ingest::js_number::{parse_number, round, to_string};

static ABSOLUTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[[HhMmSs\x{0E0A}\x{0E19}\x{0E17}]*\]").expect("valid pattern"));
static CURRENCY: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\$([^-\[\]]*)").expect("valid pattern"));
static SUBSECOND: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\.0+$").expect("valid pattern"));

const NUMBER_MARKS: &str = "0#?.,E+-%";
const LITERALS: &str = ",$-+/():!^&'~{}<>=€acfijklopqrtuvwxzP";
const LAST_SERIAL: f64 = 2_958_465.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Literal,
    Placeholder,
    Marker,
    Space,
    Digits,
    Gone,
    General,
    Number,
    Question,
    Open,
    Close,
    Hijri,
    Date(Part),
}

#[derive(Clone, Debug)]
struct Token {
    kind: Kind,
    text: String,
}

impl Token {
    fn new(kind: Kind, text: impl Into<String>) -> Self {
        Self {
            kind,
            text: text.into(),
        }
    }

    fn gone() -> Self {
        Self::new(Kind::Gone, "")
    }

    fn is_number(&self) -> bool {
        matches!(self.kind, Kind::Number | Kind::Question)
    }
}

fn as_number(value: Value) -> f64 {
    match value {
        Value::Number(number) => number,
        Value::Text(text) => parse_number(text),
        Value::Bool(_) => f64::NAN,
    }
}

fn date_code(
    value: Value,
    system: DateSystem,
    calendar: Calendar,
) -> Result<Option<DateCode>, Unsupported> {
    match value {
        Value::Number(number) => Ok(parse_date_code(number, system, calendar)),
        _ => {
            let number = as_number(value);
            if number > LAST_SERIAL || number < 0.0 {
                Ok(None)
            } else {
                Err(Unsupported)
            }
        }
    }
}

fn part_of(mark: char) -> Part {
    match mark {
        'y' => Part::Year,
        'b' => Part::Buddhist,
        'm' => Part::Month,
        'M' => Part::Minute,
        'd' => Part::Day,
        'h' | 'H' => Part::Hour,
        's' => Part::Second,
        'e' => Part::Era,
        _ => Part::Gannen,
    }
}

fn lower_is(mark: char, wanted: char) -> bool {
    mark.to_lowercase().eq(std::iter::once(wanted))
}

fn upper_slice(text: &[char], at: usize, count: usize) -> String {
    text.iter()
        .skip(at)
        .take(count)
        .collect::<String>()
        .to_uppercase()
}

struct Scan {
    tokens: Vec<Token>,
    code: Option<DateCode>,
    clock: Clock,
}

enum Tokens {
    Done(Scan),
    Blank,
}

fn tokenize(
    format: &str,
    value: Value,
    system: DateSystem,
    sections: usize,
) -> Result<Tokens, Unsupported> {
    let chars: Vec<char> = format.chars().collect();
    let size = chars.len();
    let at = |index: usize| chars.get(index).copied();
    let mut out: Vec<Token> = Vec::new();
    let mut last = 't';
    let mut code: Option<DateCode> = None;
    let mut clock = Clock::TwentyFour;
    let mut i = 0;
    while i < size {
        let c = chars[i];
        match c {
            'G' => {
                if !is_general_at(&chars, i) {
                    return Err(Unsupported);
                }
                out.push(Token::new(Kind::General, "General"));
                i += 7;
            }
            '"' => {
                let mut text = String::new();
                i += 1;
                while i < size && chars[i] != '"' {
                    text.push(chars[i]);
                    i += 1;
                }
                out.push(Token::new(Kind::Literal, text));
                i += 1;
            }
            '\\' => {
                i += 1;
                let next = at(i);
                let kind = match next {
                    Some('(') => Kind::Open,
                    Some(')') => Kind::Close,
                    _ => Kind::Literal,
                };
                out.push(Token::new(kind, next.map(String::from).unwrap_or_default()));
                i += 1;
            }
            '_' => {
                out.push(Token::new(Kind::Literal, " "));
                i += 2;
            }
            '@' => {
                out.push(Token::new(Kind::Placeholder, ""));
                i += 1;
            }
            'B' | 'b' if matches!(at(i + 1), Some('1' | '2')) => {
                if code.is_none() {
                    let calendar = if at(i + 1) == Some('2') {
                        Calendar::Hijri
                    } else {
                        Calendar::Gregorian
                    };
                    code = date_code(value, system, calendar)?;
                    if code.is_none() {
                        return Ok(Tokens::Blank);
                    }
                }
                out.push(Token::new(
                    Kind::Hijri,
                    chars[i..i + 2].iter().collect::<String>(),
                ));
                last = c;
                i += 2;
            }
            'B' | 'M' | 'D' | 'Y' | 'H' | 'S' | 'E' | 'b' | 'm' | 'd' | 'y' | 'h' | 's' | 'e'
            | 'g' => {
                let c = c.to_ascii_lowercase();
                if as_number(value) < 0.0 {
                    return Ok(Tokens::Blank);
                }
                if code.is_none() {
                    code = date_code(value, system, Calendar::Gregorian)?;
                    if code.is_none() {
                        return Ok(Tokens::Blank);
                    }
                }
                let mut text = String::from(c);
                i += 1;
                while i < size && lower_is(chars[i], c) {
                    text.push(c);
                    i += 1;
                }
                let mut mark = c;
                if c == 'm' && lower_is(last, 'h') {
                    mark = 'M';
                }
                if mark == 'h' && clock == Clock::Twelve {
                    mark = 'h';
                } else if mark == 'h' {
                    mark = 'H';
                }
                out.push(Token::new(Kind::Date(part_of(mark)), text));
                last = mark;
            }
            'A' | 'a' | '上' => {
                if code.is_none() {
                    code = date_code(value, system, Calendar::Gregorian)?;
                }
                let pm = code.map(|code| code.hour >= 12.0);
                let mut token = Token::new(Kind::Marker, c);
                if upper_slice(&chars, i, 3) == "A/P" {
                    if let Some(pm) = pm {
                        token.text = if pm {
                            at(i + 2).map(String::from).unwrap_or_default()
                        } else {
                            c.into()
                        };
                    }
                    clock = Clock::Twelve;
                    i += 3;
                } else if upper_slice(&chars, i, 5) == "AM/PM" {
                    if let Some(pm) = pm {
                        token.text = if pm { "PM" } else { "AM" }.into();
                    }
                    i += 5;
                    clock = Clock::Twelve;
                } else if upper_slice(&chars, i, 5) == "上午/下午" {
                    if let Some(pm) = pm {
                        token.text = if pm { "下午" } else { "上午" }.into();
                    }
                    i += 5;
                    clock = Clock::Twelve;
                } else {
                    token.kind = Kind::Literal;
                    i += 1;
                }
                if code.is_none() && token.kind == Kind::Marker {
                    return Ok(Tokens::Blank);
                }
                out.push(token);
                last = c;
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
                if !text.ends_with(']') {
                    return Err(Unsupported);
                }
                if ABSOLUTE.is_match(&text) {
                    if code.is_none() {
                        code = date_code(value, system, Calendar::Gregorian)?;
                        if code.is_none() {
                            return Ok(Tokens::Blank);
                        }
                    }
                    last = char_at(&text, 1).unwrap_or('t');
                    out.push(Token::new(Kind::Date(Part::Absolute), text.to_lowercase()));
                } else if text.contains('$') {
                    let symbol = CURRENCY
                        .captures(&text)
                        .and_then(|caps| caps.get(1))
                        .map(|m| m.as_str())
                        .filter(|symbol| !symbol.is_empty())
                        .unwrap_or("$")
                        .to_owned();
                    if !is_date(format) {
                        out.push(Token::new(Kind::Literal, symbol));
                    }
                }
            }
            '.' if code.is_some() => {
                let mut text = String::from('.');
                i += 1;
                while i < size && chars[i] == '0' {
                    text.push('0');
                    i += 1;
                }
                out.push(Token::new(Kind::Date(Part::Second), text));
            }
            '.' | '0' | '#' => {
                let mut text = String::from(c);
                i += 1;
                while i < size && NUMBER_MARKS.contains(chars[i]) {
                    text.push(chars[i]);
                    i += 1;
                }
                out.push(Token::new(Kind::Number, text));
            }
            '?' => {
                let mut text = String::from('?');
                i += 1;
                while at(i) == Some('?') {
                    text.push('?');
                    i += 1;
                }
                out.push(Token::new(Kind::Question, text));
                last = '?';
            }
            '*' => {
                i += 1;
                if matches!(at(i), Some(' ' | '*')) {
                    i += 1;
                }
            }
            '(' | ')' => {
                let kind = match (sections, c) {
                    (1, _) => Kind::Literal,
                    (_, '(') => Kind::Open,
                    _ => Kind::Close,
                };
                out.push(Token::new(kind, c));
                i += 1;
            }
            '1'..='9' => {
                let mut text = String::from(c);
                i += 1;
                while i < size && chars[i].is_ascii_digit() {
                    text.push(chars[i]);
                    i += 1;
                }
                out.push(Token::new(Kind::Digits, text));
            }
            ' ' => {
                out.push(Token::new(Kind::Space, " "));
                i += 1;
            }
            '$' => {
                out.push(Token::new(Kind::Literal, "$"));
                i += 1;
            }
            _ => {
                if !LITERALS.contains(c) {
                    return Err(Unsupported);
                }
                out.push(Token::new(Kind::Literal, c));
                i += 1;
            }
        }
    }
    Ok(Tokens::Done(Scan {
        tokens: out,
        code,
        clock,
    }))
}

fn date_depth(tokens: &mut [Token]) -> (u8, i64) {
    let mut depth = 0;
    let mut subsecond = 0;
    let mut last = 't';
    for token in tokens.iter_mut().rev() {
        match token.kind {
            Kind::Date(Part::Hour) => {
                last = 'h';
                depth = depth.max(1);
            }
            Kind::Date(Part::Second) => {
                if let Some(found) = SUBSECOND.find(&token.text) {
                    subsecond = subsecond.max(len(found.as_str()) - 1);
                    depth = 4;
                }
                depth = depth.max(3);
                last = 's';
            }
            Kind::Date(Part::Day | Part::Year | Part::Era) => last = 'd',
            Kind::Date(Part::Minute) => {
                last = 'M';
                depth = depth.max(2);
            }
            Kind::Date(Part::Month) => {
                if last == 's' {
                    token.kind = Kind::Date(Part::Minute);
                    depth = depth.max(2);
                }
            }
            Kind::Date(Part::Absolute) => {
                let text = &token.text;
                if depth < 1 && text.contains(['H', 'h']) {
                    depth = 1;
                }
                if depth < 2 && text.contains(['M', 'm']) {
                    depth = 2;
                }
                if depth < 3 && text.contains(['S', 's']) {
                    depth = 3;
                }
            }
            _ => {}
        }
    }
    (depth, subsecond)
}

fn carry_time(code: &mut DateCode, depth: u8, subsecond: i64) -> Result<(), Unsupported> {
    let limit = match depth {
        1..=3 => 0.5,
        4 => {
            let scale = match subsecond {
                1 => 10.0,
                2 => 100.0,
                3 => 1000.0,
                _ => 0.0,
            };
            if scale > 0.0 {
                code.fraction = round(code.fraction * scale) / scale;
            }
            1.0
        }
        _ => return Ok(()),
    };
    if code.fraction >= limit {
        code.fraction = 0.0;
        code.second += 1.0;
    }
    if code.second >= 60.0 {
        code.second = 0.0;
        code.minute += 1.0;
    }
    if code.minute >= 60.0 {
        code.minute = 0.0;
        code.hour += 1.0;
    }
    if code.hour >= 24.0 {
        code.hour = 0.0;
        code.serial += 1.0;
        let mut next = parse_date_code(code.serial, DateSystem::Excel1900, Calendar::Gregorian)
            .ok_or(Unsupported)?;
        next.fraction = code.fraction;
        next.second = code.second;
        next.minute = code.minute;
        next.hour = code.hour;
        *code = next;
    }
    Ok(())
}

fn joins(tokens: &[Token], at: usize) -> bool {
    let token = &tokens[at];
    let next = tokens.get(at + 1);
    match token.kind {
        Kind::Question | Kind::Digits => true,
        Kind::Space | Kind::Literal
            if next.is_some_and(|next| {
                next.kind == Kind::Question || (next.kind == Kind::Literal && next.text == "/")
            }) =>
        {
            true
        }
        Kind::Literal => {
            token.text == "/"
                || (token.text == " " && next.is_some_and(|next| next.kind == Kind::Question))
        }
        _ => false,
    }
}

fn place_whole(tokens: &mut [Token], digits: &str) {
    let mut cursor = len(digits) - 1;
    let mut last = tokens.len();
    for index in (0..tokens.len()).rev() {
        if !tokens[index].is_number() {
            continue;
        }
        let width = len(&tokens[index].text);
        if cursor >= width - 1 {
            cursor -= width;
            tokens[index].text = substr(digits, cursor + 1, Some(width));
        } else if cursor < 0 {
            tokens[index].text.clear();
        } else {
            tokens[index].text = substr(digits, 0, Some(cursor + 1));
            cursor = -1;
        }
        tokens[index].kind = Kind::Literal;
        last = index;
    }
    if cursor >= 0 && last < tokens.len() {
        tokens[last].text = format!(
            "{}{}",
            substr(digits, 0, Some(cursor + 1)),
            tokens[last].text
        );
    }
}

fn place_decimal(tokens: &mut [Token], digits: &str, point: usize) {
    let digit_chars: Vec<char> = digits.chars().collect();
    let mut cursor = index_of(digits, ".") - 1;
    let mut last = tokens.len();
    for index in (0..=point).rev() {
        if !tokens[index].is_number() {
            continue;
        }
        let text = tokens[index].text.clone();
        let marks: Vec<char> = text.chars().collect();
        let mut j = if text.contains('.') && index == point {
            index_of(&text, ".") - 1
        } else {
            len(&text) - 1
        };
        let mut kept = tail(&text, j + 1);
        while j >= 0 {
            if cursor >= 0 && matches!(marks[j as usize], '0' | '#') {
                kept.insert(0, digit_chars[cursor as usize]);
                cursor -= 1;
            }
            j -= 1;
        }
        tokens[index].text = kept;
        tokens[index].kind = Kind::Literal;
        last = index;
    }
    if cursor >= 0 && last < tokens.len() {
        tokens[last].text = format!(
            "{}{}",
            substr(digits, 0, Some(cursor + 1)),
            tokens[last].text
        );
    }
    let mut cursor = index_of(digits, ".") + 1;
    for (offset, token) in tokens[point..].iter_mut().enumerate() {
        let open = matches!(token.kind, Kind::Number | Kind::Question | Kind::Open);
        if !open && offset != 0 {
            continue;
        }
        let text = std::mem::take(&mut token.text);
        let mut j = if text.contains('.') && offset == 0 {
            index_of(&text, ".") + 1
        } else {
            0
        };
        let mut kept = substr(&text, 0, Some(j));
        while j < len(&text) {
            if cursor < len(digits) {
                kept.push(digit_chars[cursor as usize]);
                cursor += 1;
            }
            j += 1;
        }
        token.text = kept;
        token.kind = Kind::Literal;
    }
}

pub(super) fn eval(
    format: &str,
    value: Value,
    system: DateSystem,
    sections: usize,
) -> Result<String, Unsupported> {
    let Scan {
        mut tokens,
        mut code,
        clock,
    } = match tokenize(format, value, system, sections)? {
        Tokens::Done(scan) => scan,
        Tokens::Blank => return Ok(String::new()),
    };
    let (depth, subsecond) = date_depth(&mut tokens);
    if let Some(code) = code.as_mut() {
        carry_time(code, depth, subsecond)?;
    }
    let mut pattern = String::new();
    let mut i = 0;
    while i < tokens.len() {
        match tokens[i].kind {
            Kind::Hijri => tokens[i] = Token::gone(),
            Kind::Date(Part::Gannen) => {}
            Kind::Date(part) => {
                let code = code.as_ref().ok_or(Unsupported)?;
                tokens[i].text = write_date(part, &tokens[i].text, code, subsecond, clock)?;
                tokens[i].kind = Kind::Literal;
            }
            Kind::Number | Kind::Question => {
                let mut next = i + 1;
                while next < tokens.len() && joins(&tokens, next) {
                    let joined = std::mem::replace(&mut tokens[next], Token::gone());
                    tokens[i].text.push_str(&joined.text);
                    next += 1;
                }
                pattern.push_str(&tokens[i].text);
                i = next - 1;
            }
            Kind::General => {
                tokens[i].kind = Kind::Literal;
                tokens[i].text = general(value);
            }
            _ => {}
        }
        i += 1;
    }
    if !pattern.is_empty() {
        let Value::Number(number) = value else {
            return Err(Unsupported);
        };
        let shown = if number < 0.0 && sections > 1 {
            -number
        } else {
            number
        };
        let mut digits = write_num(&pattern, shown)?;
        if shown < 0.0 && tokens.first().is_some_and(|t| t.kind == Kind::Literal) {
            digits = tail(&digits, 1);
            tokens[0].text.insert(0, '-');
        }
        let mut point = tokens.len();
        for (index, token) in tokens.iter().enumerate() {
            if token.kind == Kind::Literal {
                continue;
            }
            if token.kind == Kind::Placeholder {
                return Err(Unsupported);
            }
            if token.text.contains('.') {
                point = index;
                break;
            }
        }
        if !digits.contains('E') {
            if point == tokens.len() {
                place_whole(&mut tokens, &digits);
            } else {
                place_decimal(&mut tokens, &digits, point);
            }
        }
    }
    for index in 0..tokens.len() {
        if !tokens[index].is_number() {
            continue;
        }
        let number = match value {
            Value::Number(number) => number,
            _ => return Err(Unsupported),
        };
        let flip = sections > 1 && number < 0.0 && index > 0 && tokens[index - 1].text == "-";
        let shown = if flip { -number } else { number };
        tokens[index].text = write_num(&tokens[index].text, shown)?;
        tokens[index].kind = Kind::Literal;
    }
    Ok(tokens
        .iter()
        .map(|token| match (token.kind, value) {
            (Kind::Placeholder, Value::Number(number)) => to_string(number),
            (Kind::Placeholder, Value::Text(text)) => text.to_owned(),
            (Kind::Placeholder, Value::Bool(flag)) => if flag { "TRUE" } else { "FALSE" }.into(),
            _ => token.text.clone(),
        })
        .collect())
}
