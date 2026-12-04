import { Schema } from "effect"
import { EngineAction } from "./engineAction.ts"
import type { StageTool } from "../stage/DrawStage.ts"
import { layoutKey } from "../ui/keys.ts"

export const ViewKind = Schema.Literals(["fit", "in", "out", "actual", "selection"])
export type ViewKind = typeof ViewKind.Type

const toolKeys: Record<string, StageTool> = {
  v: "select",
  h: "hand",
  r: "rect",
  o: "circle",
  e: "circle",
  p: "path",
  t: "text",
  i: "image"
}

const zoomKeys: Record<string, ViewKind> = {
  "+": "in",
  "=": "in",
  "-": "out",
  "_": "out",
  ")": "actual",
  "!": "fit",
  "@": "selection"
}

const shiftedDigits: Record<string, ViewKind> = { "0": "actual", "1": "fit", "2": "selection" }

const modZoom: Record<string, ViewKind> = {
  Equal: "in",
  NumpadAdd: "in",
  Minus: "out",
  NumpadSubtract: "out",
  Digit0: "actual",
  Numpad0: "actual"
}

export interface KeyPress {
  readonly key: string
  readonly code: string
  readonly mod: boolean
  readonly shift: boolean
  readonly alt: boolean
}

export type Shortcut =
  | { readonly kind: "view"; readonly view: ViewKind }
  | { readonly kind: "edit"; readonly action: EngineAction }
  | { readonly kind: "toggle"; readonly field: "locked" | "visible" }
  | { readonly kind: "help" }
  | { readonly kind: "tool"; readonly tool: StageTool }
  | { readonly kind: "screen" }
  | { readonly kind: "search" }

export const shortcut = ({ key, code, mod, shift, alt }: KeyPress): Shortcut | null => {
  const lower = layoutKey(key, code)
  const edit = (action: EngineAction): Shortcut => ({ kind: "edit", action })
  if (!mod && shift && code === "KeyR") return edit(EngineAction.Rotate({ by: alt ? -90 : 90, to: null, coalesce: null }))
  if (alt) return null
  if (mod) {
    const zoom = modZoom[code] ?? (key === "=" || key === "+" ? "in" : key === "-" ? "out" : key === "0" ? "actual" : undefined)
    if (zoom !== undefined && !(shift && zoom === "actual")) return { kind: "view", view: zoom }
    if (lower === "z") return edit(shift ? EngineAction.Redo() : EngineAction.Undo())
    if (lower === "y" && !shift) return edit(EngineAction.Redo())
    if (lower === "a" && !shift) return edit(EngineAction.SelectAll())
    if (lower === "d" && !shift) return edit(EngineAction.Duplicate())
    if (lower === "l" && shift) return { kind: "toggle", field: "locked" }
    if (lower === "h" && shift) return { kind: "toggle", field: "visible" }
    if (key === "]" || key === "}") return edit(EngineAction.Reorder({ where: "front" }))
    if (key === "[" || key === "{") return edit(EngineAction.Reorder({ where: "back" }))
    return null
  }
  if (key === "?") return { kind: "help" }
  if (key === "/" && !shift) return { kind: "search" }
  if (key === "Delete" || key === "Backspace") return edit(EngineAction.Remove())
  if (key === "]") return edit(EngineAction.Reorder({ where: "forward" }))
  if (key === "[") return edit(EngineAction.Reorder({ where: "backward" }))
  if (key.startsWith("Arrow")) {
    const step = shift ? 10 : 1
    const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0
    const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0
    return edit(EngineAction.MoveBy({ dx, dy, coalesce: "nudge" }))
  }
  const digit = code.startsWith("Digit") ? code.slice(5) : null
  const zoom = shift && digit !== null ? shiftedDigits[digit] : zoomKeys[key] ?? (shift ? shiftedDigits[key] : undefined)
  if (zoom !== undefined) return { kind: "view", view: zoom }
  if (!shift && lower === "n") return { kind: "screen" }
  const tool = shift ? undefined : toolKeys[lower]
  if (tool !== undefined) return { kind: "tool", tool }
  return null
}
