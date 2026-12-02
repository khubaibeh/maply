import { scaleProblem, scaling, shapeRect, transformElement, translateElement, turnElement } from "../domain/geometry.ts"
import { cosSin, normalizeAngle, type Turnable, turnable, toWorld, withRotation } from "../domain/rotation.ts"
import { typeBit } from "./indexes/indexCore.ts"
import { type CanvasFrame, canBind, type CellChange, type Element, type ElementChange, type Id, type NameGrid, type PathElement, type Rect } from "../domain/model.ts"
import { type PathData, stampPath } from "../domain/path/path.ts"
import { closedOf } from "../domain/path/pathEdit.ts"
import { clampShift, fitGroup, frameAround, limitsFor, slanted, tidy } from "../domain/bounds.ts"
import { keysBetween } from "../domain/order.ts"
import { cleanName } from "../domain/names.ts"
import { type Command, type CommandContext, invalid, planned, reject, UNCHANGED } from "./commands.ts"
import { copiesOf, keepsRatio, lockedIn, planTurn, shiftFloor, topKey } from "./steps.ts"

type Draft = Element extends infer E ? E extends Element ? Omit<E, "id" | "orderKey"> : never : never

export type FieldPatch = Partial<{
  name: string
  fill: string
  stroke: string
  strokeWidth: number
  locked: boolean
  visible: boolean
  text: string
  fontSize: number
  x: number
  y: number
  width: number
  height: number
  r: number
  assetId: string | null
  crop: Rect
  bindable: boolean
}>

const missing = (ids: ReadonlyArray<Id>, context: CommandContext) =>
  ids.find((id) => !context.document.byId.has(id))

const targetIds = (ids: ReadonlyArray<Id> | "selection", context: CommandContext): ReadonlyArray<Id> =>
  ids === "selection" ? context.selection.ids : ids

export const addElements = (drafts: ReadonlyArray<Draft>, label = "Add"): Command => (context) => {
  if (drafts.length === 0) return UNCHANGED
  const keys = keysBetween(topKey(context), null, drafts.length)
  const elements = drafts.map((draft, i) => ({ ...draft, id: context.newId(), orderKey: keys[i]! }) as Element)
  return planned({
    changeSet: { label, elements: elements.map((after) => ({ kind: "add", after })) },
    selectionAfter: { kind: "set", ids: elements.map((element) => element.id) }
  })
}

export const replacePath = (before: PathElement, path: PathData, label: string): Command => (context) => {
  if (context.document.byId.get(before.id) !== before) return reject({ kind: "stale" })
  if (before.locked || !before.visible) return reject({ kind: "locked", ids: [before.id] })
  const after: PathElement = { ...before, path: stampPath(path), closed: closedOf(path) }
  return planned({
    changeSet: { label, elements: [{ kind: "update", before, after }] },
    selectionAfter: { kind: "set", ids: [before.id] }
  })
}

export const removeElements = (ids: ReadonlyArray<Id> | "selection" = "selection"): Command => (context) => {
  const targets = targetIds(ids, context)
  if (targets.length === 0) return UNCHANGED
  if (ids === "selection" && context.selection.slots.length === targets.length) {
    const slots = context.selection.slots
    const elements: Array<ElementChange> = []
    for (let i = 0; i < slots.length; i++) {
      const before = context.indexes.element(slots[i]!)
      if (before === null || before.id !== targets[i]) return invalid({ kind: "missing", id: targets[i]! })
      elements.push({ kind: "remove", before })
    }
    return planned({ changeSet: { label: "Delete", elements }, selectionAfter: { kind: "none" } })
  }
  const gone = missing(targets, context)
  if (gone !== undefined) return invalid({ kind: "missing", id: gone })
  const elements: Array<ElementChange> = targets.map((id) => ({ kind: "remove", before: context.document.byId.get(id)! }))
  return planned({ changeSet: { label: "Delete", elements }, selectionAfter: { kind: "none" } })
}

export const setFields = (
  ids: ReadonlyArray<Id> | "selection",
  patch: FieldPatch,
  options: { readonly label?: string; readonly coalesce?: string } = {}
): Command =>
(context) => {
  const targets = targetIds(ids, context)
  const gone = missing(targets, context)
  if (gone !== undefined) return invalid({ kind: "missing", id: gone })
  const elements: Array<ElementChange> = []
  if (patch.name !== undefined) {
    const { name, ...rest } = patch
    const clean = cleanName(name)
    patch = clean === "" ? rest : { ...rest, name: clean }
  }
  const keys = Object.keys(patch) as Array<keyof FieldPatch>
  for (const id of targets) {
    const before = context.document.byId.get(id)!
    const record = before as unknown as Record<string, unknown>
    let changed = false
    const next: Record<string, unknown> = { ...record }
    for (const key of keys) {
      if (!(key in record)) continue
      if (record[key] === patch[key]) continue
      if (key === "x" || key === "y") {
        if (before.type === "circle") continue
      }
      if (key === "bindable" && !canBind(before.type)) continue
      next[key] = patch[key]
      changed = true
    }
    if (changed) elements.push({ kind: "update", before, after: next as unknown as Element })
  }
  if (elements.length === 0) return UNCHANGED
  return planned({
    changeSet: { label: options.label ?? "Edit", elements },
    ...(options.coalesce !== undefined ? { coalesce: options.coalesce } : {})
  })
}

export { rename } from "./nameEdits.ts"

const typeMask = typeBit.rect | typeBit.circle | typeBit.path | typeBit.text | typeBit.image

export const rotateBy = (degrees: number, coalesce?: string): Command => (context) => {
  const selection = context.selection
  const turn = normalizeAngle(degrees)
  if (selection.size === 0 || turn === 0) return UNCHANGED
  const locked = lockedIn(selection, context.indexes.locked)
  if (locked.length > 0) return reject({ kind: "locked", ids: locked })
  const measure = context.indexes.measure(selection.slots)
  const box = measure.box
  if (box === null || (measure.bits & typeMask) === typeBit.circle) return UNCHANGED
  const px = box.x + box.width / 2
  const py = box.y + box.height / 2
  const befores: Array<Element> = []
  const afters: Array<Element> = []
  for (const id of selection.ids) {
    const before = context.document.byId.get(id)
    if (before === undefined) return invalid({ kind: "missing", id })
    befores.push(before)
    afters.push(turnElement(before, turn, px, py))
  }
  return planTurn(context, befores, afters, coalesce)
}

export const setRotation = (ids: ReadonlyArray<Id> | "selection", degrees: number, coalesce?: string): Command => (context) => {
  const targets = targetIds(ids, context)
  const gone = missing(targets, context)
  if (gone !== undefined) return invalid({ kind: "missing", id: gone })
  const befores: Array<Element> = []
  const afters: Array<Element> = []
  const locked: Array<Id> = []
  for (const id of targets) {
    const before = context.document.byId.get(id)!
    if (!turnable(before)) continue
    const after = withRotation(before, degrees)
    if (after === before) continue
    if (before.locked) locked.push(id)
    befores.push(before)
    afters.push(after)
  }
  if (locked.length > 0) return reject({ kind: "locked", ids: locked })
  return planTurn(context, befores, afters, coalesce)
}

export { shiftFloor }

export const moveBy = (wantX: number, wantY: number, coalesce?: string): Command => (context) => {
  const selection = context.selection
  if (selection.size === 0 || (wantX === 0 && wantY === 0)) return UNCHANGED
  const locked = lockedIn(selection, context.indexes.locked)
  if (locked.length > 0) return reject({ kind: "locked", ids: locked })
  const box = context.indexes.measure(selection.slots).box
  const { dx, dy } = box === null ? { dx: wantX, dy: wantY } : clampShift(box, limitsFor(context.document.canvas, box), wantX, wantY)
  if (dx === 0 && dy === 0) return UNCHANGED
  const slots = selection.slots
  const transform = {
    matrix: { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy },
    margin: 0,
    members: slots,
    certified: true
  }
  const coalescing = coalesce !== undefined ? { coalesce } : {}
  if (slots.length < shiftFloor) {
    const elements: Array<ElementChange> = []
    for (let i = 0; i < slots.length; i++) {
      const before = context.indexes.element(slots[i]!)!
      elements.push({ kind: "update", before, after: translateElement(before, dx, dy) })
    }
    return planned({ changeSet: { label: "Move", elements, transform }, ...coalescing })
  }
  return planned({
    changeSet: { label: "Move", elements: [], moves: [{ ids: selection.ids, members: slots, dx, dy }], transform },
    ...coalescing
  })
}

export const duplicate = (dx = 10, dy = 10): Command => (context) => {
  if (context.selection.size === 0) return UNCHANGED
  const copies = fitGroup(copiesOf(context, context.selection.ids, (element) => translateElement(element, dx, dy)), context.document.canvas)
  return planned({
    changeSet: { label: "Duplicate", elements: copies.map((after) => ({ kind: "add", after })) },
    selectionAfter: { kind: "set", ids: copies.map((element) => element.id) }
  })
}

export const reorder = (where: "front" | "back" | "forward" | "backward"): Command => (context) => {
  const selection = context.selection
  if (selection.size === 0) return UNCHANGED
  const { order, byId, rank } = context.document
  const ids = selection.ids.slice().sort((a, b) => rank.get(a)! - rank.get(b)!)
  let lo: string | null
  let hi: string | null
  if (where === "front") {
    lo = byId.get(order[order.length - 1]!)!.orderKey
    hi = null
  } else if (where === "back") {
    lo = null
    hi = byId.get(order[0]!)!.orderKey
  } else {
    const edge = where === "forward" ? rank.get(ids[ids.length - 1]!)! : rank.get(ids[0]!)!
    let at = where === "forward" ? edge + 1 : edge - 1
    while (at >= 0 && at < order.length && selection.membership.has(order[at]!)) at += where === "forward" ? 1 : -1
    if (at < 0 || at >= order.length) return UNCHANGED
    if (where === "forward") {
      lo = byId.get(order[at]!)!.orderKey
      hi = at + 1 < order.length ? byId.get(order[at + 1]!)!.orderKey : null
    } else {
      lo = at > 0 ? byId.get(order[at - 1]!)!.orderKey : null
      hi = byId.get(order[at]!)!.orderKey
    }
  }
  if (lo !== null && hi !== null && lo >= hi) return invalid({ kind: "order-collision" })
  const keys = keysBetween(lo, hi, ids.length)
  const elements: Array<ElementChange> = ids.map((id, i) => {
    const before = byId.get(id)!
    return { kind: "update", before, after: { ...before, orderKey: keys[i]! } }
  })
  return planned({ changeSet: { label: "Reorder", elements } })
}

export type StackSide = "above" | "below"

export const restack = (ids: ReadonlyArray<Id>, target: Id, side: StackSide): Command => (context) => {
  const { byId, order, rank } = context.document
  const lost = missing(ids, context)
  if (lost !== undefined) return invalid({ kind: "missing", id: lost })
  const at = rank.get(target)
  if (at === undefined) return invalid({ kind: "missing", id: target })
  if (ids.length === 0) return UNCHANGED
  const moving = new Set(ids)
  const sorted = [...moving].sort((a, b) => rank.get(a)! - rank.get(b)!)
  let place = 0
  for (let i = 0; i < at; i++) if (!moving.has(order[i]!)) place++
  if (side === "above" && !moving.has(target)) place++
  const first = rank.get(sorted[0]!)!
  let still = first === place
  for (let i = 1; still && i < sorted.length; i++) still = rank.get(sorted[i]!) === first + i
  if (still) return UNCHANGED
  let lo: string | null = null
  let hi: string | null = null
  let seen = 0
  for (let i = 0; i < order.length; i++) {
    const id = order[i]!
    if (moving.has(id)) continue
    if (seen === place) {
      hi = byId.get(id)!.orderKey
      break
    }
    lo = byId.get(id)!.orderKey
    seen++
  }
  if (lo !== null && hi !== null && lo >= hi) return invalid({ kind: "order-collision" })
  const keys = keysBetween(lo, hi, sorted.length)
  const elements: Array<ElementChange> = sorted.map((id, i) => {
    const before = byId.get(id)!
    return { kind: "update", before, after: { ...before, orderKey: keys[i]! } }
  })
  return planned({ changeSet: { label: "Reorder", elements }, selectionAfter: { kind: "set", ids: sorted } })
}

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom"

export const align = (to: Alignment): Command => (context) => {
  const selection = context.selection
  if (selection.size === 0) return UNCHANGED
  const locked = lockedIn(selection, context.indexes.locked)
  if (locked.length > 0) return reject({ kind: "locked", ids: locked })
  const byId = context.document.byId
  const rects = selection.ids.map((id) => shapeRect(byId.get(id)!))
  const frame = context.document.canvas
  let minX = selection.size === 1 ? frame.x : Infinity
  let minY = selection.size === 1 ? frame.y : Infinity
  let maxX = selection.size === 1 ? frame.x + frame.width : -Infinity
  let maxY = selection.size === 1 ? frame.y + frame.height : -Infinity
  if (selection.size > 1) for (const r of rects) {
    if (r.x < minX) minX = r.x
    if (r.y < minY) minY = r.y
    if (r.x + r.width > maxX) maxX = r.x + r.width
    if (r.y + r.height > maxY) maxY = r.y + r.height
  }
  const elements: Array<ElementChange> = []
  selection.ids.forEach((id, i) => {
    const r = rects[i]!
    const dx = to === "left" ? minX - r.x : to === "right" ? maxX - r.x - r.width : to === "center"
      ? Math.round((minX + maxX) / 2 - r.width / 2) - r.x
      : 0
    const dy = to === "top" ? minY - r.y : to === "bottom" ? maxY - r.y - r.height : to === "middle"
      ? Math.round((minY + maxY) / 2 - r.height / 2) - r.y
      : 0
    if (dx === 0 && dy === 0) return
    const before = byId.get(id)!
    elements.push({ kind: "update", before, after: translateElement(before, dx, dy) })
  })
  if (elements.length === 0) return UNCHANGED
  return planned({ changeSet: { label: "Align", elements } })
}

export const resizeSelection = (box: Rect, size: { readonly width?: number; readonly height?: number }, coalesce?: string): Command =>
(context) => {
  const selection = context.selection
  if (selection.size === 0) return UNCHANGED
  const locked = lockedIn(selection, context.indexes.locked)
  if (locked.length > 0) return reject({ kind: "locked", ids: locked })
  if (size.width !== undefined && box.width === 0 && size.width !== 0) return invalid({ kind: "zero-size" })
  if (size.height !== undefined && box.height === 0 && size.height !== 0) return invalid({ kind: "zero-size" })
  const byId = context.document.byId
  if (selection.size === 1) {
    const only = byId.get(selection.ids[0]!)
    if (only !== undefined && turnable(only) && only.rotation !== undefined) return resizeTurned(only, size, coalesce)
  }
  const ratio = (keepsRatio(selection, byId, context.indexes.measure(selection.slots).bits) ||
    selection.ids.some((id) => slanted(byId.get(id)!))) && box.width > 0 && box.height > 0
  const asked = size.width ?? (ratio && size.height !== undefined ? box.width * size.height / box.height : box.width)
  const tall = ratio && size.width !== undefined ? box.height * asked / box.width : size.height ?? box.height
  const limits = limitsFor(context.document.canvas, box)
  const roomW = limits.x + limits.width - box.x
  const roomH = limits.y + limits.height - box.y
  const fit = ratio ? Math.min(1, asked > roomW ? roomW / asked : 1, tall > roomH ? roomH / tall : 1) : 1
  const width = ratio ? asked * fit : Math.min(asked, roomW)
  const height = ratio ? tall * fit : Math.min(tall, roomH)
  const sx = box.width > 0 ? width / box.width : 1
  const sy = box.height > 0 ? height / box.height : 1
  if (sx === 1 && sy === 1) return UNCHANGED
  const matrix = scaling(sx, sy, box.x, box.y)
  const problem = scaleProblem(matrix, false)
  if (problem !== null) return invalid({ kind: "scale", problem })
  const slots = selection.slots
  const aligned = slots.length === selection.ids.length
  const elements: Array<ElementChange> = selection.ids.map((id, i) => {
    const before = (aligned ? context.indexes.element(slots[i]!) : null) ?? byId.get(id)!
    return { kind: "update", before, after: tidy(transformElement(before, matrix)) }
  })
  return planned({
    changeSet: { label: "Resize", elements },
    ...(coalesce !== undefined ? { coalesce } : {})
  })
}

const resizeTurned = (before: Turnable, size: { readonly width?: number; readonly height?: number }, coalesce?: string) => {
  const ratio = before.type === "image" && before.width > 0 && before.height > 0
  let width = size.width ?? before.width
  let height = size.height ?? before.height
  if (ratio && size.width !== undefined && size.height === undefined) height = before.height * width / before.width
  if (ratio && size.height !== undefined && size.width === undefined) width = before.width * height / before.height
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return invalid({ kind: "scale", problem: "non-finite" })
  if (width === before.width && height === before.height) return UNCHANGED
  const corner = toWorld(before, before.x, before.y)
  const [c, s] = cosSin(before.rotation ?? 0)
  const cx = corner.x + c * width / 2 - s * height / 2
  const cy = corner.y + s * width / 2 + c * height / 2
  const after = tidy({ ...before, x: cx - width / 2, y: cy - height / 2, width, height })
  return planned({
    changeSet: { label: "Resize", elements: [{ kind: "update", before, after }] },
    ...(coalesce !== undefined ? { coalesce } : {})
  })
}

export const setCanvas = (
  wanted: CanvasFrame,
  options: { readonly coalesce?: string; readonly held?: Rect | null } = {}
): Command =>
(context) => {
  const before = context.document.canvas
  const held = options.held === undefined ? context.indexes.heldBox(before) : options.held
  const frame: CanvasFrame = { ...frameAround(wanted, held), color: wanted.color }
  if (
    before.x === frame.x && before.y === frame.y && before.width === frame.width && before.height === frame.height &&
    before.color === frame.color
  ) return UNCHANGED
  return planned({ changeSet: { label: "Canvas", elements: [], canvas: { before, after: frame } }, coalesce: options.coalesce ?? "canvas" })
}

export const setProjectName = (name: string): Command => (context) => {
  if (context.document.name === name) return UNCHANGED
  return planned({ changeSet: { label: "Rename project", elements: [], name: { before: context.document.name, after: name } } })
}

export const setCells = (
  cells: ReadonlyArray<{ readonly row: number; readonly col: number; readonly value: string }>
): Command =>
(context) => {
  const grid = context.document.grid
  const changes: Array<CellChange> = []
  for (const cell of cells) {
    if (cell.row < 0 || cell.col < 0) return invalid({ kind: "negative-cell" })
    const before = grid.rows[cell.row]?.[cell.col] ?? ""
    if (before !== cell.value) changes.push({ row: cell.row, col: cell.col, before, after: cell.value })
  }
  if (changes.length === 0) return UNCHANGED
  return planned({ changeSet: { label: "Edit cells", elements: [], grid: { kind: "cells", cells: changes } } })
}

export const replaceGrid = (after: NameGrid): Command => (context) => {
  if (context.document.grid === after) return UNCHANGED
  return planned({
    changeSet: { label: "Import grid", elements: [], grid: { kind: "replace", before: context.document.grid, after } }
  })
}
