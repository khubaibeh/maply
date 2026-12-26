const MAC: bool = cfg!(any(target_os = "macos", target_os = "ios"));

pub(crate) const MOD: &str = if MAC { "⌘" } else { "Ctrl" };
pub(crate) const SHIFT: &str = if MAC { "⇧" } else { "Shift" };
pub(crate) const DELETE: &str = if MAC { "⌫" } else { "Del" };
pub(crate) const ALT: &str = if MAC { "⌥" } else { "Alt" };

pub(crate) fn combo(keys: &[&str]) -> String {
    keys.join(if MAC { "" } else { "+" })
}
