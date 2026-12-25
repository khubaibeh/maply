const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE: i32 = DIGITS.len() as i32;

fn digit_at(key: &[u8], index: usize) -> i32 {
    key.get(index).map_or(0, |c| {
        DIGITS
            .iter()
            .position(|d| d == c)
            .map_or(-1, |at| at as i32)
    })
}

fn digit(value: i32) -> u8 {
    DIGITS[value as usize]
}

fn midpoint(a: &[u8], b: Option<&[u8]>, out: &mut Vec<u8>) {
    if let Some(b) = b {
        let mut n = 0;
        while n < b.len() && a.get(n).copied().unwrap_or(b'0') == b[n] {
            n += 1;
        }
        if n > 0 {
            out.extend_from_slice(&b[..n]);
            return midpoint(a.get(n..).unwrap_or(&[]), Some(&b[n..]), out);
        }
    }
    let da = digit_at(a, 0);
    let db = b.map_or(BASE, |b| digit_at(b, 0));
    if db - da > 1 {
        out.push(digit(((da + db) as f64 / 2.0 + 0.5).floor() as i32));
        return;
    }
    if let Some(b) = b
        && b.len() > 1
    {
        out.push(b[0]);
        return;
    }
    out.push(digit(da));
    midpoint(a.get(1..).unwrap_or(&[]), None, out);
}

fn text(bytes: Vec<u8>) -> String {
    bytes.into_iter().map(char::from).collect()
}

pub fn key_between(a: Option<&str>, b: Option<&str>) -> String {
    let mut out = Vec::new();
    midpoint(a.unwrap_or("").as_bytes(), b.map(str::as_bytes), &mut out);
    text(out)
}

fn suffixes(prefix: &str, count: usize) -> Vec<String> {
    let radix = (BASE - 2) as usize;
    let width = ((((count + 1) as f64).ln() / (radix as f64).ln()).ceil() as usize).max(1);
    (0..count)
        .map(|i| {
            let mut n = i;
            let mut key = vec![0u8; width];
            for slot in key.iter_mut().rev() {
                *slot = DIGITS[1 + n % radix];
                n /= radix;
            }
            let mut out = prefix.as_bytes().to_vec();
            out.extend(key);
            text(out)
        })
        .collect()
}

pub fn keys_between(a: Option<&str>, b: Option<&str>, count: usize) -> Vec<String> {
    let Some(b) = b else {
        return suffixes(a.unwrap_or("a"), count);
    };
    let mut keys = vec![String::new(); count];
    fill(a, b, 0, count, &mut keys);
    keys
}

fn fill(lo: Option<&str>, hi: &str, from: usize, to: usize, keys: &mut [String]) {
    if from >= to {
        return;
    }
    let mid = (from + to) >> 1;
    let key = key_between(lo, Some(hi));
    fill(lo, &key, from, mid, keys);
    fill(Some(&key), hi, mid + 1, to, keys);
    keys[mid] = key;
}
