use mappd_names::names::ElementKind;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash)]
pub enum Tool {
    #[default]
    Select,
    Hand,
    Rect,
    Circle,
    Path,
    Text,
    Image,
}

impl Tool {
    pub const ALL: [Tool; 7] = [
        Tool::Select,
        Tool::Hand,
        Tool::Rect,
        Tool::Circle,
        Tool::Path,
        Tool::Text,
        Tool::Image,
    ];

    pub const fn key(self) -> &'static str {
        match self {
            Tool::Select => "select",
            Tool::Hand => "hand",
            Tool::Rect => "rect",
            Tool::Circle => "circle",
            Tool::Path => "path",
            Tool::Text => "text",
            Tool::Image => "image",
        }
    }

    pub const fn creating(self) -> bool {
        !matches!(self, Tool::Select | Tool::Hand)
    }

    pub const fn kind(self) -> Option<ElementKind> {
        match self {
            Tool::Select | Tool::Hand => None,
            Tool::Rect => Some(ElementKind::Rect),
            Tool::Circle => Some(ElementKind::Circle),
            Tool::Path => Some(ElementKind::Path),
            Tool::Text => Some(ElementKind::Text),
            Tool::Image => Some(ElementKind::Image),
        }
    }
}
