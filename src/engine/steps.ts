import { typeBit, typesIn } from "./indexes/indexCore.ts"
import {
  isIdentity,
  isTranslation,
  marqueeHit,
  resizeMember,
  scaleProblem,
  shapeRect,
  skews,
  transformElement,
  translateElement,
  turnElement
} from "../domain/geometry.ts"
import { holds, limitsFor, slanted, turnShift } from "../domain/bounds.ts"
import type { Affine, CanvasFrame, ChangeSet, Element, ElementChange, Id, PathElement, Point, Rect } from "../domain/model.ts"
import { keysBetween } from "../domain/order.ts"
import { stampPath } from "../domain/path/path.ts"
import { type Changed, closedOf, sameKeys } from "../domain/path/pathEdit.ts"
import type { Need } from "./access.ts"
import {
  type CommandContext,
  type EditError,
  invalid,
  planned,
  type PlanOutcome,
  reject,
  UNCHANGED
} from "./commands.ts"
import type { RowOrder, Slices } from "./projections.ts"
import type { PointIntent, PointMarks } from "./points.ts"
import type { GestureIntent, GestureState, Guide, Handle, SelectIntent, SelectionRef } from "./session.ts"
import { makeSelection, selectionOfSlots } from "./session.ts"
import { turnable, turnPoint } from "../domain/rotation.ts"

export const makeIds = (base: string): () => Id => {
  let counter = 0
  return () => `${base}${(counter++).toString(36)}`
}

export const planTurn = (
  context: CommandContext,
  befores: ReadonlyArray<Element>,
  afters: ReadonlyArray<Element>,
  coalesce?: string
): PlanOutcome => {
  const elements: Array<ElementChange> = []
  const kept: Array<Element> = []
  const moved: Array<Element> = []
  for (let i = 0; i < befores.length; i++) {
    if (afters[i] === befores[i]) continue
    elements.push({ kind: "update", before: befores[i]!, after: afters[i]! })
    kept.push(befores[i]!)
    moved.push(afters[i]!)
  }
  if (elements.length === 0) return UNCHANGED
  if (turnShift(kept, moved, context.document.canvas) === null) return invalid({ kind: "no-room" })
  return planned({ changeSet: { label: "Rotate", elements, turn: true }, ...(coalesce !== undefined ? { coalesce } : {}) })
}

export const turnsNothing = (types: ReadonlyArray<string>): boolean => types.length === 0 || (types.length === 1 && types[0] === "circle")

export const needOf = (intent: GestureIntent): Need =>
  intent.kind === "marquee" || intent.kind === "point-marquee" ? "select" : "edit"

export const snapsFor = (intent: GestureIntent): boolean =>
  intent.kind === "move" || intent.kind === "resize" || intent.kind === "anchors" || intent.kind === "point-box"

export const pointIntent = (
  intent: GestureIntent
): intent is PointIntent | { readonly kind: "point-marquee"; readonly at: Point; readonly add?: boolean; readonly leave?: boolean } =>
  intent.kind === "anchors" || intent.kind === "handle" || intent.kind === "bend" || intent.kind === "point-box" ||
  intent.kind === "point-marquee"

export const lockedIn = (selection: SelectionRef, locked: ReadonlySet<Id>): ReadonlyArray<Id> => {
  if (locked.size === 0 || selection.size === 0) return []
  const hits: Array<Id> = []
  if (locked.size < selection.size) {
    for (const id of locked) if (selection.membership.has(id)) hits.push(id)
  } else for (const id of selection.ids) if (locked.has(id)) hits.push(id)
  return hits
}

export const gestureCheck = (intent: GestureIntent, context: CommandContext): EditError | null => {
  switch (intent.kind) {
    case "marquee":
      return null
    case "move":
    case "resize":
    case "rotate":
    case "style": {
      if (context.selection.size === 0) return { kind: "invalid", reason: { kind: "empty-selection" } }
      if (intent.kind === "style") return null
      if (intent.kind === "rotate" && turnsNothing(typesIn(context.indexes.measure(context.selection.slots).bits))) {
        return { kind: "invalid", reason: { kind: "no-turn" } }
      }
      const locked = lockedIn(context.selection, context.indexes.locked)
      return locked.length > 0 ? { kind: "locked", ids: locked } : null
    }
    default:
      return null
  }
}



export const shiftFloor = 2048

const shiftFits = (selection: SelectionRef, context: CommandContext, dx: number, dy: number): boolean => {
  const box = context.indexes.measure(selection.slots).box
  if (box === null) return false
  const frame = context.document.canvas
  const x0 = box.x + dx
  const y0 = box.y + dy
  if (
    x0 >= frame.x && y0 >= frame.y && x0 + box.width <= frame.x + frame.width && y0 + box.height <= frame.y + frame.height
  ) return true
  const byId = context.document.byId
  for (const id of selection.ids) {
    const before = byId.get(id)
    if (before === undefined) return false
    if (!holds(limitsFor(frame, shapeRect(before)), shapeRect(translateElement(before, dx, dy)))) return false
  }
  return true
}

const compactShift = (selection: SelectionRef, context: CommandContext, matrix: Affine): ChangeSet | null => {
  const slots = selection.slots
  if (slots.length < shiftFloor || slots.length !== selection.ids.length) return null
  if (!shiftFits(selection, context, matrix.e, matrix.f)) return null
  return {
    label: "Move",
    elements: [],
    moves: [{ ids: selection.ids, members: slots, dx: matrix.e, dy: matrix.f }],
    transform: { matrix, margin: 0, members: slots, certified: true }
  }
}

const translateAll = (
  ids: ReadonlyArray<Id>,
  byId: ReadonlyMap<Id, Element>,
  map: (element: Element) => Element
): Array<ElementChange> => {
  const changes: Array<ElementChange> = new Array(ids.length)
  let n = 0
  for (let i = 0; i < ids.length; i++) {
    const before = byId.get(ids[i]!)
    if (before === undefined) continue
    changes[n++] = { kind: "update", before, after: map(before) }
  }
  changes.length = n
  return changes
}

export const topKey = (context: CommandContext): string | null => {
  const order = context.document.order
  const top = order[order.length - 1]
  return top === undefined ? null : context.document.byId.get(top)!.orderKey
}

export const nameBase = (name: string): string => {
  const match = /^(.*?)_\d+$/.exec(name)
  const base = match === null ? name : match[1]!
  return base === "" ? name : base
}

export const freshName = (taken: { has(name: string): boolean }, counters: Map<string, number>, name: string): string => {
  const base = nameBase(name)
  let n = counters.get(base) ?? 1
  while (taken.has(`${base}_${n}`)) n++
  counters.set(base, n + 1)
  return `${base}_${n}`
}

export const copiesOf = (
  context: CommandContext,
  ids: ReadonlyArray<Id>,
  map: (element: Element) => Element
): Array<Element> => {
  const rank = context.document.rank
  const sorted = ids.slice().sort((a, b) => rank.get(a)! - rank.get(b)!)
  const keys = keysBetween(topKey(context), null, sorted.length)
  const taken = context.indexes.names
  const counters = new Map<string, number>()
  return sorted.map((id, i) => {
    const source = map(context.document.byId.get(id)!)
    return { ...source, name: freshName(taken, counters, source.name), id: context.newId(), orderKey: keys[i]! }
  })
}

export const circlesOnly = (selection: SelectionRef, byId: ReadonlyMap<Id, Element>): boolean => {
  if (selection.size === 0 || selection.size > 2000) return false
  for (const id of selection.ids) if (byId.get(id)?.type !== "circle") return false
  return true
}

export const keepsRatio = (selection: SelectionRef, byId: ReadonlyMap<Id, Element>, bits?: number): boolean => {
  if (bits !== undefined && selection.size > 0) {
    const types = bits & (typeBit.rect | typeBit.circle | typeBit.path | typeBit.text | typeBit.image)
    if ((types & typeBit.image) !== 0) return true
    return selection.size <= 2000 && types === typeBit.circle
  }
  if (circlesOnly(selection, byId)) return true
  if (selection.size === 0) return false
  for (const id of selection.ids) {
    const element = byId.get(id)
    if (element !== undefined && (element.type === "image" || slanted(element))) return true
  }
  return false
}

const guideScratch: Array<Id> = []
const guideCap = 400

const linesOf = (rect: Rect, axis: "x" | "y"): readonly [number, number, number] =>
  axis === "x"
    ? [rect.x, rect.x + rect.width / 2, rect.x + rect.width]
    : [rect.y, rect.y + rect.height / 2, rect.y + rect.height]

export const extendGuides = (
  guides: ReadonlyArray<Guide>,
  canvas: CanvasFrame,
  zoom: number,
  skip: ReadonlySet<Id>,
  search: (rect: Rect, into: Array<Id>) => number,
  byId: ReadonlyMap<Id, Element>
): ReadonlyArray<Guide> => {
  const eps = 0.01
  const span = 4000 / zoom
  return guides.map((guide) => {
    let from = guide.from
    let to = guide.to
    const cross = guide.axis === "x" ? "y" : "x"
    if (linesOf(canvas, guide.axis).some((line) => Math.abs(line - guide.at) < eps)) {
      const [c0, , c1] = linesOf(canvas, cross)
      from = Math.min(from, c0)
      to = Math.max(to, c1)
    }
    const strip: Rect = guide.axis === "x"
      ? { x: guide.at - eps, y: guide.from - span, width: eps * 2, height: guide.to - guide.from + span * 2 }
      : { x: guide.from - span, y: guide.at - eps, width: guide.to - guide.from + span * 2, height: eps * 2 }
    guideScratch.length = 0
    search(strip, guideScratch)
    let near: Rect | null = null
    let gap = Infinity
    const count = Math.min(guideScratch.length, guideCap)
    for (let i = 0; i < count; i++) {
      const id = guideScratch[i]!
      if (skip.has(id)) continue
      const element = byId.get(id)
      if (element === undefined || !element.visible) continue
      const rect = shapeRect(element)
      if (!linesOf(rect, guide.axis).some((line) => Math.abs(line - guide.at) < eps)) continue
      const [r0, , r1] = linesOf(rect, cross)
      const d = r1 < guide.from ? guide.from - r1 : r0 > guide.to ? r0 - guide.to : 0
      if (d < gap) {
        gap = d
        near = rect
      }
    }
    guideScratch.length = 0
    if (near !== null) {
      const [r0, , r1] = linesOf(near, cross)
      from = Math.min(from, r0)
      to = Math.max(to, r1)
    }
    return from === guide.from && to === guide.to ? guide : { ...guide, from, to }
  })
}

export const planGesture = (gesture: GestureState, context: CommandContext): PlanOutcome => {
  const preview = gesture.preview
  const byId = context.document.byId
  switch (preview.kind) {
    case "marquee":
      return planned({
        changeSet: { label: "Select", elements: [] },
        selectionAfter: { kind: "rect", rect: preview.rect, inside: preview.inside, add: preview.add }
      })
    case "transform": {
      const turn = preview.turn
      if (turn !== undefined) {
        if (!gesture.moved || turn.by === 0 || gesture.turn === null) return UNCHANGED
        const pivot = gesture.turn.pivot
        const befores: Array<Element> = []
        const afters: Array<Element> = []
        for (const id of gesture.selection.ids) {
          const before = byId.get(id)
          if (before === undefined) return invalid({ kind: "missing", id })
          befores.push(before)
          afters.push(turnElement(before, turn.by, pivot.x, pivot.y))
        }
        return planTurn(context, befores, afters)
      }
      const own = preview.own
      if (own !== undefined && gesture.own !== null && !gesture.own.quarter) {
        if (!gesture.moved) return UNCHANGED
        const id = gesture.selection.ids[0]
        const before = id === undefined ? undefined : byId.get(id)
        if (before === undefined || !turnable(before)) return UNCHANGED
        const after = { ...before, x: own.box.x, y: own.box.y, width: own.box.width, height: own.box.height }
        if (after.x === before.x && after.y === before.y && after.width === before.width && after.height === before.height) return UNCHANGED
        return planned({ changeSet: { label: "Resize", elements: [{ kind: "update", before, after }] } })
      }
      const matrix = preview.matrix
      if (isIdentity(matrix) || !gesture.moved) return UNCHANGED
      const ids = gesture.selection.ids
      if (preview.copy) {
        const copies = copiesOf(context, ids, (element) => transformElement(element, matrix))
        return planned({
          changeSet: { label: "Duplicate", elements: copies.map((after) => ({ kind: "add", after })) },
          selectionAfter: { kind: "set", ids: copies.map((element) => element.id) }
        })
      }
      const problem = scaleProblem(matrix, true)
      if (problem !== null) return invalid({ kind: "scale", problem })
      const translation = isTranslation(matrix)
      if (!translation && ids.some((id) => { const element = byId.get(id); return element !== undefined && skews(element, matrix) })) {
        return invalid({ kind: "scale", problem: "shear" })
      }
      const compact = translation ? compactShift(gesture.selection, context, matrix) : null
      if (compact !== null) return planned({ changeSet: compact })
      const group = ids.length > 1
      const elements = translateAll(
        ids,
        byId,
        translation ? (element) => transformElement(element, matrix) : (element) => resizeMember(element, matrix, group)
      )
      const changeSet: ChangeSet = translation
        ? {
          label: "Move",
          elements,
          transform: { matrix, margin: 0, members: gesture.selection.slots, certified: true }
        }
        : { label: "Resize", elements }
      return planned({ changeSet })
    }
    case "points": {
      const baseline = gesture.points
      if (baseline === null || !gesture.moved || preview.result.kind !== "changed") return UNCHANGED
      return planPoints(context, baseline.element, preview.result, baseline.label, preview.marks)
    }
    case "point-marquee": {
      if (!gesture.moved) {
        if (preview.leave) return planned({ changeSet: { label: "Select points", elements: [] }, points: { exit: true } })
        if (preview.add) return UNCHANGED
        return planned({ changeSet: { label: "Select points", elements: [] }, points: { select: { kind: "none" } } })
      }
      return planned({
        changeSet: { label: "Select points", elements: [] },
        points: { select: { kind: "rect", rect: preview.rect, add: preview.add } }
      })
    }
    case "style": {
      if (preview.value === null) return UNCHANGED
      const field = preview.field as "fill" | "stroke" | "strokeWidth"
      const value = preview.value
      const elements: Array<ElementChange> = []
      for (const id of gesture.selection.ids) {
        const before = byId.get(id)
        if (before === undefined || !(field in before)) continue
        if ((before as unknown as Record<string, unknown>)[field] === value) continue
        elements.push({ kind: "update", before, after: { ...before, [field]: value } as Element })
      }
      if (elements.length === 0) return UNCHANGED
      return planned({ changeSet: { label: "Style", elements } })
    }
  }
}

export const planPoints = (
  context: CommandContext,
  element: PathElement,
  result: Changed,
  label: string,
  marks: PointMarks,
  coalesce?: string
): PlanOutcome => {
  if (context.document.byId.get(element.id) !== element) return reject({ kind: "stale" })
  if (element.locked || !element.visible) return reject({ kind: "locked", ids: [element.id] })
  const topology = result.remap !== sameKeys
  if (result.path.count === 0) {
    return planned({
      changeSet: { label, elements: [{ kind: "remove", before: element }] },
      selectionAfter: { kind: "none" },
      points: { exit: true }
    })
  }
  const after: PathElement = { ...element, path: stampPath(result.path), closed: closedOf(result.path) }
  return planned({
    changeSet: { label, elements: [{ kind: "update", before: element, after }] },
    points: { marks, topology },
    ...(coalesce === undefined ? {} : { coalesce })
  })
}

const handleNames: ReadonlyArray<readonly [Handle, number, number]> = [
  ["nw", 0, 0],
  ["n", 0.5, 0],
  ["ne", 1, 0],
  ["e", 1, 0.5],
  ["se", 1, 1],
  ["s", 0.5, 1],
  ["sw", 0, 1],
  ["w", 0, 0.5]
]

export const handleReach = 6
export const sideHandleMin = 24
export const innerCornerMin = 10

export const handleAt = (selection: Slices["selection"], zoom: number, at: Point): Handle | null => {
  if (selection.locked) return null
  const frame = selection.frame
  const box = frame === null ? selection.box : frame.box
  if (box === null) return null
  const point = frame === null ? at : turnPoint(-frame.angle, box.x + box.width / 2, box.y + box.height / 2, at.x, at.y)
  const reach = handleReach / zoom
  const screenW = box.width * zoom
  const screenH = box.height * zoom
  const sides = screenW >= sideHandleMin && screenH >= sideHandleMin
  const outsideOnly = screenW < innerCornerMin || screenH < innerCornerMin
  const x0 = box.x
  const y0 = box.y
  const x1 = box.x + box.width
  const y1 = box.y + box.height
  for (const [handle, fx, fy] of handleNames) {
    if (fx !== 0.5 && fy !== 0.5) {
      const hx = x0 + box.width * fx
      const hy = y0 + box.height * fy
      if (Math.abs(point.x - hx) > reach || Math.abs(point.y - hy) > reach) continue
      if (outsideOnly) {
        const outX = fx === 0 ? point.x < x0 : point.x > x1
        const outY = fy === 0 ? point.y < y0 : point.y > y1
        if (!outX && !outY) continue
      }
      return handle
    }
  }
  if (!sides) return null
  const insideX = point.x > x0 + reach && point.x < x1 - reach
  const insideY = point.y > y0 + reach && point.y < y1 - reach
  if (insideX && Math.abs(point.y - y0) <= reach) return "n"
  if (insideX && Math.abs(point.y - y1) <= reach) return "s"
  if (insideY && Math.abs(point.x - x0) <= reach) return "w"
  if (insideY && Math.abs(point.x - x1) <= reach) return "e"
  return null
}

const handleRing: ReadonlyArray<Handle> = ["e", "se", "s", "sw", "w", "nw", "n", "ne"]

export const turnHandle = (handle: Handle, degrees: number): Handle => {
  const steps = Math.round(degrees / 45)
  return handleRing[(((handleRing.indexOf(handle) + steps) % 8) + 8) % 8]!
}

export const turnReach = 18

export const turnAt = (selection: Slices["selection"], zoom: number, at: Point): Handle | null => {
  if (selection.locked || turnsNothing(selection.types)) return null
  const frame = selection.frame
  const box = frame === null ? selection.box : frame.box
  if (box === null) return null
  const point = frame === null ? at : turnPoint(-frame.angle, box.x + box.width / 2, box.y + box.height / 2, at.x, at.y)
  const x0 = box.x
  const y0 = box.y
  const x1 = box.x + box.width
  const y1 = box.y + box.height
  if (point.x >= x0 && point.x <= x1 && point.y >= y0 && point.y <= y1) return null
  const reach = turnReach / zoom
  const west = point.x < x0 + box.width / 2
  const north = point.y < y0 + box.height / 2
  const cx = west ? x0 : x1
  const cy = north ? y0 : y1
  if (Math.hypot(point.x - cx, point.y - cy) > reach) return null
  return north ? (west ? "nw" : "ne") : west ? "sw" : "se"
}

export interface SelectContext extends CommandContext {
  readonly anchor: Id | null
  readonly rows: RowOrder
}

const scratch: Array<Id> = []

export const selectionFor = (intent: SelectIntent, context: SelectContext): SelectionRef => {
  const { document, indexes, selection } = context
  const slotOf = indexes.slotOf
  const live = (ids: ReadonlyArray<Id>) => ids.filter((id) => document.byId.has(id))
  switch (intent.kind) {
    case "none":
      return makeSelection([], slotOf)
    case "set":
      return makeSelection(live(intent.ids), slotOf)
    case "add":
      return makeSelection([...selection.ids, ...live(intent.ids)], slotOf)
    case "toggle":
      if (!document.byId.has(intent.id)) return selection
      return selection.membership.has(intent.id)
        ? makeSelection(selection.ids.filter((id) => id !== intent.id), slotOf, selection.primary)
        : makeSelection([...selection.ids, intent.id], slotOf, intent.id)
    case "all": {
      const listed = indexes.selectable()
      if (listed !== null) return selectionOfSlots(listed.ids, listed.slots, slotOf)
      const ids: Array<Id> = []
      for (const element of document.byId.values()) if (!element.locked && element.visible) ids.push(element.id)
      return makeSelection(ids, slotOf)
    }
    case "listed": {
      const ids: Array<Id> = []
      for (const id of context.rows.order(intent.filter)) {
        const element = document.byId.get(id)
        if (element !== undefined && !element.locked && element.visible) ids.push(id)
      }
      return makeSelection(ids, slotOf)
    }
    case "same": {
      const primary = selection.primary === null ? undefined : document.byId.get(selection.primary)
      if (primary === undefined) return selection
      const ids: Array<Id> = []
      for (const element of document.byId.values()) {
        if (element.locked || !element.visible) continue
        if (intent.by === "type" ? element.type === primary.type : sameFill(element, primary)) ids.push(element.id)
      }
      return makeSelection(ids, slotOf, primary.id)
    }
    case "range": {
      const order = context.rows.order(intent.filter)
      const anchor = context.anchor
      const to = order.indexOf(intent.to)
      if (to < 0) return selection
      const from = anchor === null ? -1 : order.indexOf(anchor)
      if (from < 0) return makeSelection([intent.to], slotOf)
      const lo = Math.min(from, to)
      const hi = Math.max(from, to)
      const selected = makeSelection(order.slice(lo, hi + 1), slotOf, intent.to)
      return selected
    }
    case "rect": {
      indexes.search(intent.rect, scratch)
      const hits: Array<Id> = intent.add ? selection.ids.slice() : []
      for (const id of scratch) {
        const element = document.byId.get(id)!
        if (element.locked || !element.visible) continue
        if (!marqueeHit(element, intent.rect, intent.inside)) continue
        hits.push(id)
      }
      scratch.length = 0
      return makeSelection(hits, slotOf)
    }
  }
}

const sameFill = (a: Element, b: Element): boolean =>
  "fill" in a && "fill" in b && (a as { fill: string }).fill === (b as { fill: string }).fill

