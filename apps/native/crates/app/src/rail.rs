use mappd_theme::layout::CssLayout;
use mappd_theme::{Icon, Theme, border, radius};
use mappd_tools::tool::Tool;
use mappd_ui::button::Button;
use mappd_ui::tip::TipSide;
use rune::{El, Tx, col, el};

use crate::state::App;

pub const RAIL_KEY: &str = "tool-rail";
pub const RAIL_LAYER: &str = "tool-rail-layer";
pub const RAIL_RIGHT: f32 = 10.0;
pub const RAIL_BUTTON: f32 = 30.0;
pub const RAIL_FILL: f32 = 0.72;
pub const RAIL_REST: f32 = 0.6;
pub const RAIL_RADIUS: f32 = 16.0;

pub struct Entry {
    pub tool: Tool,
    pub icon: Icon,
    pub label: &'static str,
    pub key: &'static str,
}

pub const ENTRIES: [Entry; 7] = [
    Entry {
        tool: Tool::Select,
        icon: Icon::Select,
        label: "Select",
        key: "V",
    },
    Entry {
        tool: Tool::Hand,
        icon: Icon::Hand,
        label: "Hand",
        key: "H",
    },
    Entry {
        tool: Tool::Rect,
        icon: Icon::Rect,
        label: "Rectangle",
        key: "R",
    },
    Entry {
        tool: Tool::Circle,
        icon: Icon::Circle,
        label: "Circle",
        key: "O",
    },
    Entry {
        tool: Tool::Path,
        icon: Icon::Path,
        label: "Path",
        key: "P",
    },
    Entry {
        tool: Tool::Text,
        icon: Icon::Text,
        label: "Text",
        key: "T",
    },
    Entry {
        tool: Tool::Image,
        icon: Icon::Image,
        label: "Image",
        key: "I",
    },
];

pub fn tool_key(tool: Tool) -> String {
    format!("tool-{}", tool.key())
}

pub fn layer(app: &App, t: &Theme) -> El {
    col()
        .key(RAIL_LAYER)
        .pin(None, Some(0.0), Some(RAIL_RIGHT), Some(0.0))
        .justify_center()
        .child(rail(app, t))
}

pub fn rail(app: &App, t: &Theme) -> El {
    let c = &t.colors;
    let current = app.tool();
    let read_only = app.read_only();
    let mut nav = col()
        .key(RAIL_KEY)
        .role("navigation")
        .label("Tools")
        .items_center()
        .gap(2.0)
        .padding(4.0)
        .radius(RAIL_RADIUS)
        .fill(c.raised.alpha(RAIL_FILL))
        .border_gradient(border::HAIRLINE, c.pop_top, c.pop_bot)
        .shadows(&t.shadows.pop)
        .opacity(RAIL_REST);
    for (index, entry) in ENTRIES.iter().enumerate() {
        if index == 2 {
            nav = nav.child(
                el().key("tool-sep")
                    .w(16.0)
                    .h(1.0)
                    .my(3.0)
                    .fill(c.border)
                    .a11y_hidden(),
            );
        }
        let tool = entry.tool;
        nav = nav.child(
            Button::icon(
                tool_key(tool),
                entry.icon,
                format!("{} ({})", entry.label, entry.key),
            )
            .pressed(current == tool)
            .disabled(tool.creating() && read_only)
            .tip(format!("{}  {}", entry.label, entry.key))
            .tip_side(TipSide::Left)
            .on_press(move |s: &mut App, _: &mut Tx| s.pick_tool(tool))
            .build(t)
            .w(RAIL_BUTTON)
            .min_w(RAIL_BUTTON)
            .h(RAIL_BUTTON)
            .radius(radius::LG),
        );
    }
    nav
}
