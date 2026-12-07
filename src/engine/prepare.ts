import { paintBounds } from "../domain/geometry.ts"
import { normalizeGrid } from "../domain/grid.ts"
import type { CanvasFrame, Element, Id, NameGrid } from "../domain/model.ts"
import { compareOrder, type DocumentContent, type DocumentRead, type PrepareSource } from "./document.ts"
import { IndexCore } from "./indexes/indexCore.ts"
import { type BuiltIndex, buildIndex, type IndexInput } from "./indexes/indexes.ts"
import type { SessionKeep } from "./session.ts"

export interface Prepared {
  readonly source: PrepareSource["kind"]
  readonly baseRevision: number
  readonly baseGeneration: number
  readonly kept: SessionKeep | null
  readonly done: boolean
  step(budgetMs: number): boolean
  attach(index: BuiltIndex): void
  cancel(): void
  input(): IndexInput | null
}

export interface PreparedResult {
  readonly content: DocumentContent
  readonly core: IndexCore
  readonly index: BuiltIndex
}

type Phase = "collect" | "core" | "sort" | "index" | "done" | "cancelled"

export class PreparedLoad implements Prepared {
  readonly source: PrepareSource["kind"]
  readonly baseRevision: number
  readonly baseGeneration: number
  private phase: Phase = "collect"
  private elements: Array<Element> = []
  private iterator: Iterator<Element> | null = null
  private removed: ReadonlySet<Id> = new Set()
  private replaced = new Map<Id, Element>()
  private cursor = 0
  private core = new IndexCore()
  private byId = new Map<Id, Element>()
  private boxes = new Float64Array(0)
  private slots = new Int32Array(0)
  private sorted = true
  private order: Array<number> = []
  private sortWidth = 1
  private sortFrom = 0
  private scratch: Array<number> = []
  private index: BuiltIndex | null = null
  private ids: Array<Id> = []
  private name: string
  private canvas: CanvasFrame
  private grid: NameGrid

  readonly kept: SessionKeep | null
  private readonly now: () => number

  constructor(from: PrepareSource, base: DocumentRead, kept: SessionKeep | null, now: () => number) {
    this.kept = kept
    this.now = now
    this.source = from.kind
    this.baseRevision = base.revision
    this.baseGeneration = base.generation
    if (from.kind === "load") {
      this.elements = from.project.elements.slice()
      this.name = from.project.name
      this.canvas = from.project.canvas
      this.grid = normalizeGrid(from.project.grid).grid
      this.phase = "core"
      this.allocate()
    } else {
      this.iterator = base.byId.values()
      this.removed = new Set(from.patch.removed)
      this.replaced = new Map(from.patch.elements.map((element) => [element.id, element]))
      this.name = from.patch.name ?? base.name
      this.canvas = from.patch.canvas ?? base.canvas
      this.grid = from.patch.grid === undefined ? base.grid : normalizeGrid(from.patch.grid).grid
    }
  }

  get done(): boolean {
    return this.phase === "done"
  }

  private allocate(): void {
    const n = this.elements.length
    this.boxes = new Float64Array(n * 4)
    this.slots = new Int32Array(n)
  }

  cancel(): void {
    this.phase = "cancelled"
    this.elements = []
    this.byId = new Map()
  }

  attach(index: BuiltIndex): void {
    this.index = index
  }

  input(): IndexInput | null {
    if (this.phase === "collect" || this.phase === "cancelled") return null
    return {
      generation: -1,
      revision: 0,
      slots: this.slots,
      boxes: this.boxes,
      count: this.elements.length,
      capacity: this.elements.length
    }
  }

  step(budgetMs: number): boolean {
    const end = this.now() + budgetMs
    while (this.phase !== "done" && this.phase !== "cancelled") {
      if (!this.advance(end)) return false
    }
    return this.phase === "done"
  }

  private advance(end: number): boolean {
    switch (this.phase) {
      case "collect":
        return this.collect(end)
      case "core":
        return this.fill(end)
      case "sort":
        return this.sortStep(end)
      case "index":
        if (this.index === null) this.index = buildIndex(this.input()!)
        this.ids = this.order.map((i) => this.elements[i]!.id)
        this.phase = "done"
        return true
      default:
        return true
    }
  }

  private collect(end: number): boolean {
    const iterator = this.iterator!
    const removed = this.removed
    const replaced = this.replaced
    let count = 0
    for (;;) {
      const next = iterator.next()
      if (next.done === true) break
      const element = next.value
      if (removed.has(element.id)) continue
      const swapped = replaced.get(element.id)
      if (swapped !== undefined) {
        replaced.delete(element.id)
        this.elements.push(swapped)
      } else this.elements.push(element)
      if ((++count & 1023) === 0 && this.now() >= end) return false
    }
    for (const element of replaced.values()) this.elements.push(element)
    this.iterator = null
    this.removed = new Set()
    this.replaced = new Map()
    this.allocate()
    this.phase = "core"
    return true
  }

  private fill(end: number): boolean {
    const elements = this.elements
    const core = this.core
    while (this.cursor < elements.length) {
      const i = this.cursor++
      const element = elements[i]!
      core.load(element)
      this.byId.set(element.id, element)
      this.slots[i] = i
      paintBounds(element, this.boxes, i * 4)
      if (i > 0 && this.sorted && compareOrder(elements[i - 1]!, element) > 0) this.sorted = false
      if ((i & 255) === 255 && this.now() >= end) return false
    }
    core.setGrid(this.grid)
    this.cursor = 0
    this.order = Array.from({ length: elements.length }, (_, i) => i)
    this.scratch = new Array(elements.length)
    this.phase = this.sorted ? "index" : "sort"
    return true
  }

  private sortStep(end: number): boolean {
    const elements = this.elements
    const n = elements.length
    const cmp = (a: number, b: number) => compareOrder(elements[a]!, elements[b]!)
    while (this.sortWidth < n) {
      const width = this.sortWidth
      while (this.sortFrom < n) {
        const lo = this.sortFrom
        const mid = Math.min(lo + width, n)
        const hi = Math.min(lo + width * 2, n)
        let i = lo
        let j = mid
        let k = lo
        const src = this.order
        const dst = this.scratch
        while (i < mid && j < hi) dst[k++] = cmp(src[i]!, src[j]!) <= 0 ? src[i++]! : src[j++]!
        while (i < mid) dst[k++] = src[i++]!
        while (j < hi) dst[k++] = src[j++]!
        this.sortFrom = hi
        if (this.now() >= end) return false
      }
      const swap = this.order
      this.order = this.scratch
      this.scratch = swap
      this.sortFrom = 0
      this.sortWidth *= 2
    }
    this.phase = "index"
    return true
  }

  result(): PreparedResult {
    if (this.phase !== "done") throw new Error("prepare not done")
    return {
      content: { byId: this.byId, order: this.ids, name: this.name, canvas: this.canvas, grid: this.grid },
      core: this.core,
      index: this.index!
    }
  }
}
