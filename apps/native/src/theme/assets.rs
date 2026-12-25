pub const LOGO_SVG: &str = include_str!("../../assets/logo.svg");
pub const STARRY_NIGHT_DEMO: &[u8] = include_bytes!("../../assets/starry-night.bin");

pub const DROP_ICON_SVG: &str = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='{stroke}' stroke-width='1.75' stroke-linecap='round' stroke-linejoin='round'><path d='M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12'/></svg>";

pub fn drop_icon_svg(accent_hex: &str) -> String {
    DROP_ICON_SVG.replace("{stroke}", accent_hex)
}

pub const CURSOR_SIZE: f32 = 24.0;
pub const CURSOR_OVERSAMPLE: f32 = 3.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum CursorArt {
    Default,
    Plus,
    Pen,
    Text,
    Hand,
    Grabbing,
    AllScroll,
    ResizeHorizontal,
    ResizeVertical,
    ResizeDiagonalDown,
    ResizeDiagonalUp,
    Turn,
}

impl CursorArt {
    pub const ALL: [CursorArt; 12] = [
        CursorArt::Default,
        CursorArt::Plus,
        CursorArt::Pen,
        CursorArt::Text,
        CursorArt::Hand,
        CursorArt::Grabbing,
        CursorArt::AllScroll,
        CursorArt::ResizeHorizontal,
        CursorArt::ResizeVertical,
        CursorArt::ResizeDiagonalDown,
        CursorArt::ResizeDiagonalUp,
        CursorArt::Turn,
    ];

    pub fn svg(self) -> &'static str {
        match self {
            CursorArt::Default => include_str!("../../assets/cursors/cursor.svg"),
            CursorArt::Plus => include_str!("../../assets/cursors/cursor-plus.svg"),
            CursorArt::Pen => include_str!("../../assets/cursors/pen-nib.svg"),
            CursorArt::Text => include_str!("../../assets/cursors/cursor-text.svg"),
            CursorArt::Hand => include_str!("../../assets/cursors/hand.svg"),
            CursorArt::Grabbing => include_str!("../../assets/cursors/hand-grabbing.svg"),
            CursorArt::AllScroll => include_str!("../../assets/cursors/all-scroll.svg"),
            CursorArt::ResizeHorizontal => include_str!("../../assets/cursors/arrow-hor.svg"),
            CursorArt::ResizeVertical => include_str!("../../assets/cursors/arrow-vert.svg"),
            CursorArt::ResizeDiagonalDown => include_str!("../../assets/cursors/arrow-out-1.svg"),
            CursorArt::ResizeDiagonalUp => include_str!("../../assets/cursors/arrow-out-2.svg"),
            CursorArt::Turn => include_str!("../../assets/cursors/turn.svg"),
        }
    }

    pub fn hotspot(self) -> (f32, f32) {
        match self {
            CursorArt::Default => (5.0, 1.0),
            CursorArt::Pen => (0.0, 0.0),
            CursorArt::Hand => (10.0, 8.0),
            _ => (10.0, 10.0),
        }
    }
}

pub const PEN_CLOSE_BADGE: &str = r#"<circle cx="206" cy="206" r="34" fill="white" stroke="black" stroke-width="16"/>"#;
pub const PEN_CONTINUE_BADGE: &str = r#"<path d="M166 246L246 166" stroke="white" stroke-width="40" stroke-linecap="round"/><path d="M166 246L246 166" stroke="black" stroke-width="18" stroke-linecap="round"/>"#;
pub const PEN_LAST_BADGE: &str = r#"<path d="M166 236L206 186L246 236" fill="none" stroke="white" stroke-width="40" stroke-linejoin="round"/><path d="M166 236L206 186L246 236" fill="none" stroke="black" stroke-width="18" stroke-linejoin="round"/>"#;
pub const TURN_NE: &str = "matrix(-1 0 0 1 200 0)";
pub const TURN_SW: &str = "matrix(1 0 0 -1 0 200)";
pub const TURN_SE: &str = "matrix(-1 0 0 -1 200 200)";
