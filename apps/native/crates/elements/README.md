# mappd-elements

The left elements panel of the native app, as a rune widget. It reads and writes the document only through the engine contract in `mappd-model`.

The panel holds:

- the header, with the title and the names export button;
- the search field, the kind chips, and the issues and unbound chips;
- the issues bar;
- a virtual list of rows, with kind icons, names, search marks and issue marks;
- hide, lock and more tools on each row;
- selection: a click sets it, Shift extends it, Ctrl or Cmd toggles a row, Ctrl+A on a row selects every listed row;
- inline rename that follows the `mappd-names` rules, with the suggestion button and the key options list;
- row drag to restack, with the drop line and edge scroll;
- the row context menu, the fix menu and the empty states.

## API

| Item | Use |
| --- | --- |
| `Panel` | The panel state. Keep one in the app state. `Panel::new()` or `Panel::default()`. |
| `Host` | A trait for the app state: `panel`, `panel_mut`, `engine`, `engine_mut`, `theme`. |
| `view(&host) -> El` | Builds the panel. Give it a width; it fills the height. |
| `sync(&mut host, changes, tx)` | Call with the `Changes` from `Engine::take_changes`. It scrolls to a new selection, and back to the top on a new document or a new search. |
| `poll(&mut host, tx) -> bool` | Steps the edge scroll while a row drag runs. Returns `true` while it needs more frames. |
| `reveal(&mut host, tx)` | Shows and focuses the selected row. Clears the filters if they hide it. |
| `show_issues(&mut host, tx)` | Clears the filters and lists only rows with name issues. |
| `focus_search(tx)` | Focuses the search field. Bind it to `/`. |
| `Panel::take_events()` | Drains the `PanelEvent`s that the app must act on. |
| `Panel::filter()` | The `RowFilter` that the list shows now. |
| `issues::{check_draft, describe, issue_text, split}` | The name check text for rename fields and tips. |
| `VIEWPORT`, `ROWS`, `SEARCH_INPUT`, `RENAME_INPUT`, `row_key(i)` | Element keys, for focus, scroll and tests. |
| `ROW_HEIGHT`, `LIST_PAD`, `DRAG_START`, `SCROLL_EDGE`, `SCROLL_STEP`, `MOVING_OPACITY` | Layout and drag numbers. |

`PanelEvent` values:

- `FocusSelection`: the user picked the menu item that focuses the stage on the row.
- `OpenedMenu`: a row menu opened, so close other popups.
- `Revealed`: `reveal` ran.
- `AssignKeys`: open the assign keys panel.
- `ExportNames(RowFilter)`: export the names of the listed rows.
- `Failed(EditError)`: the engine refused an edit.

## Embed it in the app

```rust
struct App {
    elements: mappd_elements::Panel,
    engine: Box<dyn Engine>,
    scheme: Scheme,
}

impl mappd_elements::Host for App {
    fn panel(&self) -> &Panel { &self.elements }
    fn panel_mut(&mut self) -> &mut Panel { &mut self.elements }
    fn engine(&self) -> &dyn Engine { self.engine.as_ref() }
    fn engine_mut(&mut self) -> &mut dyn Engine { self.engine.as_mut() }
    fn theme(&self) -> &'static Theme { Theme::get(self.scheme) }
}

fn view(s: &App, _: &mut Cx<App>) -> El {
    row()
        .h_full()
        .child(mappd_elements::view(s).ml(shell::GUTTER).w(shell::LEFT - shell::GUTTER))
        .child(stage(s))
}

fn poll(s: &mut App, tx: &mut Tx) -> bool {
    let changes = s.engine.take_changes();
    mappd_elements::sync(s, changes, tx);
    for event in s.elements.take_events() {
        handle(s, event, tx);
    }
    mappd_elements::poll(s, tx)
}
```

Rules for the host:

1. Call `take_changes` and `sync` once per frame. The row cache keys on `Engine::versions`, and these move only on `take_changes`. `sync` also resets the scroll when `Engine::stamp` gives a new generation.
2. Call `poll` once per frame. Without it, the list does not scroll at the edges during a drag.
3. Drain `take_events` and act on each event.
4. Map `/` to `focus_search` when focus is outside a text field.

## Tests and snaps

- `cargo test -p mappd-elements` runs headless rune tests in `tests/panel.rs`. They drive a `TestEngine` built on `mappd-fake-engine`.
- `cargo run -p mappd-elements --example panel -- --snap <file.png> --scene <scene>` writes one PNG. The scenes are:
  - `sample-light`, `sample-dark`: the sample project;
  - `starry-light`, `starry-dark`: the starry-night demo, with 200k shapes.

## Web to Rust

| Web (`apps/web`) | Rust |
| --- | --- |
| `LeftPanel.tsx` | `view::view`, `panel::Panel` |
| `LeftPanel` header and export button | `view` head, `PanelEvent::ExportNames` |
| search box with `/` hint and clear | `view` search row, `focus_search` |
| kind filter chips, issues and unbound chips | `view` filters, `Panel::filter` |
| issues bar | `view` issues bar, `show_issues` |
| virtual row list | `virtual_rows` in `view` list, `row_key` |
| `ElementRow` | `view::row_view` |
| row issue mark and fix menu | `view::issue_mark`, `view::fix_menu` |
| row hide, lock and more tools | `view` row tools, `Patch` actions |
| selection clicks and Ctrl+A | `on_press_with` handlers, `SelectIntent` |
| selection sync from the stage | `sync`, `reveal` |
| `RenameInput` | `view::rename_view` |
| name issues and tip text | `issues::check_draft`, `issues::describe` |
| key options list | `view::key_list`, `Engine::key_options` |
| `dropSpot` and drop line | `drag::drop_gap`, `view::drop_line` |
| drag edge scroll | `drag::edge_speed`, `poll` |
| row context menu | `view::row_menu`, `view::menu_groups` |
| empty states | `view::empty` |
| `LeftPanel.play.test.ts` | `tests/panel.rs` |

## Behavior notes

- The search field is the kit `search_box` from `mappd-ui`.
- Row tools take no space unless the row has the pointer or the focus, or the tool stays on (a hidden or locked row).
- The suggestion button and the key options act on pointer down and keep the focus in the rename field, as the web does with `mousedown` and `preventDefault`.
- The Menu key and Shift+F10 open the row menu 24 points in from the row's left edge, under the row. The menu flips above the row when it has no room below.
- Menu key hints follow the platform: symbols on macOS, words such as `Ctrl+A` elsewhere.
- The row cache keeps only the pages near the visible range, as web `pagesFor` does, and rows build from borrowed data.
- The note icon selects its row on a click and starts a rename on a double click.

## Gaps

- Chips with counts of 1000 and up show a short label, because the kit `Chip` count prints the exact number.
- Some tips sit below their button, where the web puts them at the bottom end or the left.
- The engine answers at once, so the list never shows skeleton rows.
- Menu key hints show as text, not as key chips.
- Row tools show for any focus inside the row, where the web shows them only for a visible keyboard focus.
- The fix menu opens at the row's left edge, where the web opens it 24 points in.
