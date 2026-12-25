use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use mappd_model::doc::{ElementId, ShapeKind};
use mappd_model::engine::{
    Action, EditError, Engine, EngineMode, ROWS_PAGE, RowBind, RowFilter, RowInfo, RowsPage,
    SelectIntent, Slice,
};
use mappd_theme::Theme;
use mappd_ui::menu::Place;
use rune::{TextEdit, Tx};

use crate::drag::{self, DRAG_START, Gap};

pub const VIEWPORT: &str = "elements-viewport";
pub const ROWS: &str = "elements-rows";
pub const SEARCH_INPUT: &str = "elements-search-input";
pub const RENAME_INPUT: &str = "rename-input";
pub const ROW_HEIGHT: f32 = 28.0;
pub const LIST_PAD: f32 = 4.0;

#[derive(Clone, Debug, PartialEq)]
pub enum PanelEvent {
    FocusSelection,
    OpenedMenu,
    Revealed,
    AssignKeys,
    ExportNames(RowFilter),
    Failed(EditError),
}

pub trait Host: 'static {
    fn panel(&self) -> &Panel;
    fn panel_mut(&mut self) -> &mut Panel;
    fn engine(&self) -> &dyn Engine;
    fn engine_mut(&mut self) -> &mut dyn Engine;
    fn theme(&self) -> &'static Theme;
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RowState {
    pub id: ElementId,
    pub name: String,
    pub selected: bool,
    pub visible: bool,
    pub locked: bool,
    pub bind: RowBind,
}

impl RowState {
    pub fn of(row: &RowInfo) -> RowState {
        RowState {
            id: row.id.clone(),
            name: row.name.clone(),
            selected: row.selected,
            visible: row.visible,
            locked: row.locked,
            bind: row.bind,
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct RowMenu {
    pub row: RowState,
    pub place: Place,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Rename {
    pub id: ElementId,
    pub name: String,
    pub active: Option<usize>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Fix {
    pub id: ElementId,
    pub name: String,
    pub issues: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Spot {
    pub target: ElementId,
    pub gap: Gap,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Press {
    pub id: ElementId,
    pub group: bool,
    pub start: f32,
    pub last: f32,
    pub dragging: bool,
    pub spot: Option<Spot>,
}

type CacheKey = (u64, u64, RowFilter);

#[derive(Default)]
struct RowCache {
    key: Option<CacheKey>,
    pages: HashMap<usize, RowsPage>,
}

pub struct Panel {
    pub(crate) search: TextEdit,
    pub(crate) kind: Option<ShapeKind>,
    pub(crate) issues_only: bool,
    pub(crate) unbound_only: bool,
    pub(crate) menu: Option<RowMenu>,
    pub(crate) renaming: Option<Rename>,
    pub(crate) draft: TextEdit,
    pub(crate) fix: Option<Fix>,
    pub(crate) focusing: bool,
    pub(crate) press: Option<Press>,
    pub(crate) viewport: [f32; 4],
    pub(crate) scroll: Rc<Cell<f32>>,
    pub(crate) hovered: Option<ElementId>,
    pub(crate) focused: Option<ElementId>,
    pub(crate) generation: Option<u64>,
    pub(crate) searched: String,
    stamp: u64,
    cache: RefCell<RowCache>,
    events: Vec<PanelEvent>,
}

impl Default for Panel {
    fn default() -> Panel {
        Panel::new()
    }
}

impl Panel {
    pub fn new() -> Panel {
        Panel {
            search: TextEdit::new(""),
            kind: None,
            issues_only: false,
            unbound_only: false,
            menu: None,
            renaming: None,
            draft: TextEdit::new(""),
            fix: None,
            focusing: false,
            press: None,
            viewport: [0.0; 4],
            scroll: Rc::new(Cell::new(0.0)),
            hovered: None,
            focused: None,
            generation: None,
            searched: String::new(),
            stamp: 0,
            cache: RefCell::new(RowCache::default()),
            events: Vec::new(),
        }
    }

    pub fn filter(&self) -> RowFilter {
        RowFilter {
            search: self.search.text.clone(),
            kinds: self.kind.into_iter().collect(),
            issues_only: self.issues_only,
            unbound_only: self.unbound_only,
        }
    }

    pub fn filtering(&self) -> bool {
        !self.search.text.is_empty() || self.kind.is_some() || self.issues_only || self.unbound_only
    }

    pub fn take_events(&mut self) -> Vec<PanelEvent> {
        std::mem::take(&mut self.events)
    }

    pub(crate) fn emit(&mut self, event: PanelEvent) {
        self.events.push(event);
    }

    pub(crate) fn touch(&mut self) {
        self.stamp += 1;
    }

    fn visible(&self) -> (usize, usize) {
        let top = (self.scroll.get() - LIST_PAD).max(0.0);
        let first = (top / ROW_HEIGHT) as usize;
        let last = ((top + self.viewport[3].max(ROW_HEIGHT)) / ROW_HEIGHT) as usize;
        (first, last)
    }

    fn fetch(&self, engine: &dyn Engine, page: usize) {
        let key = (
            engine
                .versions()
                .of(&[Slice::Doc, Slice::Rows, Slice::Selection]),
            self.stamp,
            self.filter(),
        );
        let mut cache = self.cache.borrow_mut();
        if cache.key.as_ref() != Some(&key) {
            cache.pages.clear();
            cache.key = Some(key);
        }
        if cache.pages.contains_key(&page) {
            return;
        }
        let filter = cache.key.as_ref().map(|k| k.2.clone()).unwrap_or_default();
        let (first, last) = self.visible();
        let keep = pages_for(first, last);
        cache.pages.retain(|at, _| *at == page || keep.contains(at));
        cache.pages.insert(page, engine.rows(&filter, page));
    }

    pub(crate) fn total(&self, engine: &dyn Engine) -> usize {
        self.fetch(engine, 0);
        self.cache
            .borrow()
            .pages
            .get(&0)
            .map_or(0, |page| page.total)
    }

    pub(crate) fn with_row<R>(
        &self,
        engine: &dyn Engine,
        index: usize,
        f: impl FnOnce(&RowInfo) -> R,
    ) -> Option<R> {
        let page = index / ROWS_PAGE;
        self.fetch(engine, page);
        let cache = self.cache.borrow();
        let page = cache.pages.get(&page)?;
        page.rows.get(index.checked_sub(page.start)?).map(f)
    }

    pub(crate) fn row(&self, engine: &dyn Engine, index: usize) -> Option<RowInfo> {
        self.with_row(engine, index, RowInfo::clone)
    }

    pub(crate) fn reset_filters(&mut self) {
        self.search = TextEdit::new("");
        self.kind = None;
        self.issues_only = false;
        self.unbound_only = false;
        self.touch();
    }
}

fn pages_for(first: usize, last: usize) -> Vec<usize> {
    let from = first / ROWS_PAGE;
    let to = from.max(first.max(last) / ROWS_PAGE);
    let lead = (from > 1).then_some(0);
    lead.into_iter()
        .chain(from.saturating_sub(1)..=to + 1)
        .collect()
}

pub fn row_key(index: usize) -> String {
    format!("elements-row-{index}")
}

pub(crate) fn read_only<H: Host>(s: &H) -> bool {
    s.engine().mode() != EngineMode::Ready
}

pub(crate) fn run<H: Host>(s: &mut H, action: Action) {
    let result = s.engine_mut().dispatch(action);
    let panel = s.panel_mut();
    panel.touch();
    if let Err(error) = result {
        panel.emit(PanelEvent::Failed(error));
    }
}

pub(crate) fn reveal_selected<H: Host>(s: &mut H, tx: &mut Tx) {
    let filter = s.panel().filter();
    if let Some(index) = s.engine().selected_row(&filter).index {
        tx.scroll_into_view(row_key(index));
    }
}

pub(crate) fn select<H: Host>(s: &mut H, intent: SelectIntent, tx: &mut Tx) {
    run(s, Action::Select(intent));
    reveal_selected(s, tx);
}

pub(crate) fn reset_scroll(tx: &mut Tx) {
    tx.scroll_to_y(VIEWPORT, 0.0);
}

pub(crate) fn commit_rename<H: Host>(s: &mut H) {
    let Some(rename) = s.panel_mut().renaming.take() else {
        return;
    };
    s.panel_mut().touch();
    if read_only(s) {
        return;
    }
    let name = mappd_names::names::clean_name(&s.panel().draft.text);
    if name.is_empty() || name == rename.name {
        return;
    }
    run(
        s,
        Action::Patch {
            ids: Some(vec![rename.id]),
            patch: mappd_model::engine::Patch {
                name: Some(name),
                ..Default::default()
            },
            label: "Rename".to_owned(),
            coalesce: None,
        },
    );
}

pub(crate) fn key_options<H: Host>(s: &H) -> Vec<String> {
    let panel = s.panel();
    match &panel.renaming {
        Some(rename) if panel.draft.text != rename.name => {
            s.engine().key_options(&rename.id, &panel.draft.text)
        }
        _ => Vec::new(),
    }
}

pub(crate) fn pick_key<H: Host>(s: &mut H, name: String) {
    let Some(rename) = s.panel_mut().renaming.take() else {
        return;
    };
    s.panel_mut().touch();
    if !read_only(s) {
        run(
            s,
            Action::RenameTo {
                id: rename.id,
                name,
            },
        );
    }
}

pub(crate) fn start_rename<H: Host>(s: &mut H, id: ElementId, name: String, tx: &mut Tx) {
    let panel = s.panel_mut();
    panel.draft = TextEdit::new(name.as_str());
    panel.renaming = Some(Rename {
        id,
        name,
        active: None,
    });
    panel.menu = None;
    panel.fix = None;
    panel.touch();
    tx.focus(RENAME_INPUT, false);
}

pub(crate) fn drag_move<H: Host>(s: &mut H, y: f32, tx: &mut Tx) {
    let Some(press) = s.panel_mut().press.as_mut() else {
        return;
    };
    press.last = y;
    if !press.dragging {
        if (y - press.start).abs() < DRAG_START {
            return;
        }
        press.dragging = true;
        s.panel_mut().touch();
    }
    place(s);
    let [_, top, _, height] = s.panel().viewport;
    let speed = drag::edge_speed(y, top, top + height);
    if speed != 0.0 {
        let at = (s.panel().scroll.get() + speed).max(0.0);
        tx.scroll_to_y(VIEWPORT, at);
    }
}

pub(crate) fn place<H: Host>(s: &mut H) {
    let panel = s.panel();
    let Some(press) = &panel.press else {
        return;
    };
    let [_, top, _, height] = panel.viewport;
    let y = press.last.min(top + height - 1.0).max(top);
    let content = y - top - LIST_PAD + panel.scroll.get();
    let count = panel.total(s.engine());
    let spot = drag::drop_gap(content, count, ROW_HEIGHT).and_then(|gap| {
        panel.row(s.engine(), gap.target).map(|row| Spot {
            target: row.id,
            gap,
        })
    });
    if let Some(press) = s.panel_mut().press.as_mut() {
        press.spot = spot;
    }
}

pub(crate) fn drag_end<H: Host>(s: &mut H, y: f32, cancelled: bool) {
    let dragged = s.panel().press.as_ref().is_some_and(|p| p.dragging);
    if dragged && !cancelled {
        if let Some(press) = s.panel_mut().press.as_mut() {
            press.last = y;
        }
        place(s);
    }
    let Some(press) = s.panel_mut().press.take() else {
        return;
    };
    s.panel_mut().touch();
    let frozen = read_only(s) || !s.panel().search.text.is_empty();
    if let (true, false, false, Some(spot)) = (dragged, cancelled, frozen, press.spot) {
        run(
            s,
            Action::Restack {
                id: press.id,
                target: spot.target,
                side: spot.gap.side,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::pages_for;

    #[test]
    fn pages_near_the_view_and_the_first_page_stay() {
        assert_eq!(pages_for(0, 10), vec![0, 1]);
        assert_eq!(pages_for(70, 90), vec![0, 1, 2]);
        assert_eq!(pages_for(64 * 5 + 3, 64 * 5 + 20), vec![0, 4, 5, 6]);
        assert_eq!(pages_for(64 * 5 + 60, 64 * 6 + 2), vec![0, 4, 5, 6, 7]);
    }
}
