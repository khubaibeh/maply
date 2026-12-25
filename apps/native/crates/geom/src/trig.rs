const TWO_OVER_PI: [i32; 66] = [
    0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62, 0x95993C, 0x439041, 0xFE5163,
    0xABDEBB, 0xC561B7, 0x246E3A, 0x424DD2, 0xE00649, 0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129,
    0xA73EE8, 0x8235F5, 0x2EBB44, 0x84E99C, 0x7026B4, 0x5F7E41, 0x3991D6, 0x398353, 0x39F49C,
    0x845F8B, 0xBDF928, 0x3B1FF8, 0x97FFDE, 0x05980F, 0xEF2F11, 0x8B5A0A, 0x6D1F6D, 0x367ECF,
    0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5, 0xF17B3D, 0x0739F7, 0x8A5292,
    0xEA6BFB, 0x5FB11F, 0x8D5D08, 0x560330, 0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3,
    0x91615E, 0xE61B08, 0x659985, 0x5F14A0, 0x68408D, 0xFFD880, 0x4D7327, 0x310606, 0x1556CA,
    0x73A8C9, 0x60E27B, 0xC08C6B,
];

const NPIO2_HW: [i32; 32] = [
    0x3FF921FB, 0x400921FB, 0x4012D97C, 0x401921FB, 0x401F6A7A, 0x4022D97C, 0x4025FDBB, 0x402921FB,
    0x402C463A, 0x402F6A7A, 0x4031475C, 0x4032D97C, 0x40346B9C, 0x4035FDBB, 0x40378FDB, 0x403921FB,
    0x403AB41B, 0x403C463A, 0x403DD85A, 0x403F6A7A, 0x40407E4C, 0x4041475C, 0x4042106C, 0x4042D97C,
    0x4043A28C, 0x40446B9C, 0x404534AC, 0x4045FDBB, 0x4046C6CB, 0x40478FDB, 0x404858EB, 0x404921FB,
];

const INVPIO2: f64 = f64::from_bits(0x3FE45F306DC9C883);
const PIO2_1: f64 = f64::from_bits(0x3FF921FB54400000);
const PIO2_1T: f64 = f64::from_bits(0x3DD0B4611A626331);
const PIO2_2: f64 = f64::from_bits(0x3DD0B4611A600000);
const PIO2_2T: f64 = f64::from_bits(0x3BA3198A2E037073);
const PIO2_3: f64 = f64::from_bits(0x3BA3198A2E000000);
const PIO2_3T: f64 = f64::from_bits(0x397B839A252049C1);

const PIO2: [f64; 8] = [
    f64::from_bits(0x3FF921FB40000000),
    f64::from_bits(0x3E74442D00000000),
    f64::from_bits(0x3CF8469880000000),
    f64::from_bits(0x3B78CC5160000000),
    f64::from_bits(0x39F01B8380000000),
    f64::from_bits(0x387A252040000000),
    f64::from_bits(0x36E3822280000000),
    f64::from_bits(0x3569F31D00000000),
];

const C1: f64 = f64::from_bits(0x3FA555555555554C);
const C2: f64 = f64::from_bits(0xBF56C16C16C15177);
const C3: f64 = f64::from_bits(0x3EFA01A019CB1590);
const C4: f64 = f64::from_bits(0xBE927E4F809C52AD);
const C5: f64 = f64::from_bits(0x3E21EE9EBDB4B1C4);
const C6: f64 = f64::from_bits(0xBDA8FAE9BE8838D4);

const S1: f64 = f64::from_bits(0xBFC5555555555549);
const S2: f64 = f64::from_bits(0x3F8111111110F8A6);
const S3: f64 = f64::from_bits(0xBF2A01A019C161D5);
const S4: f64 = f64::from_bits(0x3EC71DE357B1FE7D);
const S5: f64 = f64::from_bits(0xBE5AE5E68A2B9CEB);
const S6: f64 = f64::from_bits(0x3DE5D93A5ACFD57C);

const TWO24: f64 = 16777216.0;
const TWON24: f64 = 5.960464477539063e-8;
const JK: usize = 4;

fn high(x: f64) -> i32 {
    (x.to_bits() >> 32) as i32
}

fn kernel_sin(x: f64, y: f64, tail: bool) -> f64 {
    if high(x) & 0x7FFFFFFF < 0x3E400000 {
        return x;
    }
    let z = x * x;
    let v = z * x;
    let r = S2 + z * (S3 + z * (S4 + z * (S5 + z * S6)));
    if tail {
        x - ((z * (0.5 * y - v * r) - y) - v * S1)
    } else {
        x + v * (S1 + z * r)
    }
}

fn kernel_cos(x: f64, y: f64) -> f64 {
    let ix = high(x) & 0x7FFFFFFF;
    if ix < 0x3E400000 {
        return 1.0;
    }
    let z = x * x;
    let r = z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * C6)))));
    if ix < 0x3FD33333 {
        return 1.0 - (0.5 * z - (z * r - x * y));
    }
    let qx = if ix > 0x3FE90000 {
        0.28125
    } else {
        f64::from_bits(((ix - 0x00200000) as u32 as u64) << 32)
    };
    let iz = 0.5 * z - qx;
    let a = 1.0 - qx;
    a - (iz - (z * r - x * y))
}

fn dot(x: &[f64], f: &[f64], at: usize) -> f64 {
    x.iter()
        .enumerate()
        .fold(0.0, |fw, (j, xj)| fw + xj * f[at - j])
}

fn rem_pio2_large(x: &[f64], e0: i32) -> (i32, f64, f64) {
    let jx = x.len() - 1;
    let jv = ((e0 - 3) / 24).max(0);
    let mut q0 = e0 - 24 * (jv + 1);
    let jv = jv as usize;
    let mut f = [0.0; 20];
    for (i, slot) in f.iter_mut().enumerate().take(jx + JK + 1) {
        *slot = (jv + i)
            .checked_sub(jx)
            .map_or(0.0, |j| f64::from(TWO_OVER_PI[j]));
    }
    let mut q = [0.0; 20];
    for (i, slot) in q.iter_mut().enumerate().take(JK + 1) {
        *slot = dot(x, &f, jx + i);
    }
    let mut jz = JK;
    let mut iq = [0i32; 20];
    let (mut z, n, ih) = loop {
        let mut z = q[jz];
        for (i, j) in (1..=jz).rev().enumerate() {
            let fw = f64::from((TWON24 * z) as i32);
            iq[i] = (z - TWO24 * fw) as i32;
            z = q[j - 1] + fw;
        }
        z = libm::scalbn(z, q0);
        z -= 8.0 * (z * 0.125).floor();
        let mut n = z as i32;
        z -= f64::from(n);
        let mut ih = 0;
        if q0 > 0 {
            let i = iq[jz - 1] >> (24 - q0);
            n += i;
            iq[jz - 1] -= i << (24 - q0);
            ih = iq[jz - 1] >> (23 - q0);
        } else if q0 == 0 {
            ih = iq[jz - 1] >> 23;
        } else if z >= 0.5 {
            ih = 2;
        }
        if ih > 0 {
            n += 1;
            let mut carry = false;
            for slot in iq.iter_mut().take(jz) {
                let j = *slot;
                if carry {
                    *slot = 0xFFFFFF - j;
                } else if j != 0 {
                    carry = true;
                    *slot = 0x1000000 - j;
                }
            }
            match q0 {
                1 => iq[jz - 1] &= 0x7FFFFF,
                2 => iq[jz - 1] &= 0x3FFFFF,
                _ => {}
            }
            if ih == 2 {
                z = 1.0 - z;
                if carry {
                    z -= libm::scalbn(1.0, q0);
                }
            }
        }
        if z == 0.0 && iq[JK..jz].iter().fold(0, |acc, v| acc | v) == 0 {
            let k = 1 + (1..=JK).take_while(|&k| iq[JK - k] == 0).count();
            for i in jz + 1..=jz + k {
                f[jx + i] = f64::from(TWO_OVER_PI[jv + i]);
                q[i] = dot(x, &f, jx + i);
            }
            jz += k;
            continue;
        }
        break (z, n, ih);
    };
    if z == 0.0 {
        jz -= 1;
        q0 -= 24;
        while iq[jz] == 0 {
            jz -= 1;
            q0 -= 24;
        }
    } else {
        z = libm::scalbn(z, -q0);
        if z >= TWO24 {
            let fw = f64::from((TWON24 * z) as i32);
            iq[jz] = (z - TWO24 * fw) as i32;
            jz += 1;
            q0 += 24;
            iq[jz] = fw as i32;
        } else {
            iq[jz] = z as i32;
        }
    }
    let mut fw = libm::scalbn(1.0, q0);
    for i in (0..=jz).rev() {
        q[i] = fw * f64::from(iq[i]);
        fw *= TWON24;
    }
    let mut fq = [0.0; 20];
    for i in (0..=jz).rev() {
        fq[jz - i] = PIO2
            .iter()
            .zip(&q[i..=jz])
            .take(JK + 1)
            .fold(0.0, |fw, (p, qk)| fw + p * qk);
    }
    let head = fq[..=jz].iter().rev().fold(0.0, |fw, v| fw + v);
    let tail = fq[1..=jz].iter().fold(fq[0] - head, |fw, v| fw + v);
    if ih == 0 {
        (n & 7, head, tail)
    } else {
        (n & 7, -head, -tail)
    }
}

fn rem_pio2(x: f64) -> (i32, f64, f64) {
    let hx = high(x);
    let ix = hx & 0x7FFFFFFF;
    if ix < 0x4002D97C {
        let t = if ix == 0x3FF921FB { PIO2_2T } else { PIO2_1T };
        if hx > 0 {
            let mut z = x - PIO2_1;
            if ix == 0x3FF921FB {
                z -= PIO2_2;
            }
            let y0 = z - t;
            return (1, y0, (z - y0) - t);
        }
        let mut z = x + PIO2_1;
        if ix == 0x3FF921FB {
            z += PIO2_2;
        }
        let y0 = z + t;
        return (-1, y0, (z - y0) + t);
    }
    if ix <= 0x413921FB {
        let t = x.abs();
        let n = (t * INVPIO2 + 0.5) as i32;
        let fn_ = f64::from(n);
        let mut r = t - fn_ * PIO2_1;
        let mut w = fn_ * PIO2_1T;
        let mut y0 = r - w;
        if n >= 32 || ix == NPIO2_HW[(n - 1) as usize] {
            let j = ix >> 20;
            let drop = |y: f64| j - ((high(y) >> 20) & 0x7FF);
            if drop(y0) > 16 {
                let t = r;
                w = fn_ * PIO2_2;
                r = t - w;
                w = fn_ * PIO2_2T - ((t - r) - w);
                y0 = r - w;
                if drop(y0) > 49 {
                    let t = r;
                    w = fn_ * PIO2_3;
                    r = t - w;
                    w = fn_ * PIO2_3T - ((t - r) - w);
                    y0 = r - w;
                }
            }
        }
        let y1 = (r - y0) - w;
        return if hx < 0 { (-n, -y0, -y1) } else { (n, y0, y1) };
    }
    let e0 = (ix >> 20) - 1046;
    let low = x.to_bits() & 0xFFFF_FFFF;
    let mut z = f64::from_bits((((ix - (e0 << 20)) as u32 as u64) << 32) | low);
    let mut tx = [0.0; 3];
    for slot in tx.iter_mut().take(2) {
        *slot = f64::from(z as i32);
        z = (z - *slot) * TWO24;
    }
    tx[2] = z;
    let nx = tx.iter().rposition(|&v| v != 0.0).map_or(1, |i| i + 1);
    let (n, y0, y1) = rem_pio2_large(&tx[..nx], e0);
    if hx < 0 { (-n, -y0, -y1) } else { (n, y0, y1) }
}

pub(crate) fn sin(x: f64) -> f64 {
    let ix = high(x) & 0x7FFFFFFF;
    if ix <= 0x3FE921FB {
        return kernel_sin(x, 0.0, false);
    }
    if ix >= 0x7FF00000 {
        return f64::NAN;
    }
    let (n, y0, y1) = rem_pio2(x);
    match n & 3 {
        0 => kernel_sin(y0, y1, true),
        1 => kernel_cos(y0, y1),
        2 => -kernel_sin(y0, y1, true),
        _ => -kernel_cos(y0, y1),
    }
}

pub(crate) fn cos(x: f64) -> f64 {
    let ix = high(x) & 0x7FFFFFFF;
    if ix <= 0x3FE921FB {
        return kernel_cos(x, 0.0);
    }
    if ix >= 0x7FF00000 {
        return f64::NAN;
    }
    let (n, y0, y1) = rem_pio2(x);
    match n & 3 {
        0 => kernel_cos(y0, y1),
        1 => -kernel_sin(y0, y1, true),
        2 => -kernel_cos(y0, y1),
        _ => kernel_sin(y0, y1, true),
    }
}
