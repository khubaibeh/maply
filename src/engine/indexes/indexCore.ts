import { holdsEdges } from "../../domain/bounds.ts"
import { anchorX, anchorY, paintBounds, paintBoundsAt, paintPad, placeElement, sizeOf } from "../../domain/geometry.ts"
import { elementTypes } from "../../domain/model.ts"
import { turnedBox } from "../../domain/rotation.ts"
import type { Element, ElementType, Id, NameGrid, NameIssue, Rect, SlotMove } from "../../domain/model.ts"
import { hasNameError, nameIssues, withDuplicate } from "../../domain/names.ts"
import { MaxHeap } from "./heap.ts"

export const rowFields = (a: Element, b: Element): boolean =>
  a.name !== b.name || a.visible !== b.visible || a.locked !== b.locked || a.orderKey !== b.orderKey || a.bindable !== b.bindable

export interface SlotMeasure {
  readonly box: Rect | null
  readonly bits: number
  readonly pad: number
}

export const typeBit: Record<ElementType, number> = { rect: 1, circle: 2, path: 4, text: 8, image: 16 }
export const flagBit = { locked: 32, unlocked: 64, visible: 128, hidden: 256 } as const

export const typesIn = (bits: number): ReadonlyArray<ElementType> => elementTypes.filter((type) => (bits & typeBit[type]) !== 0)

export type RowStatus = "missing" | "bound" | "conflict"

export type RowIssue = "blank-key" | "duplicate-key" | "key-error" | "key-note"

export type BindStatus = "bound" | "unbound" | "off"

export type RowBind = BindStatus | "none"

export const rowBinds: ReadonlyArray<RowBind> = ["bound", "unbound", "off", "none"]

export interface RowTotals {
  missing: number
  bound: number
  conflict: number
  issues: number
}

export const statusOf = (holders: number): RowStatus => holders === 0 ? "missing" : holders === 1 ? "bound" : "conflict"

const noRowIssues: ReadonlyArray<RowIssue> = []
const blankIssues: ReadonlyArray<RowIssue> = ["blank-key"]

export const keyIssues = (key: string, rows: number): ReadonlyArray<RowIssue> => {
  if (key === "") return blankIssues
  const own = nameIssues(key)
  if (rows < 2 && own.length === 0) return noRowIssues
  const out: Array<RowIssue> = []
  if (rows >= 2) out.push("duplicate-key")
  if (own.length > 0) out.push(hasNameError(own) ? "key-error" : "key-note")
  return out
}

export const rowHasError = (issues: ReadonlyArray<RowIssue>): boolean => issues.length > 0 && (issues.length > 1 || issues[0] !== "key-note")

const rowsWithIssues = (key: string, rows: number): number => rows === 0 ? 0 : rowHasError(keyIssues(key, rows)) ? rows : 0

export class IndexCore {
  readonly slotOf = new Map<Id, number>()
  readonly idOf: Array<Id> = []
  private readonly items: Array<Element | null> = []
  readonly names = new Map<string, Id | Set<Id>>()
  readonly keyRows = new Map<string, number>()
  readonly bindCount = new Map<string, number>()
  readonly unbound = new Set<Id>()
  readonly rowTotals: RowTotals = { missing: 0, bound: 0, conflict: 0, issues: 0 }
  bindRevision = 0
  bindableCount = 0
  readonly withIssues = new Set<Id>()
  readonly locked = new Set<Id>()
  readonly docAssetRefs = new Map<string, number>()
  readonly types: Record<ElementType, number> = { rect: 0, circle: 0, path: 0, text: 0, image: 0 }
  readonly minSize = { width: new MaxHeap(), height: new MaxHeap() }
  rowsRevision = 0
  liveCount = 0
  private inIdOrder = true
  private factAnchor = new Float64Array(0)
  private factRel = new Float64Array(0)
  private factBits = new Uint16Array(0)
  private drifting = new Uint8Array(0)
  private drifted = 0
  contentVersion = 0
  private placeVersion = 0
  private lastMeasure: { readonly slots: Int32Array; readonly version: number; readonly measure: SlotMeasure } | null = null
  private readonly priors = new WeakMap<SlotMove, Float64Array>()
  sink: (element: Element) => void = () => {}
  private heldFor: Rect | null = null
  private lowerAt: Array<string | undefined> = []
  private readonly heldEdges = new Float64Array(4)
  private readonly edges = new Float64Array(4)
  private readonly pathBox = new Float64Array(4)

  get issueCount(): number {
    return this.withIssues.size
  }

  private slot(id: Id): number {
    let slot = this.slotOf.get(id)
    if (slot === undefined) {
      slot = this.idOf.length
      this.slotOf.set(id, slot)
      this.idOf.push(id)
      this.items.push(null)
    } else this.inIdOrder = false
    return slot
  }

  selectable(): { readonly ids: Array<Id>; readonly slots: Int32Array } | null {
    if (!this.inIdOrder) return null
    this.ensureFacts()
    const elementAt = this.items
    const idOf = this.idOf
    const ids: Array<Id> = []
    const slots = new Int32Array(this.liveCount)
    const blocked = flagBit.locked | flagBit.hidden
    let n = 0
    for (let slot = 0; slot < elementAt.length; slot++) {
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (this.factBits[slot] === 0) this.fact(slot, element)
      if ((this.factBits[slot]! & blocked) !== 0) continue
      ids.push(idOf[slot]!)
      slots[n++] = slot
    }
    return { ids, slots: n === slots.length ? slots : slots.slice(0, n) }
  }

  private grow(need: number): void {
    const capacity = Math.max(need, this.factBits.length * 2, 1024)
    const bits = new Uint16Array(capacity)
    bits.set(this.factBits)
    this.factBits = bits
    const anchor = new Float64Array(capacity * 2)
    anchor.set(this.factAnchor)
    this.factAnchor = anchor
    const rel = new Float64Array(capacity * 4)
    rel.set(this.factRel)
    this.factRel = rel
    const drifting = new Uint8Array(capacity)
    drifting.set(this.drifting)
    this.drifting = drifting
  }

  private ensureFacts(): void {
    const n = this.idOf.length
    if (this.factBits.length < n) this.grow(n)
  }

  private fact(slot: number, element: Element): void {
    if (slot >= this.factBits.length) this.ensureFacts()
    const a = slot * 2
    const r = slot * 4
    const anchor = this.factAnchor
    const rel = this.factRel
    switch (element.type) {
      case "circle":
        anchor[a] = element.cx
        anchor[a + 1] = element.cy
        rel[r] = -element.r
        rel[r + 1] = -element.r
        rel[r + 2] = element.r * 2
        rel[r + 3] = element.r * 2
        break
      case "path": {
        const box = element.path.bounds(this.pathBox)
        anchor[a] = element.x
        anchor[a + 1] = element.y
        rel[r] = box[0]!
        rel[r + 1] = box[1]!
        rel[r + 2] = box[2]! - box[0]!
        rel[r + 3] = box[3]! - box[1]!
        break
      }
      default:
        anchor[a] = element.x
        anchor[a + 1] = element.y
        if (element.rotation === undefined) {
          rel[r] = 0
          rel[r + 1] = 0
          rel[r + 2] = element.width
          rel[r + 3] = element.height
        } else {
          const box = this.pathBox
          turnedBox(0, 0, element.width, element.height, element.rotation, box, 0)
          rel[r] = box[0]!
          rel[r + 1] = box[1]!
          rel[r + 2] = box[2]! - box[0]!
          rel[r + 3] = box[3]! - box[1]!
        }
    }
    this.factBits[slot] = typeBit[element.type] | (element.locked ? flagBit.locked : flagBit.unlocked) |
      (element.visible ? flagBit.visible : flagBit.hidden)
  }

  private stale(slot: number): void {
    if (slot < this.factBits.length) this.factBits[slot] = 0
  }

  private edgesOf(slot: number): Float64Array {
    const out = this.edges
    const anchor = this.factAnchor
    const rel = this.factRel
    const a = slot * 2
    const r = slot * 4
    out[0] = anchor[a]! + rel[r]!
    out[1] = anchor[a + 1]! + rel[r + 1]!
    out[2] = out[0]! + rel[r + 2]!
    out[3] = out[1]! + rel[r + 3]!
    return out
  }

  element(slot: number): Element | null {
    const element = this.items[slot]
    if (element === null || element === undefined) return null
    if (this.drifted === 0 || this.drifting[slot] !== 1) return element
    return this.settle(slot, element)
  }

  raw(slot: number): Element | null {
    return this.items[slot] ?? null
  }

  get driftCount(): number {
    return this.drifted
  }

  private settle(slot: number, element: Element): Element {
    const a = slot * 2
    const next = placeElement(element, this.factAnchor[a]!, this.factAnchor[a + 1]!)
    this.items[slot] = next
    this.drifting[slot] = 0
    this.drifted--
    this.sink(next)
    return next
  }

  private calm(slot: number): boolean {
    if (this.drifted === 0 || slot >= this.drifting.length || this.drifting[slot] !== 1) return false
    this.drifting[slot] = 0
    this.drifted--
    return true
  }

  settleAll(): void {
    if (this.drifted === 0) return
    const items = this.items
    const drifting = this.drifting
    for (let slot = 0; slot < items.length && this.drifted > 0; slot++) {
      if (drifting[slot] === 1) this.settle(slot, items[slot]!)
    }
  }

  placed(slot: number, out: Float64Array, offset: number): Element | null {
    const element = this.items[slot]
    if (element === null || element === undefined) return null
    if (this.drifted === 0 || this.drifting[slot] !== 1) {
      out[offset] = anchorX(element)
      out[offset + 1] = anchorY(element)
    } else {
      out[offset] = this.factAnchor[slot * 2]!
      out[offset + 1] = this.factAnchor[slot * 2 + 1]!
    }
    return element
  }

  paint(slot: number, out: Float64Array, offset: number): boolean {
    const element = this.items[slot]
    if (element === null || element === undefined) return false
    if (this.drifted === 0 || this.drifting[slot] !== 1) paintBounds(element, out, offset)
    else paintBoundsAt(element, this.factAnchor[slot * 2]!, this.factAnchor[slot * 2 + 1]!, out, offset)
    return true
  }

  field(slot: number, key: string): unknown {
    const element = this.items[slot]
    if (element === null || element === undefined) return undefined
    if (this.drifted !== 0 && this.drifting[slot] === 1) {
      const circle = element.type === "circle"
      if (key === (circle ? "cx" : "x")) return this.factAnchor[slot * 2]
      if (key === (circle ? "cy" : "y")) return this.factAnchor[slot * 2 + 1]
    }
    return (element as unknown as Record<string, unknown>)[key]
  }

  shift(move: SlotMove, forward: boolean): void {
    this.ensureFacts()
    const members = move.members
    const dx = move.dx
    const dy = move.dy
    const items = this.items
    const anchor = this.factAnchor
    const drifting = this.drifting
    if (forward) {
      let prior: Float64Array | null = null
      for (let i = 0; i < members.length; i++) {
        const slot = members[i]!
        const element = items[slot]
        if (element === null || element === undefined) continue
        if (this.factBits[slot] === 0) this.fact(slot, element)
        const a = slot * 2
        const x = anchor[a]!
        const y = anchor[a + 1]!
        const nx = x + dx
        const ny = y + dy
        anchor[a] = nx
        anchor[a + 1] = ny
        if (prior === null && (nx - dx !== x || ny - dy !== y)) prior = this.priorUpTo(move, i, x, y)
        if (prior !== null) {
          prior[i * 2] = x
          prior[i * 2 + 1] = y
        }
        if (drifting[slot] !== 1) {
          drifting[slot] = 1
          this.drifted++
        }
      }
      if (prior === null) this.priors.delete(move)
      else this.priors.set(move, prior)
    } else {
      const prior = this.priors.get(move) ?? null
      for (let i = 0; i < members.length; i++) {
        const slot = members[i]!
        const element = items[slot]
        if (element === null || element === undefined) continue
        if (this.factBits[slot] === 0) this.fact(slot, element)
        const a = slot * 2
        if (prior !== null) {
          anchor[a] = prior[i * 2]!
          anchor[a + 1] = prior[i * 2 + 1]!
        } else {
          anchor[a] = anchor[a]! - dx
          anchor[a + 1] = anchor[a + 1]! - dy
        }
        const home = element.type === "circle"
          ? anchor[a] === element.cx && anchor[a + 1] === element.cy
          : anchor[a] === element.x && anchor[a + 1] === element.y
        if (home) {
          if (drifting[slot] === 1) {
            drifting[slot] = 0
            this.drifted--
          }
        } else if (drifting[slot] !== 1) {
          drifting[slot] = 1
          this.drifted++
        }
      }
    }
    this.heldFor = null
    this.placeVersion++
  }

  heldBytes(move: SlotMove): number {
    return this.priors.get(move)?.byteLength ?? 0
  }

  private priorUpTo(move: SlotMove, end: number, x: number, y: number): Float64Array {
    const prior = new Float64Array(move.members.length * 2)
    const anchor = this.factAnchor
    for (let i = 0; i < end; i++) {
      const slot = move.members[i]!
      if (this.items[slot] === null || this.items[slot] === undefined) continue
      prior[i * 2] = anchor[slot * 2]! - move.dx
      prior[i * 2 + 1] = anchor[slot * 2 + 1]! - move.dy
    }
    prior[end * 2] = x
    prior[end * 2 + 1] = y
    return prior
  }

  measure(slots: Int32Array): SlotMeasure {
    const last = this.lastMeasure
    const version = this.placeVersion + this.contentVersion
    if (last !== null && last.slots === slots && last.version === version) return last.measure
    const measure = this.measureSlots(slots)
    this.lastMeasure = { slots, version, measure }
    return measure
  }

  private measureSlots(slots: Int32Array): SlotMeasure {
    this.ensureFacts()
    const elementAt = this.items
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let bits = 0
    let pad = 0
    const anchor = this.factAnchor
    const rel = this.factRel
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!
      if (slot < 0 || slot >= elementAt.length) continue
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (this.factBits[slot] === 0) this.fact(slot, element)
      bits |= this.factBits[slot]!
      const p = paintPad(element)
      if (p > pad) pad = p
      const a = slot * 2
      const r = slot * 4
      const x0 = anchor[a]! + rel[r]!
      const y0 = anchor[a + 1]! + rel[r + 1]!
      const x1 = x0 + rel[r + 2]!
      const y1 = y0 + rel[r + 3]!
      if (x0 < minX) minX = x0
      if (y0 < minY) minY = y0
      if (x1 > maxX) maxX = x1
      if (y1 > maxY) maxY = y1
    }
    return { box: minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, bits, pad }
  }

  lowerName(slot: number): string {
    const all = this.lowerAt
    while (all.length < this.idOf.length) all.push(undefined)
    let lower = all[slot]
    if (lower === undefined) {
      const name = this.items[slot]!.name
      lower = name.toLowerCase()
      if (lower === name) lower = name
      this.lowerAt[slot] = lower
    }
    return lower
  }

  measuredBits(slot: number): number {
    return this.factBits[slot]!
  }

  heldBox(canvas: Rect): Rect | null {
    const last = this.heldFor
    if (
      last === null || last.x !== canvas.x || last.y !== canvas.y || last.width !== canvas.width ||
      last.height !== canvas.height
    ) this.scanHeld(canvas)
    const edges = this.heldEdges
    const x0 = edges[0]!
    const y0 = edges[1]!
    return x0 === Infinity ? null : { x: x0, y: y0, width: edges[2]! - x0, height: edges[3]! - y0 }
  }

  moved(slot: number, element: Element): void {
    this.contentVersion++
    this.calm(slot)
    this.items[slot] = element
    this.fact(slot, element)
    this.heldFor = null
  }

  private scanHeld(canvas: Rect): void {
    const edges = this.heldEdges
    edges[0] = Infinity
    edges[1] = Infinity
    edges[2] = -Infinity
    edges[3] = -Infinity
    this.heldFor = { x: canvas.x, y: canvas.y, width: canvas.width, height: canvas.height }
    this.ensureFacts()
    const elementAt = this.items
    for (let slot = 0; slot < elementAt.length; slot++) {
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (this.factBits[slot] === 0) this.fact(slot, element)
      this.hold(slot)
    }
  }

  private isHeld(slot: number): boolean {
    const box = this.edgesOf(slot)
    return holdsEdges(this.heldFor!, box[0]!, box[1]!, box[2]!, box[3]!)
  }

  private hold(slot: number): void {
    if (!this.isHeld(slot)) return
    const edges = this.heldEdges
    const box = this.edges
    if (box[0]! < edges[0]!) edges[0] = box[0]!
    if (box[1]! < edges[1]!) edges[1] = box[1]!
    if (box[2]! > edges[2]!) edges[2] = box[2]!
    if (box[3]! > edges[3]!) edges[3] = box[3]!
  }

  private release(slot: number, element: Element): void {
    if (this.heldFor === null) return
    if (slot >= this.factBits.length || this.factBits[slot] === 0) this.fact(slot, element)
    if (!this.isHeld(slot)) return
    const edges = this.heldEdges
    const box = this.edges
    if (box[0]! <= edges[0]! || box[1]! <= edges[1]! || box[2]! >= edges[2]! || box[3]! >= edges[3]!) {
      this.heldFor = null
    }
  }

  issuesOf(id: Id): ReadonlyArray<NameIssue> {
    const slot = this.slotOf.get(id)
    const element = slot === undefined ? null : this.items[slot]
    if (element === null || element === undefined) return []
    const own = nameIssues(element.name)
    return this.isDuplicate(element.name) ? withDuplicate(own) : own
  }

  private isDuplicate(name: string): boolean {
    if (name === "") return false
    const holders = this.names.get(name)
    return holders !== undefined && typeof holders !== "string" && holders.size > 1
  }

  private refreshIssue(id: Id, name: string): void {
    if (hasNameError(nameIssues(name)) || this.isDuplicate(name)) this.withIssues.add(id)
    else this.withIssues.delete(id)
  }

  holdersOf(key: string): Array<Id> {
    const out: Array<Id> = []
    if (key === "") return out
    const holders = this.names.get(key)
    if (holders === undefined) return out
    if (typeof holders === "string") {
      if (this.bindableId(holders)) out.push(holders)
      return out
    }
    for (const id of holders) if (this.bindableId(id)) out.push(id)
    return out
  }

  private bindableId(id: Id): boolean {
    const slot = this.slotOf.get(id)
    const element = slot === undefined ? null : this.items[slot]
    return element !== null && element !== undefined && element.bindable
  }

  rowStatus(key: string): RowStatus {
    return key === "" ? "missing" : statusOf(this.bindCount.get(key) ?? 0)
  }

  rowIssues(key: string): ReadonlyArray<RowIssue> {
    return keyIssues(key, this.keyRows.get(key) ?? 0)
  }

  bindStatus(element: Element): BindStatus {
    if (!element.bindable) return "off"
    return element.name !== "" && (this.keyRows.get(element.name) ?? 0) > 0 ? "bound" : "unbound"
  }

  private bind(id: Id, name: string, delta: 1 | -1): void {
    this.bindRevision++
    this.bindableCount += delta
    if (name === "") {
      if (delta > 0) this.unbound.add(id)
      else this.unbound.delete(id)
      return
    }
    const before = this.bindCount.get(name) ?? 0
    const after = before + delta
    if (after === 0) this.bindCount.delete(name)
    else this.bindCount.set(name, after)
    const rows = this.keyRows.get(name) ?? 0
    if (rows > 0) {
      const totals = this.rowTotals
      totals[statusOf(before)] -= rows
      totals[statusOf(after)] += rows
    }
    if (delta < 0) this.unbound.delete(id)
    else if (rows === 0) this.unbound.add(id)
  }

  shiftKey(key: string, delta: number): void {
    if (delta === 0) return
    this.bindRevision++
    const before = this.keyRows.get(key) ?? 0
    const after = before + delta
    if (after <= 0) this.keyRows.delete(key)
    else this.keyRows.set(key, after)
    const totals = this.rowTotals
    totals.issues += rowsWithIssues(key, after) - rowsWithIssues(key, before)
    const status = this.rowStatus(key)
    totals[status] += after - before
    if (key === "" || (before > 0) === (after > 0)) return
    for (const id of this.holdersOf(key)) {
      if (after > 0) this.unbound.delete(id)
      else this.unbound.add(id)
    }
  }

  private addName(id: Id, name: string): void {
    const holders = this.names.get(name)
    if (holders === undefined || holders === id) {
      this.names.set(name, id)
      this.refreshIssue(id, name)
      return
    }
    if (typeof holders === "string") {
      this.names.set(name, new Set([holders, id]))
      if (name !== "") this.refreshIssue(holders, name)
      this.refreshIssue(id, name)
      return
    }
    holders.add(id)
    this.refreshIssue(id, name)
  }

  private removeName(id: Id, name: string): void {
    const holders = this.names.get(name)
    if (holders === undefined) return
    this.withIssues.delete(id)
    if (typeof holders === "string") {
      if (holders === id) this.names.delete(name)
      return
    }
    holders.delete(id)
    if (holders.size === 0) this.names.delete(name)
    else if (holders.size === 1) {
      const other = holders.values().next().value!
      this.names.set(name, other)
      if (name !== "") this.refreshIssue(other, name)
    }
  }

  private asset(element: Element, delta: number): void {
    if (element.type !== "image" || element.assetId === null) return
    const next = (this.docAssetRefs.get(element.assetId) ?? 0) + delta
    if (next <= 0) this.docAssetRefs.delete(element.assetId)
    else this.docAssetRefs.set(element.assetId, next)
  }

  add(element: Element): number {
    const slot = this.enter(element)
    const size = sizeOf(element)
    this.minSize.width.set(slot, size.width)
    this.minSize.height.set(slot, size.height)
    return slot
  }

  load(element: Element): number {
    const slot = this.enter(element)
    const size = sizeOf(element)
    this.minSize.width.append(slot, size.width)
    this.minSize.height.append(slot, size.height)
    return slot
  }

  private enter(element: Element): number {
    this.contentVersion++
    const slot = this.slot(element.id)
    this.calm(slot)
    this.stale(slot)
    this.items[slot] = element
    this.liveCount++
    this.types[element.type]++
    this.addName(element.id, element.name)
    if (element.bindable) this.bind(element.id, element.name, 1)
    if (element.locked) this.locked.add(element.id)
    this.asset(element, 1)
    if (slot < this.lowerAt.length) this.lowerAt[slot] = undefined
    if (this.heldFor !== null) {
      this.fact(slot, element)
      this.hold(slot)
    }
    this.rowsRevision++
    return slot
  }

  remove(element: Element): number {
    this.contentVersion++
    const slot = this.slotOf.get(element.id)!
    const current = this.items[slot]!
    this.release(slot, current)
    this.calm(slot)
    this.stale(slot)
    this.items[slot] = null
    this.liveCount--
    this.types[current.type]--
    if (current.bindable) this.bind(current.id, current.name, -1)
    this.removeName(current.id, current.name)
    this.locked.delete(current.id)
    this.asset(current, -1)
    this.minSize.width.remove(slot)
    this.minSize.height.remove(slot)
    this.rowsRevision++
    return slot
  }

  update(before: Element, after: Element): number {
    this.contentVersion++
    const slot = this.slotOf.get(after.id)!
    const current = this.items[slot]!
    const drifted = this.drifted !== 0 && this.drifting[slot] === 1
    if (this.heldFor !== null && (drifted || geometryChanged(current, after))) {
      this.release(slot, current)
      this.calm(slot)
      this.fact(slot, after)
      if (this.heldFor !== null) this.hold(slot)
    } else {
      this.calm(slot)
      this.stale(slot)
    }
    this.items[slot] = after
    if (before.type !== after.type) {
      this.types[before.type]--
      this.types[after.type]++
    }
    if (current.name !== after.name && slot < this.lowerAt.length) this.lowerAt[slot] = undefined
    const rebind = before.name !== after.name || before.bindable !== after.bindable
    if (rebind && before.bindable) this.bind(before.id, before.name, -1)
    if (before.name !== after.name) {
      this.removeName(before.id, before.name)
      this.addName(after.id, after.name)
    }
    if (rebind && after.bindable) this.bind(after.id, after.name, 1)
    if (before.locked !== after.locked) {
      if (after.locked) this.locked.add(after.id)
      else this.locked.delete(after.id)
    }
    if (before.type === "image" || after.type === "image") {
      this.asset(before, -1)
      this.asset(after, 1)
    }
    if (sizeChanged(before, after)) {
      const size = sizeOf(after)
      this.minSize.width.set(slot, size.width)
      this.minSize.height.set(slot, size.height)
    }
    if (rowFields(before, after)) this.rowsRevision++
    return slot
  }

  setGrid(grid: NameGrid): void {
    for (const [key, rows] of [...this.keyRows]) this.shiftKey(key, -rows)
    const rows = grid.rows
    for (let row = 0; row < rows.length; row++) this.shiftKey(rows[row]![0] ?? "", 1)
  }
}

const sizeChanged = (a: Element, b: Element): boolean => {
  if (a.type !== b.type) return true
  switch (a.type) {
    case "circle":
      return a.r !== (b as typeof a).r
    case "path":
      return a.path !== (b as typeof a).path
    default:
      return a.width !== (b as typeof a).width || a.height !== (b as typeof a).height || a.rotation !== (b as typeof a).rotation
  }
}

export const geometryChanged = (a: Element, b: Element): boolean => {
  if (a.type !== b.type) return true
  switch (a.type) {
    case "rect": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height || a.rotation !== o.rotation ||
        a.strokeWidth !== o.strokeWidth || (a.stroke === "none") !== (o.stroke === "none")
    }
    case "circle": {
      const o = b as typeof a
      return a.cx !== o.cx || a.cy !== o.cy || a.r !== o.r || a.strokeWidth !== o.strokeWidth ||
        (a.stroke === "none") !== (o.stroke === "none")
    }
    case "path": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.path !== o.path || a.strokeWidth !== o.strokeWidth ||
        (a.stroke === "none") !== (o.stroke === "none")
    }
    case "text": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height || a.fontSize !== o.fontSize ||
        a.rotation !== o.rotation
    }
    case "image": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height || a.rotation !== o.rotation
    }
  }
}
