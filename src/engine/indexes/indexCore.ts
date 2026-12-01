import { sizeOf } from "../../domain/geometry.ts"
import type { Element, ElementType, Id, NameGrid, NameIssue } from "../../domain/model.ts"
import { nameIssues, withDuplicate } from "../../domain/names.ts"
import { MaxHeap } from "./heap.ts"

export const rowFields = (a: Element, b: Element): boolean =>
  a.name !== b.name || a.visible !== b.visible || a.locked !== b.locked || a.orderKey !== b.orderKey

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

  get issueCount(): number {
    return this.withIssues.size
  }

  slot(id: Id): number {
    let slot = this.slotOf.get(id)
    if (slot === undefined) {
      slot = this.idOf.length
      this.slotOf.set(id, slot)
      this.idOf.push(id)
      this.elementAt.push(null)
    }
    return slot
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
    const size = sizeOf(element)
    this.minSize.width.set(slot, size.width)
    this.minSize.height.set(slot, size.height)
    this.rowsRevision++
    return slot
  }

  remove(element: Element): number {
    const slot = this.slotOf.get(element.id)!
    const current = this.elementAt[slot]!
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
    this.elementAt[slot] = after
    if (before.type !== after.type) {
      this.types[before.type]--
      this.types[after.type]++
    }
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
