const platform = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent

export const isMac = /Mac|iPhone|iPad/.test(platform)

export const modKey = isMac ? "⌘" : "Ctrl"

export const shiftKey = "⇧"

export const altKey = isMac ? "⌥" : "Alt"

export const combo = (...keys: ReadonlyArray<string>): string => keys.join(isMac ? "" : "+")

let lastCode = ""

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (event) => {
    lastCode = event.code
  }, { capture: true })
}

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
      { label: "Delete", keys: ["⌫"] },
      { label: "Nudge", keys: ["←", "→", "↑", "↓"] },
      { label: "Nudge by 10", keys: [shiftKey, "←"] },
      { label: "Lock or unlock", keys: [shiftKey, modKey, "L"] },
      { label: "Hide or show", keys: [shiftKey, modKey, "H"] },
      { label: "Clear selection", keys: ["Esc"] }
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
      { label: "Zoom to selection", keys: [shiftKey, "2"] }
    ]
  },
  {
    title: "Drawing",
    rows: [
      { label: "Keep the ratio", keys: [shiftKey, "drag"] },
      { label: "Draw from the centre", keys: [altKey, "drag"] },
      { label: "Snap off while dragging", keys: [modKey, "drag"] },
      { label: "Finish a path", keys: ["↵"] }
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
