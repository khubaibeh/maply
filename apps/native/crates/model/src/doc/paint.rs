use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub struct Rgba {
    pub rgb: u32,
    pub alpha: Option<u8>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Paint {
    #[default]
    None,
    Color(Rgba),
}

#[derive(Debug, PartialEq, Eq)]
pub struct PaintError(pub String);

impl fmt::Display for PaintError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "not a paint: {:?}", self.0)
    }
}

impl std::error::Error for PaintError {}

impl Paint {
    pub const fn rgb(rgb: u32) -> Paint {
        Paint::Color(Rgba { rgb, alpha: None })
    }
}

impl FromStr for Paint {
    type Err = PaintError;

    fn from_str(s: &str) -> Result<Paint, PaintError> {
        if s == "none" {
            return Ok(Paint::None);
        }
        let err = || PaintError(s.to_owned());
        let digits = s.strip_prefix('#').ok_or_else(err)?;
        let lower_hex = digits
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if !lower_hex {
            return Err(err());
        }
        let value = u32::from_str_radix(digits, 16).map_err(|_| err())?;
        match digits.len() {
            6 => Ok(Paint::Color(Rgba {
                rgb: value,
                alpha: None,
            })),
            8 => Ok(Paint::Color(Rgba {
                rgb: value >> 8,
                alpha: Some((value & 0xff) as u8),
            })),
            _ => Err(err()),
        }
    }
}

impl fmt::Display for Paint {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Paint::None => f.write_str("none"),
            Paint::Color(Rgba { rgb, alpha: None }) => write!(f, "#{rgb:06x}"),
            Paint::Color(Rgba {
                rgb,
                alpha: Some(a),
            }) => write!(f, "#{rgb:06x}{a:02x}"),
        }
    }
}

impl Serialize for Paint {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for Paint {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Paint, D::Error> {
        let raw = String::deserialize(d)?;
        raw.parse().map_err(serde::de::Error::custom)
    }
}
