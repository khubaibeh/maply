import { Effect, type Scope } from "effect"
const platform = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent

export const isMac = /Mac|iPhone|iPad/.test(platform)

export const modKey = isMac ? "⌘" : "Ctrl"

export const shiftKey = isMac ? "⇧" : "Shift"

export const deleteKey = isMac ? "⌫" : "Del"

export const altKey = isMac ? "⌥" : "Alt"

export const combo = (...keys: ReadonlyArray<string>): string => keys.join(isMac ? "" : "+")

let lastCode = ""

const keepCode = (event: KeyboardEvent) => {
  lastCode = event.code
}

export const watchKeyCodes = (target: Window): Effect.Effect<void, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => target.addEventListener("keydown", keepCode, { capture: true })),
    () => Effect.sync(() => target.removeEventListener("keydown", keepCode, { capture: true }))
  )

export const pressedCode = (): string => lastCode

export const layoutKey = (key: string, code: string): string => {
  if (/^[a-z]$/i.test(key)) return key.toLowerCase()
  if (code.startsWith("Key") && code.length === 4) return code.slice(3).toLowerCase()
  if (code.startsWith("Digit") && code.length === 6) return code.slice(5)
  return key.toLowerCase()
}

export interface Shortcut {
  readonly label: string
  readonly keys: ReadonlyArray<string>
  readonly alt?: ReadonlyArray<string>
}

export interface ShortcutGroup {
  readonly title: string
  readonly rows: ReadonlyArray<Shortcut>
}

export const comboParts = (row: Shortcut): ReadonlyArray<string | null> =>
  row.alt === undefined ? row.keys : [...row.keys, null, ...row.alt]

export const comboLabel = (row: Shortcut): string =>
  row.alt === undefined ? row.keys.join(" ") : `${row.keys.join(" ")} or ${row.alt.join(" ")}`

export interface KeyHint {
  readonly key: string
  readonly text: string
}

export const pointHints = {
  independent: { key: altKey, text: "independent handle" },
  angle: { key: shiftKey, text: "45°" },
  segment: { key: altKey, text: "this segment only" },
  axis: { key: shiftKey, text: "one axis" },
  noSnap: { key: modKey, text: "no snap" },
  ratio: { key: shiftKey, text: "keep ratio" },
  centre: { key: altKey, text: "from centre" },
  pull: { key: altKey, text: "pull handles" }
} as const satisfies Record<string, KeyHint>

export const hintText = (...hints: ReadonlyArray<KeyHint>): string => hints.map((hint) => `${hint.key}: ${hint.text}`).join(" · ")

const heldRow = (hint: KeyHint, what: string): Shortcut => ({
  label: hint.text[0]!.toUpperCase() + hint.text.slice(1),
  keys: [hint.key, what]
})

export const shortcutGroups: ReadonlyArray<ShortcutGroup> = [
  {
    title: "Tools",
    rows: [
      { label: "Select", keys: ["V"] },
      { label: "Hand", keys: ["H"] },
      { label: "Pan while held", keys: ["Space"] },
      { label: "Rectangle", keys: ["R"] },
      { label: "Circle", keys: ["O"] },
      { label: "Path", keys: ["P"] },
      { label: "Text", keys: ["T"] },
      { label: "Image", keys: ["I"] },
      { label: "Keep the tool after a draw", keys: [shiftKey, "Click"] }
    ]
  },
  {
    title: "Edit",
    rows: [
      { label: "Undo", keys: [modKey, "Z"] },
      { label: "Redo", keys: [shiftKey, modKey, "Z"] },
      { label: "Select all", keys: [modKey, "A"] },
      { label: "Cut", keys: [modKey, "X"] },
      { label: "Copy", keys: [modKey, "C"] },
      { label: "Paste", keys: [modKey, "V"] },
      { label: "Duplicate", keys: [modKey, "D"] },
      { label: "Copy while dragging", keys: [altKey, "drag"] },
      { label: "Lock to one axis while moving", keys: [shiftKey, "drag"] },
      { label: "Edit text, points or crop", keys: ["↵"], alt: ["Double-click"] },
      { label: "Delete", keys: [deleteKey] },
      { label: "Nudge", keys: ["←", "→", "↑", "↓"] },
      { label: "Nudge by 10", keys: [shiftKey, "←"] },
      { label: "Rotate 90° right", keys: [shiftKey, "R"] },
      { label: "Rotate 90° left", keys: [altKey, shiftKey, "R"] },
      { label: "Rotate", keys: ["Drag just outside a corner"] },
      { label: "Rotate in 15° steps", keys: [shiftKey, "drag outside a corner"] },
      { label: "Rotate without the 90° pull", keys: [modKey, "drag outside a corner"] },
      { label: "Lock or unlock", keys: [shiftKey, modKey, "L"] },
      { label: "Hide or show", keys: [shiftKey, modKey, "H"] },
      { label: "Clear selection", keys: ["Esc"] },
      { label: "Rename a layer", keys: ["Double-click a list row"] },
      { label: "Layer menu", keys: ["Right-click a list row"], alt: [shiftKey, "F10"] }
    ]
  },
  {
    title: "Order",
    rows: [
      { label: "Bring forward", keys: ["]"] },
      { label: "Send backward", keys: ["["] },
      { label: "Bring to front", keys: [modKey, "]"] },
      { label: "Send to back", keys: [modKey, "["] },
      { label: "Move in the stack", keys: ["Drag a list row"] }
    ]
  },
  {
    title: "View",
    rows: [
      { label: "Zoom in", keys: ["+"] },
      { label: "Zoom out", keys: ["−"] },
      { label: "Zoom with the wheel", keys: [modKey, "scroll"] },
      { label: "Actual size", keys: [shiftKey, "0"] },
      { label: "Fit canvas", keys: [shiftKey, "1"] },
      { label: "Zoom to selection", keys: [shiftKey, "2"] },
      { label: "Switch between Canvas and Names", keys: ["N"] }
    ]
  },
  {
    title: "Names",
    rows: [
      { label: "Move between cells", keys: ["←", "→", "↑", "↓"], alt: ["Tab"] },
      { label: "Select a range", keys: [shiftKey, "←"], alt: [shiftKey, "Click"] },
      { label: "Edit a cell", keys: ["↵"], alt: ["F2"] },
      { label: "Clear cells", keys: [deleteKey] },
      { label: "Copy cells", keys: [modKey, "C"] },
      { label: "Cut cells", keys: [modKey, "X"] },
      { label: "Paste cells", keys: [modKey, "V"] },
      { label: "Sort by a column", keys: ["Click a column head"] },
      { label: "Rename a column", keys: ["Double-click a column head"] }
    ]
  },
  {
    title: "Drawing",
    rows: [
      { label: "Keep the ratio", keys: [shiftKey, "drag"] },
      { label: "Draw from the centre", keys: [altKey, "drag"] },
      { label: "Snap off while dragging", keys: [modKey, "drag"] },
      { label: "Pen: add a corner", keys: ["Click"] },
      { label: "Pen: add a curve point", keys: ["Drag"] },
      { label: "Pen: independent handle", keys: [altKey, "drag"] },
      { label: "Pen: 45° steps", keys: [shiftKey, "Click"] },
      { label: "Pen: finish a path", keys: ["↵"], alt: ["Double-click"] },
      { label: "Pen: discard the draft", keys: ["Esc"] },
      { label: "Pen: remove the last point", keys: [deleteKey] },
      { label: "Pen: undo or redo a step", keys: [modKey, "Z"], alt: [shiftKey, modKey, "Z"] },
      { label: "Pen: skip the continue rings", keys: [modKey, "Click"] }
    ]
  },
  {
    title: "Points",
    rows: [
      { label: "Edit points", keys: ["↵"], alt: ["Double-click a path"] },
      { label: "Finish editing points", keys: ["Esc"], alt: ["↵"] },
      { label: "Add to the point selection", keys: [shiftKey, "Click"] },
      { label: "Select all points", keys: [modKey, "A"] },
      { label: "Next or previous part", keys: ["Tab"], alt: [shiftKey, "Tab"] },
      { label: "Select or clear the focused point", keys: [shiftKey, "↵"] },
      { label: "Nudge points or the focused handle", keys: ["←", "→", "↑", "↓"] },
      { label: "Delete points", keys: [deleteKey] },
      { label: "Delete and fit", keys: [shiftKey, deleteKey] },
      { label: "Add a point", keys: ["Double-click a segment"] },
      { label: "Curve a segment", keys: ["Drag a segment"] },
      heldRow(pointHints.segment, "drag a segment"),
      heldRow(pointHints.independent, "drag a handle"),
      heldRow(pointHints.pull, "drag a point"),
      heldRow(pointHints.axis, "drag"),
      heldRow(pointHints.noSnap, "drag")
    ]
  },
  {
    title: "Selection box",
    rows: [
      { label: "Select shapes fully inside", keys: ["drag"] },
      { label: "Select shapes it touches", keys: [altKey, "drag"] },
      { label: "Add to the selection", keys: [shiftKey, "drag"] }
    ]
  },
  {
    title: "App",
    rows: [
      { label: "Save now", keys: [modKey, "S"] },
      { label: "Shortcuts", keys: ["?"] }
    ]
  }
]
