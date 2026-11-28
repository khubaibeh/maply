import {
  isIdentity,
  isSingular,
  isTranslation,
  rectContains,
  shapeRect,
  transformElement
} from "../domain/geometry.ts"
import type { ChangeSet, Element, ElementChange, Id, Point, Rect } from "../domain/model.ts"
import { keysBetween } from "../domain/order.ts"
import { setPoint } from "../domain/path.ts"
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
import type { GestureIntent, GestureState, Handle, SelectIntent, SelectionRef } from "./session.ts"
import { makeSelection } from "./session.ts"

let idCounter = 0
const idBase = Math.random().toString(36).slice(2, 8)

export const newId = (): Id => `${idBase}${(idCounter++).toString(36)}`

export const needOf = (intent: GestureIntent): Need => intent.kind === "marquee" ? "select" : "edit"

export const snapsFor = (intent: GestureIntent): boolean =>
  intent.kind === "move" || intent.kind === "resize" || intent.kind === "vertex"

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
    case "style": {
      if (context.selection.size === 0) return { kind: "invalid", reason: "empty selection" }
      if (intent.kind === "style") return null
      const locked = lockedIn(context.selection, context.indexes.locked)
      return locked.length > 0 ? { kind: "locked", ids: locked } : null
    }
    case "vertex": {
      const target = context.document.byId.get(intent.id)
      if (target === undefined || target.type !== "path") return { kind: "invalid", reason: "no path" }
      if (intent.index < 0 || intent.index >= target.path.count) return { kind: "invalid", reason: "no vertex" }
      return target.locked ? { kind: "locked", ids: [target.id] } : null
    }
    case "crop": {
      const target = context.document.byId.get(intent.id)
      if (target === undefined || target.type !== "image") return { kind: "invalid", reason: "no image" }
      return target.locked ? { kind: "locked", ids: [target.id] } : null
    }
  }
}

export const gestureOrigin = (intent: GestureIntent, context: CommandContext): Point | null => {
  if (intent.kind !== "vertex") return null
  const target = context.document.byId.get(intent.id)
  if (target === undefined || target.type !== "path") return null
  const point = target.path.pointAt(intent.index, intent.point ?? 0)
  return { x: target.x + point.x, y: target.y + point.y }
}

export const gestureBounds = (
  intent: GestureIntent,
  context: CommandContext,
  selectionBox: Rect | null
): Rect | null => {
  if (intent.kind === "crop") {
    const target = context.document.byId.get(intent.id)
    return target !== undefined && target.type === "image" ? target.crop : null
  }
  return selectionBox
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

export const copiesOf = (
  context: CommandContext,
  ids: ReadonlyArray<Id>,
  map: (element: Element) => Element
): Array<Element> => {
  const rank = context.document.rank
  const sorted = ids.slice().sort((a, b) => rank.get(a)! - rank.get(b)!)
  const keys = keysBetween(topKey(context), null, sorted.length)
  return sorted.map((id, i) => ({ ...map(context.document.byId.get(id)!), id: newId(), orderKey: keys[i]! }))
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
      if (isSingular(matrix)) return invalid("singular transform")
      const elements = translateAll(ids, byId, (element) => transformElement(element, matrix))
      const translation = isTranslation(matrix)
      const changeSet: ChangeSet = translation
        ? {
          label: "Move",
          elements,
          transform: { matrix, margin: 0, members: gesture.selection.slots, certified: true }
        }
        : { label: "Resize", elements }
      return planned({ changeSet })
    }
    case "vertex": {
      const target = byId.get(preview.id)
      if (target === undefined || target.type !== "path") return reject({ kind: "stale" })
      const path = setPoint(target.path, preview.index, preview.point, preview.to.x - target.x, preview.to.y - target.y)
      return planned({
        changeSet: { label: "Edit point", elements: [{ kind: "update", before: target, after: { ...target, path } }] }
      })
    }
    case "crop": {
      const target = byId.get(preview.id)
      if (target === undefined || target.type !== "image") return reject({ kind: "stale" })
      if (target.crop.x === preview.crop.x && target.crop.y === preview.crop.y) return UNCHANGED
      return planned({
        changeSet: {
          label: "Crop",
          elements: [{ kind: "update", before: target, after: { ...target, crop: preview.crop } }]
        }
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

export const handleAt = (selection: Slices["selection"], zoom: number, point: Point): Handle | null => {
  const box = selection.box
  if (box === null || selection.locked) return null
  const reach = handleReach / zoom
  for (const [handle, fx, fy] of handleNames) {
    const hx = box.x + box.width * fx
    const hy = box.y + box.height * fy
    if (Math.abs(point.x - hx) <= reach && Math.abs(point.y - hy) <= reach) return handle
  }
  return null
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
      const ids: Array<Id> = []
      for (const element of document.byId.values()) if (!element.locked && element.visible) ids.push(element.id)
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
        if (intent.inside) {
          const shape = shapeRect(element)
          if (!rectContains(intent.rect, shape.x, shape.y, shape.x + shape.width, shape.y + shape.height)) continue
        }
        hits.push(id)
      }
      scratch.length = 0
      return makeSelection(hits, slotOf)
    }
  }
}

const sameFill = (a: Element, b: Element): boolean =>
  "fill" in a && "fill" in b && (a as { fill: string }).fill === (b as { fill: string }).fill

