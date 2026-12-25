# Design tokens

Paths are relative to `apps/web/`. `tailwind.css` is `src/tailwind.css`; `app.css` is `src/app.css`.

## How theme mode switches (TOK-01)

- Three modes: system, light, dark. Stored in `localStorage["mappd:theme"]` as `"light"` or `"dark"`; absent key means system. (`index.html:18-23`, theme menu in `src/components/TopStrip.ts`, see screens.md)
- The pre-paint script in `index.html:17-24` sets `document.documentElement.dataset.theme` before CSS loads.
- Dark applies when `:root[data-theme="dark"]`, or when `prefers-color-scheme: dark` and `data-theme` is not `"light"` (`tailwind.css:13-23`, `262-341`, `343-420`).
- `color-scheme` follows: `light` in light, `dark` in dark (`tailwind.css:238,339,419`). `index.html:6` sets `<meta name="color-scheme" content="light dark">`.
- Before CSS loads, `html` background is `#f4f4f4` (light) or `#111111` (dark) (`index.html:11-16`).

## Input kind (TOK-02)

- `src/ui/inputKind.ts:5-24`: `pointerdown` (capture) sets `html[data-input="pointer"]`; any `keydown` of a non modifier key (not Shift, Control, Alt, Meta, CapsLock, Fn) sets `html[data-input="key"]`.
- Variant `key-input:` (`tailwind.css:11`) turns off transitions (`transition-none!`) on segment pills, switches, menus and screen tabs while the user drives by keyboard.
- `hover:` is plain `&:hover` with no media query (`tailwind.css:9`).

## Color tokens (TOK-10 to TOK-89)

Utility name in brackets: `bg-<name>`, `text-<name>`, `border-<name>` map to these (`tailwind.css:45-81`). `white` = `#ffffff`, `black` = `#000000` are fixed. All other Tailwind palette colors are removed (`--color-*: initial`).

| ID | Var | Utility | Light | Dark |
|---|---|---|---|---|
| TOK-10 | `--chrome` | `chrome` | `#f4f4f4` | `#111111` |
| TOK-11 | `--bg` | `bg` | `#ffffff` | `#1a1a1a` |
| TOK-12 | `--stage` | `stage` | `#f7f7f7` | `#151515` |
| TOK-13 | `--stage-dot` | none | `#e3e3e3` | `#232323` |
| TOK-14 | `--paper-edge` | none | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.06)` |
| TOK-15 | `--paper-shadow` | none | `rgba(0,0,0,0.06)` | `rgba(0,0,0,0.3)` |
| TOK-16 | `--surface` | `surface` | `#fafafa` | `#1f1f1f` |
| TOK-17 | `--raised` | `raised` | `#ffffff` | `#232323` |
| TOK-18 | `--field` | `field` | `#ffffff` | `#1c1c1c` |
| TOK-19 | `--hover` | `hover` | `#efefef` | `#2a2a2a` |
| TOK-20 | `--active` | `active` | `#e8e8e8` | `#303030` |
| TOK-21 | `--border` | `border` | `#e6e6e6` | `#2b2b2b` |
| TOK-22 | `--border-strong` | `border-strong` | `#d6d6d6` | `#3a3a3a` |
| TOK-23 | `--text` | `text` | `#171717` | `#ededed` |
| TOK-24 | `--text-2` | `text-2` | `#4f4f4f` | `#b8b8b8` |
| TOK-25 | `--muted` | `muted` | `#8a8a8a` | `#7f7f7f` |
| TOK-26 | `--faint` | `faint` | `#b5b5b5` | `#555555` |
| TOK-27 | `--accent` | `accent` | `#2f6bf0` | `#7aa2ff` |
| TOK-28 | `--accent-soft` | `accent-soft` | `rgba(47,107,240,0.1)` | `rgba(122,162,255,0.12)` |
| TOK-29 | `--select` | `select` | `rgba(47,107,240,0.22)` | `rgba(122,162,255,0.32)` |
| TOK-30 | `--on-accent` | `on-accent` | `#ffffff` | `#0f1a33` |
| TOK-31 | `--sw-edge` | none | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.1)` |
| TOK-32 | `--sw-shine` | none | `rgba(255,255,255,0.2)` | `rgba(255,255,255,0.12)` |
| TOK-33 | `--sw-lift` | none | `rgba(0,0,0,0.18)` | `rgba(0,0,0,0.5)` |
| TOK-34 | `--sw-ring-top` | none | `#9a9a9a` | `#ffffff` |
| TOK-35 | `--sw-ring-bot` | none | `#1f1f1f` | `#8a8a8a` |
| TOK-36 | `--drop-icon` | none | upload icon SVG, stroke `#2f6bf0`, width 1.75 | same, stroke `#7aa2ff` |
| TOK-37 | `--ring` | `ring` | `rgba(47,107,240,0.22)` | `rgba(122,162,255,0.28)` |
| TOK-38 | `--ink` | `ink` | `#171717` | `#ededed` |
| TOK-39 | `--ink-hover` | `ink-hover` | `#2e2e2e` | `#d4d4d4` |
| TOK-40 | `--ink-text` | `ink-text` | `#fafafa` | `#161616` |
| TOK-41 | `--ok` | `ok` | `#16a34a` | `#4ade80` |
| TOK-42 | `--warn` | `warn` | `#c2700a` | `#f0a43a` |
| TOK-43 | `--warn-soft` | `warn-soft` | `#fdf4e6` | `rgba(240,164,58,0.1)` |
| TOK-44 | `--bad` | `bad` | `#dc2626` | `#f87171` |
| TOK-45 | `--bad-soft` | `bad-soft` | `#fdeeee` | `rgba(248,113,113,0.1)` |
| TOK-46 | `--tip` | `tip` | `#1c1c1c` | `#2e2e2e` |
| TOK-47 | `--tip-text` | `tip-text` | `#f2f2f2` | `#ededed` |
| TOK-48 | `--scrim` | `scrim` | `rgba(0,0,0,0.28)` | `rgba(0,0,0,0.55)` |
| TOK-49 | `--art` | `art` | `#ffffff` | `#f2f2f2` |
| TOK-50 | `--veil` | `veil` | `rgba(255,255,255,0.86)` | `rgba(20,20,20,0.86)` |
| TOK-51 | `--ink-top` | none | `#3d3d3d` | `#ffffff` |
| TOK-52 | `--ink-bot` | none | `#0f0f0f` | `#c9c9c9` |
| TOK-53 | `--knob-a` | none | `#ffffff` | `#fafafa` |
| TOK-54 | `--knob-b` | none | `#dcdcdc` | `#bdbdbd` |
| TOK-55 | `--knob-on-a` | none | `#ffffff` | `#4a4a4a` |
| TOK-56 | `--knob-on-b` | none | `#dcdcdc` | `#0e0e0e` |
| TOK-57 | `--on-top` | none | `#ffffff` | `#414141` |
| TOK-58 | `--on-bot` | none | `#f2f2f2` | `#303030` |
| TOK-59 | `--edge-key` | none | `#d4d4d4` | `#141414` |
| TOK-60 | `--lo` | none | `rgba(0,0,0,0.08)` | `rgba(0,0,0,0.45)` |
| TOK-61 | `--kbd-face` | none | `#ffffff` | `#2c2c2c` |
| TOK-62 | `--key-top` | none | `#ebebeb` | `#505050` |
| TOK-63 | `--key-bot` | none | `#c4c4c4` | `#232323` |
| TOK-64 | `--pop-top` | none | `#efefef` | `#4a4a4a` |
| TOK-65 | `--pop-bot` | none | `#cbcbcb` | `#232323` |
| TOK-66 | `--fface` | none | `#ffffff` | `#171717` |
| TOK-67 | `--f-top` | none | `#d4d4d4` | `#3a3a3a` |
| TOK-68 | `--f-bot` | none | `#e6e6e6` | `#2a2a2a` |
| TOK-69 | `--f-in` | none | `rgba(0,0,0,0.035)` | `rgba(0,0,0,0.28)` |
| TOK-70 | `--ff-line` | none | `#8a8a8a` | `#7a7a7a` |
| TOK-71 | `--ff-ring` | none | `rgba(0,0,0,0.05)` | `rgba(255,255,255,0.05)` |
| TOK-72 | `--fe-line` | none | `#e5484d` | `#d9474c` |
| TOK-73 | `--fe-ring` | none | `rgba(229,72,77,0.1)` | `rgba(229,72,77,0.12)` |
| TOK-74 | `--cell-line` | none | `#171717` | `#e8e8e8` |
| TOK-75 | `--cell-sel` | none | `rgba(0,0,0,0.035)` | `rgba(255,255,255,0.04)` |
| TOK-76 | `--cell-rng` | none | `rgba(0,0,0,0.055)` | `rgba(255,255,255,0.07)` |
| TOK-77 | `--tray` | none | `rgba(0,0,0,0.065)` | `rgba(255,255,255,0.075)` |
| TOK-78 | `--tray-edge` | none | `rgba(0,0,0,0.03)` | `rgba(255,255,255,0.025)` |
| TOK-79 | `--seg-on` | none | `linear-gradient(180deg, var(--on-top), var(--on-bot))` | `linear-gradient(#333333,#333333) padding-box, linear-gradient(180deg,#5a5a5a,#2c2c2c) border-box` |
| TOK-80 | `--seg-on-shadow` | none | `inset 0 -2px 0 var(--edge-key), 0 0 0 1px var(--border)` | `0 1px 0 rgba(0,0,0,0.5), 0 1px 3px rgba(0,0,0,0.3)` |
| TOK-81 | `--seg-on-border` | none | `transparent` | `transparent` |
| TOK-82 | `--seg-bw` | none | `0px` | `1px` |

Source: light `tailwind.css:161-237`; dark (media) `tailwind.css:262-340`; dark (forced) `tailwind.css:343-420`. The two dark blocks hold identical values.

## Shadows (TOK-90 to TOK-93)

| ID | Var | Light | Dark |
|---|---|---|---|
| TOK-90 | `--sh-pop` | `0 1px 2px rgba(0,0,0,0.05), 0 4px 12px -4px rgba(0,0,0,0.12)` | `0 1px 2px rgba(0,0,0,0.4), 0 6px 16px -6px rgba(0,0,0,0.55)` |
| TOK-91 | `--sh-dlg` | `0 2px 4px rgba(0,0,0,0.04), 0 24px 48px -12px rgba(0,0,0,0.22)` | `0 24px 60px -12px rgba(0,0,0,0.7)` |
| TOK-92 | `--shade` | `var(--sh-pop), 0 0 0 1px var(--border)` | same formula |
| TOK-93 | focus ring | buttons, tabs, switches: `0 0 0 2px var(--chrome), 0 0 0 3.5px var(--ff-line)` (`src/ui/styles.ts:49`); global `:focus-visible { outline: 1.5px solid var(--ff-line); outline-offset: 2px }` (`tailwind.css:108-111`) | same |

## Type (TOK-100 to TOK-112)

| ID | Token | Value | Source |
|---|---|---|---|
| TOK-100 | font family `--sans` | `"Inter", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif` | `tailwind.css:239` |
| TOK-101 | font files | Google Fonts CSS `https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap`, with preconnect to `fonts.googleapis.com` and `fonts.gstatic.com`. No local font files. | `index.html:7-9` |
| TOK-102 | root font size | 13px | `tailwind.css:254` |
| TOK-103 | root line height | 1.45 | `tailwind.css:255` |
| TOK-104 | font features | `"cv11"` on root; numerics use `'tnum','zero','cv11'` (`.num`, `.kbd`, chip counts) | `tailwind.css:256`, `src/ui/styles.ts:218,228,335` |
| TOK-105 | smoothing | `-webkit-font-smoothing: antialiased`, `-moz-osx-font-smoothing: grayscale`, `text-rendering: optimizeLegibility` | `tailwind.css:257-259` |
| TOK-106 | `text-xs` | 11px (no line height set; Tailwind line-height vars removed by `--text-*: initial`, so it inherits 1.45 unless a `leading-*` class sets it) | `tailwind.css:29` |
| TOK-107 | `text-sm` | 12px | `tailwind.css:30` |
| TOK-108 | `text-base` | 13px | `tailwind.css:31` |
| TOK-109 | `text-lg` | 15px | `tailwind.css:32` |
| TOK-110 | weights | `font-normal` 400, `font-medium` 500, `font-semibold` 600, `font-bold` 700 (Tailwind defaults; only these four are loaded) | Tailwind theme |
| TOK-111 | letter spacing | none set globally. Form controls inherit (`letter-spacing: inherit`). `tracking-*` classes, where used, are listed per component. | `tailwind.css:147-154` |
| TOK-112 | `leading-none` = 1; `leading-[1.45]`; `leading-[normal]` | Tailwind | `src/ui/styles.ts` |

## Spacing (TOK-120)

- `--spacing: 4px` (`tailwind.css:26`). Utility `N` = N × 4px. Examples: `1` = 4px, `1.5` = 6px, `2` = 8px, `2.5` = 10px, `3` = 12px, `3.5` = 14px, `4` = 16px, `5` = 20px, `6` = 24px, `7` = 28px, `9` = 36px, `12` = 48px.
- Arbitrary values like `h-[26px]` are literal pixels.

## Radii (TOK-130 to TOK-137)

| ID | Utility | Value |
|---|---|---|
| TOK-130 | `rounded-xs` | 3px |
| TOK-131 | `rounded-sm` | 5px |
| TOK-132 | `rounded-md` | 6px |
| TOK-133 | `rounded-lg` | 8px |
| TOK-134 | `rounded-xl` | 10px |
| TOK-135 | `rounded-2xl` | 12px |
| TOK-136 | `rounded-full` | 9999px (Tailwind built in) |
| TOK-137 | literal radii in use | `rounded-[4px]` kbd, `rounded-[9px]` segment tray and empty icon, `rounded-[14px]` dialog, `rounded-[99px]` progress bar, `rounded-[50%]` spinner, scrollbar thumb 999px |

Source `tailwind.css:34-40`.

## Layout sizes (TOK-140 to TOK-146)

| ID | Var | Value | Use |
|---|---|---|---|
| TOK-140 | `--top` | 44px | top strip height |
| TOK-141 | `--bottom` | 34px | bottom strip height |
| TOK-142 | `--left` | 250px | left panel width |
| TOK-143 | `--right` | 268px | right panel width |
| TOK-144 | minimum window | 1100 × 660 px. At `max-width: 1099px` or `max-height: 659px`, `.shell` gets `visibility: hidden` and `.too-small` shows as fixed full screen grid, centered, `padding: 32px`, `z-index: 100`, background `--chrome`. | `app.css:1-19` |
| TOK-145 | stage hint container query | `@container (width < 300px) or (height < 100px)`: children of `.stage-hint` hidden | `app.css:60-64` |
| TOK-146 | scrollbars | WebKit: 10px wide/high, no buttons or corner, transparent track, thumb `min 40px`, `border: 3px solid transparent`, radius 999px, `background: var(--border-strong) content-box`; hover or active thumb `--muted`. Others: `scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent`. | `tailwind.css:113-145` |

`--top`, `--left` etc. live at `tailwind.css:249-252`.

## Motion (TOK-150 to TOK-175)

| ID | Token | Value | Source |
|---|---|---|---|
| TOK-150 | `--ease` | `cubic-bezier(0.23, 1, 0.32, 1)` | `tailwind.css:240` |
| TOK-151 | `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | `tailwind.css:241` |
| TOK-152 | `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | `tailwind.css:242` |
| TOK-153 | `--dur-pop` | 180ms | `tailwind.css:243` |
| TOK-154 | `--dur-pop-out` | 125ms | `tailwind.css:244` |
| TOK-155 | `--dur-slide` | 180ms | `tailwind.css:245` |
| TOK-156 | `--dur-drawer` | 300ms | `tailwind.css:246` |
| TOK-157 | `--dur-drawer-out` | 200ms | `tailwind.css:247` |
| TOK-158 | `--dur-toggle` | 120ms | `tailwind.css:248` |
| TOK-160 | `@keyframes tip-in` | from opacity 0 | `app.css:21-25` |
| TOK-161 | `@keyframes spin` | to rotate(360deg) | `app.css:27-31` |
| TOK-162 | `@keyframes updating-in` | to opacity 1 | `app.css:33-37` |
| TOK-163 | `@keyframes pop-in` | from opacity 0, scale 0.97 | `app.css:39-44` |
| TOK-164 | `@keyframes float-in` | from opacity 0, translate 0 -4px | `app.css:46-51` |
| TOK-165 | `@keyframes float-up` | from opacity 0, translate 0 4px | `app.css:53-58` |
| TOK-166 | `@keyframes slide` | translate -100% to 250% | `app.css:66-73` |
| TOK-167 | `@keyframes pulse` | 50%: opacity 0.25 | `app.css:87-91` |
| TOK-168 | `@keyframes fade-in` | from opacity 0 | `app.css:93-97` |
| TOK-169 | `@property --ka`, `--kb` | animatable colors for switch knob, initial `#ffffff`, `#dcdcdc` | `app.css:75-85` |
| TOK-170 | spinner | 18px, 2px border `--border-strong`, top border `--text`, `spin 800ms linear infinite` | `src/ui/styles.ts:230` |
| TOK-171 | progress bar | track 220 × 4px, radius 99px, `--hover`; fill 40% wide, `--ink`, `slide 1.1s var(--ease) infinite` | `src/ui/styles.ts:232-234` |
| TOK-172 | pulse ring | 14px (12px small), 1.5px border, `spin 800ms linear infinite` | `src/ui/styles.ts:238-247` |
| TOK-173 | dialog open | `pop-in 160ms var(--ease)`; reduced motion uses `fade-in`. Backdrop `fade-in 140ms var(--ease)` | `src/ui/styles.ts:503-504` |
| TOK-174 | menu popup | opacity and `scale(0.96)` in `--dur-pop` (`--ease`), out in `--dur-pop-out`; origin from anchor; none under keyboard input; reduced motion skips the scale | `src/ui/styles.ts:441-442` |
| TOK-175 | "updating" pill | `updating-in 120ms ease-out 250ms forwards` (appears after 250ms delay) | `src/ui/styles.ts:264` |

Reduced motion: `motion-reduce:` drops transform transitions on segment pill, switch knob, and dialog pop (`src/ui/styles.ts:393,406,503`).

## Z-index (TOK-180)

Values in use: `z-[3]` updating pill (`src/ui/styles.ts:264`), `z-50` menu positioner (`src/ui/styles.ts:431`), `z-index: 100` too-small screen (`app.css:13`). Further per component z values sit in screens.md and stage.md.

## Opacity (TOK-185)

Disabled buttons `opacity-40`; disabled chips `opacity-[0.35]`; icon buttons keep opacity 100 and switch color to `--faint` (`src/ui/styles.ts:40,69-70,334`).

## Selection and caret (TOK-186)

`::selection { background: var(--select) }` (`tailwind.css:104-106`). `button { cursor: default }` (`tailwind.css:156-158`).

## Assets (TOK-190 to TOK-199)

| ID | Asset | Detail |
|---|---|---|
| TOK-190 | `public/logo.svg` | Favicon and brand mark. 512 viewBox; rotated -8°, scaled 0.87; drop shadow rect `#000` at 0.3, offset (14,26); white rounded square rx 128; pink `#f266a3` inner square at 38, 436 size, rx 90; white scribble path, stroke 43.4, round join, evenodd. |
| TOK-191 | cursors | SVG files in `src/stage/cursors/`, see stage.md CUR-01..18 |
| TOK-192 | icons | Inline SVG icon set in `src/components/Icon.ts` and `src/components/menuIcons.ts`, see components.md |
| TOK-193 | demo art | `src/demos/starry-night.bin` (binary scene, 1.97 MB) loaded by `src/demos/starryNight.ts`; built from `scripts/starry-night/source.webp` by `scripts/starry-night/paint.py` |
| TOK-194 | `--drop-icon` | upload arrow SVG data URL (TOK-36) |
