import { holds, limitsFor } from "../domain/bounds.ts"
import { shapeRect } from "../domain/geometry.ts"
import { type Cubic, nearestOnCubic, snapAngle, type Vec } from "../domain/bezier.ts"
import { bendCubic, bendQuad } from "../domain/bezier.ts"
import type { CanvasFrame, Id, PathElement, Point, Rect } from "../domain/model.ts"
import { modeCodes, type PathData } from "../domain/path.ts"
import {
  bendGainLimit,
  bendReach,
  bendSegment,
  canOpen,
  type Changed,
  closeContour,
  convertNodes,
  corner,
  curveSegments,
  deletePoints,
  deleteSegments,
  insertPoint,
  joinEnds,
  moveHandle,
  openAt,
  pullHandle,
  rejected,
  retractHandles,
  smooth,
  straighten,
  symmetric,
  editablePath,
  type EditResult,
  handleAt,
  type HandleRef,
  handleSegment,
  moveNodes,
  pullPair,
  setHandle,
  Topology,
  transformNodes,
  unchanged
} from "../domain/pathEdit.ts"
import type { SnapIndex } from "./indexes.ts"
import type { Guide, Handle } from "./session.ts"

export type PointFocus =
  | { readonly kind: "anchor"; readonly node: number }
  | { readonly kind: "handle"; readonly node: number; readonly side: "in" | "out" }
  | { readonly kind: "segment"; readonly segment: number }

export interface PointMarks {
  readonly anchors: ReadonlyArray<number>
  readonly segments: ReadonlyArray<number>
  readonly focus: PointFocus | null
}

export const noMarks: PointMarks = { anchors: [], segments: [], focus: null }

export type PointPart =
  | { readonly kind: "anchor"; readonly node: number }
  | { readonly kind: "handle"; readonly node: number; readonly side: "in" | "out" }
  | { readonly kind: "segment"; readonly segment: number; readonly t: number }

export type PointPick =
  | { readonly kind: "hit"; readonly part: PointPart; readonly distance: number }
  | { readonly kind: "none" }
  | { readonly kind: "unresolved" }

export interface PointKeep {
  readonly target: Id
  readonly session: number
  readonly path: PathData
  readonly x: number
  readonly y: number
  readonly marks: PointMarks
}

export type PointSelect =
  | { readonly kind: "set"; readonly marks: PointMarks }
  | { readonly kind: "anchor"; readonly node: number; readonly toggle: boolean }
  | { readonly kind: "segment"; readonly segment: number; readonly toggle: boolean }
  | { readonly kind: "all" | "none" | "toggle-focus" }
  | { readonly kind: "rect"; readonly rect: Rect; readonly add: boolean }
  | { readonly kind: "focus"; readonly focus: PointFocus | null }
  | { readonly kind: "traverse"; readonly step: 1 | -1 }

export interface Readout {
  readonly kind: "move" | "size"
  readonly box: Rect
}

export interface PointsAfter {
  readonly target: Id
  readonly marks: PointMarks
  readonly topology: boolean
  readonly exit: boolean
}

export interface FitPreview {
  readonly element: PathElement
  readonly result: Changed
  readonly marks: PointMarks
}

export const glyphBudget = 600
export const pickBudget = 20_000

const sameFocus = (a: PointFocus | null, b: PointFocus | null): boolean => {
  if (a === null || b === null) return a === b
  if (a.kind !== b.kind) return false
  if (a.kind === "anchor") return a.node === (b as typeof a).node
  if (a.kind === "segment") return a.segment === (b as typeof a).segment
  return a.node === (b as typeof a).node && a.side === (b as typeof a).side
}

const sameList = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i])

export const sameMarks = (a: PointMarks, b: PointMarks): boolean =>
  sameList(a.anchors, b.anchors) && sameList(a.segments, b.segments) && sameFocus(a.focus, b.focus)

const sorted = (values: Iterable<number>): Array<number> => Array.from(new Set(values)).sort((a, b) => a - b)

export const marks = (anchors: Iterable<number>, segments: Iterable<number>, focus: PointFocus | null): PointMarks => ({
  anchors: sorted(anchors),
  segments: sorted(segments),
  focus
})

const focusValid = (topo: Topology, focus: PointFocus | null): boolean => {
  if (focus === null) return true
  if (focus.kind === "anchor") return topo.isNode(focus.node)
  if (focus.kind === "segment") return topo.isSegment(focus.segment)
  return topo.isNode(focus.node) && handleSegment(topo, focus) >= 0 && topo.curved(handleSegment(topo, focus))
}

export const validMarks = (topo: Topology, value: PointMarks): PointMarks => {
  const anchors = value.anchors.filter((node) => topo.isNode(node))
  const segments = value.segments.filter((segment) => topo.isSegment(segment))
  const focus = focusValid(topo, value.focus) ? value.focus : null
  const next = { anchors, segments, focus }
  return sameMarks(next, value) ? value : next
}

const remapFocus = (focus: PointFocus | null, remap: (key: number) => number | null): PointFocus | null => {
  if (focus === null) return null
  if (focus.kind === "segment") {
    const segment = remap(focus.segment)
    return segment === null ? null : { kind: "segment", segment }
  }
  const node = remap(focus.node)
  if (node === null) return null
  return focus.kind === "anchor" ? { kind: "anchor", node } : { kind: "handle", node, side: focus.side }
}

export const marksAfter = (base: PointMarks, result: Changed): PointMarks => {
  const focus = result.focus !== null ? { kind: "anchor" as const, node: result.focus } : remapFocus(base.focus, result.remap)
  if (result.nodes.length > 0 || result.segments.length > 0) return marks(result.nodes, result.segments, focus)
  if (result.focus !== null) return marks([], [], focus)
  const keep = (keys: ReadonlyArray<number>) => {
    const out: Array<number> = []
    for (const key of keys) {
      const at = result.remap(key)
      if (at !== null) out.push(at)
    }
    return out
  }
  return marks(keep(base.anchors), keep(base.segments), focus)
}

const cellKey = (cx: number, cy: number): number => (cx + 1_048_576) * 2_097_152 + (cy + 1_048_576)

const hullOf = (cubic: Cubic, out: Float64Array): void => {
  out[0] = Math.min(cubic[0], cubic[2], cubic[4], cubic[6])
  out[1] = Math.min(cubic[1], cubic[3], cubic[5], cubic[7])
  out[2] = Math.max(cubic[0], cubic[2], cubic[4], cubic[6])
  out[3] = Math.max(cubic[1], cubic[3], cubic[5], cubic[7])
}

const bigCells = 256

export class PartIndex {
  readonly nodes: Int32Array
  readonly segments: Int32Array
  private readonly cell: number
  private readonly nodeCells = new Map<number, Array<number>>()
  private readonly segmentCells = new Map<number, Array<number>>()
  private readonly bigSegments: Array<number> = []
  private readonly topo: Topology

  constructor(topo: Topology) {
    this.topo = topo
    this.nodes = Int32Array.from(topo.allNodes())
    this.segments = Int32Array.from(topo.allSegments())
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const node of this.nodes) {
      const p = topo.point(node)
      if (p.x < x0) x0 = p.x
      if (p.y < y0) y0 = p.y
      if (p.x > x1) x1 = p.x
      if (p.y > y1) y1 = p.y
    }
    const span = Math.max(x1 - x0, y1 - y0, 1e-9)
    const n = Math.max(1, this.nodes.length)
    const cell = (span / Math.sqrt(n)) * 2
    this.cell = Number.isFinite(cell) && cell > 0 ? cell : 1
    for (const node of this.nodes) {
      const p = topo.point(node)
      this.push(this.nodeCells, Math.floor(p.x / this.cell), Math.floor(p.y / this.cell), node)
    }
    const box = new Float64Array(4)
    for (const segment of this.segments) {
      hullOf(topo.cubic(segment), box)
      const c0 = Math.floor(box[0]! / this.cell)
      const c1 = Math.floor(box[2]! / this.cell)
      const r0 = Math.floor(box[1]! / this.cell)
      const r1 = Math.floor(box[3]! / this.cell)
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > bigCells) {
        this.bigSegments.push(segment)
        continue
      }
      for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) this.push(this.segmentCells, c, r, segment)
    }
  }

  private push(map: Map<number, Array<number>>, cx: number, cy: number, value: number): void {
    const key = cellKey(cx, cy)
    const list = map.get(key)
    if (list === undefined) map.set(key, [value])
    else list.push(value)
  }

  private scan(
    map: Map<number, Array<number>>,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    visit: (key: number) => void,
    budget: { left: number }
  ): boolean {
    const c0 = Math.floor(x0 / this.cell)
    const c1 = Math.floor(x1 / this.cell)
    const r0 = Math.floor(y0 / this.cell)
    const r1 = Math.floor(y1 / this.cell)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > map.size) {
      for (const list of map.values()) {
        for (const key of list) {
          if (budget.left-- <= 0) return false
          visit(key)
        }
      }
      return true
    }
    for (let c = c0; c <= c1; c++) {
      for (let r = r0; r <= r1; r++) {
        const list = map.get(cellKey(c, r))
        if (list === undefined) continue
        for (const key of list) {
          if (budget.left-- <= 0) return false
          visit(key)
        }
      }
    }
    return true
  }

  anchorsIn(x0: number, y0: number, x1: number, y1: number, visit: (node: number) => void, budget = { left: pickBudget }): boolean {
    const seen = new Set<number>()
    return this.scan(this.nodeCells, x0, y0, x1, y1, (node) => {
      if (seen.has(node)) return
      seen.add(node)
      const p = this.topo.point(node)
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) visit(node)
    }, budget)
  }

  segmentsNear(x0: number, y0: number, x1: number, y1: number, visit: (segment: number) => void, budget = { left: pickBudget }): boolean {
    const seen = new Set<number>()
    const box = new Float64Array(4)
    const test = (segment: number) => {
      if (seen.has(segment)) return
      seen.add(segment)
      hullOf(this.topo.cubic(segment), box)
      if (box[0]! > x1 || box[2]! < x0 || box[1]! > y1 || box[3]! < y0) return
      visit(segment)
    }
    if (!this.scan(this.segmentCells, x0, y0, x1, y1, test, budget)) return false
    for (const segment of this.bigSegments) {
      if (budget.left-- <= 0) return false
      test(segment)
    }
    return true
  }
}

export const shownHandles = (topo: Topology, value: PointMarks, hover: number | null, limit = Infinity): Array<HandleRef> => {
  const out: Array<HandleRef> = []
  const seen = new Set<string>()
  const add = (node: number, side: "in" | "out") => {
    if (out.length >= limit) return
    const segment = side === "in" ? topo.incoming(node) : topo.outgoing(node)
    if (segment < 0 || !topo.curved(segment)) return
    const key = `${node}${side}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ node, side })
  }
  const focus = value.focus
  if (focus !== null && focus.kind === "handle") add(focus.node, focus.side)
  const segmentEnds = (segment: number) => {
    if (!topo.isSegment(segment)) return
    add(topo.from(segment), "out")
    add(topo.to(segment), "in")
  }
  if (hover !== null) segmentEnds(hover)
  if (focus !== null && focus.kind === "segment") segmentEnds(focus.segment)
  for (const node of value.anchors) {
    if (out.length >= limit) break
    if (!topo.isNode(node)) continue
    add(node, "in")
    add(node, "out")
    const a = topo.incoming(node)
    const b = topo.outgoing(node)
    if (a >= 0) add(topo.from(a), "out")
    if (b >= 0) add(topo.to(b), "in")
  }
  return out
}

export interface PickInput {
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly reach: number
  readonly handles: ReadonlyArray<HandleRef>
  readonly active: number | null
}

const order = (part: PointPart): number => part.kind === "segment" ? part.segment : part.node

export interface PointFlags {
  readonly boxOn?: boolean
  readonly independent?: boolean
  readonly independentBend?: boolean
}

const samePart = (a: PointPart | null, b: PointPart | null): boolean => {
  if (a === null || b === null) return a === b
  switch (a.kind) {
    case "anchor":
      return b.kind === "anchor" && a.node === b.node
    case "handle":
      return b.kind === "handle" && a.node === b.node && a.side === b.side
    case "segment":
      return b.kind === "segment" && a.segment === b.segment && a.t === b.t
  }
}

export type PointsRead = Omit<
  PointEditor,
  "begin" | "end" | "bind" | "setMarks" | "setHover" | "setFlags" | "openFit" | "clearFit" | "bumpLineage"
>

export class PointEditor {
  #target: Id | null = null
  #session = 0
  #element: PathElement | null = null
  #topo: Topology | null = null
  #marks: PointMarks = noMarks
  #epoch = 0
  #lineage = 0
  #hover: PointPart | null = null
  #fit: FitPreview | null = null
  #boxOn = false
  #independent = false
  #independentBend = false
  #revision = 0
  private index: PartIndex | null = null
  private static sessions = 0

  get target(): Id | null {
    return this.#target
  }

  get session(): number {
    return this.#session
  }

  get element(): PathElement | null {
    return this.#element
  }

  get topo(): Topology | null {
    return this.#topo
  }

  get marks(): PointMarks {
    return this.#marks
  }

  get epoch(): number {
    return this.#epoch
  }

  get lineage(): number {
    return this.#lineage
  }

  get hover(): PointPart | null {
    return this.#hover
  }

  get fit(): FitPreview | null {
    return this.#fit
  }

  get boxOn(): boolean {
    return this.#boxOn
  }

  get independent(): boolean {
    return this.#independent
  }

  get independentBend(): boolean {
    return this.#independentBend
  }

  get revision(): number {
    return this.#revision
  }

  setHover(part: PointPart | null): boolean {
    if (samePart(part, this.#hover)) return false
    this.#hover = part
    this.#revision++
    return true
  }

  setFlags(flags: PointFlags): void {
    if (flags.boxOn !== undefined) this.#boxOn = flags.boxOn
    if (flags.independent !== undefined) this.#independent = flags.independent
    if (flags.independentBend !== undefined) this.#independentBend = flags.independentBend
    this.#revision++
  }

  openFit(fit: FitPreview): void {
    this.#fit = fit
    this.#revision++
  }

  clearFit(): boolean {
    if (this.#fit === null) return false
    this.#fit = null
    this.#revision++
    return true
  }

  bumpLineage(): void {
    this.#lineage++
  }

  get active(): boolean {
    return this.#target !== null && this.#element !== null && this.#topo !== null
  }

  get boxShown(): boolean {
    return this.#boxOn && this.#marks.anchors.length >= 2
  }

  begin(element: PathElement): void {
    this.#target = element.id
    this.#session = ++PointEditor.sessions
    this.#marks = noMarks
    this.#hover = null
    this.#fit = null
    this.#boxOn = false
    this.#independent = false
    this.#independentBend = false
    this.#lineage = 0
    this.#epoch++
    this.bind(element)
  }

  end(): boolean {
    if (this.#target === null) return false
    this.#target = null
    this.#element = null
    this.#topo = null
    this.index = null
    this.#marks = noMarks
    this.#hover = null
    this.#fit = null
    this.#boxOn = false
    this.#epoch++
    this.#revision++
    return true
  }

  bind(element: PathElement, next: PointMarks | null = null): void {
    const same = this.#element !== null && this.#element.path === element.path
    this.#element = element
    if (!same || this.#topo === null) {
      this.#topo = new Topology(editablePath(element.path, element.closed))
      this.index = null
    }
    const kept = next ?? (same ? this.#marks : noMarks)
    this.setMarks(validMarks(this.#topo, kept))
    if (this.#hover !== null && !(same && next === null)) this.#hover = null
    this.#revision++
  }

  setMarks(next: PointMarks): boolean {
    if (sameMarks(next, this.#marks)) return false
    this.#marks = next
    this.#epoch++
    this.#fit = null
    this.#revision++
    return true
  }

  keep(): PointKeep | null {
    const element = this.#element
    if (this.#target === null || element === null) return null
    return { target: this.#target, session: this.#session, path: element.path, x: element.x, y: element.y, marks: this.#marks }
  }

  matches(keep: PointKeep | null, element: PathElement): boolean {
    return keep !== null && keep.target === this.#target && keep.session === this.#session && keep.path === element.path &&
      keep.x === element.x && keep.y === element.y
  }

  parts(): PartIndex {
    if (this.index === null) this.index = new PartIndex(this.#topo!)
    return this.index
  }

  world(local: Vec): Vec {
    const element = this.#element!
    return { x: element.x + local.x, y: element.y + local.y }
  }

  pickKnots(input: PickInput): PointPick {
    const topo = this.#topo
    const element = this.#element
    if (topo === null || element === null) return { kind: "none" }
    const lx = input.x - element.x
    const ly = input.y - element.y
    const r = input.radius
    const focus = this.#marks.focus
    if (focus !== null && focus.kind === "handle") {
      const h = handleAt(topo, focus)
      const p = topo.point(focus.node)
      if (h !== null && Math.hypot(h.x - p.x, h.y - p.y) > r) {
        const d = Math.hypot(h.x - lx, h.y - ly)
        if (d <= r) return { kind: "hit", part: { kind: "handle", node: focus.node, side: focus.side }, distance: d }
      }
    }
    let best: PointPart | null = null
    let gap = Infinity
    const consider = (part: PointPart, d: number) => {
      if (d > r) return
      if (d < gap || (d === gap && best !== null && best.kind !== "anchor" && part.kind === "anchor") ||
        (d === gap && best !== null && best.kind === part.kind && order(part) < order(best))) {
        best = part
        gap = d
      }
    }
    const done = this.parts().anchorsIn(lx - r, ly - r, lx + r, ly + r, (node) => {
      const p = topo.point(node)
      consider({ kind: "anchor", node }, Math.hypot(p.x - lx, p.y - ly))
    })
    if (!done) return { kind: "unresolved" }
    for (const ref of input.handles) {
      const h = handleAt(topo, ref)
      if (h === null) continue
      const p = topo.point(ref.node)
      if (Math.hypot(h.x - p.x, h.y - p.y) <= r) continue
      consider({ kind: "handle", node: ref.node, side: ref.side }, Math.hypot(h.x - lx, h.y - ly))
    }
    if (best === null) return { kind: "none" }
    return { kind: "hit", part: best, distance: gap }
  }

  pickSegment(input: PickInput): PointPick {
    const topo = this.#topo
    const element = this.#element
    if (topo === null || element === null) return { kind: "none" }
    const lx = input.x - element.x
    const ly = input.y - element.y
    const reach = input.reach
    let best: { segment: number; t: number; d: number } | null = null
    const budget = { left: pickBudget }
    let unresolved = false
    const done = this.parts().segmentsNear(lx - reach, ly - reach, lx + reach, ly + reach, (segment) => {
      const near = nearestOnCubic(topo.cubic(segment), lx, ly, reach, Math.max(reach / 8, 1e-9), budget)
      if (!near.resolved) unresolved = true
      if (near.distance > reach) return
      if (
        best === null || near.distance < best.d ||
        (near.distance === best.d && (segment === input.active || (best.segment !== input.active && segment < best.segment)))
      ) best = { segment, t: near.t, d: near.distance }
    }, budget)
    if (!done || unresolved) return { kind: "unresolved" }
    const found = best as { segment: number; t: number; d: number } | null
    if (found === null) return { kind: "none" }
    return { kind: "hit", part: { kind: "segment", segment: found.segment, t: found.t }, distance: found.d }
  }

  glyphs(view: Rect, margin: number, budget = glyphBudget): { readonly anchors: Array<number>; readonly selected: number; readonly more: boolean } {
    const topo = this.#topo
    const element = this.#element
    if (topo === null || element === null) return { anchors: [], selected: 0, more: false }
    const first: Array<number> = []
    const firstSet = new Set<number>()
    const lead = (node: number) => {
      if (!topo.isNode(node) || firstSet.has(node)) return
      firstSet.add(node)
      first.push(node)
    }
    const focus = this.#marks.focus
    if (focus !== null && focus.kind !== "segment") lead(focus.node)
    const x0 = view.x - margin - element.x
    const y0 = view.y - margin - element.y
    const x1 = view.x + view.width + margin - element.x
    const y1 = view.y + view.height + margin - element.y
    const selected: Array<number> = []
    const rest: Array<number> = []
    const chosen = new Set(this.#marks.anchors)
    this.parts().anchorsIn(x0, y0, x1, y1, (node) => {
      if (firstSet.has(node)) return
      if (chosen.has(node)) selected.push(node)
      else rest.push(node)
    }, { left: Infinity })
    selected.sort((a, b) => a - b)
    rest.sort((a, b) => a - b)
    const all = [...first, ...selected, ...rest]
    return { anchors: all.slice(0, budget), selected: first.length + selected.length, more: all.length > budget }
  }

  anchorBox(nodes: ReadonlyArray<number>): Rect | null {
    const topo = this.#topo
    if (topo === null || nodes.length === 0) return null
    let x0 = Infinity
    let y0 = Infinity
    let x1 = -Infinity
    let y1 = -Infinity
    for (const node of nodes) {
      const p = this.world(topo.point(node))
      if (p.x < x0) x0 = p.x
      if (p.y < y0) y0 = p.y
      if (p.x > x1) x1 = p.x
      if (p.y > y1) y1 = p.y
    }
    return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
  }
}

const traversalOf = (topo: Topology): Array<PointFocus> => {
  const out: Array<PointFocus> = []
  for (const contour of topo.contours) {
    const nodes = topo.nodes(contour)
    for (const node of nodes) {
      out.push({ kind: "anchor", node })
      for (const side of ["in", "out"] as const) {
        const segment = side === "in" ? topo.incoming(node) : topo.outgoing(node)
        if (segment >= 0 && topo.curved(segment)) out.push({ kind: "handle", node, side })
      }
      const next = topo.outgoing(node)
      if (next >= 0 && topo.isSegment(next)) out.push({ kind: "segment", segment: next })
    }
  }
  return out
}

const traversals = new WeakMap<Topology, Array<PointFocus>>()

export const traverse = (topo: Topology, from: PointFocus | null, step: 1 | -1): PointFocus | null => {
  let list = traversals.get(topo)
  if (list === undefined) {
    list = traversalOf(topo)
    traversals.set(topo, list)
  }
  if (list.length === 0) return null
  const at = from === null ? -1 : list.findIndex((item) => sameFocus(item, from))
  const next = at < 0 ? (step === 1 ? 0 : list.length - 1) : at + step
  return next < 0 || next >= list.length ? null : list[next]!
}

export const selectMarks = (editor: PointEditor, intent: PointSelect): PointMarks => {
  const topo = editor.topo!
  const current = editor.marks
  switch (intent.kind) {
    case "set":
      return validMarks(topo, intent.marks)
    case "none":
      return noMarks
    case "all":
      return marks(topo.allNodes(), [], current.focus)
    case "anchor": {
      if (!topo.isNode(intent.node)) return current
      const focus: PointFocus = { kind: "anchor", node: intent.node }
      if (!intent.toggle) return marks([intent.node], [], focus)
      const has = current.anchors.includes(intent.node)
      return marks(has ? current.anchors.filter((node) => node !== intent.node) : [...current.anchors, intent.node], current.segments, focus)
    }
    case "segment": {
      if (!topo.isSegment(intent.segment)) return current
      const focus: PointFocus = { kind: "segment", segment: intent.segment }
      if (!intent.toggle) return marks([], [intent.segment], focus)
      const has = current.segments.includes(intent.segment)
      return marks(current.anchors, has ? current.segments.filter((s) => s !== intent.segment) : [...current.segments, intent.segment], focus)
    }
    case "rect": {
      const element = editor.element!
      const r = intent.rect
      const hits: Array<number> = intent.add ? current.anchors.slice() : []
      editor.parts().anchorsIn(r.x - element.x, r.y - element.y, r.x + r.width - element.x, r.y + r.height - element.y, (node) => {
        hits.push(node)
      }, { left: Infinity })
      return marks(hits, intent.add ? current.segments : [], current.focus)
    }
    case "focus":
      return focusValid(topo, intent.focus) ? { ...current, focus: intent.focus } : current
    case "toggle-focus": {
      const focus = current.focus
      if (focus !== null && focus.kind === "segment") {
        const on = current.segments.includes(focus.segment)
        return marks(current.anchors, on ? current.segments.filter((s) => s !== focus.segment) : [...current.segments, focus.segment], focus)
      }
      if (focus === null || focus.kind !== "anchor") return current
      const has = current.anchors.includes(focus.node)
      return marks(has ? current.anchors.filter((node) => node !== focus.node) : [...current.anchors, focus.node], current.segments, focus)
    }
    case "traverse":
      return { ...current, focus: traverse(topo, current.focus, intent.step) }
  }
}

export interface PointSample {
  readonly x: number
  readonly y: number
  readonly shift: boolean
  readonly alt: boolean
  readonly mod: boolean
}

export type PointIntent =
  | { readonly kind: "anchors"; readonly at: Point; readonly node: number; readonly pull: boolean }
  | { readonly kind: "handle"; readonly at: Point; readonly node: number; readonly side: "in" | "out" }
  | { readonly kind: "bend"; readonly at: Point; readonly segment: number; readonly t: number }
  | { readonly kind: "point-box"; readonly at: Point; readonly handle: BoxHandle | null }

export type BoxHandle = Handle

export interface PointEval {
  readonly result: EditResult
  readonly reach: ReadonlyArray<number>
  readonly readout: Readout | null
  readonly guides: ReadonlyArray<Guide>
  readonly marks: PointMarks
}

export interface SnapSource {
  readonly index: SnapIndex | null
  readonly canvas: CanvasFrame
  readonly zoom: number
  readonly snapping: boolean
}

export type ResizeFn = (
  box: Rect,
  handle: BoxHandle,
  at: Point,
  sample: PointSample,
  snap: ((axis: "x" | "y", value: number) => { readonly delta: number; readonly at: number } | null) | null
) => { readonly matrix: { readonly a: number; readonly d: number; readonly e: number; readonly f: number }; readonly box: Rect; readonly guides: ReadonlyArray<Guide> }

export interface PointBaseline {
  readonly target: Id
  readonly element: PathElement
  readonly topo: Topology
  readonly marks: PointMarks
  readonly session: number
  readonly intent: PointIntent
  readonly label: string
  evaluate(sample: PointSample): PointEval
}

const snapReach = 6

const nearestIn = (list: Float64Array | null, value: number): number | null => {
  if (list === null || list.length === 0) return null
  let lo = 0
  let hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (list[mid]! < value) lo = mid + 1
    else hi = mid
  }
  let best: number | null = null
  for (const i of [lo - 1, lo]) {
    if (i < 0 || i >= list.length) continue
    if (best === null || Math.abs(list[i]! - value) < Math.abs(best - value)) best = list[i]!
  }
  return best
}

const frameLines = (canvas: CanvasFrame, axis: "x" | "y"): ReadonlyArray<number> =>
  axis === "x"
    ? [canvas.x, canvas.x + canvas.width / 2, canvas.x + canvas.width]
    : [canvas.y, canvas.y + canvas.height / 2, canvas.y + canvas.height]

const snapValue = (
  value: number,
  axis: "x" | "y",
  source: SnapSource,
  own: Float64Array | null,
  reach: number
): number | null => {
  let best: number | null = null
  let gap = reach
  const take = (target: number | null) => {
    if (target === null) return
    const d = Math.abs(target - value)
    if (d <= gap) {
      gap = d
      best = target
    }
  }
  take(nearestIn(axis === "x" ? source.index?.xs ?? null : source.index?.ys ?? null, value))
  for (const line of frameLines(source.canvas, axis)) take(line)
  take(nearestIn(own, value))
  return best
}

const ownTargets = (editor: PointEditor, moved: ReadonlySet<number>): { readonly xs: Float64Array; readonly ys: Float64Array } => {
  const topo = editor.topo!
  const element = editor.element!
  const xs: Array<number> = []
  const ys: Array<number> = []
  for (const node of editor.parts().nodes) {
    if (moved.has(node)) continue
    const p = topo.point(node)
    xs.push(element.x + p.x)
    ys.push(element.y + p.y)
  }
  return { xs: Float64Array.from(xs).sort(), ys: Float64Array.from(ys).sort() }
}

export const bendGain = (topo: Topology, segment: number, t: number): number => {
  if (!topo.isSegment(segment)) return Infinity
  return topo.tag(segment) === 3 ? bendQuad(t, 1, 0).gain : bendCubic(t, 1, 0).gain
}

export const bendAllowed = (topo: Topology, segment: number, t: number): boolean => bendGain(topo, segment, t) <= bendGainLimit

const reachIn = (result: EditResult, keys: ReadonlyArray<number>): ReadonlyArray<number> => {
  if (result.kind !== "changed") return keys
  const out: Array<number> = []
  for (const key of keys) {
    const at = result.remap(key)
    if (at !== null) out.push(at)
  }
  return out
}

const pathBox = new Float64Array(4)

const pathRect = (element: PathElement, path: PathData): Rect => {
  path.bounds(pathBox)
  return { x: element.x + pathBox[0]!, y: element.y + pathBox[1]!, width: pathBox[2]! - pathBox[0]!, height: pathBox[3]! - pathBox[1]! }
}

export const confinePoints = (baseline: PointBaseline, limits: Rect): PointBaseline => {
  const at = baseline.intent.at
  const fits = (out: PointEval) => out.result.kind !== "changed" || holds(limits, pathRect(baseline.element, out.result.path))
  return {
    ...baseline,
    evaluate: (sample) => {
      const out = baseline.evaluate(sample)
      if (fits(out)) return out
      let lo = 0
      let hi = 1
      let best: PointEval | null = null
      for (let i = 0; i < 16; i++) {
        const mid = (lo + hi) / 2
        const trial = baseline.evaluate({ ...sample, x: at.x + (sample.x - at.x) * mid, y: at.y + (sample.y - at.y) * mid })
        if (fits(trial)) {
          lo = mid
          best = trial
        } else hi = mid
      }
      return best ?? baseline.evaluate({ ...sample, x: at.x, y: at.y })
    }
  }
}

const edgeSlack = 1e-6

const overshoot = (box: Rect, limits: Rect, axis: "x" | "y", sign: number): number =>
  axis === "x"
    ? sign > 0 ? box.x + box.width - limits.x - limits.width : limits.x - box.x
    : sign > 0 ? box.y + box.height - limits.y - limits.height : limits.y - box.y

export const stopAtEdge = (
  element: PathElement,
  limits: Rect,
  attempt: (dx: number, dy: number) => EditResult,
  dx: number,
  dy: number
): EditResult => {
  const fits = (out: EditResult) => out.kind !== "changed" || holds(limits, pathRect(element, out.path))
  const full = attempt(dx, dy)
  if (fits(full)) return full
  const allowed = (axis: "x" | "y", d: number): number => {
    if (d === 0) return 0
    const sign = Math.sign(d)
    const move = (v: number) => axis === "x" ? attempt(v, 0) : attempt(0, v)
    let v = d
    for (let i = 0; i < 4; i++) {
      const out = move(v)
      if (out.kind !== "changed") return v
      const over = overshoot(pathRect(element, out.path), limits, axis, sign)
      if (over <= edgeSlack && fits(out)) return v
      v -= sign * over
      if (Math.sign(v) !== sign) return 0
    }
    let lo = 0
    let hi = 1
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (fits(move(v * mid))) lo = mid
      else hi = mid
    }
    return v * lo
  }
  const ax = allowed("x", dx)
  const ay = allowed("y", dy)
  if (ax === 0 && ay === 0) return unchanged
  const both = attempt(ax, ay)
  if (fits(both)) return both
  return ax !== 0 && fits(attempt(ax, 0)) ? attempt(ax, 0) : ay !== 0 && fits(attempt(0, ay)) ? attempt(0, ay) : unchanged
}

export const pointBaseline = (
  editor: PointEditor,
  intent: PointIntent,
  source: SnapSource,
  resize: ResizeFn
): PointBaseline | string => {
  const built = openBaseline(editor, intent, source, resize)
  if (typeof built === "string") return built
  return confinePoints(built, limitsFor(source.canvas, shapeRect(built.element)))
}

const openBaseline = (
  editor: PointEditor,
  intent: PointIntent,
  source: SnapSource,
  resize: ResizeFn
): PointBaseline | string => {
  const element = editor.element
  const topo = editor.topo
  if (element === null || topo === null || editor.target === null) return "Not editing points"
  const base = editor.marks
  const common = { target: editor.target, element, topo, marks: base, session: editor.session, intent }
  const zoom = source.zoom
  const reach = snapReach / zoom
  switch (intent.kind) {
    case "anchors": {
      if (!topo.isNode(intent.node)) return "That point is gone"
      if (intent.pull) {
        return {
          ...common,
          label: "Pull handles",
          evaluate: (sample) => {
            const local = { x: sample.x - element.x, y: sample.y - element.y }
            const p = topo.point(intent.node)
            const to = sample.shift ? snapAngle(p, local) : local
            const result = pullPair(topo, intent.node, to)
            const after = result.kind === "changed" ? marks([result.remap(intent.node)!], [], { kind: "handle", node: result.remap(intent.node)!, side: "out" }) : base
            return { result, reach: [], readout: null, guides: [], marks: after }
          }
        }
      }
      const moving = base.anchors.includes(intent.node) ? base.anchors : [intent.node]
      const movedSet = new Set(moving)
      let own: { readonly xs: Float64Array; readonly ys: Float64Array } | null = null
      const grabbed = editor.world(topo.point(intent.node))
      return {
        ...common,
        label: moving.length > 1 ? "Move points" : "Move point",
        evaluate: (sample) => {
          let dx = sample.x - intent.at.x
          let dy = sample.y - intent.at.y
          let lockX = false
          let lockY = false
          if (sample.shift) {
            if (Math.abs(dx) > Math.abs(dy)) {
              dy = 0
              lockY = true
            } else {
              dx = 0
              lockX = true
            }
          }
          const guides: Array<Guide> = []
          if (!sample.mod && source.snapping) {
            own ??= ownTargets(editor, movedSet)
            const tx = grabbed.x + dx
            const ty = grabbed.y + dy
            const sx = lockX ? null : snapValue(tx, "x", source, own.xs, reach)
            const sy = lockY ? null : snapValue(ty, "y", source, own.ys, reach)
            if (sx !== null) {
              dx = sx - grabbed.x
              guides.push({ axis: "x", at: sx, from: grabbed.y + dy - 40 / zoom, to: grabbed.y + dy + 40 / zoom })
            }
            if (sy !== null) {
              dy = sy - grabbed.y
              guides.push({ axis: "y", at: sy, from: grabbed.x + dx - 40 / zoom, to: grabbed.x + dx + 40 / zoom })
            }
          }
          const result = moveNodes(topo, moving, dx, dy)
          const at = { x: grabbed.x + dx, y: grabbed.y + dy }
          const after = { ...base, anchors: sorted(moving), focus: base.focus ?? { kind: "anchor" as const, node: intent.node } }
          return { result, reach: [], readout: { kind: "move", box: { x: at.x, y: at.y, width: 0, height: 0 } }, guides, marks: after }
        }
      }
    }
    case "handle": {
      const ref: HandleRef = { node: intent.node, side: intent.side }
      const start = handleAt(topo, ref)
      if (start === null) return "That side has no handle"
      return {
        ...common,
        label: "Edit handle",
        evaluate: (sample) => {
          const p = topo.point(intent.node)
          const raw = { x: start.x + sample.x - intent.at.x, y: start.y + sample.y - intent.at.y }
          const to = sample.shift ? snapAngle(p, raw) : raw
          const independent = sample.alt || editor.independent
          const result = setHandle(topo, ref, to, independent)
          const after = { ...base, focus: { kind: "handle" as const, node: intent.node, side: intent.side } }
          return { result, reach: [], readout: null, guides: [], marks: after }
        }
      }
    }
    case "bend": {
      if (!topo.isSegment(intent.segment)) return "That segment is gone"
      if (!bendAllowed(topo, intent.segment, intent.t)) return "Too close to an end to bend"
      return {
        ...common,
        label: "Bend segment",
        evaluate: (sample) => {
          const independent = sample.alt || editor.independentBend
          const result = bendSegment(topo, intent.segment, intent.t, sample.x - intent.at.x, sample.y - intent.at.y, independent)
          const keys = bendReach(topo, intent.segment, independent)
          const segment = result.kind === "changed" ? result.remap(intent.segment) ?? intent.segment : intent.segment
          const after = marks(base.anchors.map((node) => result.kind === "changed" ? result.remap(node)! : node), [segment], {
            kind: "segment",
            segment
          })
          return { result, reach: reachIn(result, keys), readout: null, guides: [], marks: after }
        }
      }
    }
    case "point-box": {
      const nodes = base.anchors
      const box = editor.anchorBox(nodes)
      if (box === null || nodes.length < 2) return "Select 2 or more points"
      const snapper = (sample: PointSample) =>
        sample.mod || !source.snapping
          ? null
          : (axis: "x" | "y", value: number) => {
            const hit = snapValue(value, axis, source, null, reach)
            return hit === null ? null : { delta: hit - value, at: hit }
          }
      return {
        ...common,
        label: intent.handle === null ? "Move points" : "Scale points",
        evaluate: (sample) => {
          if (intent.handle === null) {
            let dx = sample.x - intent.at.x
            let dy = sample.y - intent.at.y
            if (sample.shift) {
              if (Math.abs(dx) > Math.abs(dy)) dy = 0
              else dx = 0
            }
            const guides: Array<Guide> = []
            const snap = snapper(sample)
            if (snap !== null) {
              const sx = sample.shift && dx === 0 ? null : snap("x", box.x + dx) ?? snap("x", box.x + box.width + dx)
              const sy = sample.shift && dy === 0 ? null : snap("y", box.y + dy) ?? snap("y", box.y + box.height + dy)
              if (sx !== null) {
                dx += sx.delta
                guides.push({ axis: "x", at: sx.at, from: box.y + dy, to: box.y + dy + box.height })
              }
              if (sy !== null) {
                dy += sy.delta
                guides.push({ axis: "y", at: sy.at, from: box.x + dx, to: box.x + dx + box.width })
              }
            }
            const result = moveNodes(topo, nodes, dx, dy)
            return {
              result,
              reach: [],
              readout: { kind: "move", box: { ...box, x: box.x + dx, y: box.y + dy } },
              guides,
              marks: base
            }
          }
          const out = resize(box, intent.handle, intent.at, sample, snapper(sample))
          const m = out.matrix
          const ox = m.a * element.x + m.e - element.x
          const oy = m.d * element.y + m.f - element.y
          const result = transformNodes(topo, nodes, m.a, m.d, ox, oy)
          return { result, reach: [], readout: { kind: "size", box: out.box }, guides: out.guides, marks: base }
        }
      }
    }
  }
}

export const evaluated = (baseline: PointBaseline, sample: PointSample): PointEval => baseline.evaluate(sample)

export const pointBlock = (element: { readonly locked: boolean; readonly visible: boolean }): string | null =>
  element.locked ? "Unlock the path to edit points" : !element.visible ? "Show the path to edit points" : null

export type PointActionName =
  | "corner"
  | "smooth"
  | "symmetric"
  | "retract"
  | "pull-in"
  | "pull-out"
  | "add"
  | "curve"
  | "straighten"
  | "delete"
  | "delete-fit"
  | "open"
  | "join"
  | "close"
  | "continue"
  | "delete-segments"
  | "transform"
  | "independent"
  | "independent-bend"

export interface PointsInfo {
  readonly active: boolean
  readonly target: Id | null
  readonly total: number
  readonly anchors: number
  readonly segments: number
  readonly mode: "corner" | "smooth" | "symmetric" | "mixed" | null
  readonly point: Point | null
  readonly box: Rect | null
  readonly handle: (Point & { readonly side: "in" | "out" }) | null
  readonly disabled: Readonly<Record<PointActionName, string | null>>
  readonly deleteNote: string | null
  readonly fit: { readonly open: boolean; readonly fallback: boolean }
  readonly boxOn: boolean
  readonly independent: boolean
  readonly independentBend: boolean
  readonly breaks: boolean
  readonly summary: string
  readonly focus: string
}

const modeLabel = (mode: number): "corner" | "smooth" | "symmetric" =>
  mode === modeCodes.smooth ? "smooth" : mode === modeCodes.symmetric ? "symmetric" : "corner"

const idle: Readonly<Record<PointActionName, string | null>> = {
  corner: "Not editing points",
  smooth: "Not editing points",
  symmetric: "Not editing points",
  retract: "Not editing points",
  "pull-in": "Not editing points",
  "pull-out": "Not editing points",
  add: "Not editing points",
  curve: "Not editing points",
  straighten: "Not editing points",
  delete: "Not editing points",
  "delete-fit": "Not editing points",
  open: "Not editing points",
  join: "Not editing points",
  close: "Not editing points",
  continue: "Not editing points",
  "delete-segments": "Not editing points",
  transform: "Not editing points",
  independent: "Not editing points",
  "independent-bend": "Not editing points"
}

export const eligibleSegments = (topo: Topology, value: PointMarks): Array<number> => {
  const out = new Set(value.segments.filter((segment) => topo.isSegment(segment)))
  const chosen = new Set(value.anchors)
  if (chosen.size > 1) {
    for (const node of chosen) {
      const next = topo.outgoing(node)
      if (next >= 0 && topo.isSegment(next) && chosen.has(topo.to(next))) out.add(next)
    }
  }
  return Array.from(out).sort((a, b) => a - b)
}

export const activeSegment = (value: PointMarks): number | null => {
  if (value.focus !== null && value.focus.kind === "segment") return value.focus.segment
  return value.segments.length === 1 ? value.segments[0]! : null
}

export const openEnds = (topo: Topology, value: PointMarks): Array<number> => value.anchors.filter((node) => topo.isEnd(node))

const deleteNoteOf = (topo: Topology, nodes: ReadonlyArray<number>): string | null => {
  if (nodes.length === 0) return null
  const per = new Map<number, number>()
  for (const node of nodes) {
    const at = topo.contourOf[node]!
    per.set(at, (per.get(at) ?? 0) + 1)
  }
  let gone = 0
  for (const [at, count] of per) {
    const contour = topo.contours[at]!
    const total = topo.nodes(contour).length
    const left = total - count
    if (contour.close >= 0 ? left === 0 : left < 2) gone++
  }
  if (gone === 0) return null
  const spans = topo.contours.filter((contour) => contour.last > contour.start).length
  if (gone >= spans) return "Removes the path"
  return gone === 1 ? "Removes 1 contour" : `Removes ${gone} contours`
}

const focusText = (topo: Topology, value: PointMarks): string => {
  const focus = value.focus
  if (focus === null) return ""
  if (focus.kind === "segment") {
    const place = topo.allSegments().indexOf(focus.segment) + 1
    return `Segment ${place}${value.segments.includes(focus.segment) ? ", selected" : ""}`
  }
  const nodes = topo.allNodes()
  const place = nodes.indexOf(focus.node) + 1
  if (focus.kind === "handle") return `${focus.side === "in" ? "In-handle" : "Out-handle"}, point ${place}`
  const mode = modeLabel(topo.mode(focus.node))
  const name = mode[0]!.toUpperCase() + mode.slice(1)
  return `Point ${place} of ${nodes.length}, ${name}${value.anchors.includes(focus.node) ? ", selected" : ""}`
}

const breaksAt = (topo: Topology, node: number): boolean => topo.contours[topo.contourOf[node]!]!.close < 0

export const pointsInfo = (editor: PointEditor): PointsInfo => {
  const topo = editor.topo
  const element = editor.element
  if (!editor.active || topo === null || element === null) {
    return {
      active: false,
      target: null,
      total: 0,
      anchors: 0,
      segments: 0,
      mode: null,
      point: null,
      box: null,
      handle: null,
      disabled: idle,
      deleteNote: null,
      fit: { open: false, fallback: false },
      boxOn: false,
      independent: false,
      independentBend: false,
      breaks: false,
      summary: "",
      focus: ""
    }
  }
  const value = editor.marks
  const nodes = value.anchors
  let mode: PointsInfo["mode"] = null
  for (const node of nodes) {
    const next = modeLabel(topo.mode(node))
    mode = mode === null ? next : mode === next ? mode : "mixed"
    if (mode === "mixed") break
  }
  const focus = value.focus
  const focusNode = focus !== null && focus.kind !== "segment" ? focus.node : null
  const single = nodes.length === 1 ? nodes[0]! : null
  const point = single !== null ? editor.world(topo.point(single)) : null
  const box = nodes.length > 1 ? editor.anchorBox(nodes) : null
  const handleRef = focus !== null && focus.kind === "handle" ? focus : null
  const handlePos = handleRef === null ? null : handleAt(topo, handleRef)
  const handle = handlePos === null || handleRef === null ? null : { ...editor.world(handlePos), side: handleRef.side }
  const segments = eligibleSegments(topo, value)
  const active = activeSegment(value)
  const ends = openEnds(topo, value)
  const none = nodes.length === 0 ? "Select a point first" : null
  const pullNode = focusNode ?? single
  const pullReason = (side: "in" | "out") => {
    if (pullNode === null) return "Select one point first"
    const segment = side === "in" ? topo.incoming(pullNode) : topo.outgoing(pullNode)
    return segment < 0 || topo.tag(segment) === 4 ? `This point has no ${side === "in" ? "incoming" : "outgoing"} segment` : null
  }
  const lines = segments.filter((segment) => !topo.curved(segment))
  const curves = segments.filter((segment) => topo.curved(segment))
  const contourOfEnds = ends.length === 2 ? [topo.contourOf[ends[0]!], topo.contourOf[ends[1]!]] : null
  const closeTarget = (() => {
    const at = new Set(nodes.map((node) => topo.contourOf[node]!))
    if (at.size !== 1) return null
    const contour = topo.contours[Array.from(at)[0]!]!
    return contour.close < 0 && contour.last > contour.start ? contour : null
  })()
  const disabled: Record<PointActionName, string | null> = {
    corner: none,
    smooth: none,
    symmetric: none,
    retract: none,
    "pull-in": pullReason("in"),
    "pull-out": pullReason("out"),
    add: active === null ? "Select one segment first" : null,
    curve: segments.length === 0 ? "Select a segment first" : lines.length === 0 ? segments.length === 1 ? "Already a curve. Drag it to bend." : "Already curves. Drag one to bend it." : null,
    straighten: segments.length === 0 ? "Select a segment first" : curves.length === 0 ? "These segments are straight" : null,
    delete: nodes.length === 0 && value.segments.length === 0 ? "Select a point or segment first" : null,
    "delete-fit": none,
    open: single === null ? "Select one point first" : canOpen(topo, single) ? null : "This point needs a segment on each side",
    join: ends.length !== 2 || nodes.length !== 2
      ? "Select exactly two open ends"
      : contourOfEnds !== null && contourOfEnds[0] === contourOfEnds[1] && topo.contours[contourOfEnds[0]!]!.last === topo.contours[contourOfEnds[0]!]!.start
      ? "Select exactly two open ends"
      : null,
    close: closeTarget === null ? "Select points on one open contour" : null,
    continue: single === null || !topo.isEnd(single) ? "Select one open end" : null,
    "delete-segments": value.segments.length === 0 ? "Select a segment first" : null,
    transform: null,
    independent: null,
    "independent-bend": null
  }
  const count = nodes.length
  const summary = count === 0
    ? value.segments.length === 0
      ? "No points selected"
      : value.segments.length === 1
      ? "1 segment selected"
      : `${value.segments.length} segments selected`
    : `${count === 1 ? "1 point" : `${count} points`} · ${mode === "mixed" ? "Mixed" : mode === null ? "" : mode[0]!.toUpperCase() + mode.slice(1)}`
  return {
    active: true,
    target: editor.target,
    total: editor.parts().nodes.length,
    anchors: count,
    segments: value.segments.length,
    mode,
    point,
    box,
    handle,
    disabled,
    deleteNote: deleteNoteOf(topo, nodes),
    fit: { open: editor.fit !== null, fallback: editor.fit?.result.fallback ?? false },
    boxOn: editor.boxOn,
    independent: editor.independent,
    independentBend: editor.independentBend,
    breaks: single !== null && breaksAt(topo, single),
    summary: editor.fit === null ? summary : "Delete and fit preview",
    focus: focusText(topo, value)
  }
}

export const unchangedEval = (base: PointMarks): PointEval => ({ result: unchanged, reach: [], readout: null, guides: [], marks: base })

export interface PointCommandOut {
  readonly result: EditResult
  readonly label: string
  readonly marks?: PointMarks
  readonly coalesce?: string
}

export type PointEditName = Exclude<PointActionName, "transform" | "independent" | "independent-bend" | "delete-fit" | "continue">

const actionLabels: Readonly<Record<PointEditName, string>> = {
  corner: "Make corner",
  smooth: "Make smooth",
  symmetric: "Make symmetric",
  retract: "Retract handles",
  "pull-in": "Pull in-handle",
  "pull-out": "Pull out-handle",
  add: "Add point",
  curve: "Curve segment",
  straighten: "Straighten segment",
  delete: "Delete points",
  open: "Open path",
  join: "Join endpoints",
  close: "Close path",
  "delete-segments": "Delete segment"
}

const focusRef = (value: PointMarks): HandleRef | null =>
  value.focus !== null && value.focus.kind === "handle" ? { node: value.focus.node, side: value.focus.side } : null

const editOf = (editor: PointEditor, name: PointEditName): EditResult => {
  const topo = editor.topo!
  const value = editor.marks
  const nodes = value.anchors
  const reason = pointsInfo(editor).disabled[name]
  if (reason !== null && !(name === "delete" && nodes.length === 0 && value.segments.length === 0)) return rejected(reason)
  switch (name) {
    case "corner":
      return convertNodes(topo, nodes, corner, focusRef(value))
    case "smooth":
      return convertNodes(topo, nodes, smooth, focusRef(value))
    case "symmetric":
      return convertNodes(topo, nodes, symmetric, focusRef(value))
    case "retract":
      return retractHandles(topo, nodes)
    case "pull-in":
    case "pull-out": {
      const focus = value.focus
      const node = focus !== null && focus.kind !== "segment" ? focus.node : nodes[0]!
      return pullHandle(topo, node, name === "pull-in" ? "in" : "out")
    }
    case "add":
      return insertPoint(topo, activeSegment(value)!, 0.5)
    case "curve":
      return curveSegments(topo, eligibleSegments(topo, value).filter((segment) => !topo.curved(segment)))
    case "straighten":
      return straighten(topo, eligibleSegments(topo, value).filter((segment) => topo.curved(segment)))
    case "delete":
      if (nodes.length > 0) return deletePoints(topo, nodes, false)
      if (value.segments.length > 0) return deleteSegments(topo, value.segments)
      return unchanged
    case "delete-segments":
      return deleteSegments(topo, value.segments)
    case "open":
      return openAt(topo, nodes[0]!)
    case "join":
      return joinEnds(topo, nodes[0]!, nodes[1]!)
    case "close":
      return closeContour(topo, topo.contourOf[nodes[0]!]!)
  }
}

const labelFor = (editor: PointEditor, name: PointEditName, result: EditResult): string => {
  if (name === "delete" && editor.marks.anchors.length === 0) return "Delete segment"
  if (name === "delete" && editor.marks.anchors.length === 1) return "Delete point"
  if (name === "join" && result.kind === "changed" && result.nodes.length === 1) return "Merge endpoints"
  if (name === "open" && editor.topo !== null && editor.marks.anchors.length === 1 && breaksAt(editor.topo, editor.marks.anchors[0]!)) {
    return "Break path"
  }
  return actionLabels[name]
}

const keepAfterDelete = (result: Changed): PointMarks => {
  if (result.focus === null) return noMarks
  return { anchors: [], segments: [], focus: { kind: "anchor", node: result.focus } }
}

export const pointAction = (editor: PointEditor, name: PointEditName): PointCommandOut => {
  const result = editOf(editor, name)
  const label = labelFor(editor, name, result)
  if (result.kind === "changed" && (name === "delete" || name === "delete-segments")) {
    return { result, label, marks: keepAfterDelete(result) }
  }
  return { result, label }
}

export const fitCandidate = (editor: PointEditor): { readonly result: EditResult; readonly marks: PointMarks } => {
  const nodes = editor.marks.anchors
  if (nodes.length === 0) return { result: rejected("Select a point first"), marks: editor.marks }
  const result = deletePoints(editor.topo!, nodes, true)
  return { result, marks: result.kind === "changed" ? keepAfterDelete(result) : editor.marks }
}

export const nudgePoints = (editor: PointEditor, dx: number, dy: number, limits: Rect | null = null): PointCommandOut => {
  const value = editor.marks
  const inside = (attempt: (dx: number, dy: number) => EditResult): EditResult =>
    limits === null || editor.element === null ? attempt(dx, dy) : stopAtEdge(editor.element, limits, attempt, dx, dy)
  const ref = focusRef(value)
  const nodes = value.anchors
  const lineage = `${editor.target}:${editor.session}:${editor.lineage}:${editor.epoch}`
  if (ref !== null) {
    return {
      result: inside((x, y) => moveHandle(editor.topo!, ref, x, y, editor.independent)),
      label: "Nudge handle",
      marks: value,
      coalesce: `pts:${lineage}:h${ref.node}${ref.side}`
    }
  }
  if (nodes.length === 0) return { result: unchanged, label: "Nudge points" }
  return {
    result: inside((x, y) => moveNodes(editor.topo!, nodes, x, y)),
    label: nodes.length === 1 ? "Nudge point" : "Nudge points",
    coalesce: `pts:${lineage}:${nodes.join(",")}`
  }
}

export interface PointField {
  readonly kind: "point" | "handle"
  readonly x?: number
  readonly y?: number
  readonly scrub?: string
}

export const fieldEdit = (editor: PointEditor, field: PointField, limits: Rect | null = null): PointCommandOut => {
  const topo = editor.topo!
  const element = editor.element!
  const inside = (attempt: (dx: number, dy: number) => EditResult, dx: number, dy: number): EditResult =>
    limits === null ? attempt(dx, dy) : stopAtEdge(element, limits, attempt, dx, dy)
  const value = editor.marks
  const finite = (v: number | undefined) => v === undefined || Number.isFinite(v)
  if (!finite(field.x) || !finite(field.y)) return { result: rejected("Enter a number"), label: "Edit point" }
  const lineage = `${editor.target}:${editor.session}:${editor.lineage}:${editor.epoch}`
  if (field.kind === "handle") {
    const ref = focusRef(value)
    if (ref === null) return { result: rejected("Select a handle first"), label: "Edit handle" }
    const at = handleAt(topo, ref)
    if (at === null) return { result: rejected("That side has no handle"), label: "Edit handle" }
    const to = { x: field.x === undefined ? at.x : field.x - element.x, y: field.y === undefined ? at.y : field.y - element.y }
    return {
      result: inside((x, y) => setHandle(topo, ref, { x: at.x + x, y: at.y + y }, editor.independent), to.x - at.x, to.y - at.y),
      label: "Edit handle",
      ...(field.scrub === undefined ? {} : { coalesce: `ptf:${lineage}:h${ref.node}${ref.side}:${field.scrub}` })
    }
  }
  const nodes = value.anchors
  if (nodes.length === 0) return { result: rejected("Select a point first"), label: "Move points" }
  const origin = nodes.length === 1 ? editor.world(topo.point(nodes[0]!)) : editor.anchorBox(nodes)!
  const dx = field.x === undefined ? 0 : field.x - origin.x
  const dy = field.y === undefined ? 0 : field.y - origin.y
  return {
    result: inside((x, y) => moveNodes(topo, nodes, x, y), dx, dy),
    label: nodes.length === 1 ? "Move point" : "Move points",
    ...(field.scrub === undefined ? {} : { coalesce: `ptf:${lineage}:${nodes.join(",")}:${field.scrub}` })
  }
}
