import { mapBox } from "../domain/geometry.ts"
import { outerBox } from "../domain/rotation.ts"
import { canBind, elementTypes } from "../domain/model.ts"
import type { CanvasFrame, Element, ElementType, Id, NameIssue, Rect, View } from "../domain/model.ts"
import type { Access, EngineMode } from "./access.ts"
import type { Document, DocumentRead } from "./document.ts"
import { flagBit, type IndexCore, type RowBind, type SlotMeasure, typeBit, typesIn } from "./indexes/indexCore.ts"
import type { Indexes, IndexesRead } from "./indexes/indexes.ts"
import { type PointsInfo, pointsInfo } from "./points.ts"
import type { Camera, Guide, SelectionRef, Session, SessionRead } from "./session.ts"
import { Topic, type TopicMask, type TopicName } from "./topics.ts"
import { type Binding, type GridProblem, type GridQuery, type GridRowWindow, type GridRowsRequest, type GridTotals, gridTotals, GridView } from "./gridView.ts"

export interface Versioned {
  readonly generation: number
  readonly revision: number
}

export type Mixed<Value> = { readonly kind: "same"; readonly value: Value } | { readonly kind: "mixed" }

export type SliceTopic = Exclude<TopicName, "rows" | "keys">

export interface Slices {
  readonly doc: Versioned & {
    readonly name: string
    readonly canvas: CanvasFrame
    readonly total: number
    readonly types: Readonly<Record<ElementType, number>>
    readonly issueCount: number
    readonly minSize: { readonly width: number; readonly height: number }
  }
  readonly selection: Versioned & {
    readonly size: number
    readonly primary: Id | null
    readonly box: Rect | null
    readonly frame: TurnFrame | null
    readonly locked: boolean
    readonly types: ReadonlyArray<ElementType>
    readonly selectionRevision: number
  }
  readonly summary: Versioned & {
    readonly ready: boolean
    readonly fields: Readonly<Record<string, Mixed<string | number | boolean>>>
  }
  readonly camera: Versioned & View
  readonly hover: Versioned & { readonly id: Id | null }
  readonly gesture: Versioned & {
    readonly active: boolean
    readonly kind: string | null
    readonly box: Rect | null
    readonly guides: ReadonlyArray<Guide>
    readonly frame: TurnFrame | null
    readonly angle: number | null
  }
  readonly grid: Versioned & {
    readonly headers: ReadonlyArray<string>
    readonly rowCount: number
    readonly totals: GridTotals
    readonly problem: GridProblem | null
  }
  readonly resources: Versioned & {
    readonly fontsReady: boolean
    readonly pendingImages: number
  }
  readonly access: Versioned & { readonly mode: EngineMode }
  readonly points: Versioned & PointsInfo & { readonly editorRevision: number }
}

export interface SliceRequest<T extends SliceTopic> {
  readonly generation: number
  readonly topic: T
}

export interface RowFilter {
  readonly search: string
  readonly types: ReadonlyArray<ElementType>
  readonly issuesOnly: boolean
  readonly unboundOnly?: boolean
}

export const noFilter: RowFilter = { search: "", types: [], issuesOnly: false }

export interface RowsRequest {
  readonly generation: number
  readonly filter: RowFilter
  readonly start: number
  readonly count: number
}

export interface Row {
  readonly id: Id
  readonly name: string
  readonly type: ElementType
  readonly issues: ReadonlyArray<NameIssue>
  readonly visible: boolean
  readonly locked: boolean
  readonly selected: boolean
  readonly bind: RowBind
}

export interface RowWindow extends Versioned {
  readonly total: number
  readonly start: number
  readonly rows: ReadonlyArray<Row>
}

export interface GridState {
  problem: GridProblem | null
}

export interface GridRowsAt extends GridRowsRequest {
  readonly generation: number
}

export interface GridWindow extends Versioned, GridRowWindow {}

export interface RowList extends Iterable<Id> {
  readonly length: number
  idAt(index: number): Id
  indexOf(id: Id): number
  slice(start: number, end: number): Array<Id>
}

export interface RowOrder {
  order(filter: RowFilter): RowList
}

class StackList implements RowList {
  private readonly document: DocumentRead

  constructor(document: DocumentRead) {
    this.document = document
  }

  get length(): number {
    return this.document.order.length
  }

  idAt(index: number): Id {
    const order = this.document.order
    return order[order.length - 1 - index]!
  }

  indexOf(id: Id): number {
    const at = this.document.positionOf(id)
    return at < 0 ? -1 : this.document.order.length - 1 - at
  }

  slice(start: number, end: number): Array<Id> {
    const out: Array<Id> = []
    for (let i = start; i < Math.min(end, this.length); i++) out.push(this.idAt(i))
    return out
  }

  *[Symbol.iterator](): Iterator<Id> {
    const order = this.document.order
    for (let i = order.length - 1; i >= 0; i--) yield order[i]!
  }
}

class Scratch {
  private ints = new Int32Array(0)
  private keys = new Int32Array(0)
  private bytes = new Uint8Array(0)

  slots(n: number): Int32Array {
    if (this.ints.length < n) this.ints = new Int32Array(n)
    return this.ints
  }

  lengths(n: number): Int32Array {
    if (this.keys.length < n) this.keys = new Int32Array(n)
    return this.keys
  }

  scores(n: number): Uint8Array {
    if (this.bytes.length < n) this.bytes = new Uint8Array(n)
    return this.bytes
  }
}

const scoreOf = (name: string, search: string): number => name === search ? 0 : name.startsWith(search) ? 1 : 2

class SlotList implements RowList {
  readonly slots: Int32Array
  private readonly core: IndexCore
  private readonly search: string
  private readonly rank: Int32Array | null
  private readonly starts: Int32Array
  private readonly sorted: Uint8Array
  private readonly width: number

  constructor(core: IndexCore, slots: Int32Array, search: string, lengths: Int32Array, scores: Uint8Array, longest: number) {
    this.core = core
    this.slots = slots
    this.search = search
    if (search === "") {
      this.rank = null
      this.starts = new Int32Array(0)
      this.sorted = new Uint8Array(0)
      this.width = 0
      return
    }
    const n = slots.length
    const width = longest + 1
    const counts = new Int32Array(width * 3 + 1)
    for (let p = 0; p < n; p++) {
      const key = scores[p]! * width + lengths[p]!
      lengths[p] = key
      counts[key + 1]!++
    }
    for (let k = 1; k < counts.length; k++) counts[k]! += counts[k - 1]!
    const starts = counts.slice()
    const rank = new Int32Array(n)
    for (let p = 0; p < n; p++) rank[counts[lengths[p]!]!++] = p
    this.rank = rank
    this.starts = starts
    this.sorted = new Uint8Array(width * 3)
    this.width = width
  }

  get length(): number {
    return this.slots.length
  }

  private ready(key: number): void {
    if (this.sorted[key] === 1) return
    this.sorted[key] = 1
    const from = this.starts[key]!
    const to = this.starts[key + 1]!
    if (to - from < 2) return
    const core = this.core
    const slots = this.slots
    this.rank!.subarray(from, to).sort((a, b) => {
      const x = core.lowerName(slots[a]!)
      const y = core.lowerName(slots[b]!)
      return x < y ? -1 : x > y ? 1 : a - b
    })
  }

  private keyAt(index: number): number {
    const starts = this.starts
    let lo = 0
    let hi = starts.length - 2
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid]! <= index) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  private positionAt(index: number): number {
    const rank = this.rank
    if (rank === null) return index
    this.ready(this.keyAt(index))
    return rank[index]!
  }

  idAt(index: number): Id {
    return this.core.idOf[this.slots[this.positionAt(index)]!]!
  }

  indexOf(id: Id): number {
    const core = this.core
    const slot = core.slotOf.get(id)
    if (slot === undefined) return -1
    const slots = this.slots
    const position = slots.indexOf(slot)
    const rank = this.rank
    if (position < 0 || rank === null) return position
    const name = core.lowerName(slot)
    const key = scoreOf(name, this.search) * this.width + name.length
    const from = this.starts[key]!
    const to = this.starts[key + 1]!
    if (this.sorted[key] === 1) return from + rank.subarray(from, to).indexOf(position)
    let before = 0
    for (let r = from; r < to; r++) {
      const other = rank[r]!
      const otherName = core.lowerName(slots[other]!)
      if (otherName < name || (otherName === name && other < position)) before++
    }
    return from + before
  }

  slice(start: number, end: number): Array<Id> {
    const out: Array<Id> = []
    for (let i = Math.max(0, start); i < Math.min(end, this.length); i++) out.push(this.idAt(i))
    return out
  }

  *[Symbol.iterator](): Iterator<Id> {
    for (let i = 0; i < this.length; i++) yield this.idAt(i)
  }
}

export interface Resources {
  fontsReady: boolean
  pendingImages: number
}

type Holder<Field extends string> = {
  [Type in ElementType]: Field extends keyof Extract<Element, { readonly type: Type }> ? Type : never
}[ElementType]

type SummaryField =
  | { readonly kind: "field"; readonly key: string; readonly bits: number }
  | { readonly kind: "flag"; readonly key: string; readonly on: number; readonly off: number }

const held = <Field extends string>(key: Field, holders: Record<Holder<Field>, true>): SummaryField => ({
  kind: "field",
  key,
  bits: elementTypes.reduce((bits, type) => type in holders ? bits | typeBit[type] : bits, 0)
})

const allTypeBits = elementTypes.reduce((bits, type) => bits | typeBit[type], 0)

const summaryFields: ReadonlyArray<SummaryField> = [
  held("name", { rect: true, circle: true, path: true, text: true, image: true }),
  held("fill", { rect: true, circle: true, path: true, text: true }),
  held("stroke", { rect: true, circle: true, path: true }),
  held("strokeWidth", { rect: true, circle: true, path: true }),
  held("x", { rect: true, path: true, text: true, image: true }),
  held("y", { rect: true, path: true, text: true, image: true }),
  held("width", { rect: true, text: true, image: true }),
  held("height", { rect: true, text: true, image: true }),
  { kind: "flag", key: "locked", on: flagBit.locked, off: flagBit.unlocked },
  { kind: "flag", key: "visible", on: flagBit.visible, off: flagBit.hidden },
  { kind: "field", key: "bindable", bits: typeBit.rect | typeBit.circle | typeBit.path },
  held("fontSize", { text: true }),
  held("text", { text: true })
]

const topicBits: Record<SliceTopic, TopicMask> = {
  doc: Topic.doc,
  selection: Topic.selection,
  summary: Topic.summary,
  camera: Topic.camera,
  hover: Topic.hover,
  gesture: Topic.gesture,
  grid: Topic.grid,
  resources: Topic.resources,
  access: Topic.access,
  points: Topic.points | Topic.doc | Topic.access
}

const sliceTopics: ReadonlyArray<SliceTopic> = [
  "doc",
  "selection",
  "summary",
  "camera",
  "hover",
  "gesture",
  "grid",
  "resources",
  "access",
  "points"
]

const sliceIndex = Object.fromEntries(sliceTopics.map((topic, i) => [topic, i])) as Record<SliceTopic, number>

const baseKey = (filter: RowFilter): string => `${filter.issuesOnly ? 1 : 0}${filter.unboundOnly === true ? 1 : 0}|${filter.types.join(",")}`

interface CachedOrder {
  readonly revision: string
  readonly base: string
  readonly search: string
  readonly list: SlotList
}

export interface TurnFrame {
  readonly box: Rect
  readonly angle: number
}

export type ProjectionsRead = Pick<Projections, "get" | "rows" | "gridRows" | "gridOrder" | "binding" | "firstRow" | "order" | "view">

export class Projections implements RowOrder {
  readonly limits = { rows: 500, cells: 20_000, orderRows: 250_000 }
  private readonly gridView = new GridView()
  private cache: Array<unknown> = new Array(sliceTopics.length).fill(undefined)
  private orders: Array<CachedOrder> = []
  private box = new Float64Array(4)
  private readonly scratch = new Scratch()
  private stackOrder: { readonly revision: number; readonly core: IndexCore; readonly slots: Int32Array } | null = null
  private measured: { readonly selection: SelectionRef; readonly core: IndexCore; readonly measure: SlotMeasure } | null = null
  private summed: {
    readonly selection: SelectionRef
    readonly core: IndexCore
    readonly content: number
    readonly fields: Readonly<Record<string, Mixed<string | number | boolean>>>
  } | null = null

  private readonly document: Document
  private readonly indexes: Indexes
  private readonly session: Session
  private readonly camera: Camera
  private readonly access: Access
  private readonly resources: Resources
  private readonly gridState: GridState
  private readonly stack: StackList

  constructor(
    document: Document,
    indexes: Indexes,
    session: Session,
    camera: Camera,
    access: Access,
    resources: Resources,
    gridState: GridState = { problem: null }
  ) {
    this.document = document
    this.stack = new StackList(document)
    this.indexes = indexes
    this.session = session
    this.camera = camera
    this.access = access
    this.resources = resources
    this.gridState = gridState
  }

  invalidate(topics: TopicMask): void {
    if ((topics & (Topic.selection | Topic.summary)) !== 0) this.measured = null
    const cache = this.cache
    for (let i = 0; i < sliceTopics.length; i++) {
      if ((topicBits[sliceTopics[i]!] & topics) !== 0) cache[i] = undefined
    }
  }

  private versioned(): Versioned {
    return { generation: this.document.generation, revision: this.document.revision }
  }

  get<T extends SliceTopic>(topic: T): Slices[T] {
    const at = sliceIndex[topic]
    const hit = this.cache[at]
    if (hit !== undefined) return hit as Slices[T]
    const slice = this.compute(topic)
    this.cache[at] = slice
    return slice
  }

  private compute<T extends SliceTopic>(topic: T): Slices[T] {
    const base = this.versioned()
    switch (topic) {
      case "doc": {
        const doc: Slices["doc"] = {
          ...base,
          name: this.document.name,
          canvas: this.document.canvas,
          total: this.document.byId.size,
          types: { ...this.indexes.types },
          issueCount: this.indexes.issueCount,
          minSize: { width: this.indexes.minWidth(), height: this.indexes.minHeight() }
        }
        return doc as Slices[T]
      }
      case "selection":
        return this.selectionSlice(base) as Slices[T]
      case "summary":
        return this.summarySlice(base) as Slices[T]
      case "camera":
        return { ...base, x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom } as Slices[T]
      case "hover":
        return { ...base, id: this.session.hovered } as Slices[T]
      case "gesture":
        return this.gestureSlice(base) as Slices[T]
      case "grid":
        return {
          ...base,
          headers: this.document.grid.headers,
          rowCount: this.document.grid.rows.length,
          totals: gridTotals(this.indexes.core),
          problem: this.gridState.problem
        } as Slices[T]
      case "resources":
        return { ...base, ...this.resources } as Slices[T]
      case "access":
        return { ...base, mode: this.access.mode } as Slices[T]
      case "points":
        return { ...base, ...pointsInfo(this.session.points), editorRevision: this.session.points.revision } as Slices[T]
    }
    throw new Error(`unknown topic ${topic}`)
  }

  private measure(): SlotMeasure {
    const selection = this.session.selection
    const core = this.indexes.core
    const last = this.measured
    if (last !== null && last.selection === selection && last.core === core) return last.measure
    const measure = core.measure(selection.slots)
    this.measured = { selection, core, measure }
    return measure
  }

  private selectionSlice(base: Versioned): Slices["selection"] {
    const selection = this.session.selection
    const measure = this.measure()
    return {
      ...base,
      size: selection.size,
      primary: selection.primary,
      box: measure.box,
      frame: this.frameOf(selection),
      locked: (measure.bits & flagBit.locked) !== 0,
      types: typesIn(measure.bits),
      selectionRevision: selection.revision
    }
  }

  private frameOf(selection: SelectionRef): TurnFrame | null {
    if (selection.size !== 1 || selection.primary === null) return null
    const element = this.document.byId.get(selection.primary)
    if (element === undefined || element.type === "circle" || element.type === "path" || element.rotation === undefined) return null
    return { box: { x: element.x, y: element.y, width: element.width, height: element.height }, angle: element.rotation }
  }

  private summarySlice(base: Versioned): Slices["summary"] {
    const fields: Record<string, Mixed<string | number | boolean>> = {}
    const bits = this.measure().bits
    const selection = this.session.selection
    const slots = selection.slots
    const core = this.indexes.core
    const last = this.summed
    const kept = last !== null && last.selection === selection && last.core === core && last.content === core.contentVersion
      ? last.fields
      : null
    const held: Record<string, Mixed<string | number | boolean>> = {}
    for (const field of summaryFields) {
      if (field.kind === "flag") {
        const on = (bits & field.on) !== 0
        const off = (bits & field.off) !== 0
        if (on && off) fields[field.key] = { kind: "mixed" }
        else if (on || off) fields[field.key] = { kind: "same", value: on }
        continue
      }
      if ((bits & field.bits) === 0) continue
      const placed = field.key === "x" || field.key === "y"
      if (!placed && kept !== null) {
        const value = kept[field.key]
        if (value !== undefined) {
          fields[field.key] = value
          held[field.key] = value
        }
        continue
      }
      const filtered = (bits & allTypeBits & ~field.bits) !== 0
      let seen = false
      let first: string | number | boolean = false
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i]!
        const raw = slot < 0 ? null : core.raw(slot) as unknown as Record<string, unknown> | null
        if (raw === null) continue
        if (filtered && (core.measuredBits(slot) & field.bits) === 0) continue
        const value = placed ? core.field(slot, field.key) : raw[field.key]
        if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") continue
        if (!seen) {
          seen = true
          first = value
          fields[field.key] = { kind: "same", value }
        } else if (value !== first) {
          fields[field.key] = { kind: "mixed" }
          break
        }
      }
      const value = fields[field.key]
      if (!placed && value !== undefined) held[field.key] = value
    }
    this.summed = { selection, core, content: core.contentVersion, fields: held }
    return { ...base, ready: true, fields }
  }

  private gestureSlice(base: Versioned): Slices["gesture"] {
    const gesture = this.session.gesture
    if (gesture === null) return { ...base, active: false, kind: null, box: null, guides: [], frame: null, angle: null }
    const preview = gesture.preview
    let box: Rect | null = null
    if (preview.kind === "marquee") box = preview.rect
    else if (preview.kind === "transform" && gesture.baseBounds !== null) {
      const b = gesture.baseBounds
      const out = this.box
      out[0] = b.x
      out[1] = b.y
      out[2] = b.x + b.width
      out[3] = b.y + b.height
      mapBox(preview.matrix, out, out)
      box = { x: out[0]!, y: out[1]!, width: out[2]! - out[0]!, height: out[3]! - out[1]! }
    } else box = gesture.baseBounds
    const turn = preview.kind === "transform" ? preview.turn ?? null : null
    const own = preview.kind === "transform" ? preview.own ?? null : null
    if (own !== null) box = outerBox(own.box, own.angle)
    return { ...base, active: true, kind: gesture.intent.kind, box, guides: gesture.guides, frame: turn?.frame ?? own, angle: turn?.to ?? null }
  }

  view(): Slices {
    return {
      doc: this.get("doc"),
      selection: this.get("selection"),
      summary: this.get("summary"),
      camera: this.get("camera"),
      hover: this.get("hover"),
      gesture: this.get("gesture"),
      grid: this.get("grid"),
      resources: this.get("resources"),
      access: this.get("access"),
      points: this.get("points")
    }
  }

  order(filter: RowFilter): RowList {
    const unbound = filter.unboundOnly === true
    if (filter.search === "" && filter.types.length === 0 && !filter.issuesOnly && !unbound) return this.stack
    const revision = `${this.document.generation}|${this.indexes.rowsRevision}|${unbound ? this.indexes.core.bindRevision : ""}`
    const base = baseKey(filter)
    const search = filter.search.toLowerCase()
    let from: CachedOrder | null = null
    for (const cached of this.orders) {
      if (cached.revision !== revision || cached.base !== base) continue
      if (cached.search === search) return cached.list
      if (
        cached.search !== "" && search.includes(cached.search) &&
        (from === null || cached.list.length < from.list.length)
      ) from = cached
    }
    const core = this.indexes.core
    const reversed = from === null
    const source = from === null ? this.stackSlots(core) : from.list.slots
    const types = filter.types.length === 0 ? null : new Set(filter.types)
    const idOf = core.idOf
    const issues = core.withIssues
    const out = this.scratch.slots(source.length)
    const lengths = this.scratch.lengths(source.length)
    const scores = this.scratch.scores(source.length)
    let longest = 0
    let n = 0
    for (let i = 0; i < source.length; i++) {
      const slot = source[reversed ? source.length - 1 - i : i]!
      if (reversed) {
        if (types !== null && !types.has(core.raw(slot)!.type)) continue
        if (filter.issuesOnly && !issues.has(idOf[slot]!)) continue
        if (unbound && !core.unbound.has(idOf[slot]!)) continue
      }
      if (search !== "") {
        const name = core.lowerName(slot)
        if (!name.includes(search)) continue
        lengths[n] = name.length
        scores[n] = scoreOf(name, search)
        if (name.length > longest) longest = name.length
      }
      out[n++] = slot
    }
    const list = new SlotList(core, out.slice(0, n), search, lengths, scores, longest)
    const kept: Array<CachedOrder> = [{ revision, base, search, list }]
    let held = list.length
    for (const cached of this.orders) {
      if (cached.revision !== revision || kept.length >= 8 || held + cached.list.length > this.limits.orderRows) continue
      kept.push(cached)
      held += cached.list.length
    }
    this.orders = kept
    return list
  }

  private stackSlots(core: IndexCore): Int32Array {
    const revision = this.document.orderRevision
    const last = this.stackOrder
    if (last !== null && last.revision === revision && last.core === core) return last.slots
    const order = this.document.order
    const slotOf = core.slotOf
    const slots = new Int32Array(order.length)
    for (let i = 0; i < order.length; i++) slots[i] = slotOf.get(order[i]!)!
    this.stackOrder = { revision, core, slots }
    return slots
  }

  rows(request: RowsRequest): RowWindow {
    const ids = this.order(request.filter)
    const start = Math.max(0, Math.min(request.start, ids.length))
    const end = Math.min(ids.length, start + Math.min(request.count, this.limits.rows))
    const byId = this.document.byId
    const membership = this.session.selection.membership
    const core = this.indexes.core
    const rows: Array<Row> = []
    for (let i = start; i < end; i++) {
      const id = ids.idAt(i)
      const element = byId.get(id)!
      rows.push({
        id,
        name: element.name,
        type: element.type,
        issues: this.indexes.issuesOf(id),
        visible: element.visible,
        locked: element.locked,
        selected: membership.has(id),
        bind: canBind(element.type) ? core.bindStatus(element) : "none"
      })
    }
    return { ...this.versioned(), total: ids.length, start, rows }
  }

  gridRows(request: GridRowsAt): GridWindow {
    return { ...this.versioned(), ...this.gridView.rows(this.document.grid, this.indexes.core, request, this.limits.cells) }
  }

  gridOrder(query: GridQuery): Int32Array | null {
    return this.gridView.order(this.document.grid, this.indexes.core, query)
  }

  binding(id: Id): Binding | null {
    const element = this.document.byId.get(id)
    return element === undefined ? null : this.gridView.binding(this.document.grid, this.indexes.core, element)
  }

  firstRow(key: string): number {
    return this.gridView.firstRow(this.document.grid, key)
  }
}

export interface SceneRead {
  readonly document: DocumentRead
  readonly indexes: IndexesRead
  readonly session: Pick<SessionRead, "selection" | "hovered" | "gesture">
  readonly camera: View
}
