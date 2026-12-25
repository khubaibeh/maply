# mappd-ui

The shared UI kit for the native mappd app. It runs on rune and takes every size, color, font, radius, shadow and motion value from `mappd-theme`.

## Components

| Module | Parts |
| --- | --- |
| `button` | `Button::text`, `Button::icon`, looks `Plain`/`Quiet`/`Solid`/`Outline`/`Danger`, `Size::Base`/`Small`, `Tone::Danger` for icons, pressed and disabled states |
| `segment` | `Segmented` (`Kind::Buttons`, `Kind::Tabs`) with a sliding pill, `arrow_group` with `ArrowButton` |
| `chip` | `Chip` with icon, label, count, `Accent::Issues`, pressed and disabled states |
| `switch` | `switch` with `SwitchState::Off`/`On`/`Mixed` |
| `kbd` | `kbd` key cap, `key_chips` row for menu hints |
| `tip` | `tip_look` (the `HelpLook` with web timing), the `Tip` trait (`.tip`, `.tip_on`), `tip_parts`, `key_chips` |
| `glyph` | `glyph(Icon)` and `glyph_sized`, all 82 icons, tinted by `.color()` |
| `focus` | `FocusRing::focus_ring_web` |
| `menu` | `Menu`, `MenuItem`, `Mark`, `ItemTone`, `MenuAction` (menu glyph map), `Place::Under`/`Place::Point`, `MenuSelect` |
| `field` | `Field` view, `FieldState` core, `FieldEvent`, `field_box` with `FieldLook`, `eval_number`, `step_option` |
| `search` | `search_box`, `project_input` |
| `dialog` | `Dialog`, `dialog_head`, `dialog_foot` with `FootKind` |
| `brand` | `brand(project, Access)`, `tint`, `fnv1a` |
| `bits` | `sep`, `hint_text`, `field_error`, `suggest_chip`, `suggestions`, `notice`, `badge`, `updating_pill`, `spinner`, `pulse`, `progress_bar`, `empty_icon`, `list_empty`, `num` |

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
| CMP-20 Tooltip | `components/Tips.ts`, `KeyChips.ts` | `tip::tip_look`, `Tip` |
| CMP-40 Field | `panels/Field.ts`, `panels/keyOptions.ts` | `field::Field`, `FieldState` |

## Usage

Set the tooltip look on every view run. Then build parts from the theme.

```rust
use mappd_theme::{Icon, Scheme, Theme};
use mappd_ui::button::{Button, Look};
use mappd_ui::tip::tip_look;
use rune::{Cx, El, row};

fn view(s: &App, cx: &mut Cx<App>) -> El {
    let t = Theme::get(s.scheme);
    cx.help_look(tip_look(t));
    row()
        .child(Button::icon("undo", Icon::Undo, "Undo  ⌘Z").on_press(|s: &mut App, _| s.undo()).build(t))
        .child(Button::text("export", "Export").look(Look::Solid).build(t))
}
```

A menu mounts while the app state says it is open. `close` runs on Escape, an outside click and after an item press. Focus goes back to the trigger.

```rust
use mappd_ui::menu::{Menu, MenuAction, MenuItem, Place};

if s.menu_open {
    root = root.child(
        Menu::new("row-menu", "Row actions", Place::Under { anchor: "more".into() }, |s: &mut App, _| s.menu_open = false)
            .item(MenuItem::action("copy", "Copy", MenuAction::Copy).hint("⌘C").on_press(|s: &mut App, _| s.copy()))
            .sep()
            .item(MenuItem::action("delete", "Delete", MenuAction::Delete).on_press(|s: &mut App, _| s.delete()))
            .build(t),
    );
}
```

For a context menu at a point, use `Place::Point { at: [x, y], above: row_top }`. The menu opens below the point and flips above `above` when it does not fit.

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
cargo run -p mappd-ui --example gallery -- --snap crates/ui/tests/data/gallery-light.png --scene light
```

Scenes: `light`, `dark`, `light-dialog`, `dark-dialog`. The snaps live in `tests/data`.

## Gaps against the web

- Tooltips take a side only. The web `down-start` and `down-end` alignments fall back to the centered side.
- The tooltip arrow is a triangle. The web draws a rotated square.
- Key caps in tooltips have a flat border. The web uses a gradient border.
- A menu or dialog modal takes the outside click. The web lets the click pass through to the page.
- Menus scale from their top left corner. The web sets the origin from the anchor point, so a flipped point menu grows from its bottom.
- The web turns off menu motion after keyboard input. Rune runs the motion every time.
- The pressed inset shadow stays on with keyboard focus. The web hides it under focus-visible.
- The search box ring under focus covers the border in `ff_ring`. The web paints the border in `ff_line` inside the ring.
- `MenuSelect` takes the trigger width as an argument. Rune cannot read an anchor's width, so the menu min width uses it.
- The brand hover cross-fades from the rest sticker to the peeled one. The web moves, clips and grows the flap as one motion.
- Button, switch, tooltip and brand literal colors and sizes live in this crate. The theme has no tokens for them yet.
