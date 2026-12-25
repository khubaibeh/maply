mod drag;
pub mod issues;
mod keys;
mod look;
mod panel;
mod view;

use mappd_model::engine::{Changes, Slice};
use rune::Tx;

pub use drag::{DRAG_START, MOVING_OPACITY, SCROLL_EDGE, SCROLL_STEP};
pub use panel::{
    Host, LIST_PAD, Panel, PanelEvent, RENAME_INPUT, ROW_HEIGHT, ROWS, SEARCH_INPUT, VIEWPORT,
    row_key,
};
pub use view::view;

pub fn sync<H: Host>(host: &mut H, changes: Changes, tx: &mut Tx) {
    let generation = host.engine().stamp().generation;
    let panel = host.panel_mut();
    if panel
        .generation
        .replace(generation)
        .is_some_and(|seen| seen != generation)
    {
        panel.touch();
        panel::reset_scroll(tx);
    }
    if panel.searched != panel.search.text {
        panel.searched.clone_from(&panel.search.text);
        panel::reset_scroll(tx);
    }
    if changes.contains(Slice::Selection) {
        panel::reveal_selected(host, tx);
    }
}

pub fn reveal<H: Host>(host: &mut H, tx: &mut Tx) {
    let filter = host.panel().filter();
    let listed = host.engine().selected_row(&filter).index.is_some();
    let panel = host.panel_mut();
    panel.menu = None;
    panel.renaming = None;
    panel.fix = None;
    panel.focusing = true;
    if !listed {
        panel.reset_filters();
        panel::reset_scroll(tx);
    }
    panel.emit(PanelEvent::Revealed);
    panel::reveal_selected(host, tx);
}

pub fn show_issues<H: Host>(host: &mut H, tx: &mut Tx) {
    let panel = host.panel_mut();
    panel.reset_filters();
    panel.issues_only = true;
    panel.menu = None;
    panel.renaming = None;
    panel.fix = None;
    panel::reset_scroll(tx);
}

pub fn focus_search(tx: &mut Tx) {
    tx.focus(SEARCH_INPUT, true);
}

pub fn poll<H: Host>(host: &mut H, tx: &mut Tx) -> bool {
    let Some(y) = host
        .panel()
        .press
        .as_ref()
        .filter(|p| p.dragging)
        .map(|p| p.last)
    else {
        return false;
    };
    panel::drag_move(host, y, tx);
    tx.wake_after(std::time::Duration::ZERO);
    true
}
