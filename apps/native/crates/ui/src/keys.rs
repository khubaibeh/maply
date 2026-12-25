#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    Mac,
    Other,
}

impl Platform {
    pub const fn current() -> Platform {
        if cfg!(target_os = "macos") {
            Platform::Mac
        } else {
            Platform::Other
        }
    }

    pub const fn mod_key(self) -> &'static str {
        match self {
            Platform::Mac => "⌘",
            Platform::Other => "Ctrl",
        }
    }

    pub const fn shift_key(self) -> &'static str {
        match self {
            Platform::Mac => "⇧",
            Platform::Other => "Shift",
        }
    }

    pub const fn delete_key(self) -> &'static str {
        match self {
            Platform::Mac => "⌫",
            Platform::Other => "Del",
        }
    }

    pub const fn alt_key(self) -> &'static str {
        match self {
            Platform::Mac => "⌥",
            Platform::Other => "Alt",
        }
    }

    pub fn combo(self, keys: &[&str]) -> String {
        keys.join(match self {
            Platform::Mac => "",
            Platform::Other => "+",
        })
    }
}
