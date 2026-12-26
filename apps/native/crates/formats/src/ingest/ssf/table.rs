use std::collections::BTreeMap;

const BUILT_IN: [(i64, &str); 29] = [
    (0, "General"),
    (1, "0"),
    (2, "0.00"),
    (3, "#,##0"),
    (4, "#,##0.00"),
    (9, "0%"),
    (10, "0.00%"),
    (11, "0.00E+00"),
    (12, "# ?/?"),
    (13, "# ??/??"),
    (14, "m/d/yy"),
    (15, "d-mmm-yy"),
    (16, "d-mmm"),
    (17, "mmm-yy"),
    (18, "h:mm AM/PM"),
    (19, "h:mm:ss AM/PM"),
    (20, "h:mm"),
    (21, "h:mm:ss"),
    (22, "m/d/yy h:mm"),
    (37, "#,##0 ;(#,##0)"),
    (38, "#,##0 ;[Red](#,##0)"),
    (39, "#,##0.00;(#,##0.00)"),
    (40, "#,##0.00;[Red](#,##0.00)"),
    (45, "mm:ss"),
    (46, "[h]:mm:ss"),
    (47, "mmss.0"),
    (48, "##0.0E+0"),
    (49, "@"),
    (56, "\"上午/下午 \"hh\"時\"mm\"分\"ss\"秒 \""),
];

const DOLLARS: &str = "\"$\"#,##0_);\\(\"$\"#,##0\\)";
const DOLLARS_RED: &str = "\"$\"#,##0_);[Red]\\(\"$\"#,##0\\)";
const CENTS: &str = "\"$\"#,##0.00_);\\(\"$\"#,##0.00\\)";
const CENTS_RED: &str = "\"$\"#,##0.00_);[Red]\\(\"$\"#,##0.00\\)";

fn implicit(id: i64) -> Option<&'static str> {
    Some(match id {
        5 | 63 => DOLLARS,
        6 | 64 => DOLLARS_RED,
        7 | 65 => CENTS,
        8 | 66 => CENTS_RED,
        23..=26 => "General",
        27..=31 | 36 | 50..=58 | 71 | 72 => "m/d/yy",
        32..=35 => "h:mm:ss",
        41 => "_(* #,##0_);_(* (#,##0);_(* \"-\"_);_(@_)",
        42 => "_(\"$\"* #,##0_);_(\"$\"* (#,##0);_(\"$\"* \"-\"_);_(@_)",
        43 => "_(* #,##0.00_);_(* (#,##0.00);_(* \"-\"??_);_(@_)",
        44 => "_(\"$\"* #,##0.00_);_(\"$\"* (#,##0.00);_(\"$\"* \"-\"??_);_(@_)",
        59 => "0",
        60 => "0.00",
        61 => "#,##0",
        62 => "#,##0.00",
        67 => "0%",
        68 => "0.00%",
        69 => "# ?/?",
        70 => "# ??/??",
        73 => "d-mmm-yy",
        74 => "d-mmm",
        75 => "mmm-yy",
        76 => "h:mm",
        77 => "h:mm:ss",
        78 => "m/d/yy h:mm",
        79 => "mm:ss",
        80 => "[h]:mm:ss",
        81 => "mmss.0",
        _ => return None,
    })
}

fn default_map(id: i64) -> Option<i64> {
    Some(match id {
        5..=8 => id + 32,
        23..=26 | 82 => 0,
        27..=31 | 50..=58 | 71 | 72 => 14,
        59..=62 => id - 58,
        67 | 68 => id - 58,
        69 | 70 => id - 57,
        73..=75 => id - 58,
        76..=78 => id - 56,
        79..=81 => id - 34,
        _ => return None,
    })
}

fn default_text(id: i64) -> Option<&'static str> {
    Some(match id {
        5 | 63 => DOLLARS,
        6 | 64 => DOLLARS_RED,
        7 | 65 => CENTS,
        8 | 66 => CENTS_RED,
        41 => "_(* #,##0_);_(* \\(#,##0\\);_(* \"-\"_);_(@_)",
        42 => "_(\"$\"* #,##0_);_(\"$\"* \\(#,##0\\);_(\"$\"* \"-\"_);_(@_)",
        43 => "_(* #,##0.00_);_(* \\(#,##0.00\\);_(* \"-\"??_);_(@_)",
        44 => "_(\"$\"* #,##0.00_);_(\"$\"* \\(#,##0.00\\);_(\"$\"* \"-\"??_);_(@_)",
        _ => return None,
    })
}

#[derive(Clone, Debug)]
pub(crate) struct FormatTable {
    codes: BTreeMap<i64, String>,
}

impl FormatTable {
    pub(crate) fn new() -> Self {
        Self {
            codes: BUILT_IN
                .iter()
                .map(|&(id, code)| (id, code.to_owned()))
                .collect(),
        }
    }

    pub(crate) fn codes(&self) -> impl Iterator<Item = (i64, &str)> {
        self.codes.iter().map(|(&id, code)| (id, code.as_str()))
    }

    pub(crate) fn load(&mut self, code: &str, id: i64) {
        let code = if code == "d.m" { "d\\.m" } else { code };
        self.codes.insert(id, code.to_owned());
    }

    pub(crate) fn xlsx_code(&self, id: i64) -> &str {
        self.codes
            .get(&id)
            .map(String::as_str)
            .or_else(|| implicit(id))
            .unwrap_or("General")
    }

    pub(crate) fn xls_code(&self, id: i64) -> &str {
        self.codes
            .get(&id)
            .or_else(|| default_map(id).and_then(|other| self.codes.get(&other)))
            .map(String::as_str)
            .or_else(|| default_text(id))
            .unwrap_or("General")
    }
}
