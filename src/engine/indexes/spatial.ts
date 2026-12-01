import { compose, identity, invert, isIdentity, mapBox } from "../../domain/geometry.ts"
import type { Affine, ChangeSet } from "../../domain/model.ts"
import { buildTree, emptyTree, type FlatTree, TreeWalker } from "./flatTree.ts"

export const groupLimit = 16
export const forestLimit = 4

export interface Group {
  readonly id: number
  readonly matrix: Affine
  readonly inverse: Affine
  readonly margin: number
  readonly version: number
  readonly size: number
}

export interface DeltaTree {
  readonly id: number
  readonly tree: FlatTree
  readonly stamps: Int32Array
  readonly size: number
  live: number
}

interface GroupRecord {
  readonly base: FlatTree
  readonly groups: ReadonlyArray<Group | null>
  readonly before: Int32Array | number
}

interface RetireRecord {
  readonly base: FlatTree
  readonly groups: ReadonlyArray<Group | null>
  readonly slots: Int32Array
  readonly before: Int32Array
}

export type BoxOf = (slot: number, out: Float64Array, offset: number) => boolean

const grow = (array: Int32Array, capacity: number, fill: number): Int32Array => {
  if (capacity <= array.length) return array
  const next = new Int32Array(Math.max(capacity, array.length * 2))
  next.fill(fill, array.length)
  next.set(array)
  return next
}

export class Spatial {
  readonly base: FlatTree
  entryOf: Int32Array
  readonly groupOf: Int32Array
  groups: Array<Group | null> = new Array(groupLimit + 1).fill(null)
  forest: Array<DeltaTree> = []
  slotStamp: Int32Array
  treeOf: Int32Array
  private nextStamp = 1
  private nextTree = 1
  private records = new WeakMap<ChangeSet, GroupRecord>()
  private retired = new WeakMap<ChangeSet, RetireRecord>()
  private walker = new TreeWalker()
  private halted = false
  private counts = new Int32Array(groupLimit + 1)
  private targets = new Int32Array(groupLimit + 1)
  private shifts = new Int32Array(groupLimit + 1)
  private box = new Float64Array(4)
  private mapped = new Float64Array(4)
  activeGroups = 0

  constructor(base: FlatTree, entryOf: Int32Array) {
    this.base = base
    this.entryOf = entryOf
    this.groupOf = new Int32Array(base.count)
    this.slotStamp = new Int32Array(entryOf.length)
    this.treeOf = new Int32Array(entryOf.length)
  }

  static empty(revision: number): Spatial {
    return new Spatial(emptyTree(revision), new Int32Array(0))
  }

  get visits(): number {
    return this.walker.visits
  }

  ensure(capacity: number): void {
    this.entryOf = grow(this.entryOf, capacity, -1)
    this.slotStamp = grow(this.slotStamp, capacity, 0)
    this.treeOf = grow(this.treeOf, capacity, 0)
  }

  groupAt(slot: number): number {
    const entry = slot < this.entryOf.length ? this.entryOf[slot]! : -1
    return entry < 0 ? -1 : this.groupOf[entry]!
  }

  private setGroup(entry: number, from: number, to: number): void {
    this.groupOf[entry] = to
    if (from > 0) this.resize(from, -1)
    if (to > 0) this.resize(to, 1)
  }

  private resize(id: number, delta: number): void {
    const group = this.groups[id]!
    const size = group.size + delta
    if (size === 0) {
      this.groups[id] = null
      this.activeGroups--
    } else this.groups[id] = { ...group, size }
  }

  private dropForest(slot: number): void {
    const stamp = this.slotStamp[slot]!
    if (stamp === 0) return
    this.slotStamp[slot] = 0
    const id = this.treeOf[slot]!
    for (const tree of this.forest) {
      if (tree.id === id) {
        tree.live--
        return
      }
    }
  }

  kill(slot: number): void {
    this.ensure(slot + 1)
    const entry = this.entryOf[slot]!
    if (entry >= 0) {
      const group = this.groupOf[entry]!
      if (group !== -1) this.setGroup(entry, group, -1)
    }
    this.dropForest(slot)
  }

  retire(changeSet: ChangeSet, slots: ReadonlyArray<number>): void {
    let top = 0
    for (const slot of slots) if (slot > top) top = slot
    this.ensure(top + 1)
    const groups = this.groups.slice()
    const shifts = this.shifts
    shifts.fill(0)
    const before = new Int32Array(slots.length)
    const kept = Int32Array.from(slots)
    const entryOf = this.entryOf
    const groupOf = this.groupOf
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i]!
      const entry = entryOf[slot]!
      const g = entry < 0 ? -1 : groupOf[entry]!
      before[i] = this.slotStamp[slot] === 0 ? g : -1
      if (g !== -1) {
        groupOf[entry] = -1
        if (g > 0) shifts[g]!--
      }
      this.dropForest(slot)
    }
    for (let g = 1; g <= groupLimit; g++) if (shifts[g] !== 0) this.resize(g, shifts[g]!)
    this.retired.set(changeSet, { base: this.base, groups, slots: kept, before })
  }

  revive(changeSet: ChangeSet, slots: ReadonlyArray<number>, refill: Array<number>): void {
    const record = this.retired.get(changeSet)
    if (record === undefined || record.base !== this.base || !sameSlots(record.slots, slots)) {
      for (const slot of slots) refill.push(slot)
      return
    }
    this.retired.delete(changeSet)
    let top = 0
    for (const slot of slots) if (slot > top) top = slot
    this.ensure(top + 1)
    const shifts = this.shifts
    shifts.fill(0)
    const usable = new Int8Array(groupLimit + 1)
    for (let g = 1; g <= groupLimit; g++) {
      const then = record.groups[g]
      const now = this.groups[g]
      if (then === null || then === undefined) continue
      if (now === null || now === undefined) {
        this.groups[g] = { ...then, size: 0 }
        this.activeGroups++
        usable[g] = 1
      } else if (now.matrix === then.matrix && now.margin === then.margin) usable[g] = 1
    }
    const entryOf = this.entryOf
    const groupOf = this.groupOf
    for (let i = 0; i < record.slots.length; i++) {
      const slot: number = record.slots[i]!
      const g = record.before[i]!
      const entry = entryOf[slot]!
      if (g < 0 || entry < 0 || this.slotStamp[slot] !== 0 || groupOf[entry] !== -1 || (g > 0 && usable[g] !== 1)) {
        refill.push(slot)
        continue
      }
      groupOf[entry] = g
      if (g > 0) shifts[g]!++
    }
    for (let g = 1; g <= groupLimit; g++) {
      if (shifts[g] !== 0) this.resize(g, shifts[g]!)
      else if (usable[g] === 1 && this.groups[g]!.size === 0) {
        this.groups[g] = null
        this.activeGroups--
      }
    }
  }

  putForest(slots: ArrayLike<number>, count: number, boxOf: BoxOf): void {
    if (count === 0) return
    let n = 0
    const batchSlots: Array<number> = []
    const batchBoxes: Array<number> = []
    const box = this.box
    for (let i = 0; i < count; i++) {
      const slot = slots[i]!
      this.kill(slot)
      if (!boxOf(slot, box, 0)) continue
      this.slotStamp[slot] = this.nextStamp++
      batchSlots.push(slot)
      batchBoxes.push(box[0]!, box[1]!, box[2]!, box[3]!)
      n++
    }
    if (n === 0) return
    const keep: Array<DeltaTree> = []
    const absorb = (tree: DeltaTree) => {
      const t = tree.tree
      for (let i = 0; i < t.count; i++) {
        const slot = t.entries[i]!
        if (tree.stamps[i] !== this.slotStamp[slot]) continue
        batchSlots.push(slot)
        batchBoxes.push(t.boxes[i * 4]!, t.boxes[i * 4 + 1]!, t.boxes[i * 4 + 2]!, t.boxes[i * 4 + 3]!)
      }
    }
    for (const tree of this.forest) {
      if (this.halted) return
      if (tree.live === 0) continue
      if (tree.live <= n) absorb(tree)
      else keep.push(tree)
    }
    if (keep.length >= forestLimit) {
      let smallest = 0
      for (let i = 1; i < keep.length; i++) if (keep[i]!.live < keep[smallest]!.live) smallest = i
      absorb(keep[smallest]!)
      keep.splice(smallest, 1)
    }
    const total = batchSlots.length
    const tree = buildTree(this.base.revision, Int32Array.from(batchSlots), Float64Array.from(batchBoxes), total)
    const stamps = new Int32Array(total)
    const id = this.nextTree++
    for (let i = 0; i < total; i++) {
      const slot = tree.entries[i]!
      stamps[i] = this.slotStamp[slot]!
      this.treeOf[slot] = id
    }
    keep.push({ id, tree, stamps, size: total, live: total })
    this.forest = keep
  }

  private freeGroup(): number {
    for (let id = 1; id <= groupLimit; id++) if (this.groups[id] === null) return id
    return -1
  }

  private recount(): void {
    const sizes = new Int32Array(groupLimit + 1)
    const groupOf = this.groupOf
    for (let i = 0; i < groupOf.length; i++) {
      const g = groupOf[i]!
      if (g > 0) sizes[g]!++
    }
    let active = 0
    for (let id = 1; id <= groupLimit; id++) {
      const group = this.groups[id]
      if (group === null || group === undefined) continue
      if (sizes[id] === 0) this.groups[id] = null
      else {
        this.groups[id] = { ...group, size: sizes[id]! }
        active++
      }
    }
    this.activeGroups = active
  }

  transform(changeSet: ChangeSet, members: Int32Array, matrix: Affine, margin: number, overflow: Array<number>): void {
    const counts = this.counts
    const targets = this.targets
    counts.fill(0)
    let mixed: Int32Array | null = null
    const first = members.length === 0 ? -1 : this.groupAt(members[0]!)
    for (let i = 0; i < members.length; i++) {
      const g = this.groupAt(members[i]!)
      if (mixed === null && g !== first) {
        mixed = new Int32Array(members.length)
        mixed.fill(first, 0, i)
      }
      if (mixed !== null) mixed[i] = g
      if (g >= 0) counts[g]!++
    }
    const before = mixed ?? first
    this.records.set(changeSet, { base: this.base, groups: this.groups.slice(), before })
    if (this.activeGroups >= groupLimit) this.recount()
    const reserved: Array<number> = []
    for (let g = 0; g <= groupLimit; g++) {
      targets[g] = -2
      if (counts[g] === 0) continue
      const source = g === 0 ? null : this.groups[g]!
      if (source !== null && counts[g] === source.size) {
        const next = compose(matrix, source.matrix)
        const nextMargin = source.margin + margin
        this.groups[g] = {
          ...source,
          matrix: next,
          inverse: invert(next),
          margin: nextMargin,
          version: source.version + 1
        }
        targets[g] = g
        continue
      }
      const id = this.freeGroup()
      if (id < 0) continue
      const next = source === null ? matrix : compose(matrix, source.matrix)
      this.groups[id] = {
        id,
        matrix: next,
        inverse: invert(next),
        margin: (source?.margin ?? 0) + margin,
        version: 1,
        size: 0
      }
      this.activeGroups++
      reserved.push(id)
      targets[g] = id
    }
    const shifts = this.shifts
    shifts.fill(0)
    const groupOf = this.groupOf
    const entryOf = this.entryOf
    for (let i = 0; i < members.length; i++) {
      const slot = members[i]!
      const g = mixed === null ? first : mixed[i]!
      if (g < 0) {
        overflow.push(slot)
        continue
      }
      const target = targets[g]!
      if (target === -2) {
        overflow.push(slot)
        continue
      }
      if (target === g) continue
      groupOf[entryOf[slot]!] = target
      shifts[g]!--
      shifts[target]!++
    }
    for (let g = 1; g <= groupLimit; g++) if (shifts[g] !== 0) this.resize(g, shifts[g]!)
    for (const id of reserved) {
      const group = this.groups[id]
      if (group !== null && group !== undefined && group.size === 0) {
        this.groups[id] = null
        this.activeGroups--
      }
    }
    for (let g = 1; g <= groupLimit; g++) {
      if (targets[g] !== g) continue
      const group = this.groups[g]!
      if (!isIdentity(group.matrix) || group.margin !== 0) continue
      for (let i = 0; i < members.length; i++) {
        if ((mixed === null ? first : mixed[i]) === g) this.groupOf[this.entryOf[members[i]!]!] = 0
      }
      this.groups[g] = null
      this.activeGroups--
    }
  }

  restore(changeSet: ChangeSet, members: Int32Array, refill: Array<number>): boolean {
    const record = this.records.get(changeSet)
    if (record === undefined || record.base !== this.base) return false
    this.records.delete(changeSet)
    this.groups = record.groups.slice()
    let active = 0
    for (const group of this.groups) if (group !== null) active++
    this.activeGroups = active
    const before = record.before
    for (let i = 0; i < members.length; i++) {
      const slot = members[i]!
      const g = typeof before === "number" ? before : before[i]!
      if (g < 0) {
        refill.push(slot)
        continue
      }
      this.dropForest(slot)
      this.groupOf[this.entryOf[slot]!] = g
    }
    return true
  }

  halt(): void {
    this.halted = true
    this.walker.stop = true
  }

  each(minX: number, minY: number, maxX: number, maxY: number, visit: (slot: number) => void): void {
    const groupOf = this.groupOf
    this.halted = false
    if (this.base.count > 0) {
      this.walker.each(this.base, minX, minY, maxX, maxY, (pos, slot) => {
        if (groupOf[pos] === 0) visit(slot)
      })
      if (this.activeGroups > 0) {
        for (let g = 1; g <= groupLimit; g++) {
          const group = this.groups[g]
          if (group === null || group === undefined) continue
          const box = this.box
          box[0] = minX - group.margin
          box[1] = minY - group.margin
          box[2] = maxX + group.margin
          box[3] = maxY + group.margin
          if (this.halted) return
          const m = mapBox(group.inverse, box, this.mapped)
          this.walker.each(this.base, m[0]!, m[1]!, m[2]!, m[3]!, (pos, slot) => {
            if (groupOf[pos] === g) visit(slot)
          })
        }
      }
    }
    const stamps = this.slotStamp
    for (const tree of this.forest) {
      if (tree.live === 0) continue
      this.walker.each(tree.tree, minX, minY, maxX, maxY, (pos, slot) => {
        if (tree.stamps[pos] === stamps[slot]) visit(slot)
      })
    }
  }

  matrixOf(slot: number): Affine | null {
    const g = this.groupAt(slot)
    if (g < 0) return null
    if (g === 0) return identity
    return this.groups[g]!.matrix
  }
}

const sameSlots = (kept: Int32Array, slots: ReadonlyArray<number>): boolean => {
  const n = kept.length
  if (n !== slots.length) return false
  let i = 0
  while (i < n && kept[i] === slots[i]) i++
  if (i === n) return true
  for (i = 0; i < n; i++) if (kept[i] !== slots[n - 1 - i]) return false
  return true
}
