# Components

Shared building blocks. All class recipes live in `apps/web/src/ui/styles.ts`; colors refer to TOK- ids in tokens.md. Screen-specific parts live in screens.md.

## CMP-01 Button (`ui/styles.ts:11-159`)

- Props: `size` base | small, `look` plain | quiet | solid | danger | outline, `icon` (icon only), `danger` (icon only danger tint).
- Base: inline flex, centered, gap 6px, h 28px, min w 28px, px 10px, 1px transparent border, radius 6px, transparent bg, `--text`, 500 weight, no wrap. Transition bg and color 120ms `--ease`.
- States: hover bg `--hover`; active bg `--active`; pressed (`aria-pressed` or `.on`) bg `linear-gradient(180deg, --active, --hover)` + inset `0 1px 2px var(--lo)` (shadow hidden when focus visible); disabled opacity 0.4; focus ring `0 0 0 2px var(--chrome), 0 0 0 3.5px var(--ff-line)`.
- Small: h 24px, min w 24px, px 8px, gap 5px, radius 5px, 12px text.
- Icon only: w 28px (small 22×22), no padding or border, color `--text-2` (hover `--text`), disabled color `--faint` at full opacity. Danger icon: `--bad`.
- Quiet: color `--text-2`, hover `--text`.
- Solid light: fill `linear-gradient(#262626, #1a1a1a)`, border gradient `#5a5a5a → #1a1a1a`, shadow `0 1px 2px rgba(0,0,0,.14)`, white text; hover fill `#333333 → #262626`, border `#666666 → #262626`. Solid dark: fill `#f7f7f7 → #e8e8e8`, border `#ffffff → #cfcfcf`, text `#111111`, shadow `0 1px 2px rgba(0,0,0,.45)`; hover fill `#e6e6e6 → #d6d6d6`, border `#f2f2f2 → #bdbdbd`.
- Outline light: fill `#ffffff → #fafafa`, border `#e6e6e6 → #cdcdcd`, shadow `0 1px 2px rgba(0,0,0,.06)`; hover fill `#f7f7f7 → #f2f2f2`, border `#e0e0e0 → #c6c6c6`. Outline dark: fill `#2b2b2b → #242424`, border `#555555 → #2a2a2a`; hover fill `#333333 → #2b2b2b`, border `#5e5e5e → #303030`.
- Danger light: fill `#e5484d → #db3b40`, border `#f3878a → #db3b40`, shadow `.12`; hover fill `#d63f44 → #cc3237`, border `#ea7d80 → #cc3237`. Danger dark: fill `#cf4348 → #c23a3f`, border `#e87a7e → #c23a3f`, white text.
- Solid, outline, danger disabled: bg `--hover`, inset 1px `--border`, text `--faint`, opacity 1.

## CMP-02 Segment control (`ui/styles.ts:161-174, 400-415`)

- Tray: grid of equal columns, gap 3px, padding 3px, radius 9px, bg `--tray`, inset 1px `--tray-edge`. A sliding pill (`::before`) sits under the pressed child; width `(100% - 6px - (n-1)*3px)/n`, border `--seg-bw` `--seg-on-border`, radius 6px, bg `--seg-on`, shadow `--seg-on-shadow`; slides with `--dur-slide` (no motion under `key-input`). Hidden when no child is pressed. Supports 2–4 children.
- Segment button: h 24px, 12px text, `--text-2`, pressed `--text`.
- Arrow segment (`btnArrow`): h 26px, hover gets the pill look.

## CMP-03 Screen tab (`ui/styles.ts:417-427`)

- h 24px, px 10px, 13px 500, `--text-2`; selected `--text`; lives in a CMP-02 tray (Canvas | Names).

## CMP-04 Kbd (`ui/styles.ts:206-222`)

- min 18×18px, px 5px, radius 4px, face `--kbd-face` with border gradient `--key-top → --key-bot`, `--text-2`, 11px 500, tabular nums.
- CMP-04a KeyChips (`components/KeyChips.ts`): row of kbd, gap 3px, pushed right (`ml-auto`, pl 16px), hidden from screen readers.

## CMP-05 Icon (`components/Icon.ts`)

- 24×24 viewBox, no fill, `currentColor` stroke 1.75, round caps and joins, 14px box. `iconNode` builds the same SVG imperatively for stage DOM.
- Names (88): select hand rect circle path text image undo redo sun moon monitor chevron chevronRight search eye eyeOff lock unlock plus minus fit alignLeft alignCenter alignRight alignTop alignMiddle alignBottom front forward backward back warn alert info panelRight more trash copy file filePlus folder download upload grid keyboard magnet close check crop replace tab link unlink pencil rotate rotateBack wand map star sheet clipboard duplicate crosshair listChecks pipette scissors done enter circleCheck shapes minimize moveLeft moveRight arrowUp arrowDown layers fileX maximize refresh cornerDownRight circleDashed. Path data per name in `Icon.ts`.
- CMP-05a Menu glyphs (`components/menuIcons.ts:5-60`): menu item id → icon (cut scissors, copy copy, paste clipboard, duplicate duplicate, delete trash, front/forward/backward/back, rotateRight rotate, rotateLeft rotateBack, resetRotation replace, zoom fit, reveal/focus crosshair, selectAll listChecks, selectType shapes, editPoints path, done done, rename pencil, fixNames wand, assignKeys link, point items pt-*). Lock, hide and bindable flip icon by label. Danger items: delete, deleteFit, pt-delete. No icon → empty 14px check slot.

## CMP-06 Chip (`ui/styles.ts:326-339`)

- h 24px, min w 26px (26px square with only an icon), px 8px, radius 6px, `--text-2` 12px 500. Hover `--hover`/`--text`. Pressed = button pressed look. Disabled opacity .35. Count `.n` muted tabular. `.issues` tints icon and count `--warn`.

## CMP-07 Search box (`ui/styles.ts:341-357`)

- h 26px, pl 8px pr 4px, gap 8px, radius 6px, `--fface` with gradient border `--f-top → --f-bot`, inset `0 1px 1px var(--f-in)`. Focus: border `--ff-line`, ring 3px `--ff-ring`. Muted icon. Native search cancel hidden. Default margin 0 10px 8px.

## CMP-08 Field box (`ui/styles.ts:359-385`)

- See CMP-40 in screens.md for behavior. h 26px, px 8px, 12px. Area variant h auto, padding 7px 10px, 13px.

## CMP-09 Switch (`ui/styles.ts:387-398`)

- Track 30×18px, full radius, bg `--border-strong`; on state fades in `radial-gradient(120% 150% at 50% -15%, --ink-top, --ink-bot 72%)`. Knob 14px at 2px inset, `radial-gradient(circle at 35% 30%, --knob-a, --knob-b)` (on: `--knob-on-a/b`), shadow `0 1px 2px rgba(0,0,0,.25)`, moves 12px. Duration `--dur-toggle`. Used by `.pt-toggle[aria-pressed]` and `.bind-toggle[aria-checked]`.

## CMP-10 Menu popup (`ui/styles.ts:429-469`)

- Positioner z 50. Popup min w 230px, padding 4px, radius 12px, bg `--raised` with border gradient `--pop-top → --pop-bot`, shadow `--sh-pop`. Opens and closes with opacity + `scale(0.96)` over `--dur-pop` from the anchor side (`--transform-origin`).
- Item: h 28px, px 8px, gap 8px, radius 6px; highlighted bg `--hover`; disabled `--faint`; icon muted; `.hint` (shortcut text) muted 12px right. Danger: `--bad` text and icon.
- Check slot: 14px wide.
- Select menu: min w = anchor width, max w 320px, max h `min(320px, available - 8px)`, scrolls; item text ellipsis.

## CMP-11 MenuSelect (`components/MenuSelect.ts`)

- Props: select parts (`makeSelect` from `@effect/ui-kit`), `label`, `items {value,label}`. Trigger is a CMP-08 field button (pl 8px pr 6px, pointer, open state = focus look), value ellipsis, chevron icon. Popup CMP-10 with a check on the picked item.

## CMP-12 Dialog (`ui/styles.ts:471-509`)

- Native `<dialog>` modal. Width `min(720px, 100% - 48px)` by default, max h `100% - 96px`, radius 14px, bg `--raised` with border gradient `--pop-top → --pop-bot`, shadow `--sh-dlg`. Opens with `pop-in` 160ms `--ease` (fade only under reduced motion). Backdrop `--scrim`, `fade-in` 140ms.
- Head: padding 14px 12px 10px 18px, gap 8px, h2 15px 600.
- Foot: padding 12px 14px 12px 18px, top border, bg `--surface`; confirm variant justifies end.

## CMP-13 Notice (`ui/styles.ts:249-258`)

- Inline pill h 30px, pl 10px pr 3px, gap 8px, 1px `--border`, radius 8px, bg `--surface`, `--text-2` 12px. Warn: no border, bg `--warn-soft`, icon `--warn`. Inner button `btnNotice`: h 22px, px 9px, radius 5px, 12px.

## CMP-14 Badge (`ui/styles.ts:269-278`)

- h 18px, px 6px, gap 4px, full radius, bg `--hover`, `--text-2` 11px 500. Warn: `--warn-soft` bg, `--warn` text.

## CMP-15 Updating pill (`ui/styles.ts:260-267`)

- Absolute, top 12px, centered, z 3, h 24px, px 10px, 1px `--border`, full radius, `--surface`, 12px. Fades in after 250ms (`updating-in` 120ms ease-out). No pointer events.

## CMP-16 Spinner, progress bar, pulse (`ui/styles.ts:230-247`)

- Spinner: 18px, 2px `--border-strong` ring with `--text` top, spin 800ms linear.
- Bar: track 220×4px, full radius, `--hover`; fill 40% wide `--ink`, `slide` 1.1s `--ease` loop.
- Pulse: 14px (12px small) ring 1.5px, same spin.

## CMP-17 Empty list block (`ui/styles.ts:283-305`)

- Column, centered, gap 6px, muted 12px, padding 28px 20px. strong 13px 500 `--text`; span max w 240px. Empty icon box 36px, 1px `--border`, radius 9px, `--surface`, icon 16px (`.bad` tint).

## CMP-18 Misc text bits (`ui/styles.ts`)

- `sep` divider 1×16px `--border`, mx 4px. `hintText` muted 12px. `fieldError` `--bad` 12px. `suggest` chips h 22px, px 7px, 1px `--border-strong`, radius 5px. `num` = tabular, slashed zero, cv11. `projectInput` (rename): h 24px, px 6px, sizes to content 48–320px, focus look always on.

## CMP-19 Sticker brand mark (`components/brand.ts`)

- Props: project id or null, access edit | read. 22px SVG (viewBox 512), rotated −8°. White rounded square (rx 128), inner square 436 (rx 90) in a tint, lightning bolt path. Tint = `["#f266a3","#f07a3c","#d48a12","#2fa86a","#1fa2b0","#3d82f0","#a35ee8"][fnv1a(id) % 7]` (`brand.ts:15-21`); null → first. Read only: inner fill-opacity .28 and bolt in tint (edit: white bolt).
- Hover: lifts (`translateY(-23px)` + rotate), peels a corner flap (`brand-flap` scales from 0) with `--dur-pop`; no motion under reduced motion.
- `tabIcon` builds the same as a data URI favicon with a drop shadow (`translate(14 26)`, .3 black). `ShowTab` mount writes `document.title` and the `link[rel=icon]` href.

## CMP-20 Tooltip

- See SCR-16 (`components/Tips.ts`). Any element with `data-tip` gets one; `data-tip-side` picks the side (e.g. `down-end`).
