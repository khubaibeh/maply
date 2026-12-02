import { hitElement } from "../../domain/geometry.ts"
import { type ChangeSet, type Element, type ElementChange, type GridChange, type ElementType, type Id, type NameIssue, type Point, type Rect, type SlotMove, touchCount } from "../../domain/model.ts"
import type { Direction, Document } from "../document.ts"
import { buildTree, entryPositions, type FlatTree } from "./flatTree.ts"
import { geometryChanged, IndexCore, type SlotMeasure } from "./indexCore.ts"
import type { SelectionRef } from "../session.ts"
import { forestLimit, groupLimit, Spatial } from "./spatial.ts"
import { Topic, type TopicMask } from "../topics.ts"

export interface SnapIndex {
  readonly revision: number
  readonly selectionRevision: number
  readonly xs: Float64Array
  readonly ys: Float64Array
  readonly owners: Int32Array
}

export interface BuiltIndex {
  readonly generation: number
  readonly revision: number
  readonly tree: FlatTree
  readonly entryOf: Int32Array
}

export interface IndexInput {
  readonly generation: number
  readonly revision: number
  readonly slots: Int32Array
  readonly boxes: Float64Array
  readonly count: number
  readonly capacity: number
}

export const indexLimits = {
  groups: groupLimit,
  forest: forestLimit,
  snapSteps: 64,
  catchUpMs: 1,
  rebuildWithinMs: 300,
  replayWeight: 512,
  quietMs: 60,
  logEntries: 4096
} as const

export interface IndexRead {
  readonly slotOf: ReadonlyMap<Id, number>
  readonly idOf: ReadonlyArray<Id>
  element(slot: number): Element | null
  readonly names: ReadonlyMap<string, Id | ReadonlySet<Id>>
  readonly keyRows: ReadonlyMap<string, number>
  readonly withIssues: ReadonlySet<Id>
  readonly issueCount: number
  readonly locked: ReadonlySet<Id>
  readonly docAssetRefs: ReadonlyMap<string, number>
  readonly types: Readonly<Record<ElementType, number>>
  readonly rowsRevision: number
  minWidth(): number
  minHeight(): number
  heldBox(canvas: Rect): Rect | null
  measure(slots: Int32Array): SlotMeasure
  selectable(): { readonly ids: Array<Id>; readonly slots: Int32Array } | null
  issuesOf(id: Id): ReadonlyArray<NameIssue>
  search(rect: Rect, into: Array<Id>, limit?: number): number
  pick(point: Point, tolerance: number): Id | null
}

interface LogEntry {
  readonly revision: number
  readonly changeSet: ChangeSet
  readonly direction: Direction
  readonly weight: number
  readonly cumulative: number
}

interface Replay {
  readonly spatial: Spatial
  readonly batch: Array<number>
  marks: Uint8Array
}

interface PendingInstall {
  readonly built: BuiltIndex
  readonly replay: Replay
  cursor: number
}

const bulkFloor = 2048

const weightOf = (changeSet: ChangeSet): number => {
  const t = changeSet.transform
  if (t !== undefined && t.certified) return Math.ceil(t.members.length / 64) + 1
  return touchCount(changeSet) + 1
}

export type IndexesRead = Readonly<
  Pick<
    Indexes,
    | "docAssetRefs"
    | "core"
    | "slotOf"
    | "snapTargets"
    | "search"
    | "heldBox"
    | "pick"
    | "issuesOf"
    | "forest"
    | "groups"
    | "base"
    | "replayCost"
    | "limits"
    | "pending"
  >
>

export class Indexes implements IndexRead {
  core = new IndexCore()
  spatial: Spatial = Spatial.empty(0)
  log: Array<LogEntry> = []
  unfoldedSince: number | null = null
  lastCommitAt = 0
  requested = -1
  drops = 0
  snap: SnapIndex | null = null
  pending: PendingInstall | null = null
  logFloor = 0
  readonly limits = indexLimits
  private batch: Array<number> = []
  private added: Array<number> = []
  private removed: Array<number> = []
  private box = new Float64Array(4)
  private hits: Array<Id> = []
  private searchInto: Array<Id> = this.hits
  private searchLimit = Infinity
  private searchMinX = 0
  private searchMinY = 0
  private searchMaxX = 0
  private searchMaxY = 0
  private pickX = 0
  private pickY = 0
  private pickTolerance = 0
  private pickBest: Element | null = null

  private readonly document: Document
  private readonly now: () => number
  private readonly sink = (element: Element): void => this.document.refresh(element)
  private marks = new Uint8Array(0)

  constructor(document: Document, now: () => number) {
    this.document = document
    this.now = now
    this.core.sink = this.sink
    document.attach(this)
  }

  fresh(id: Id): Element | undefined {
    const slot = this.core.slotOf.get(id)
    return slot === undefined ? undefined : this.core.element(slot) ?? undefined
  }

  settleAll(): void {
    this.core.settleAll()
  }

  placed(id: Id, out: Float64Array, offset: number): Element | undefined {
    const slot = this.core.slotOf.get(id)
    return slot === undefined ? undefined : this.core.placed(slot, out, offset) ?? undefined
  }

  get driftCount(): number {
    return this.core.driftCount
  }

  get slotOf() {
    return this.core.slotOf
  }
  get idOf() {
    return this.core.idOf
  }
  element(slot: number): Element | null {
    return this.core.element(slot)
  }
  get names() {
    return this.core.names
  }
  get keyRows() {
    return this.core.keyRows
  }
  get withIssues() {
    return this.core.withIssues
  }
  get issueCount() {
    return this.core.issueCount
  }
  get locked() {
    return this.core.locked
  }
  get docAssetRefs() {
    return this.core.docAssetRefs
  }
  get types() {
    return this.core.types
  }
  get rowsRevision() {
    return this.core.rowsRevision
  }
  get base() {
    return this.spatial.base
  }
  get groupOf() {
    return this.spatial.groupOf
  }
  get groups() {
    return this.spatial.groups
  }
  get forest() {
    return this.spatial.forest
  }
  get replayCost(): number {
    return this.costSince(this.spatial.base.revision)
  }

  minWidth(): number {
    return this.core.minSize.width.peek()
  }

  minHeight(): number {
    return this.core.minSize.height.peek()
  }

  heldBox(canvas: Rect): Rect | null {
    return this.core.heldBox(canvas)
  }

  heldBytes(move: SlotMove): number {
    return this.core.heldBytes(move)
  }

  measure(slots: Int32Array): SlotMeasure {
    return this.core.measure(slots)
  }

  selectable(): { readonly ids: Array<Id>; readonly slots: Int32Array } | null {
    return this.core.selectable()
  }



  issuesOf(id: Id): ReadonlyArray<NameIssue> {
    return this.core.issuesOf(id)
  }

  readonly boxOf = (slot: number, out: Float64Array, offset: number): boolean => this.core.paint(slot, out, offset)

  private readonly searchVisit = (slot: number): void => {
    const box = this.box
    if (!this.core.paint(slot, box, 0)) return
    if (
      box[0]! > this.searchMaxX || box[2]! < this.searchMinX || box[1]! > this.searchMaxY ||
      box[3]! < this.searchMinY
    ) return
    this.searchInto.push(this.core.idOf[slot]!)
    if (this.searchInto.length >= this.searchLimit) this.spatial.halt()
  }

  search(rect: Rect, into: Array<Id>, limit = Infinity): number {
    into.length = 0
    this.searchLimit = limit
    this.searchInto = into
    this.searchMinX = rect.x
    this.searchMinY = rect.y
    this.searchMaxX = rect.x + rect.width
    this.searchMaxY = rect.y + rect.height
    this.spatial.each(this.searchMinX, this.searchMinY, this.searchMaxX, this.searchMaxY, this.searchVisit)
    return into.length
  }

  private readonly pickVisit = (slot: number): void => {
    const raw = this.core.raw(slot)
    if (raw === null || raw.locked || !raw.visible) return
    const best = this.pickBest
    if (best !== null && (raw.orderKey < best.orderKey || (raw.orderKey === best.orderKey && raw.id < best.id))) {
      return
    }
    const element = this.core.element(slot)!
    if (hitElement(element, this.pickX, this.pickY, this.pickTolerance)) this.pickBest = element
  }

  pick(point: Point, tolerance: number): Id | null {
    this.pickX = point.x
    this.pickY = point.y
    this.pickTolerance = tolerance
    this.pickBest = null
    const reach = tolerance + 1
    this.spatial.each(point.x - reach, point.y - reach, point.x + reach, point.y + reach, this.pickVisit)
    const best = this.pickBest as Element | null
    this.pickBest = null
    return best === null ? null : best.id
  }

  apply(changeSet: ChangeSet, direction: Direction): TopicMask {
    const forward = direction === "forward"
    const core = this.core
    const rowsBefore = core.rowsRevision
    const bindBefore = core.bindRevision
    const liveBefore = core.liveCount
    const batch = this.batch
    const added = this.added
    const removed = this.removed
    batch.length = 0
    added.length = 0
    removed.length = 0
    const transform = changeSet.transform
    const grouped = transform !== undefined && transform.certified
    const changes = changeSet.elements
    const moves = changeSet.moves
    if (moves !== undefined) {
      if (forward) for (const move of moves) core.shift(move, true)
      else for (let i = moves.length - 1; i >= 0; i--) core.shift(moves[i]!, false)
    }
    const fast = grouped && moves === undefined && this.moveFast(changes, transform.members, forward)
    for (let i = 0; !fast && i < changes.length; i++) {
      const change = changes[forward ? i : changes.length - 1 - i]!
      switch (change.kind) {
        case "add":
          if (forward) added.push(core.add(change.after))
          else removed.push(core.remove(change.after))
          break
        case "remove":
          if (forward) removed.push(core.remove(change.before))
          else added.push(core.add(change.before))
          break
        case "update": {
          const from = forward ? change.before : change.after
          const to = forward ? change.after : change.before
          const slot = core.update(from, to)
          if (!grouped && geometryChanged(from, to)) batch.push(slot)
          break
        }
      }
    }
    const spatial = this.spatial
    spatial.ensure(core.idOf.length)
    if (added.length >= bulkFloor) spatial.revive(changeSet, added, batch)
    else for (const slot of added) batch.push(slot)
    if (removed.length >= bulkFloor) spatial.retire(changeSet, removed)
    else for (const slot of removed) spatial.kill(slot)
    if (grouped) {
      const key = changeSet.origin ?? changeSet
      if (forward) spatial.transform(key, transform.members, transform.matrix, transform.margin, batch)
      else if (!spatial.restore(key, transform.members, batch)) {
        for (let i = 0; i < transform.members.length; i++) batch.push(transform.members[i]!)
      }
    } else if (moves !== undefined) this.queueMoves(moves, batch)
    spatial.putForest(batch, batch.length, this.boxOf)
    if (changeSet.grid !== undefined) this.applyGrid(changeSet.grid, forward)
    this.record(changeSet, direction)
    let mask = 0
    if (changes.length > 0 || moves !== undefined) mask |= Topic.doc | Topic.selection | Topic.summary
    if (core.rowsRevision !== rowsBefore) mask |= Topic.rows
    if (core.bindRevision !== bindBefore || core.liveCount !== liveBefore) mask |= Topic.grid
    if (changeSet.grid !== undefined) mask |= Topic.grid | Topic.doc
    if (changeSet.name !== undefined || changeSet.canvas !== undefined) mask |= Topic.doc
    return mask
  }

  private queueMoves(moves: NonNullable<ChangeSet["moves"]>, into: Array<number>): void {
    const capacity = this.core.idOf.length
    if (this.marks.length < capacity) this.marks = new Uint8Array(Math.max(capacity, this.marks.length * 2))
    const marks = this.marks
    const start = into.length
    for (const move of moves) {
      const members = move.members
      for (let i = 0; i < members.length; i++) {
        const slot = members[i]!
        if (marks[slot] === 1) continue
        marks[slot] = 1
        into.push(slot)
      }
    }
    for (let i = start; i < into.length; i++) marks[into[i]!] = 0
  }

  private moveFast(changes: ReadonlyArray<ElementChange>, members: Int32Array, forward: boolean): boolean {
    if (changes.length !== members.length) return false
    const core = this.core
    const idOf = core.idOf
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i]!
      if (change.kind !== "update" || idOf[members[i]!] !== change.after.id) return false
    }
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i] as Extract<ElementChange, { kind: "update" }>
      core.moved(members[i]!, forward ? change.after : change.before)
    }
    return true
  }

  private applyGrid(change: GridChange, forward: boolean): void {
    const core = this.core
    switch (change.kind) {
      case "replace":
        core.setGrid(forward ? change.after : change.before)
        return
      case "cells":
        for (const cell of change.cells) {
          if (cell.col !== 0) continue
          core.shiftKey(forward ? cell.before : cell.after, -1)
          core.shiftKey(forward ? cell.after : cell.before, 1)
        }
        return
      case "rows": {
        const gone = forward ? change.removed : change.inserted
        const out = forward ? change.inserted : change.removed
        for (const row of gone) core.shiftKey(row[0] ?? "", -1)
        for (const row of out) core.shiftKey(row[0] ?? "", 1)
        return
      }
      case "batch": {
        const changes = change.changes
        for (let i = 0; i < changes.length; i++) this.applyGrid(changes[forward ? i : changes.length - 1 - i]!, forward)
        return
      }
      default:
        return
    }
  }

  private record(changeSet: ChangeSet, direction: Direction): void {
    if (touchCount(changeSet) === 0) return
    const weight = weightOf(changeSet)
    const last = this.log[this.log.length - 1]
    this.log.push({
      revision: this.document.revision,
      changeSet,
      direction,
      weight,
      cumulative: (last?.cumulative ?? 0) + weight
    })
    if (this.log.length > this.limits.logEntries) {
      const dropped = this.log.splice(0, this.log.length - this.limits.logEntries)
      this.logFloor = dropped[dropped.length - 1]!.revision
    }
    const now = this.now()
    this.lastCommitAt = now
    if (this.unfoldedSince === null) this.unfoldedSince = now
  }

  private firstAfter(revision: number): number {
    const log = this.log
    let lo = 0
    let hi = log.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (log[mid]!.revision <= revision) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  private costSince(revision: number): number {
    const at = this.firstAfter(revision)
    if (at >= this.log.length) return 0
    const before = at === 0 ? 0 : this.log[at - 1]!.cumulative
    return this.log[this.log.length - 1]!.cumulative - before
  }

  indexDue(): boolean {
    if (this.unfoldedSince === null || this.pending !== null) return false
    if (this.requested >= this.document.revision) return false
    const now = this.now()
    if (now - this.lastCommitAt < this.limits.quietMs && now - this.unfoldedSince < this.limits.rebuildWithinMs - 50) {
      return false
    }
    this.requested = this.document.revision
    return true
  }

  input(): IndexInput {
    const core = this.core
    const capacity = core.idOf.length
    const slots = new Int32Array(core.liveCount)
    const boxes = new Float64Array(core.liveCount * 4)
    let n = 0
    for (let slot = 0; slot < capacity; slot++) {
      if (!core.paint(slot, boxes, n * 4)) continue
      slots[n] = slot
      n++
    }
    return { generation: this.document.generation, revision: this.document.revision, slots, boxes, count: n, capacity }
  }

  private replayEntry(replay: Replay, entry: LogEntry): void {
    const core = this.core
    const spatial = replay.spatial
    const transform = entry.changeSet.transform
    const grouped = transform !== undefined && transform.certified
    spatial.ensure(core.idOf.length)
    const queue = (slot: number) => {
      spatial.kill(slot)
      if (core.raw(slot) === null) return
      if (replay.marks.length <= slot) {
        const grown = new Uint8Array(Math.max(slot + 1, replay.marks.length * 2))
        grown.set(replay.marks)
        replay.marks = grown
      }
      if (replay.marks[slot] === 1) return
      replay.marks[slot] = 1
      replay.batch.push(slot)
    }
    for (const change of entry.changeSet.elements) {
      if (change.kind === "update" && (grouped || !geometryChanged(change.before, change.after))) continue
      queue(core.slotOf.get(change.kind === "add" ? change.after.id : change.before.id)!)
    }
    if (!grouped) {
      const moves = entry.changeSet.moves
      if (moves !== undefined) for (const move of moves) for (let i = 0; i < move.members.length; i++) queue(move.members[i]!)
      return
    }
    if (entry.direction === "forward") {
      const overflow: Array<number> = []
      spatial.transform(entry.changeSet, transform.members, transform.matrix, transform.margin, overflow)
      for (const slot of overflow) queue(slot)
    } else for (let i = 0; i < transform.members.length; i++) queue(transform.members[i]!)
  }

  private settle(replay: Replay): void {
    replay.spatial.putForest(replay.batch, replay.batch.length, this.boxOf)
  }

  private adopt(built: BuiltIndex): Spatial {
    const entryOf = built.entryOf.length >= this.core.idOf.length
      ? built.entryOf
      : (() => {
        const grown = new Int32Array(this.core.idOf.length).fill(-1)
        grown.set(built.entryOf)
        return grown
      })()
    return new Spatial(built.tree, entryOf)
  }

  private finish(spatial: Spatial, built: BuiltIndex): void {
    this.spatial = spatial
    this.log = this.log.slice(this.firstAfter(built.revision))
    this.unfoldedSince = this.log.length > 0 ? this.lastCommitAt : null
    this.pending = null
    this.drops = 0
  }

  install(built: BuiltIndex): "installed" | "over-cap" | "stale" {
    if (built.generation !== this.document.generation) return "stale"
    if (built.revision > this.document.revision || built.revision < this.spatial.base.revision) return "stale"
    if (this.pending !== null && this.pending.built.revision >= built.revision) return "stale"
    if (built.revision < this.logFloor) return "stale"
    const start = this.firstAfter(built.revision)
    const replay: Replay = { spatial: this.adopt(built), batch: [], marks: new Uint8Array(this.core.idOf.length) }
    if (this.costSince(built.revision) > this.limits.replayWeight) {
      this.drops++
      if (this.drops >= 2) this.pending = { built, replay, cursor: start }
      return "over-cap"
    }
    for (let i = start; i < this.log.length; i++) this.replayEntry(replay, this.log[i]!)
    this.settle(replay)
    this.finish(replay.spatial, built)
    return "installed"
  }

  replay(budgetMs: number): boolean {
    const pending = this.pending
    if (pending === null) return false
    const end = this.now() + budgetMs
    while (pending.cursor < this.log.length) {
      this.replayEntry(pending.replay, this.log[pending.cursor++]!)
      if (this.now() >= end) break
    }
    if (pending.cursor >= this.log.length) {
      this.settle(pending.replay)
      this.finish(pending.replay.spatial, pending.built)
    }
    return true
  }

  swap(core: IndexCore, built: BuiltIndex): void {
    this.core = core
    core.sink = this.sink
    this.spatial = new Spatial(built.tree, built.entryOf)
    this.log = []
    this.logFloor = 0
    this.unfoldedSince = null
    this.requested = -1
    this.drops = 0
    this.pending = null
    this.snap = null
  }

  installSnap(snap: SnapIndex): boolean {
    if (snap.revision !== this.document.revision) return false
    this.snap = snap
    return true
  }

  snapTargets(selection: SelectionRef): SnapIndex | null {
    const snap = this.snap
    if (snap === null || snap.revision !== this.document.revision || snap.selectionRevision !== selection.revision) {
      return null
    }
    return snap
  }
}

export const buildIndex = (input: IndexInput): BuiltIndex => {
  const tree = buildTree(input.revision, input.slots, input.boxes, input.count)
  return {
    generation: input.generation,
    revision: input.revision,
    tree,
    entryOf: entryPositions(tree, input.capacity)
  }
}
