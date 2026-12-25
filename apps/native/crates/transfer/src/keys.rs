const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

pub(crate) fn sequential_keys(count: usize) -> impl Iterator<Item = String> {
    let radix = DIGITS.len() - 2;
    let mut width = 1;
    let mut reach = radix;
    while reach < count + 1 {
        reach = reach.saturating_mul(radix);
        width += 1;
    }
    (0..count).map(move |index| {
        let mut n = index;
        let mut key = vec![0u8; width];
        for slot in key.iter_mut().rev() {
            *slot = DIGITS[1 + n % radix];
            n /= radix;
        }
        format!("a{}", String::from_utf8_lossy(&key))
    })
}
