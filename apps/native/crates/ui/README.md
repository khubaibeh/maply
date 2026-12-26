# mappd-ui

The shared UI kit for the native mappd app. It runs on rune and takes every size, color, font, radius, shadow and motion value from `mappd-theme`.

## Components

| Module | Parts |
| --- | --- |
| `button` | `Button::text`, `Button::icon` (tip from its label, `no_tip` to drop it), `tip_side`, looks `Plain`/`Quiet`/`Solid`/`Outline`/`Danger`, `Size::Base`/`Small`, `Tone::Danger` for icons, pressed and disabled states |
| `segment` | `Segmented` (`Kind::Buttons`, `Kind::Tabs`) with a sliding pill, `Segment::icon`, `arrow_group` with `ArrowButton` |
| `chip` | `Chip` with icon, label, a short count label in the web `.n` look, `Accent::Issues`, `tip_side`, pressed and disabled states |
| `switch` | `switch` with `SwitchState::Off`/`On`/`Mixed` |
| `kbd` | `kbd` key cap, `tip_kbd` key cap for tooltips, `key_chips` row for menu hints |
| `keys` | `Platform` (`Mac`, `Other`, `current`) with `mod_key`, `shift_key`, `alt_key`, `delete_key` and `combo`, as web `ui/keys.ts` |
| `ui` | `Ui`, the root that owns tooltips, input kind (pointer or keys), hover and focus tracking |
| `tip` | the `Tip` trait (`.tip`, `.tip_on`), `TipSide` with start and end alignments, `tip_key`, `tip_parts`, `key_chips` |
| `glyph` | `glyph(Icon)` and `glyph_sized`, all 82 icons, tinted by `.color()` |
| `focus` | `FocusRing::focus_ring_web`, `pressed_inset` |
| `menu` | `Menu` (`header`, `sep`, `align`, `offset`, `width`, `focus_back`), `MenuItem` (`hint` text, `keys` chips), `Mark` (`Radio(checked)` gives role `menuitemradio` with a tick only when checked), `ItemTone`, `MenuAction` (menu glyph map), `Place::Under`/`Place::Point`, `Dismiss::Modal`/`Dismiss::PassThrough`, `MenuSelect` |
| `field` | `Field` view, `FieldState` core, `FieldEvent`, `field_box` with `FieldLook`, `eval_number`, `step_option` |
| `search` | `search_box`, `project_input` |
| `dialog` | `Dialog`, `dialog_head`, `dialog_foot` with `FootKind` |
| `brand` | `brand(key, project, Access)`, `tint`, `fnv1a` |
| `bits` | `sep`, `hint_text`, `field_error`, `suggest_chip`, `suggestions`, `notice` with `Lead::Icon` or `Lead::Pulse`, `badge`, `updating_pill` with its pulse, `spinner`, `pulse`, `progress_bar`, `empty_icon`, `list_empty`, `num` |

## Web to Rust

| Inventory | Web source | Rust |
| --- | --- | --- |
| CMP-01 Button | `ui/styles.ts` `btn` | `button::Button` |
| CMP-02 Icon button | `btn({ icon })` | `Button::icon` |
| CMP-03 Segmented control, tabs | `segmented`, `seg` | `segment::Segmented` |
| CMP-04 Arrow group | `arrows` | `segment::arrow_group`, `ArrowButton` |
| CMP-05 Icon | `components/Icon.ts` | `glyph::glyph` |
| CMP-05a Menu glyphs | `components/menuIcons.ts` | `menu::MenuAction::icon`, `tone` |
| CMP-06 Chip | `chip` | `chip::Chip` |
| CMP-07 Search box | `search` | `search::search_box` |
| CMP-08 Field box | `field` | `field::field_box` |
| CMP-09 Switch | `switch` | `switch::switch` |
| CMP-10 Menu popup | `menuPopup`, `menuItem`, `menuCheck`, `mounts.ts` | `menu::Menu`, `MenuItem` |
| CMP-11 MenuSelect | `components/MenuSelect.ts` | `menu::MenuSelect` |
| CMP-12 Dialog | `dialog`, `dialogHead`, `dialogFoot` | `dialog::Dialog`, `dialog_head`, `dialog_foot` |
| CMP-13 Notice | `notice` | `bits::notice` |
| CMP-14 Badge | `badge` | `bits::badge` |
| CMP-15 Updating pill | `updating` | `bits::updating_pill` |
| CMP-16 Spinner, progress, pulse | `spinner`, `progress`, `pulse` | `bits::spinner`, `progress_bar`, `pulse` |
| CMP-17 Empty list | `listEmpty` | `bits::list_empty`, `empty_icon` |
| CMP-18 Text bits | `sep`, `hintText`, `fieldError`, `suggest`, `num`, `projectInput` | `bits::*`, `search::project_input` |
| CMP-19 Brand mark | `components/brand.ts` | `brand::brand` |
| CMP-20 Tooltip | `components/Tips.ts`, `KeyChips.ts`, `ui/inputKind.ts` | `ui::Ui`, `tip::Tip` |
| CMP-40 Field | `panels/Field.ts`, `panels/keyOptions.ts` | `field::Field`, `FieldState` |

## Usage

Keep one `Ui` in the app state. Wrap the view in `Ui::view`. The root draws tooltips above the page and tracks pointer and key input. Parts work without it, but then show no tooltips, no brand lift and no search focus border.

Also pass window keys to `Ui::key` from `AppSpec::on_key` and return `false`. Rune runs the root key observers only while something has focus, so this is how an Escape with no focus hides a tooltip and still reaches the app.

```rust
on_key: Some(|s, event, tx| {
    s.ui.key(event, tx);
    false
}),
```

```rust
use mappd_theme::{Icon, Scheme, Theme};
use mappd_ui::button::{Button, Look};
use mappd_ui::ui::Ui;
use rune::{Cx, El, row};

struct App {
    ui: Ui,
    scheme: Scheme,
}

fn view(s: &App, cx: &mut Cx<App>) -> El {
    let t = Theme::get(s.scheme);
    s.ui.view(t, cx, |_| {
        row()
            .child(Button::icon("undo", Icon::Undo, "Undo  ⌘Z").on_press(|s: &mut App, _| s.undo()).build(t))
            .child(Button::text("export", "Export").look(Look::Solid).build(t))
    })
}
```

Any keyed element takes a tooltip with `.tip(text)` or `.tip_on(text, TipSide::DownStart)`. Two spaces split the label from its keys, as on the web. The tooltip reads its text from the anchor on each build, so a toggle that changes its tip updates the open tooltip. It closes when its anchor is not built, on a press, a wheel, Escape and window blur.

A menu mounts while the app state says it is open. `close` runs on Escape, an outside click and after an item press. Focus goes back to the trigger. After key input the menu opens and closes with no motion, as the web does.

```rust
use mappd_ui::menu::{Menu, MenuAction, MenuItem, Place};

if s.menu_open {
    root = root.child(
        Menu::new("row-menu", "Row actions", Place::Under { anchor: "more".into() }, |s: &mut App, _| s.menu_open = false)
            .item(MenuItem::action("copy", "Copy", MenuAction::Copy).keys([keys.mod_key(), "C"]).on_press(|s: &mut App, _| s.copy()))
            .sep()
            .item(MenuItem::action("delete", "Delete", MenuAction::Delete).on_press(|s: &mut App, _| s.delete()))
            .build(t),
    );
}
```

`keys` is a `Platform`, usually `Platform::current()`. `hint` shows plain text, as the top strip hints "50,000" and ".mappd, .svg" do. `keys` shows key chips, as the stage menu does. `header` adds a muted row that arrows skip, as "Recent" and "Color scheme" on the web. A menu sits 6 px under its anchor and aligns its start with it; `align(Align::End)` and `offset` change that. The popup grows to fit its widest row and is never narrower than 230 px.

For a context menu at a point, use `Place::Point { at: [x, y], above: row_top }`. The menu opens below the point and flips above `above` when it does not fit. It grows from the point.

`Dismiss::Modal` is the default. It matches the ui-kit `Menu` and `Select`: an outside press only closes the menu. The stage menu and the row menu on the web let the outside press through. Use `Dismiss::PassThrough { keep }` for them. `keep` names an element whose press does not close the menu, such as the menu anchor, and takes focus back on close. `focus_back(key)` sends focus to another element on close, as the web stage menu returns focus to the stage. `width(w)` gives the menu a fixed width, as the web stage menu has (256 px).

`MenuSelect` fills its parent. Size the parent, and the menu takes the trigger width from the last layout. It sits 4 px under the trigger; `align` picks the edge.

A field keeps its draft in a `FieldState` that the app owns. The app gets `FieldEvent`s and owns the value.

```rust
use mappd_ui::field::{Field, FieldEvent, FieldKind, Props};

Field::new("x", "X", Props::new(s.x.to_string(), FieldKind::Number))
    .tag("X")
    .unit("px")
    .build(t, &s.x_field, |s: &mut App| &mut s.x_field, |s: &mut App, event, _| match event {
        FieldEvent::Committed(v) | FieldEvent::Scrubbed { value: v, .. } => s.set_x(&v),
        FieldEvent::Undo => s.undo(),
        FieldEvent::Redo => s.redo(),
        FieldEvent::Leave => s.focus_stage(),
        FieldEvent::Drafted(_) | FieldEvent::Picked(_) => {}
    })
```

A dialog takes its parts in order and closes on Escape or a click on the scrim.

```rust
use mappd_ui::dialog::{Dialog, FootKind, dialog_foot, dialog_head};

Dialog::new("projects", "Projects")
    .part(dialog_head(t, "Projects", []))
    .part(body)
    .part(dialog_foot(t, FootKind::Confirm, [cancel, confirm]))
    .build(t, |s: &mut App, _| s.dialog = None)
```

## Gallery

`examples/gallery.rs` shows every part. Run it headless:

```sh
cargo run -p mappd-ui --example gallery -- --snap crates/ui/tests/data/gallery-light.png --scene light --prefer reduce-motion
```

Scenes: `light`, `dark`, `light-dialog`, `dark-dialog`, `light-hover`, `dark-hover`. The hover scenes focus an icon button from the keyboard, so its tooltip shows (start aligned in light, end aligned in dark), and hover the middle brand mark, so it shows the lifted sticker. The hover scenes also take `--at 1.0`. `--prefer reduce-motion` holds the spinners still, so each snap is byte-stable. The snaps live in `tests/data`.

## Notes on the rune port

- Tooltips are a layer of the `Ui` root, not rune's `help` tooltip. Rune's tooltip has no start or end alignment, draws a triangle arrow and has no gradient key caps. The layer anchors with `El::anchored`, reads the placed side with `memo::anchor_placement` and places the arrow from `memo::layout`.
- Pass-through menus use `El::on_any_press`. It sees each press in the window without taking it. The menu closes when the press lands outside it, and the press then reaches its target. Modal menus and dialogs use `modal_tx`, which matches the web `Menu`, `Select` and `<dialog closedby="any">`.
- The menu scale origin comes from `memo::anchor_placement` and `memo::layout_size`. On the first frame, before any layout exists, the menu predicts its height from its rows and its side from the window size.
- Input kind comes from `on_any_press` and `on_key_preview` on the root and on each menu, since a modal blocks the root observers. These observers never take the key, so one Escape hides a tooltip and closes the menu under it. Rune commits no view after a key or wheel handler that returns `false`, so the tip layer sits in a `RetainedRegion`, and a hide from those handlers calls `Tx::invalidate_region` on it. The segment pill and the switch also skip their motion after key input.
- Rune builds `virtual_rows` rows during layout, outside `Ui::view`, where `rune::provided` gives nothing. Tips and hover tracking there use the hub of the last `Ui::view`. They go in late sets that a new view build does not clear, so a commit that skips a versioned list keeps its row tips.
- The `Ui` root drops hover and focus marks for parts that leave the view, so a brand mark or search box that comes back starts clean. A key input skips the menu transition and makes the close instant with `Tx::instant`.
- The pressed inset is an overlay with `group_opacity` and `group_focus_within`. A hover group with no hit target holds it, so pointer hover does not hide it.
- The search box keeps its focus state in the `Ui` root through `on_focus_within_change_any`, and draws the `FieldLook::Focus` border and ring.
- An anchored column in rune takes its `min_w` as its width and measures row children by their widest part. The menu popup is a row around the item column, and a zero-height strut in the column holds the 230 px floor, so long rows widen the popup.
- The brand peel clips each layer with a square turned 45°, so its edge is the peel line. The square slides in and its content slides back on the same curve, so the cut moves while the art stays still.
