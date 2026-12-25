import { anchorX, anchorY, compose, placeElement } from "../domain/geometry.ts"
import type { ChangeSet, Element, ElementChange, GridChange, NameGrid, SlotMove } from "../domain/model.ts"
import { PathData } from "../domain/path/path.ts"
import type { PointKeep } from "./points.ts"
import type { SelectionRef } from "./session.ts"

export interface HistoryRecord {
  readonly label: string
  readonly changeSet: ChangeSet
  readonly selectionBefore: SelectionRef
  readonly selectionAfter: SelectionRef
  readonly coalesce: string | null
  readonly pointsBefore?: PointKeep | null
  readonly pointsAfter?: PointKeep | null
}

export interface HistoryEntry extends HistoryRecord {
  readonly beforeBytes: number
  readonly afterBytes: number
  readonly structuralBytes: number
  readonly selectionBytes: number
}

export interface Measured {
  readonly beforeBytes: number
  readonly afterBytes: number
  readonly structuralBytes: number
  readonly largestPayload: number
}

export const historyLimits = { entries: 200, bytes: 67_108_864, payload: 33_554_432 } as const

export const entryCost = 256
const objectCost = 64
const changeCost = 48
const cellCost = 48

export const valueBytes = (value: unknown): number => {
  if (typeof value === "number") return 8
  if (typeof value === "boolean") return 8
  if (typeof value === "string") return 16 + value.length * 2
  if (value === null || value === undefined) return 8
  if (value instanceof PathData) return objectCost + value.byteLength + value.chunks.length * objectCost
  if (typeof value === "object") {
    let n = objectCost
    for (const key in value) n += 8 + valueBytes((value as Record<string, unknown>)[key])
    return n
  }
  return 8
}

export const elementBytes = (element: Element): number => {
  let n = objectCost
  for (const key in element) n += 8 + valueBytes((element as unknown as Record<string, unknown>)[key])
  return n
}

const payloadOf = (value: unknown): number =>
  value instanceof PathData ? value.byteLength : typeof value === "string" ? value.length * 2 : 0

export const unsharedBytes = (from: PathData, to: PathData): number => {
  const kept = new Set(to.chunks)
  let n = objectCost
  for (const chunk of from.chunks) if (!kept.has(chunk)) n += objectCost + chunk.byteLength
  return n
}

const changedBytes = (from: Element, to: Element): number => {
  let n = 0
  const a = from as unknown as Record<string, unknown>
  const b = to as unknown as Record<string, unknown>
  for (const key in a) {
    const value = a[key]
    const other = b[key]
    if (value === other) continue
    n += 8 + (value instanceof PathData && other instanceof PathData ? unsharedBytes(value, other) : valueBytes(value))
  }
  return n
}

const gridBytes = (grid: NameGrid): number => {
  let n = objectCost
  for (const header of grid.headers) n += valueBytes(header)
  for (const row of grid.rows) {
    n += objectCost
    for (const cell of row) n += valueBytes(cell)
  }
  return n
}

const rowsBytes = (rows: ReadonlyArray<ReadonlyArray<string>>): number => {
  let n = 0
  for (const row of rows) {
    n += objectCost
    for (const cell of row) n += valueBytes(cell)
  }
  return n
}

export interface GridCost {
  readonly before: number
  readonly after: number
  readonly structural: number
}

export const gridChangeBytes = (change: GridChange): GridCost => {
  switch (change.kind) {
    case "replace":
      return { before: gridBytes(change.before), after: gridBytes(change.after), structural: objectCost }
    case "cells": {
      let before = 0
      let after = 0
      for (const cell of change.cells) {
        before += valueBytes(cell.before)
        after += valueBytes(cell.after)
      }
      return { before, after, structural: objectCost + change.cells.length * cellCost }
    }
    case "rows":
      return { before: rowsBytes(change.removed), after: rowsBytes(change.inserted), structural: objectCost + 16 }
    case "moveRows":
      return { before: 0, after: 0, structural: objectCost + 24 }
    case "columns":
      return {
        before: rowsBytes([change.removed.headers]) + rowsBytes(change.removed.cells),
        after: rowsBytes([change.inserted.headers]) + rowsBytes(change.inserted.cells),
        structural: objectCost + 16
      }
    case "header":
      return { before: valueBytes(change.before), after: valueBytes(change.after), structural: objectCost + 8 }
    case "batch": {
      let before = 0
      let after = 0
      let structural = objectCost
      for (const part of change.changes) {
        const cost = gridChangeBytes(part)
        before += cost.before
        after += cost.after
        structural += cost.structural
      }
      return { before, after, structural }
    }
  }
}

export const selectionBytes = (selection: SelectionRef): number =>
  objectCost * 2 + selection.ids.length * 40 + selection.slots.byteLength

export const pointBytes = (keep: PointKeep | null | undefined): number =>
  keep === null || keep === undefined ? 0 : objectCost * 2 + (keep.marks.anchors.length + keep.marks.segments.length) * 8 + 32

const movedFieldBytes = 32

type Held = (move: SlotMove) => number

const holdsNothing: Held = () => 0

const movesBytes = (changeSet: ChangeSet, held: Held): number => {
  let n = objectCost * 3 + valueBytes(changeSet.label)
  if (changeSet.transform !== undefined) n += objectCost * 2 + changeSet.transform.members.byteLength
  let last: Int32Array | null = null
  for (const move of changeSet.moves!) {
    n += objectCost + 16 + held(move)
    if (move.members !== last) n += move.members.byteLength + move.ids.length * 8
    last = move.members
  }
  return n
}

export const measure = (changeSet: ChangeSet, held: Held = holdsNothing): Measured => {
  if (
    changeSet.moves !== undefined && changeSet.elements.length === 0 && changeSet.canvas === undefined &&
    changeSet.grid === undefined
  ) {
    return {
      beforeBytes: changeSet.name === undefined ? 0 : valueBytes(changeSet.name.before),
      afterBytes: changeSet.name === undefined ? 0 : valueBytes(changeSet.name.after),
      structuralBytes: movesBytes(changeSet, held),
      largestPayload: 0
    }
  }
  const transform = changeSet.transform
  if (transform !== undefined && transform.certified && changeSet.canvas === undefined && changeSet.grid === undefined) {
    const n = changeSet.elements.length
    return {
      beforeBytes: n * movedFieldBytes + (changeSet.name === undefined ? 0 : valueBytes(changeSet.name.before)),
      afterBytes: n * movedFieldBytes + (changeSet.name === undefined ? 0 : valueBytes(changeSet.name.after)),
      structuralBytes: objectCost * 3 + valueBytes(changeSet.label) + n * changeCost + transform.members.byteLength,
      largestPayload: 0
    }
  }
  let before = 0
  let after = 0
  let structural = objectCost + valueBytes(changeSet.label)
  let largest = 0
  const payloadPass = changeSet.transform === undefined
  for (const change of changeSet.elements) {
    structural += changeCost
    switch (change.kind) {
      case "add":
        after += elementBytes(change.after)
        if (payloadPass) largest = Math.max(largest, payloadOf(maxPayload(change.after)))
        break
      case "remove":
        before += elementBytes(change.before)
        break
      case "update": {
        before += changedBytes(change.before, change.after)
        after += changedBytes(change.after, change.before)
        if (payloadPass) {
          const b = change.after as unknown as Record<string, unknown>
          const a = change.before as unknown as Record<string, unknown>
          for (const key in b) if (a[key] !== b[key]) largest = Math.max(largest, payloadOf(b[key]))
        }
        break
      }
    }
  }
  if (changeSet.transform !== undefined) structural += objectCost * 2 + changeSet.transform.members.byteLength
  if (changeSet.canvas !== undefined) {
    before += valueBytes(changeSet.canvas.before)
    after += valueBytes(changeSet.canvas.after)
  }
  if (changeSet.name !== undefined) {
    before += valueBytes(changeSet.name.before)
    after += valueBytes(changeSet.name.after)
  }
  if (changeSet.grid !== undefined) {
    const cost = gridChangeBytes(changeSet.grid)
    before += cost.before
    after += cost.after
    structural += cost.structural
  }
  return { beforeBytes: before, afterBytes: after, structuralBytes: structural, largestPayload: largest }
}

const maxPayload = (element: Element): unknown =>
  element.type === "path" ? element.path : element.type === "text" ? element.text : null

export const undoCharge = (entry: HistoryEntry): number =>
  entry.beforeBytes + entry.structuralBytes + entryCost + entry.selectionBytes

export const redoCharge = (entry: HistoryEntry): number =>
  entry.afterBytes + entry.structuralBytes + entryCost + entry.selectionBytes

const assetsOf = (changeSet: ChangeSet, visit: (asset: string) => void): void => {
  for (const change of changeSet.elements) {
    if (change.kind !== "add" && change.before.type === "image" && change.before.assetId !== null) {
      visit(change.before.assetId)
    }
    if (change.kind !== "remove" && change.after.type === "image" && change.after.assetId !== null) {
      visit(change.after.assetId)
    }
  }
}

const sameMembers = (a: Int32Array, b: Int32Array): boolean => {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

const mergeShifts = (first: ChangeSet, second: ChangeSet): ChangeSet | null => {
  if (first.elements.length !== 0 || second.elements.length !== 0) return null
  if (first.canvas !== undefined || second.canvas !== undefined || first.name !== undefined || second.name !== undefined) {
    return null
  }
  if (first.grid !== undefined || second.grid !== undefined) return null
  const a = first.transform
  const b = second.transform
  const joined = a !== undefined && b !== undefined && a.certified && b.certified && sameMembers(a.members, b.members)
  return {
    label: first.label,
    elements: [],
    moves: [...first.moves!, ...second.moves!],
    ...(joined
      ? {
        transform: { matrix: compose(b.matrix, a.matrix), margin: a.margin + b.margin, members: a.members, certified: true },
        origin: first.origin ?? first
      }
      : {})
  }
}

const mergeMoves = (first: ChangeSet, second: ChangeSet): ChangeSet | null => {
  const a = first.transform
  const b = second.transform
  if (a === undefined || b === undefined || !a.certified || !b.certified) return null
  if (first.canvas !== undefined || second.canvas !== undefined || first.name !== undefined || second.name !== undefined) {
    return null
  }
  if (first.grid !== undefined || second.grid !== undefined || !sameMembers(a.members, b.members)) return null
  const left = first.elements
  const right = second.elements
  if (left.length !== right.length) return null
  const elements: Array<ElementChange> = []
  for (let i = 0; i < left.length; i++) {
    const x = left[i]!
    const y = right[i]!
    if (x.kind !== "update" || y.kind !== "update" || x.after !== y.before) return null
    elements.push({ kind: "update", before: x.before, after: y.after })
  }
  return {
    label: first.label,
    elements,
    transform: { matrix: compose(b.matrix, a.matrix), margin: a.margin + b.margin, members: a.members, certified: true }
  }
}

const sameFields = (a: Element, b: Element): boolean => {
  const x = a as unknown as Record<string, unknown>
  const y = b as unknown as Record<string, unknown>
  let n = 0
  for (const key in x) {
    if (x[key] !== y[key]) return false
    n++
  }
  return n === Object.keys(y).length
}

const asShift = (changeSet: ChangeSet): ChangeSet | null => {
  if (changeSet.moves !== undefined) return changeSet
  const transform = changeSet.transform
  if (transform === undefined || !transform.certified || transform.margin !== 0) return null
  if (changeSet.canvas !== undefined || changeSet.grid !== undefined || changeSet.name !== undefined) return null
  const { a, b, c, d, e: dx, f: dy } = transform.matrix
  const changes = changeSet.elements
  if (a !== 1 || b !== 0 || c !== 0 || d !== 1 || changes.length !== transform.members.length) return null
  const ids: Array<string> = []
  for (const change of changes) {
    if (change.kind !== "update") return null
    const x = anchorX(change.before)
    const y = anchorY(change.before)
    if (x + dx - dx !== x || y + dy - dy !== y) return null
    if (!sameFields(change.after, placeElement(change.before, x + dx, y + dy))) return null
    ids.push(change.before.id)
  }
  return {
    label: changeSet.label,
    elements: [],
    moves: [{ ids, members: transform.members, dx, dy }],
    transform,
    origin: changeSet.origin ?? changeSet
  }
}

const mergeChanges = (first: ChangeSet, second: ChangeSet): ChangeSet | null => {
  if (first.moves !== undefined || second.moves !== undefined) {
    const a = asShift(first)
    const b = asShift(second)
    return a !== null && b !== null ? mergeShifts(a, b) : null
  }
  const moves = mergeMoves(first, second)
  if (moves !== null) return moves
  const byId = new Map<string, ElementChange | null>()
  const order: Array<string> = []
  const idOf = (change: ElementChange) => change.kind === "add" ? change.after.id : change.before.id
  for (const change of first.elements) {
    byId.set(idOf(change), change)
    order.push(idOf(change))
  }
  for (const change of second.elements) {
    const id = idOf(change)
    const prior = byId.get(id)
    if (prior === undefined) {
      byId.set(id, change)
      order.push(id)
      continue
    }
    if (prior === null) {
      byId.set(id, change)
      continue
    }
    const before = prior.kind === "add" ? null : prior.before
    const after = change.kind === "remove" ? null : change.after
    byId.set(
      id,
      before === null
        ? after === null ? null : { kind: "add", after }
        : after === null
        ? { kind: "remove", before }
        : { kind: "update", before, after }
    )
  }
  const elements: Array<ElementChange> = []
  for (const id of order) {
    const change = byId.get(id)
    if (change !== null && change !== undefined) elements.push(change)
  }
  const canvas = first.canvas !== undefined || second.canvas !== undefined
    ? { before: (first.canvas ?? second.canvas)!.before, after: (second.canvas ?? first.canvas)!.after }
    : undefined
  const name = first.name !== undefined || second.name !== undefined
    ? { before: (first.name ?? second.name)!.before, after: (second.name ?? first.name)!.after }
    : undefined
  return {
    label: first.label,
    elements,
    ...(canvas !== undefined ? { canvas } : {}),
    ...(name !== undefined ? { name } : {}),
    ...(second.grid !== undefined || first.grid !== undefined
      ? {
        grid: first.grid !== undefined && second.grid !== undefined && first.grid.kind === "cells" &&
            second.grid.kind === "cells"
          ? { kind: "cells" as const, cells: first.grid.cells.concat(second.grid.cells) }
          : first.grid !== undefined && second.grid !== undefined
          ? { kind: "batch" as const, changes: [first.grid, second.grid] }
          : (second.grid ?? first.grid)!
      }
      : {})
  }
}

export interface HistoryRead {
  readonly undo: ReadonlyArray<HistoryEntry>
  readonly redo: ReadonlyArray<HistoryEntry>
  readonly retainedBytes: number
  readonly evicted: number
}

export class History {
  undo: Array<HistoryEntry> = []
  redo: Array<HistoryEntry> = []
  retainedBytes = 0
  readonly limit = historyLimits
  readonly pins = new Map<string, number>()
  evicted = 0
  private readonly held: Held

  constructor(held: Held = holdsNothing) {
    this.held = held
  }

  private pin(entry: HistoryEntry, delta: number): void {
    assetsOf(entry.changeSet, (asset) => {
      const next = (this.pins.get(asset) ?? 0) + delta
      if (next <= 0) this.pins.delete(asset)
      else this.pins.set(asset, next)
    })
  }

  clear(): void {
    this.undo = []
    this.redo = []
    this.retainedBytes = 0
    this.pins.clear()
  }

  entryOf(record: HistoryRecord, measured: Measured = measure(record.changeSet, this.held)): HistoryEntry {
    const sel = selectionBytes(record.selectionBefore) +
      (record.selectionAfter === record.selectionBefore ? 0 : selectionBytes(record.selectionAfter)) +
      pointBytes(record.pointsBefore) + pointBytes(record.pointsAfter)
    return {
      ...record,
      beforeBytes: measured.beforeBytes,
      afterBytes: measured.afterBytes,
      structuralBytes: measured.structuralBytes,
      selectionBytes: sel
    }
  }

  record(record: HistoryRecord, measured?: Measured): void {
    for (const entry of this.redo) {
      this.retainedBytes -= redoCharge(entry)
      this.pin(entry, -1)
    }
    this.redo = []
    const top = this.undo[this.undo.length - 1]
    const joined = record.coalesce !== null && top !== undefined && top.coalesce === record.coalesce
      ? mergeChanges(top.changeSet, record.changeSet)
      : null
    if (joined !== null && top !== undefined) {
      this.undo.pop()
      this.retainedBytes -= undoCharge(top)
      this.pin(top, -1)
      const merged: HistoryRecord = {
        label: top.label,
        changeSet: joined,
        selectionBefore: top.selectionBefore,
        selectionAfter: record.selectionAfter,
        coalesce: record.coalesce,
        pointsBefore: top.pointsBefore ?? null,
        pointsAfter: record.pointsAfter ?? null
      }
      this.push(this.entryOf(merged))
    } else this.push(this.entryOf(record, record.changeSet.moves === undefined ? measured : undefined))
    this.evict()
  }

  private push(entry: HistoryEntry): void {
    this.undo.push(entry)
    this.retainedBytes += undoCharge(entry)
    this.pin(entry, 1)
  }

  private evict(): void {
    while (
      this.undo.length > 1 &&
      (this.undo.length + this.redo.length > this.limit.entries || this.retainedBytes > this.limit.bytes)
    ) {
      const entry = this.undo.shift()!
      this.retainedBytes -= undoCharge(entry)
      this.pin(entry, -1)
      this.evicted++
    }
  }

  takeUndo(): HistoryEntry | undefined {
    const entry = this.undo.pop()
    if (entry !== undefined) this.retainedBytes -= undoCharge(entry)
    return entry
  }

  takeRedo(): HistoryEntry | undefined {
    const entry = this.redo.pop()
    if (entry !== undefined) this.retainedBytes -= redoCharge(entry)
    return entry
  }

  putUndo(entry: HistoryEntry): void {
    this.undo.push(entry)
    this.retainedBytes += undoCharge(entry)
    this.evict()
  }

  putRedo(entry: HistoryEntry): void {
    this.redo.push(entry)
    this.retainedBytes += redoCharge(entry)
  }
}
