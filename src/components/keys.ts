const platform = typeof navigator === "undefined" ? "" : navigator.platform || navigator.userAgent

export const isMac = /Mac|iPhone|iPad/.test(platform)

export const modKey = isMac ? "⌘" : "Ctrl"

export const shiftKey = "⇧"

export const altKey = isMac ? "⌥" : "Alt"

export const combo = (...keys: ReadonlyArray<string>): string => keys.join(isMac ? "" : "+")

export interface Shortcut {
  readonly label: string
  readonly keys: ReadonlyArray<string>
}

export interface ShortcutGroup {
  readonly title: string
  readonly rows: ReadonlyArray<Shortcut>
}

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
      { label: "Image", keys: ["I"] }
    ]
  },
  {
    title: "Edit",
    rows: [
      { label: "Undo", keys: [modKey, "Z"] },
      { label: "Redo", keys: [shiftKey, modKey, "Z"] },
      { label: "Select all", keys: [modKey, "A"] },
      { label: "Duplicate", keys: [modKey, "D"] },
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
      { label: "Send to back", keys: [modKey, "["] }
    ]
  },
  {
    title: "View",
    rows: [
      { label: "Zoom in", keys: ["+"] },
      { label: "Zoom out", keys: ["−"] },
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
      { label: "Finish a path", keys: ["↵"] }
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
