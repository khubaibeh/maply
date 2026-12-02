import { normalizeGrid } from "../domain/grid.ts"
import { anchorX, anchorY } from "../domain/geometry.ts"
import type { CanvasFrame, ChangeSet, Element, ElementChange, GridChange, Id, NameGrid } from "../domain/model.ts"

export type Direction = "forward" | "backward"

export interface LoadedProject {
  readonly name: string
  readonly canvas: CanvasFrame
  readonly grid: NameGrid
  readonly elements: ReadonlyArray<Element>
}

export interface RemotePatch {
  readonly elements: ReadonlyArray<Element>
  readonly removed: ReadonlyArray<Id>
  readonly name?: string
  readonly canvas?: CanvasFrame
  readonly grid?: NameGrid
}

export type PrepareSource =
  | { readonly kind: "load"; readonly project: LoadedProject }
  | { readonly kind: "patch"; readonly expectedGeneration: number; readonly patch: RemotePatch }

export interface DocumentRead {
  readonly byId: ReadonlyMap<Id, Element>
  readonly order: ReadonlyArray<Id>
  readonly rank: ReadonlyMap<Id, number>
  positionOf(id: Id): number
  placed(id: Id, at: Float64Array, offset: number): Element | undefined
  readonly name: string
  readonly canvas: CanvasFrame
  readonly grid: NameGrid
  readonly generation: number
  readonly revision: number
  readonly orderRevision: number
}

export interface DocumentContent {
  readonly byId: Map<Id, Element>
  readonly order: Array<Id>
  readonly name: string
  readonly canvas: CanvasFrame
  readonly grid: NameGrid
}

export const compareOrder = (a: Element, b: Element): number =>
  a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

export const emptyGrid: NameGrid = { headers: ["name"], rows: [] }

export const defaultCanvas: CanvasFrame = { x: 0, y: 0, width: 1920, height: 1080, color: "#ffffff" }

let nextGeneration = 1

export interface DriftLens {
  readonly driftCount: number
  fresh(id: Id): Element | undefined
  settleAll(): void
  placed(id: Id, out: Float64Array, offset: number): Element | undefined
}

export class ElementTable implements ReadonlyMap<Id, Element> {
  raw: Map<Id, Element>
  lens: DriftLens | null = null

  constructor(raw: Map<Id, Element>) {
    this.raw = raw
  }

  get size(): number {
    return this.raw.size
  }

  get(id: Id): Element | undefined {
    const lens = this.lens
    if (lens === null || lens.driftCount === 0) return this.raw.get(id)
    return this.raw.has(id) ? lens.fresh(id) : undefined
  }

  has(id: Id): boolean {
    return this.raw.has(id)
  }

  private settled(): Map<Id, Element> {
    const lens = this.lens
    if (lens !== null && lens.driftCount !== 0) lens.settleAll()
    return this.raw
  }

  keys(): MapIterator<Id> {
    return this.raw.keys()
  }

  values(): MapIterator<Element> {
    return this.settled().values()
  }

  entries(): MapIterator<[Id, Element]> {
    return this.settled().entries()
  }

  [Symbol.iterator](): MapIterator<[Id, Element]> {
    return this.settled().entries()
  }

  forEach(visit: (value: Element, key: Id, map: ReadonlyMap<Id, Element>) => void): void {
    for (const [key, value] of this.settled()) visit(value, key, this)
  }
}

export class Document implements DocumentRead {
  readonly byId = new ElementTable(new Map())
  name = "Untitled"
  canvas: CanvasFrame = defaultCanvas
  grid: NameGrid = emptyGrid
  generation = nextGeneration++
  revision = 0
  orderRevision = 0
  private sorted: Array<Id> = []
  private orderDirty = false
  private rankMap: Map<Id, number> | null = null

  placed(id: Id, at: Float64Array, offset: number): Element | undefined {
    const lens = this.byId.lens
    if (lens !== null && lens.driftCount !== 0) return lens.placed(id, at, offset)
    const element = this.byId.raw.get(id)
    if (element === undefined) return undefined
    at[offset] = anchorX(element)
    at[offset + 1] = anchorY(element)
    return element
  }

  get order(): ReadonlyArray<Id> {
    if (this.orderDirty) {
      const elements = Array.from(this.byId.raw.values())
      elements.sort(compareOrder)
      this.sorted = elements.map((element) => element.id)
      this.orderDirty = false
    }
    return this.sorted
  }

  get rank(): ReadonlyMap<Id, number> {
    if (this.rankMap === null) {
      const order = this.order
      const rank = new Map<Id, number>()
      for (let i = 0; i < order.length; i++) rank.set(order[i]!, i)
      this.rankMap = rank
    }
    return this.rankMap
  }

  attach(lens: DriftLens): void {
    this.byId.lens = lens
  }

  refresh(element: Element): void {
    this.byId.raw.set(element.id, element)
  }

  swap(content: DocumentContent): void {
    this.byId.raw = content.byId
    this.sorted = content.order
    this.orderDirty = false
    this.rankMap = null
    this.name = content.name
    this.canvas = content.canvas
    this.grid = content.grid
    this.generation = nextGeneration++
    this.revision = 0
    this.orderRevision++
  }

  positionOf(id: Id): number {
    const element = this.byId.get(id)
    if (element === undefined) return -1
    const order = this.order
    const at = this.position(element)
    return order[at] === id ? at : -1
  }

  private position(element: Element): number {
    const order = this.sorted
    let lo = 0
    let hi = order.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (compareOrder(this.byId.raw.get(order[mid]!)!, element) < 0) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  private insertOrder(element: Element): void {
    if (this.orderDirty) return
    this.sorted.splice(this.position(element), 0, element.id)
  }

  private removeOrder(element: Element): void {
    if (this.orderDirty) return
    const at = this.position(element)
    if (this.sorted[at] === element.id) this.sorted.splice(at, 1)
    else this.orderDirty = true
  }

  apply(changeSet: ChangeSet, direction: Direction): void {
    const forward = direction === "forward"
    const changes = changeSet.elements
    const orderTouches = this.countOrderTouches(changes)
    if (orderTouches > 256) this.orderDirty = true
    for (let i = 0; i < changes.length; i++) {
      const change = changes[forward ? i : changes.length - 1 - i]!
      this.applyChange(change, forward)
    }
    if (orderTouches > 0) {
      this.rankMap = null
      this.orderRevision++
    }
    if (changeSet.canvas !== undefined) this.canvas = forward ? changeSet.canvas.after : changeSet.canvas.before
    if (changeSet.name !== undefined) this.name = forward ? changeSet.name.after : changeSet.name.before
    if (changeSet.grid !== undefined) this.grid = applyGrid(this.grid, changeSet.grid, forward)
    this.revision++
  }

  private countOrderTouches(changes: ReadonlyArray<ElementChange>): number {
    let n = 0
    for (const change of changes) {
      if (change.kind !== "update" || change.before.orderKey !== change.after.orderKey) n++
    }
    return n
  }

  private applyChange(change: ElementChange, forward: boolean): void {
    switch (change.kind) {
      case "add":
        if (forward) this.put(change.after)
        else this.drop(change.after)
        return
      case "remove":
        if (forward) this.drop(change.before)
        else this.put(change.before)
        return
      case "update": {
        const from = forward ? change.before : change.after
        const to = forward ? change.after : change.before
        if (from.orderKey !== to.orderKey) {
          this.removeOrder(from)
          this.byId.raw.set(to.id, to)
          this.insertOrder(to)
        } else this.byId.raw.set(to.id, to)
        return
      }
    }
  }

  private put(element: Element): void {
    this.byId.raw.set(element.id, element)
    this.insertOrder(element)
  }

  private drop(element: Element): void {
    const current = this.byId.raw.get(element.id)
    if (current === undefined) return
    this.removeOrder(current)
    this.byId.raw.delete(element.id)
  }

  changesFrom(patch: RemotePatch): ChangeSet {
    const elements: Array<ElementChange> = []
    for (const after of patch.elements) {
      const before = this.byId.get(after.id)
      if (before === undefined) elements.push({ kind: "add", after })
      else if (before !== after) elements.push({ kind: "update", before, after })
    }
    for (const id of patch.removed) {
      const before = this.byId.get(id)
      if (before !== undefined) elements.push({ kind: "remove", before })
    }
    return {
      label: "Remote",
      elements,
      ...(patch.name !== undefined && patch.name !== this.name
        ? { name: { before: this.name, after: patch.name } }
        : {}),
      ...(patch.canvas !== undefined ? { canvas: { before: this.canvas, after: patch.canvas } } : {}),
      ...(patch.grid !== undefined ? { grid: { kind: "replace", before: this.grid, after: normalizeGrid(patch.grid).grid } } : {})
    }
  }
}

export const spliced = <A>(items: ReadonlyArray<A>, at: number, count: number, inserted: ReadonlyArray<A>): Array<A> =>
  items.slice(0, at).concat(inserted, items.slice(at + count))

export const applyGrid = (grid: NameGrid, change: GridChange, forward: boolean): NameGrid => {
  switch (change.kind) {
    case "replace":
      return forward ? change.after : change.before
    case "cells": {
      const rows = grid.rows.slice()
      const copied = new Set<number>()
      for (const cell of change.cells) {
        let row = rows[cell.row]
        if (row === undefined) continue
        if (!copied.has(cell.row)) {
          row = row.slice()
          copied.add(cell.row)
          rows[cell.row] = row
        }
        ;(row as Array<string>)[cell.col] = forward ? cell.after : cell.before
      }
      return { headers: grid.headers, rows }
    }
    case "rows": {
      const out = forward ? change.inserted : change.removed
      const gone = forward ? change.removed : change.inserted
      return { headers: grid.headers, rows: spliced(grid.rows, change.at, gone.length, out) }
    }
    case "moveRows": {
      const from = forward ? change.from : change.to
      const to = forward ? change.to : change.from
      const moved = grid.rows.slice(from, from + change.count)
      return { headers: grid.headers, rows: spliced(spliced(grid.rows, from, change.count, []), to, 0, moved) }
    }
    case "columns": {
      const out = forward ? change.inserted : change.removed
      const gone = forward ? change.removed : change.inserted
      const blank = out.headers.map(() => "")
      const headers = spliced(grid.headers, change.at, gone.headers.length, out.headers)
      const rows = grid.rows.map((row, r) => spliced(row, change.at, gone.headers.length, out.cells[r] ?? blank))
      return { headers, rows }
    }
    case "header": {
      const headers = grid.headers.slice()
      headers[change.col] = forward ? change.after : change.before
      return { headers, rows: grid.rows }
    }
    case "batch": {
      let next = grid
      const changes = change.changes
      for (let i = 0; i < changes.length; i++) next = applyGrid(next, changes[forward ? i : changes.length - 1 - i]!, forward)
      return next
    }
  }
}
