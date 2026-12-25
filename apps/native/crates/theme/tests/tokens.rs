use std::collections::BTreeMap;

use mappd_theme::{COLOR_NAMES, Css, CursorArt, DARK_COLORS, Icon, LIGHT_COLORS, Palette};

fn web_css() -> String {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../web/src/tailwind.css");
    std::fs::read_to_string(path).expect("apps/web/src/tailwind.css is readable")
}

fn block<'a>(css: &'a str, start: &str) -> &'a str {
    let at = css
        .rfind(start)
        .unwrap_or_else(|| panic!("{start} block exists"));
    let open = at + css[at..].find('{').expect("block opens");
    let mut depth = 0;
    for (i, c) in css[open..].char_indices() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &css[open + 1..open + i];
                }
            }
            _ => {}
        }
    }
    panic!("{start} block closes")
}

fn vars(text: &str) -> BTreeMap<String, String> {
    text.split(';')
        .filter_map(|decl| {
            let decl = decl.trim();
            let rest = decl.rsplit_once("--").map(|(_, r)| r)?;
            let (name, value) = rest.split_once(':')?;
            Some((name.trim().to_owned(), value.trim().to_owned()))
        })
        .collect()
}

fn literal(value: &str) -> Option<Css> {
    if value == "transparent" {
        return Some(Css::TRANSPARENT);
    }
    if let Some(hex) = value.strip_prefix('#')
        && hex.len() == 6
    {
        return u32::from_str_radix(hex, 16).ok().map(Css::hex);
    }
    let inner = value.strip_prefix("rgba(")?.strip_suffix(')')?;
    let parts: Vec<&str> = inner.split(',').map(str::trim).collect();
    let [r, g, b, a] = parts.as_slice() else {
        return None;
    };
    Some(Css::rgba(
        r.parse().ok()?,
        g.parse().ok()?,
        b.parse().ok()?,
        a.parse().ok()?,
    ))
}

fn check(scheme: &str, palette: &Palette<Css>, expected: &BTreeMap<String, Css>) {
    for (web, css) in expected {
        let name = web.replace('-', "_");
        let got = palette
            .get(&name)
            .unwrap_or_else(|| panic!("--{web} has no Rust token {name}"));
        assert_eq!(got.rgb, css.rgb, "{scheme} --{web}");
        assert!(
            (got.alpha - css.alpha).abs() < 1e-6,
            "{scheme} --{web} alpha"
        );
    }
}

#[test]
fn every_web_color_var_has_a_token_in_both_schemes() {
    let css = web_css();
    let light = vars(block(&css, "\n:root {"));
    let dark = vars(block(&css, ":root[data-theme=\"dark\"] {"));
    let light_colors: BTreeMap<String, Css> = light
        .iter()
        .filter_map(|(k, v)| literal(v).map(|c| (k.clone(), c)))
        .collect();
    let dark_colors: BTreeMap<String, Css> = light_colors
        .iter()
        .map(|(k, c)| {
            (
                k.clone(),
                dark.get(k).and_then(|v| literal(v)).unwrap_or(*c),
            )
        })
        .collect();
    assert!(
        light_colors.len() >= 60,
        "found {} web colors",
        light_colors.len()
    );
    check("light", &LIGHT_COLORS, &light_colors);
    check("dark", &DARK_COLORS, &dark_colors);
    assert_eq!(COLOR_NAMES.len(), light_colors.len() + 2);
}

#[test]
fn icons_and_cursors_are_complete() {
    assert_eq!(Icon::ALL.len(), 82);
    assert!(Icon::ALL.iter().all(|i| !i.paths().is_empty()));
    assert_eq!(CursorArt::ALL.len(), 12);
    assert!(CursorArt::ALL.iter().all(|c| c.svg().starts_with("<svg")));
}
