import { canvasCursor, resizeCursor } from "../cursors/cursors.ts"
import type { Point } from "../../domain/model.ts"
import { bendAllowed, insertPoint } from "../../domain/path/pathNodes.ts"
import type { EngineCore } from "../../engine/engine.ts"
import {
  activeSegment,
  type PointIntent,
  type PointPart,
  type PointPick,
  traverse
} from "../../engine/points.ts"
import type { GestureIntent, Handle } from "../../engine/session.ts"
import { type HandleDensity, padBox, pointBox, pointBoxPad, pointHandles } from "./pointOverlay.ts"

export const mouseRadius = 7
export const touchRadius = 12
export const segmentSlack = 5
export const cutPathHint = "Use Cut path in the menu to cut the whole path"
export const duplicatePathHint = "Use Duplicate path in the menu to copy the whole path"

export type PointPress =
  | { readonly kind: "pass" }
  | { readonly kind: "done" }
  | {
    readonly kind: "start"
    readonly intent: PointIntent | Extract<GestureIntent, { kind: "point-marquee" }>
    readonly before: () => void
    readonly after: (() => void) | null
    readonly candidate: Point | null
  }
  | { readonly kind: "click"; readonly before: () => void }

export interface PartProbe {
  readonly at: Point
  readonly touch: boolean
  readonly density: HandleDensity
}

export interface PressInput extends PartProbe {
  readonly shift: boolean
  readonly alt: boolean
  readonly double: boolean
}

export type HoverResult =
  | { readonly kind: "part"; readonly part: PointPart; readonly cursor: string }
  | { readonly kind: "box"; readonly handle: Handle; readonly cursor: string }
  | { readonly kind: "none" }
  | { readonly kind: "unresolved" }


const noop = () => {}

export const pickPart = (engine: EngineCore, { at, touch, density }: PartProbe): HoverResult => {
  const editor = engine.session.points
  const element = editor.element
  const topo = editor.topo
  if (!editor.active || element === null || topo === null) return { kind: "none" }
  const zoom = engine.camera.zoom
  const radius = (touch ? touchRadius : mouseRadius) / zoom
  const half = element.stroke !== "none" && element.strokeWidth > 0 ? element.strokeWidth / 2 : 0
  const reach = segmentSlack / zoom + half
  const marks = editor.marks
  const hovered = editor.hover !== null && editor.hover.kind === "segment" ? editor.hover.segment : null
  const active = activeSegment(marks) ?? hovered
  const input = { x: at.x, y: at.y, radius, reach, handles: pointHandles(topo, marks, active, density), active }
  const knot: PointPick = editor.pickKnots(input)
  if (knot.kind === "unresolved") return knot
  if (knot.kind === "hit") return { kind: "part", part: knot.part, cursor: canvasCursor.allScroll }
  const box = pointBox(editor, editor.anchorBox(marks.anchors), pointBoxPad / zoom)
  if (box !== null) {
    for (const h of box.handles) {
      if (Math.hypot(h.x - at.x, h.y - at.y) <= radius) return { kind: "box", handle: h.handle, cursor: resizeCursor(h.handle) }
    }
  }
  const span = editor.pickSegment(input)
  if (span.kind === "unresolved") return span
  if (span.kind === "hit" && span.part.kind === "segment") {
    return { kind: "part", part: span.part, cursor: bendAllowed(topo, span.part.segment, span.part.t) ? canvasCursor.hand : "not-allowed" }
  }
  return { kind: "none" }
}

export const hoverPoints = (engine: EngineCore, probe: PartProbe): string => {
  const at = probe.at
  const found = pickPart(engine, probe)
  if (found.kind === "unresolved") return ""
  engine.hoverPart(found.kind === "part" ? found.part : null)
  if (found.kind === "part" || found.kind === "box") return found.cursor
  const editor = engine.session.points
  const anchors = editor.boxShown ? editor.anchorBox(editor.marks.anchors) : null
  const box = anchors === null ? null : padBox(anchors, pointBoxPad / engine.camera.zoom)
  if (box !== null && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height) return canvasCursor.allScroll
  return canvasCursor.default
}

const inside = (box: { x: number; y: number; width: number; height: number } | null, at: Point): boolean =>
  box !== null && at.x >= box.x && at.x <= box.x + box.width && at.y >= box.y && at.y <= box.y + box.height

export const pressPoints = (engine: EngineCore, input: PressInput): PointPress => {
  const editor = engine.session.points
  const topo = editor.topo
  const target = editor.target
  if (!editor.active || topo === null || target === null) return { kind: "pass" }
  const at = input.at
  const found = pickPart(engine, input)
  if (found.kind === "unresolved") return { kind: "done" }
  const marks = editor.marks
  if (found.kind === "box") {
    return { kind: "start", intent: { kind: "point-box", at, handle: found.handle }, before: noop, after: null, candidate: null }
  }
  if (found.kind === "part") {
    const part = found.part
    if (part.kind === "anchor") {
      const node = part.node
      if (input.double && (input.alt || input.shift)) return { kind: "done" }
      const point = editor.world(topo.point(node))
      if (input.alt) {
        return {
          kind: "start",
          intent: { kind: "anchors", at, node, pull: true },
          before: () => engine.selectPoints({ kind: "anchor", node, toggle: false }),
          after: null,
          candidate: point
        }
      }
      const selected = marks.anchors.includes(node)
      const focus = () => engine.selectPoints({ kind: "focus", focus: { kind: "anchor", node } })
      if (input.shift) {
        return selected
          ? {
            kind: "start",
            intent: { kind: "anchors", at, node, pull: false },
            before: focus,
            after: () => engine.selectPoints({ kind: "anchor", node, toggle: true }),
            candidate: point
          }
          : {
            kind: "start",
            intent: { kind: "anchors", at, node, pull: false },
            before: () => engine.selectPoints({ kind: "anchor", node, toggle: true }),
            after: null,
            candidate: point
          }
      }
      if (!selected) {
        return {
          kind: "start",
          intent: { kind: "anchors", at, node, pull: false },
          before: () => engine.selectPoints({ kind: "anchor", node, toggle: false }),
          after: null,
          candidate: point
        }
      }
      return {
        kind: "start",
        intent: { kind: "anchors", at, node, pull: false },
        before: focus,
        after: marks.anchors.length > 1 ? () => engine.selectPoints({ kind: "anchor", node, toggle: false }) : null,
        candidate: point
      }
    }
    if (part.kind === "handle") {
      return {
        kind: "start",
        intent: { kind: "handle", at, node: part.node, side: part.side },
        before: () => engine.selectPoints({ kind: "focus", focus: { kind: "handle", node: part.node, side: part.side } }),
        after: null,
        candidate: null
      }
    }
    const segment = part.segment
    if (input.double) {
      engine.runPoints((current) => ({ result: insertPoint(current.topo!, segment, part.t), label: "Add point" }))
      return { kind: "done" }
    }
    const before = () => engine.selectPoints({ kind: "segment", segment, toggle: input.shift })
    if (!bendAllowed(topo, segment, part.t)) return { kind: "click", before }
    return { kind: "start", intent: { kind: "bend", at, segment, t: part.t }, before, after: null, candidate: null }
  }
  const anchorBox = editor.boxShown ? editor.anchorBox(marks.anchors) : null
  if (anchorBox !== null && inside(padBox(anchorBox, pointBoxPad / engine.camera.zoom), at)) {
    return { kind: "start", intent: { kind: "point-box", at, handle: null }, before: noop, after: null, candidate: null }
  }
  const hit = engine.pickAt(at, 4 / engine.camera.zoom)
  if (hit !== null && hit !== target) {
    engine.exitPoints()
    return { kind: "pass" }
  }
  const leave = hit === null && !input.shift && marks.anchors.length === 0 && marks.segments.length === 0
  return { kind: "start", intent: { kind: "point-marquee", at, add: input.shift, leave }, before: noop, after: null, candidate: null }
}

export interface PointKey {
  readonly key: string
  readonly shift: boolean
  readonly mod: boolean
  readonly alt: boolean
}

export type KeyOutcome = { readonly kind: "handled" } | { readonly kind: "hint"; readonly text: string } | { readonly kind: "ignored" }

const handled: KeyOutcome = { kind: "handled" }

const routedMod = new Set(["a", "x", "d"])

export const routedKey = (key: PointKey): boolean => {
  if (key.key === "Escape" || key.key === "Delete" || key.key === "Backspace") return true
  if (key.key.startsWith("Arrow")) return true
  return key.mod && !key.alt && key.key.length === 1 && routedMod.has(key.key.toLowerCase())
}

export const pointKey = (engine: EngineCore, key: PointKey): KeyOutcome => {
  const editor = engine.session.points
  if (!editor.active) return { kind: "ignored" }
  const lower = key.key.length === 1 ? key.key.toLowerCase() : key.key
  if (key.key === "Escape") {
    if (!engine.cancelFit()) engine.exitPoints()
    return handled
  }
  if (key.key === "Enter") {
    if (editor.fit !== null) engine.applyFit()
    else if (key.shift) engine.selectPoints({ kind: "toggle-focus" })
    else engine.exitPoints()
    return handled
  }
  if (key.key === "Delete" || key.key === "Backspace") {
    if (key.shift) engine.openFit()
    else engine.pointAction("delete")
    return handled
  }
  if (key.key.startsWith("Arrow")) {
    const step = key.shift ? 10 : 1
    const dx = key.key === "ArrowLeft" ? -step : key.key === "ArrowRight" ? step : 0
    const dy = key.key === "ArrowUp" ? -step : key.key === "ArrowDown" ? step : 0
    engine.nudgePoints(dx, dy)
    return handled
  }
  if (key.key === "Tab") {
    const next = traverse(editor.topo!, editor.marks.focus, key.shift ? -1 : 1)
    engine.selectPoints({ kind: "focus", focus: next })
    return next === null ? { kind: "ignored" } : handled
  }
  if (key.mod && !key.alt && lower === "a") {
    engine.selectPoints({ kind: "all" })
    return handled
  }
  if (key.mod && !key.alt && lower === "x") return { kind: "hint", text: cutPathHint }
  if (key.mod && !key.alt && lower === "d") return { kind: "hint", text: duplicatePathHint }
  return { kind: "ignored" }
}
