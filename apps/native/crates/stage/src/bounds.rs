use kurbo::Rect;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct ContentBounds {
    edges: Option<Rect>,
}

fn grow(edges: Option<Rect>, by: Rect) -> Rect {
    match edges {
        None => by,
        Some(e) => Rect::new(
            e.x0.min(by.x0),
            e.y0.min(by.y0),
            e.x1.max(by.x1),
            e.y1.max(by.y1),
        ),
    }
}

fn leaves_edge(edges: Rect, before: Rect, after: Option<Rect>) -> bool {
    (before.x0 <= edges.x0 && after.is_none_or(|a| a.x0 > before.x0))
        || (before.y0 <= edges.y0 && after.is_none_or(|a| a.y0 > before.y0))
        || (before.x1 >= edges.x1 && after.is_none_or(|a| a.x1 < before.x1))
        || (before.y1 >= edges.y1 && after.is_none_or(|a| a.y1 < before.y1))
}

impl ContentBounds {
    pub fn scan(rects: impl IntoIterator<Item = Rect>) -> ContentBounds {
        ContentBounds {
            edges: rects
                .into_iter()
                .fold(None, |edges, r| Some(grow(edges, r))),
        }
    }

    pub fn place(&mut self, before: Option<Rect>, after: Option<Rect>) -> bool {
        if let (Some(before), Some(edges)) = (before, self.edges)
            && leaves_edge(edges, before, after)
        {
            return false;
        }
        if let Some(after) = after {
            self.edges = Some(grow(self.edges, after));
        }
        true
    }

    pub fn rect(&self) -> Option<Rect> {
        self.edges
    }
}
