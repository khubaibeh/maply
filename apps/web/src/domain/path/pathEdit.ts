import {
  allowance,
  type Cubic,
  cubicAt,
  elevate,
  quadAt,
  type Vec
} from "./bezier.ts"
import {
  aliasBit,
  endSlot,
  isSpan,
  modeBits,
  modeCodes,
  normalizePath,
  patchPath,
  PathData,
  type PathRecords,
  type RecordEdit
} from "./path.ts"

export const corner = modeCodes.corner
export const smooth = modeCodes.smooth
export const symmetric = modeCodes.symmetric

export const bendGainLimit = 8

export interface Contour {
  readonly start: number
  readonly last: number
  readonly close: number
  readonly alias: boolean
}

export type Remap = (key: number) => number | null

export const sameKeys: Remap = (key) => key

export interface Changed {
  readonly kind: "changed"
  readonly path: PathData
  readonly remap: Remap
  readonly nodes: ReadonlyArray<number>
  readonly segments: ReadonlyArray<number>
  readonly focus: number | null
  readonly fallback: boolean
}

export type EditProblem =
  | "point-gone"
  | "no-handle"
  | "no-segment"
  | "no-direction"
  | "segment-gone"
  | "near-end"
  | "outside-segment"
  | "needs-two-sides"
  | "two-ends"
  | "contour-closed"
  | "contour-empty"
  | "point-no-segment"
  | "not-editing"
  | "select-two-points"
  | "locked"
  | "hidden"
  | "select-point"
  | "select-one-point"
  | "select-one-segment"
  | "select-segment"
  | "already-curve"
  | "already-curves"
  | "already-straight"
  | "select-point-or-segment"
  | "one-open-contour"
  | "one-open-end"
  | "not-a-number"
  | "select-handle"
  | "no-incoming"
  | "no-outgoing"
  | "not-path"

export type EditResult =
  | { readonly kind: "unchanged" }
  | { readonly kind: "rejected"; readonly problem: EditProblem }
  | Changed

export const unchanged: EditResult = { kind: "unchanged" }

export const rejected = (problem: EditProblem): EditResult => ({ kind: "rejected", problem })

export const contourEnd = (contour: Contour): number => contour.close >= 0 ? contour.close + 1 : contour.last + 1

export const editablePath = (path: PathData, closed: boolean): PathData => normalizePath(path, closed)

export class View {
  readonly tags: Uint8Array
  readonly coords: Float64Array
  readonly meta: Uint8Array
  readonly contours: ReadonlyArray<Contour>
  readonly contourOf: Int32Array

  constructor(records: PathRecords, contours: ReadonlyArray<Contour>, contourOf: Int32Array) {
    this.tags = records.tags
    this.coords = records.coords
    this.meta = records.meta
    this.contours = contours
    this.contourOf = contourOf
  }

  get count(): number {
    return this.tags.length
  }

  tag(index: number): number {
    return this.tags[index]!
  }

  mode(node: number): number {
    return this.meta[node]! & modeBits
  }

  contour(key: number): Contour | null {
    const at = this.contourOf[key]
    return at === undefined || at < 0 ? null : this.contours[at]!
  }

  point(key: number): Vec {
    const at = key * 6 + endSlot(this.tags[key]!) * 2
    return { x: this.coords[at]!, y: this.coords[at + 1]! }
  }

  control(index: number, slot: number): Vec {
    return { x: this.coords[index * 6 + slot * 2]!, y: this.coords[index * 6 + slot * 2 + 1]! }
  }

  isNode(key: number): boolean {
    const contour = this.contour(key)
    if (contour === null) return false
    const tag = this.tags[key]!
    if (tag === 0) return key === contour.start
    return isSpan(tag) && !(contour.alias && key === contour.last)
  }

  isSegment(key: number): boolean {
    const contour = this.contour(key)
    if (contour === null || contour.last === contour.start) return false
    const tag = this.tags[key]!
    return isSpan(tag) || (tag === 4 && !contour.alias)
  }

  nodes(contour: Contour): Array<number> {
    const out = [contour.start]
    const end = contour.alias ? contour.last - 1 : contour.last
    for (let key = contour.start + 1; key <= end; key++) out.push(key)
    return out
  }

  segments(contour: Contour): Array<number> {
    const out: Array<number> = []
    for (let key = contour.start + 1; key <= contour.last; key++) out.push(key)
    if (contour.close >= 0 && !contour.alias && contour.last > contour.start) out.push(contour.close)
    return out
  }

  allNodes(): Array<number> {
    const out: Array<number> = []
    for (const contour of this.contours) for (const node of this.nodes(contour)) out.push(node)
    return out
  }

  allSegments(): Array<number> {
    const out: Array<number> = []
    for (const contour of this.contours) for (const segment of this.segments(contour)) out.push(segment)
    return out
  }

  from(segment: number): number {
    const contour = this.contour(segment)!
    return this.tags[segment] === 4 ? contour.last : segment - 1
  }

  to(segment: number): number {
    const contour = this.contour(segment)!
    if (this.tags[segment] === 4) return contour.start
    return contour.alias && segment === contour.last ? contour.start : segment
  }

  incoming(node: number): number {
    const contour = this.contour(node)!
    if (node !== contour.start) return node
    if (contour.close < 0 || contour.last === contour.start) return -1
    return contour.alias ? contour.last : contour.close
  }

  outgoing(node: number): number {
    const contour = this.contour(node)!
    if (node === contour.start) return contour.last > contour.start ? contour.start + 1 : -1
    if (node < contour.last) return node + 1
    return contour.close >= 0 && !contour.alias ? contour.close : -1
  }

  isEnd(node: number): boolean {
    const contour = this.contour(node)
    if (contour === null || contour.close >= 0 || contour.last === contour.start) return false
    return node === contour.start || node === contour.last
  }

  curved(segment: number): boolean {
    const tag = this.tags[segment]!
    return tag === 2 || tag === 3
  }

  handle(segment: number, side: 0 | 1): Vec | null {
    const tag = this.tags[segment]!
    if (tag === 2) return this.control(segment, side)
    if (tag !== 3) return null
    const q = this.control(segment, 0)
    const end = this.point(side === 0 ? this.from(segment) : this.to(segment))
    return { x: end.x + (q.x - end.x) * 2 / 3, y: end.y + (q.y - end.y) * 2 / 3 }
  }

  inHandle(node: number): Vec | null {
    const segment = this.incoming(node)
    return segment < 0 ? null : this.handle(segment, 1)
  }

  outHandle(node: number): Vec | null {
    const segment = this.outgoing(node)
    return segment < 0 ? null : this.handle(segment, 0)
  }

  cubic(segment: number): Cubic {
    const a = this.point(this.from(segment))
    const b = this.point(this.to(segment))
    const tag = this.tags[segment]!
    if (tag === 2) {
      const c1 = this.control(segment, 0)
      const c2 = this.control(segment, 1)
      return [a.x, a.y, c1.x, c1.y, c2.x, c2.y, b.x, b.y]
    }
    if (tag === 3) {
      const q = this.control(segment, 0)
      return elevate([a.x, a.y, q.x, q.y, b.x, b.y])
    }
    return [a.x, a.y, a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3, a.x + (b.x - a.x) * 2 / 3, a.y + (b.y - a.y) * 2 / 3, b.x, b.y]
  }

  evaluate(segment: number, t: number): Vec {
    const tag = this.tags[segment]!
    if (tag === 3) {
      const a = this.point(this.from(segment))
      const b = this.point(this.to(segment))
      const q = this.control(segment, 0)
      return quadAt([a.x, a.y, q.x, q.y, b.x, b.y], t)
    }
    return cubicAt(this.cubic(segment), t)
  }

  fittedMode(node: number): number {
    const mode = this.mode(node)
    if (mode !== smooth && mode !== symmetric) return mode
    const a = this.inHandle(node)
    const b = this.outHandle(node)
    if (a === null || b === null) return mode
    return modeFor(mode, this.point(node), a, b)
  }
}

export const modeFor = (mode: number, p: Vec, a: Vec, b: Vec): number => {
  if (mode !== smooth && mode !== symmetric) return mode
  const ax = a.x - p.x
  const ay = a.y - p.y
  const bx = b.x - p.x
  const by = b.y - p.y
  const tol = allowance(p.x, p.y, a.x, a.y, b.x, b.y)
  const la = Math.hypot(ax, ay)
  const lb = Math.hypot(bx, by)
  const opposite = la <= tol || lb <= tol || (Math.abs(ax * by - ay * bx) <= tol * (la + lb) && ax * bx + ay * by < 0)
  if (!opposite) return corner
  if (mode === symmetric && Math.abs(la - lb) > tol) return smooth
  return mode
}

export class Topology extends View {
  readonly path: PathData

  constructor(path: PathData) {
    const records = path.records()
    const contours: Array<Contour> = []
    const contourOf = new Int32Array(records.tags.length).fill(-1)
    const n = records.tags.length
    let i = 0
    while (i < n) {
      if (records.tags[i] !== 0) {
        i++
        continue
      }
      const start = i
      let j = i + 1
      while (j < n && isSpan(records.tags[j]!)) j++
      const last = j - 1
      let close = -1
      if (j < n && records.tags[j] === 4) {
        close = j
        j++
      }
      const alias = close >= 0 && last > start && (records.meta[last]! & aliasBit) !== 0
      const index = contours.length
      contours.push({ start, last, close, alias })
      for (let k = start; k < j; k++) contourOf[k] = index
      i = j
    }
    super(records, contours, contourOf)
    this.path = path
  }
}

export class Patch extends View {
  readonly base: Topology
  readonly touched = new Set<number>()

  constructor(base: Topology) {
    super(
      { tags: base.tags.slice(), coords: base.coords.slice(), meta: base.meta.slice() },
      base.contours,
      base.contourOf
    )
    this.base = base
  }

  setControl(index: number, slot: number, v: Vec): void {
    this.coords[index * 6 + slot * 2] = v.x
    this.coords[index * 6 + slot * 2 + 1] = v.y
    this.touched.add(index)
  }

  setMode(node: number, mode: number): void {
    const next = (this.meta[node]! & ~modeBits) | mode
    if (next === this.meta[node]) return
    this.meta[node] = next
    this.touched.add(node)
  }

  movePoint(node: number, dx: number, dy: number): void {
    const p = this.point(node)
    this.setControl(node, endSlot(this.tags[node]!), { x: p.x + dx, y: p.y + dy })
    const contour = this.contour(node)!
    if (node === contour.start && contour.alias) {
      const q = this.point(contour.last)
      this.setControl(contour.last, endSlot(this.tags[contour.last]!), { x: q.x + dx, y: q.y + dy })
    }
  }

  elevateQuad(segment: number): void {
    if (this.tags[segment] !== 3) return
    const c = this.cubic(segment)
    this.tags[segment] = 2
    this.setControl(segment, 0, { x: c[2], y: c[3] })
    this.setControl(segment, 1, { x: c[4], y: c[5] })
    this.setControl(segment, 2, { x: c[6], y: c[7] })
  }

  lineToCurve(segment: number): void {
    if (this.tags[segment] !== 1) return
    const c = this.cubic(segment)
    this.tags[segment] = 2
    this.setControl(segment, 0, { x: c[2], y: c[3] })
    this.setControl(segment, 1, { x: c[4], y: c[5] })
    this.setControl(segment, 2, { x: c[6], y: c[7] })
  }

  setHandle(segment: number, side: 0 | 1, v: Vec): void {
    this.elevateQuad(segment)
    if (this.tags[segment] !== 2) return
    this.setControl(segment, side, v)
  }

  reconcile(nodes: Iterable<number>): void {
    for (const node of nodes) {
      if (!this.isNode(node)) continue
      const mode = this.fittedMode(node)
      if (mode !== this.mode(node)) this.setMode(node, mode)
    }
  }

  build(): PathData {
    const edits: Array<RecordEdit> = []
    for (const index of this.touched) {
      edits.push({
        index,
        tag: this.tags[index]!,
        coords: this.coords.subarray(index * 6, index * 6 + 6),
        meta: this.meta[index]!
      })
    }
    return patchPath(this.base.path, edits)
  }
}

export const sameChunks = (a: PathData, b: PathData): boolean =>
  a.chunks.length === b.chunks.length && a.chunks.every((chunk, i) => chunk === b.chunks[i])

export const patched = (
  patch: Patch,
  nodes: ReadonlyArray<number>,
  segments: ReadonlyArray<number>,
  focus: number | null = null
): EditResult => {
  const path = patch.build()
  if (sameChunks(path, patch.base.path)) return unchanged
  return { kind: "changed", path, remap: sameKeys, nodes, segments, focus, fallback: false }
}

export const neighbours = (view: View, nodes: Iterable<number>): Set<number> => {
  const out = new Set<number>()
  for (const node of nodes) {
    out.add(node)
    const a = view.incoming(node)
    const b = view.outgoing(node)
    if (a >= 0) out.add(view.from(a))
    if (b >= 0) out.add(view.to(b))
  }
  return out
}

export const changed = (result: EditResult): Changed => {
  if (result.kind !== "changed") throw new Error("expected a change")
  return result
}
export const closedOf = (path: PathData): boolean => path.count > 0 && path.tagAt(path.count - 1) === 4

export const chain = (first: Changed, next: EditResult): EditResult => {
  if (next.kind === "rejected") return next
  if (next.kind === "unchanged") return first
  return {
    ...next,
    remap: (key) => {
      const at = first.remap(key)
      return at === null ? null : next.remap(at)
    }
  }
}

export const unit = (x: number, y: number): Vec | null => {
  const length = Math.hypot(x, y)
  return length > 0 && Number.isFinite(length) ? { x: x / length, y: y / length } : null
}

export type Row = readonly [number, ReadonlyArray<number>, number]

export const records = (rows: ReadonlyArray<Row>): PathRecords => {
  const tags = new Uint8Array(rows.length)
  const coords = new Float64Array(rows.length * 6)
  const meta = new Uint8Array(rows.length)
  rows.forEach(([tag, values, value], i) => {
    tags[i] = tag
    meta[i] = value
    for (let k = 0; k < values.length; k++) coords[i * 6 + k] = values[k]!
  })
  return { tags, coords, meta }
}
