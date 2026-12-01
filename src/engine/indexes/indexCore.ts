import { holdsEdges } from "../../domain/bounds.ts"
import { shapeRect, sizeOf } from "../../domain/geometry.ts"
import { elementTypes } from "../../domain/model.ts"
import type { Element, ElementType, Id, NameGrid, NameIssue, Rect } from "../../domain/model.ts"
import { nameIssues, withDuplicate } from "../../domain/names.ts"
import { MaxHeap } from "./heap.ts"

export const rowFields = (a: Element, b: Element): boolean =>
  a.name !== b.name || a.visible !== b.visible || a.locked !== b.locked || a.orderKey !== b.orderKey

export interface SlotMeasure {
  readonly box: Rect | null
  readonly bits: number
}

export const typeBit: Record<ElementType, number> = { rect: 1, circle: 2, path: 4, text: 8, image: 16 }
export const flagBit = { locked: 32, unlocked: 64, visible: 128, hidden: 256 } as const

export const typesIn = (bits: number): ReadonlyArray<ElementType> => elementTypes.filter((type) => (bits & typeBit[type]) !== 0)

export class IndexCore {
  readonly slotOf = new Map<Id, number>()
  readonly idOf: Array<Id> = []
  readonly elementAt: Array<Element | null> = []
  readonly names = new Map<string, Id | Set<Id>>()
  readonly nameRows = new Map<string, Array<number>>()
  readonly withIssues = new Set<Id>()
  readonly locked = new Set<Id>()
  readonly docAssetRefs = new Map<string, number>()
  readonly types: Record<ElementType, number> = { rect: 0, circle: 0, path: 0, text: 0, image: 0 }
  readonly minSize = { width: new MaxHeap(), height: new MaxHeap() }
  rowsRevision = 0
  liveCount = 0
  private inIdOrder = true
  private factOf: Array<Element | null> = []
  private factBox = new Float64Array(0)
  private factBits = new Uint16Array(0)
  private heldFor: Rect | null = null
  private lowerAt: Array<string | undefined> = []
  private readonly heldEdges = new Float64Array(4)

  get issueCount(): number {
    return this.withIssues.size
  }

  private slot(id: Id): number {
    let slot = this.slotOf.get(id)
    if (slot === undefined) {
      slot = this.idOf.length
      this.slotOf.set(id, slot)
      this.idOf.push(id)
      this.elementAt.push(null)
    } else this.inIdOrder = false
    return slot
  }

  selectable(): { readonly ids: Array<Id>; readonly slots: Int32Array } | null {
    if (!this.inIdOrder) return null
    this.ensureFacts()
    const elementAt = this.elementAt
    const factOf = this.factOf
    const idOf = this.idOf
    const ids: Array<Id> = []
    const slots = new Int32Array(this.liveCount)
    const blocked = flagBit.locked | flagBit.hidden
    let n = 0
    for (let slot = 0; slot < elementAt.length; slot++) {
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (factOf[slot] !== element) this.fact(slot, element)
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
    const box = new Float64Array(capacity * 4)
    box.set(this.factBox)
    this.factBox = box
  }

  private ensureFacts(): void {
    const n = this.idOf.length
    if (this.factBits.length < n) this.grow(n)
    const factOf = this.factOf
    while (factOf.length < n) factOf.push(null)
  }

  private fact(slot: number, element: Element): void {
    if (slot >= this.factOf.length) this.ensureFacts()
    const r = shapeRect(element)
    const at = slot * 4
    const box = this.factBox
    box[at] = r.x
    box[at + 1] = r.y
    box[at + 2] = r.x + r.width
    box[at + 3] = r.y + r.height
    this.factBits[slot] = typeBit[element.type] | (element.locked ? flagBit.locked : flagBit.unlocked) |
      (element.visible ? flagBit.visible : flagBit.hidden)
    this.factOf[slot] = element
  }

  measure(slots: Int32Array): SlotMeasure {
    this.ensureFacts()
    const elementAt = this.elementAt
    const factOf = this.factOf
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let bits = 0
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!
      if (slot < 0 || slot >= elementAt.length) continue
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (factOf[slot] !== element) this.fact(slot, element)
      bits |= this.factBits[slot]!
      const box = this.factBox
      const at = slot * 4
      if (box[at]! < minX) minX = box[at]!
      if (box[at + 1]! < minY) minY = box[at + 1]!
      if (box[at + 2]! > maxX) maxX = box[at + 2]!
      if (box[at + 3]! > maxY) maxY = box[at + 3]!
    }
    return { box: minX === Infinity ? null : { x: minX, y: minY, width: maxX - minX, height: maxY - minY }, bits }
  }

  lowerName(slot: number): string {
    const all = this.lowerAt
    while (all.length < this.idOf.length) all.push(undefined)
    let lower = all[slot]
    if (lower === undefined) {
      lower = this.elementAt[slot]!.name.toLowerCase()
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
    this.elementAt[slot] = element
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
    const elementAt = this.elementAt
    for (let slot = 0; slot < elementAt.length; slot++) {
      const element = elementAt[slot]
      if (element === null || element === undefined) continue
      if (this.factOf[slot] !== element) this.fact(slot, element)
      this.hold(slot)
    }
  }

  private isHeld(slot: number): boolean {
    const box = this.factBox
    const at = slot * 4
    return holdsEdges(this.heldFor!, box[at]!, box[at + 1]!, box[at + 2]!, box[at + 3]!)
  }

  private hold(slot: number): void {
    if (!this.isHeld(slot)) return
    const edges = this.heldEdges
    const box = this.factBox
    const at = slot * 4
    if (box[at]! < edges[0]!) edges[0] = box[at]!
    if (box[at + 1]! < edges[1]!) edges[1] = box[at + 1]!
    if (box[at + 2]! > edges[2]!) edges[2] = box[at + 2]!
    if (box[at + 3]! > edges[3]!) edges[3] = box[at + 3]!
  }

  private release(slot: number, element: Element): void {
    if (this.heldFor === null) return
    if (this.factOf[slot] !== element) this.fact(slot, element)
    if (!this.isHeld(slot)) return
    const edges = this.heldEdges
    const box = this.factBox
    const at = slot * 4
    if (box[at]! <= edges[0]! || box[at + 1]! <= edges[1]! || box[at + 2]! >= edges[2]! || box[at + 3]! >= edges[3]!) {
      this.heldFor = null
    }
  }

  issuesOf(id: Id): ReadonlyArray<NameIssue> {
    const slot = this.slotOf.get(id)
    const element = slot === undefined ? null : this.elementAt[slot]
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
    if (nameIssues(name).length > 0 || this.isDuplicate(name)) this.withIssues.add(id)
    else this.withIssues.delete(id)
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
    const slot = this.slot(element.id)
    this.elementAt[slot] = element
    this.liveCount++
    this.types[element.type]++
    this.addName(element.id, element.name)
    if (element.locked) this.locked.add(element.id)
    this.asset(element, 1)
    if (slot < this.lowerAt.length) this.lowerAt[slot] = undefined
    if (this.heldFor !== null) {
      this.fact(slot, element)
      this.hold(slot)
    }
    const size = sizeOf(element)
    this.minSize.width.set(slot, size.width)
    this.minSize.height.set(slot, size.height)
    this.rowsRevision++
    return slot
  }

  remove(element: Element): number {
    const slot = this.slotOf.get(element.id)!
    const current = this.elementAt[slot]!
    this.release(slot, current)
    this.elementAt[slot] = null
    this.liveCount--
    this.types[current.type]--
    this.removeName(current.id, current.name)
    this.locked.delete(current.id)
    this.asset(current, -1)
    this.minSize.width.remove(slot)
    this.minSize.height.remove(slot)
    this.rowsRevision++
    return slot
  }

  update(before: Element, after: Element): number {
    const slot = this.slotOf.get(after.id)!
    const current = this.elementAt[slot]!
    if (this.heldFor !== null && geometryChanged(current, after)) {
      this.release(slot, current)
      this.fact(slot, after)
      if (this.heldFor !== null) this.hold(slot)
    }
    this.elementAt[slot] = after
    if (before.type !== after.type) {
      this.types[before.type]--
      this.types[after.type]++
    }
    if (current.name !== after.name && slot < this.lowerAt.length) this.lowerAt[slot] = undefined
    if (before.name !== after.name) {
      this.removeName(before.id, before.name)
      this.addName(after.id, after.name)
    }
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
    this.nameRows.clear()
    for (let row = 0; row < grid.rows.length; row++) this.addRow(grid.rows[row]![0] ?? "", row)
  }

  addRow(name: string, row: number): void {
    const rows = this.nameRows.get(name)
    if (rows === undefined) this.nameRows.set(name, [row])
    else rows.push(row)
  }

  removeRow(name: string, row: number): void {
    const rows = this.nameRows.get(name)
    if (rows === undefined) return
    const at = rows.indexOf(row)
    if (at >= 0) rows.splice(at, 1)
    if (rows.length === 0) this.nameRows.delete(name)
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
      return a.width !== (b as typeof a).width || a.height !== (b as typeof a).height
  }
}

export const geometryChanged = (a: Element, b: Element): boolean => {
  if (a.type !== b.type) return true
  switch (a.type) {
    case "rect": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height ||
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
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height || a.fontSize !== o.fontSize
    }
    case "image": {
      const o = b as typeof a
      return a.x !== o.x || a.y !== o.y || a.width !== o.width || a.height !== o.height
    }
  }
}
