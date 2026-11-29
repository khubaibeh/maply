import {
  allowance,
  autoTangent,
  bendCubic,
  bendQuad,
  type Cubic,
  cubicAt,
  elevate,
  fitFixedTangents,
  inverseCubic,
  inverseQuad,
  type Quad,
  quadAt,
  splitCubic,
  splitQuad,
  type Vec
} from "./bezier.ts"
import {
  aliasBit,
  endSlot,
  isSpan,
  modeBits,
  modeCodes,
  normalizePath,
  PathData,
  patchPath,
  type PathRecords,
  type RecordEdit,
  splicePath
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

export type EditResult =
  | { readonly kind: "unchanged" }
  | { readonly kind: "rejected"; readonly reason: string }
  | Changed

export const unchanged: EditResult = { kind: "unchanged" }

export const rejected = (reason: string): EditResult => ({ kind: "rejected", reason })

const contourEnd = (contour: Contour): number => contour.close >= 0 ? contour.close + 1 : contour.last + 1

export const editablePath = (path: PathData, closed: boolean): PathData => normalizePath(path, closed)

class View {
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

class Patch extends View {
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

const sameChunks = (a: PathData, b: PathData): boolean =>
  a.chunks.length === b.chunks.length && a.chunks.every((chunk, i) => chunk === b.chunks[i])

const patched = (
  patch: Patch,
  nodes: ReadonlyArray<number>,
  segments: ReadonlyArray<number>,
  focus: number | null = null
): EditResult => {
  const path = patch.build()
  if (sameChunks(path, patch.base.path)) return unchanged
  return { kind: "changed", path, remap: sameKeys, nodes, segments, focus, fallback: false }
}

const neighbours = (view: View, nodes: Iterable<number>): Set<number> => {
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

export const moveNodes = (topo: Topology, nodes: ReadonlyArray<number>, dx: number, dy: number): EditResult => {
  const set = new Set(nodes.filter((node) => topo.isNode(node)))
  if (set.size === 0 || (dx === 0 && dy === 0)) return unchanged
  const patch = new Patch(topo)
  const shared = new Set<number>()
  for (const node of set) {
    for (const segment of [topo.incoming(node), topo.outgoing(node)]) {
      if (segment < 0 || topo.tag(segment) !== 3) continue
      if (set.has(topo.from(segment)) && set.has(topo.to(segment))) shared.add(segment)
      else patch.elevateQuad(segment)
    }
  }
  for (const node of set) {
    const a = patch.incoming(node)
    const b = patch.outgoing(node)
    if (a >= 0 && patch.tag(a) === 2) {
      const h = patch.control(a, 1)
      patch.setControl(a, 1, { x: h.x + dx, y: h.y + dy })
    }
    if (b >= 0 && patch.tag(b) === 2) {
      const h = patch.control(b, 0)
      patch.setControl(b, 0, { x: h.x + dx, y: h.y + dy })
    }
  }
  for (const segment of shared) {
    const q = patch.control(segment, 0)
    patch.setControl(segment, 0, { x: q.x + dx, y: q.y + dy })
  }
  for (const node of set) patch.movePoint(node, dx, dy)
  patch.reconcile(neighbours(patch, set))
  return patched(patch, Array.from(set), [])
}

export interface HandleRef {
  readonly node: number
  readonly side: "in" | "out"
}

export const handleSegment = (view: View, ref: HandleRef): number =>
  ref.side === "in" ? view.incoming(ref.node) : view.outgoing(ref.node)

export const handleAt = (view: View, ref: HandleRef): Vec | null => {
  const segment = handleSegment(view, ref)
  return segment < 0 ? null : view.handle(segment, ref.side === "in" ? 1 : 0)
}

const unit = (x: number, y: number): Vec | null => {
  const length = Math.hypot(x, y)
  return length > 0 && Number.isFinite(length) ? { x: x / length, y: y / length } : null
}

export const setHandle = (
  topo: Topology,
  ref: HandleRef,
  target: Vec,
  independent: boolean
): EditResult => {
  if (!topo.isNode(ref.node)) return rejected("That point is gone")
  const segment = handleSegment(topo, ref)
  if (segment < 0 || !topo.curved(segment)) return rejected("That side has no handle")
  const current = topo.handle(segment, ref.side === "in" ? 1 : 0)!
  if (current.x === target.x && current.y === target.y) return unchanged
  const patch = new Patch(topo)
  const p = patch.point(ref.node)
  const otherRef: HandleRef = { node: ref.node, side: ref.side === "in" ? "out" : "in" }
  const otherSegment = handleSegment(patch, otherRef)
  const mode = patch.mode(ref.node)
  const sideOf = (r: HandleRef): 0 | 1 => r.side === "in" ? 1 : 0
  patch.setHandle(segment, sideOf(ref), target)
  if (independent) patch.setMode(ref.node, corner)
  else if ((mode === smooth || mode === symmetric) && otherSegment >= 0 && patch.curved(otherSegment)) {
    const other = patch.handle(otherSegment, sideOf(otherRef))!
    const dir = unit(target.x - p.x, target.y - p.y)
    if (dir !== null) {
      const length = mode === symmetric
        ? Math.hypot(target.x - p.x, target.y - p.y)
        : Math.hypot(other.x - p.x, other.y - p.y)
      patch.setHandle(otherSegment, sideOf(otherRef), { x: p.x - dir.x * length, y: p.y - dir.y * length })
    }
  }
  patch.reconcile([ref.node])
  return patched(patch, [ref.node], [], ref.node)
}

export const moveHandle = (topo: Topology, ref: HandleRef, dx: number, dy: number, independent: boolean): EditResult => {
  const at = handleAt(topo, ref)
  if (at === null) return rejected("That side has no handle")
  return setHandle(topo, ref, { x: at.x + dx, y: at.y + dy }, independent)
}

const neighbourPoint = (view: View, node: number, side: "in" | "out"): Vec | null => {
  const segment = side === "in" ? view.incoming(node) : view.outgoing(node)
  if (segment < 0) return null
  return view.point(side === "in" ? view.from(segment) : view.to(segment))
}

const chordTo = (view: View, node: number, side: "in" | "out"): number => {
  const p = view.point(node)
  const q = neighbourPoint(view, node, side)
  return q === null ? 0 : Math.hypot(q.x - p.x, q.y - p.y)
}

const ensureCurve = (patch: Patch, segment: number): boolean => {
  if (segment < 0) return false
  if (patch.tag(segment) === 1) patch.lineToCurve(segment)
  if (patch.tag(segment) === 3) patch.elevateQuad(segment)
  return patch.tag(segment) === 2
}

const placeHandle = (patch: Patch, node: number, side: "in" | "out", dir: Vec, length: number): void => {
  const segment = side === "in" ? patch.incoming(node) : patch.outgoing(node)
  if (!ensureCurve(patch, segment)) return
  const p = patch.point(node)
  const sign = side === "in" ? -1 : 1
  patch.setControl(segment, side === "in" ? 1 : 0, { x: p.x + dir.x * length * sign, y: p.y + dir.y * length * sign })
}

const autoDirection = (view: View, node: number): Vec | null => {
  const t = autoTangent(neighbourPoint(view, node, "in"), view.point(node), neighbourPoint(view, node, "out"))
  return t === null ? null : unit(t.x, t.y)
}

export const pullHandle = (topo: Topology, node: number, side: "in" | "out"): EditResult => {
  if (!topo.isNode(node)) return rejected("That point is gone")
  const segment = side === "in" ? topo.incoming(node) : topo.outgoing(node)
  if (segment < 0 || topo.tag(segment) === 4) return rejected("That side has no segment")
  const dir = autoDirection(topo, node)
  if (dir === null) return rejected("No usable direction here")
  const patch = new Patch(topo)
  placeHandle(patch, node, side, dir, chordTo(patch, node, side) / 3)
  patch.reconcile([node])
  return patched(patch, [node], [], node)
}

export const retractHandles = (topo: Topology, nodes: ReadonlyArray<number>): EditResult => {
  const patch = new Patch(topo)
  for (const node of nodes) {
    if (!topo.isNode(node)) continue
    const p = topo.point(node)
    const a = patch.incoming(node)
    const b = patch.outgoing(node)
    if (a >= 0 && patch.curved(a)) patch.setHandle(a, 1, p)
    if (b >= 0 && patch.curved(b)) patch.setHandle(b, 0, p)
  }
  return patched(patch, nodes, [])
}

const bare = (view: View, node: number): boolean => {
  const p = view.point(node)
  const a = view.inHandle(node)
  const b = view.outHandle(node)
  return (a === null || (a.x === p.x && a.y === p.y)) && (b === null || (b.x === p.x && b.y === p.y))
}

export const convertNodes = (
  topo: Topology,
  nodes: ReadonlyArray<number>,
  mode: number,
  focus: HandleRef | null = null
): EditResult => convertWith(topo, nodes, mode, focus, new Set(nodes.filter((node) => topo.isNode(node) && bare(topo, node))))

const convertWith = (
  topo: Topology,
  nodes: ReadonlyArray<number>,
  mode: number,
  focus: HandleRef | null,
  auto: ReadonlySet<number>
): EditResult => {
  if (mode !== corner) {
    const edges = new Set<number>()
    for (const node of nodes) {
      if (!topo.isNode(node) || topo.mode(node) === mode || !bare(topo, node)) continue
      for (const segment of [topo.incoming(node), topo.outgoing(node)]) if (segment >= 0 && topo.tag(segment) === 4) edges.add(segment)
    }
    if (edges.size > 0) {
      const curved = changed(curveSegments(topo, Array.from(edges)))
      const moved = new Set(Array.from(auto, (node) => curved.remap(node)!))
      const nextFocus = focus === null ? null : { ...focus, node: curved.remap(focus.node)! }
      const next = convertWith(new Topology(curved.path), nodes.map((node) => curved.remap(node)!), mode, nextFocus, moved)
      if (next.kind !== "changed") return { ...curved, nodes }
      return { ...next, remap: (key) => {
        const at = curved.remap(key)
        return at === null ? null : next.remap(at)
      } }
    }
  }
  const patch = new Patch(topo)
  for (const node of nodes) {
    if (!topo.isNode(node)) continue
    if (mode === corner) {
      patch.setMode(node, corner)
      continue
    }
    if (mode === smooth && topo.mode(node) === smooth) continue
    if (mode === symmetric && topo.mode(node) === symmetric) continue
    alignNode(patch, node, mode, focus !== null && focus.node === node ? focus.side : null, auto.has(node))
    patch.setMode(node, mode)
  }
  patch.reconcile(nodes)
  return patched(patch, nodes, [])
}

const alignNode = (patch: Patch, node: number, mode: number, focusSide: "in" | "out" | null, auto: boolean): void => {
  const p = patch.point(node)
  const inSegment = patch.incoming(node)
  const outSegment = patch.outgoing(node)
  const a = patch.inHandle(node)
  const b = patch.outHandle(node)
  const la = a === null ? 0 : Math.hypot(a.x - p.x, a.y - p.y)
  const lb = b === null ? 0 : Math.hypot(b.x - p.x, b.y - p.y)
  if (inSegment < 0 || outSegment < 0) {
    const side = inSegment < 0 ? "out" : "in"
    const segment = inSegment < 0 ? outSegment : inSegment
    const length = side === "in" ? la : lb
    if (segment < 0 || length > 0 || patch.tag(segment) === 4) return
    const dir = autoDirection(patch, node)
    if (dir !== null) placeHandle(patch, node, side, dir, chordTo(patch, node, side) / 3)
    return
  }
  if (auto || (la === 0 && lb === 0)) {
    const dir = autoDirection(patch, node)
    if (dir === null) return
    if (patch.tag(inSegment) !== 4) placeHandle(patch, node, "in", dir, chordTo(patch, node, "in") / 3)
    if (patch.tag(outSegment) !== 4) placeHandle(patch, node, "out", dir, chordTo(patch, node, "out") / 3)
    if (mode === symmetric) equalize(patch, node)
    return
  }
  const ua = a === null || la === 0 ? null : { x: (p.x - a.x) / la, y: (p.y - a.y) / la }
  const ub = b === null || lb === 0 ? null : { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb }
  let dir: Vec | null = null
  if (ua !== null && ub !== null) dir = unit(ua.x + ub.x, ua.y + ub.y)
  else dir = ua ?? ub
  if (dir === null) {
    const focused = focusSide === "in" ? ua : focusSide === "out" ? ub : null
    const prev = neighbourPoint(patch, node, "in")
    const next = neighbourPoint(patch, node, "out")
    dir = focused ?? ub ?? (prev !== null && next !== null ? unit(next.x - prev.x, next.y - prev.y) : null)
  }
  if (dir === null) return
  if (a !== null && la > 0) patch.setHandle(inSegment, 1, { x: p.x - dir.x * la, y: p.y - dir.y * la })
  if (b !== null && lb > 0) patch.setHandle(outSegment, 0, { x: p.x + dir.x * lb, y: p.y + dir.y * lb })
  if (mode === symmetric) equalize(patch, node)
}

const equalize = (patch: Patch, node: number): void => {
  const p = patch.point(node)
  const inSegment = patch.incoming(node)
  const outSegment = patch.outgoing(node)
  const a = patch.inHandle(node)
  const b = patch.outHandle(node)
  if (a === null || b === null) return
  const la = Math.hypot(a.x - p.x, a.y - p.y)
  const lb = Math.hypot(b.x - p.x, b.y - p.y)
  const length = (la + lb) / 2
  if (length === 0) return
  const dir = la > 0 ? { x: (p.x - a.x) / la, y: (p.y - a.y) / la } : { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb }
  patch.setHandle(inSegment, 1, { x: p.x - dir.x * length, y: p.y - dir.y * length })
  patch.setHandle(outSegment, 0, { x: p.x + dir.x * length, y: p.y + dir.y * length })
}

export const straighten = (topo: Topology, segments: ReadonlyArray<number>): EditResult => {
  const patch = new Patch(topo)
  const ends: Array<number> = []
  for (const segment of segments) {
    if (!topo.isSegment(segment) || !topo.curved(segment)) continue
    const end = topo.point(segment)
    patch.tags[segment] = 1
    patch.setControl(segment, 0, end)
    patch.setControl(segment, 1, { x: 0, y: 0 })
    patch.setControl(segment, 2, { x: 0, y: 0 })
    ends.push(topo.from(segment), topo.to(segment))
  }
  patch.reconcile(ends)
  return patched(patch, [], segments)
}

const changed = (result: EditResult): Changed => {
  if (result.kind !== "changed") throw new Error("expected a change")
  return result
}

export const curveSegments = (topo: Topology, segments: ReadonlyArray<number>): EditResult => {
  const closing = segments.filter((segment) => topo.isSegment(segment) && topo.tag(segment) === 4)
  const lines = segments.filter((segment) => topo.isSegment(segment) && topo.tag(segment) === 1)
  if (closing.length === 0 && lines.length === 0) return unchanged
  const patch = new Patch(topo)
  for (const segment of lines) patch.lineToCurve(segment)
  let path = patch.build()
  if (closing.length === 0) return { kind: "changed", path, remap: sameKeys, nodes: [], segments, focus: null, fallback: false }
  const order = closing.slice().sort((a, b) => b - a)
  for (const z of order) {
    const contour = topo.contour(z)!
    const a = topo.point(contour.last)
    const b = topo.point(contour.start)
    path = splicePath(path, z, z + 1, records([
      [2, [a.x + (b.x - a.x) / 3, a.y + (b.y - a.y) / 3, a.x + (b.x - a.x) * 2 / 3, a.y + (b.y - a.y) * 2 / 3, b.x, b.y], aliasBit],
      [4, [], 0]
    ]))
  }
  const sorted = closing.slice().sort((a, b) => a - b)
  const remap: Remap = (key) => {
    let shift = 0
    for (const z of sorted) if (key > z) shift++
    return key + shift
  }
  return {
    kind: "changed",
    path,
    remap,
    nodes: [],
    segments: segments.map((segment) => remap(segment)!),
    focus: null,
    fallback: false
  }
}

type Row = readonly [number, ReadonlyArray<number>, number]

const records = (rows: ReadonlyArray<Row>): PathRecords => {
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

export const bendSegment = (
  topo: Topology,
  segment: number,
  t: number,
  dx: number,
  dy: number,
  independent: boolean
): EditResult => {
  if (!topo.isSegment(segment)) return rejected("That segment is gone")
  if (topo.tag(segment) === 4) {
    const curved = curveSegments(topo, [segment])
    if (curved.kind !== "changed") return curved
    const next = bendSegment(new Topology(curved.path), segment, t, dx, dy, independent)
    if (next.kind !== "changed") return next
    return { ...next, path: next.path, remap: curved.remap }
  }
  const tag = topo.tag(segment)
  const gain = tag === 3 ? bendQuad(t, dx, dy).gain : bendCubic(t, dx, dy).gain
  if (!(gain <= bendGainLimit)) return rejected("Too close to an end to bend")
  if (dx === 0 && dy === 0) return unchanged
  const patch = new Patch(topo)
  const from = topo.from(segment)
  const to = topo.to(segment)
  if (tag === 3) {
    const solve = bendQuad(t, dx, dy)
    const q = patch.control(segment, 0)
    patch.setControl(segment, 0, { x: q.x + solve.dx, y: q.y + solve.dy })
  } else {
    if (tag === 1) patch.lineToCurve(segment)
    const solve = bendCubic(t, dx, dy)
    const c1 = patch.control(segment, 0)
    const c2 = patch.control(segment, 1)
    patch.setControl(segment, 0, { x: c1.x + solve.dx1, y: c1.y + solve.dy1 })
    patch.setControl(segment, 1, { x: c2.x + solve.dx2, y: c2.y + solve.dy2 })
  }
  if (!independent) {
    couple(patch, from, "out")
    couple(patch, to, "in")
  }
  patch.reconcile([from, to])
  return patched(patch, [], [segment])
}

const couple = (patch: Patch, node: number, moved: "in" | "out"): void => {
  const mode = patch.mode(node)
  if (mode !== smooth && mode !== symmetric) return
  const p = patch.point(node)
  const grabbed = moved === "in" ? patch.inHandle(node) : patch.outHandle(node)
  const otherSegment = moved === "in" ? patch.outgoing(node) : patch.incoming(node)
  if (grabbed === null || otherSegment < 0 || !patch.curved(otherSegment)) return
  const other = patch.handle(otherSegment, moved === "in" ? 0 : 1)!
  const dir = unit(grabbed.x - p.x, grabbed.y - p.y)
  if (dir === null) return
  const length = mode === symmetric ? Math.hypot(grabbed.x - p.x, grabbed.y - p.y) : Math.hypot(other.x - p.x, other.y - p.y)
  patch.setHandle(otherSegment, moved === "in" ? 0 : 1, { x: p.x - dir.x * length, y: p.y - dir.y * length })
}

export const bendReach = (topo: Topology, segment: number, independent: boolean): ReadonlyArray<number> => {
  const out = new Set<number>([segment])
  if (independent || !topo.isSegment(segment)) return Array.from(out)
  const from = topo.from(segment)
  const to = topo.to(segment)
  const fromMode = topo.mode(from)
  const toMode = topo.mode(to)
  if (fromMode === smooth || fromMode === symmetric) {
    const s = topo.incoming(from)
    if (s >= 0 && topo.curved(s)) out.add(s)
  }
  if (toMode === smooth || toMode === symmetric) {
    const s = topo.outgoing(to)
    if (s >= 0 && topo.curved(s)) out.add(s)
  }
  return Array.from(out)
}

export const transformNodes = (
  topo: Topology,
  nodes: ReadonlyArray<number>,
  sx: number,
  sy: number,
  ox: number,
  oy: number
): EditResult => {
  const set = new Set(nodes.filter((node) => topo.isNode(node)))
  if (set.size === 0) return unchanged
  const map = (v: Vec): Vec => ({ x: ox + v.x * sx, y: oy + v.y * sy })
  const patch = new Patch(topo)
  const shared = new Set<number>()
  for (const node of set) {
    for (const segment of [topo.incoming(node), topo.outgoing(node)]) {
      if (segment < 0 || topo.tag(segment) !== 3) continue
      if (set.has(topo.from(segment)) && set.has(topo.to(segment))) shared.add(segment)
      else patch.elevateQuad(segment)
    }
  }
  for (const node of set) {
    const a = patch.incoming(node)
    const b = patch.outgoing(node)
    if (a >= 0 && patch.tag(a) === 2) patch.setControl(a, 1, map(patch.control(a, 1)))
    if (b >= 0 && patch.tag(b) === 2) patch.setControl(b, 0, map(patch.control(b, 0)))
  }
  for (const segment of shared) patch.setControl(segment, 0, map(patch.control(segment, 0)))
  for (const node of set) {
    const p = patch.point(node)
    const q = map(p)
    patch.movePoint(node, q.x - p.x, q.y - p.y)
  }
  patch.reconcile(neighbours(patch, set))
  return patched(patch, Array.from(set), [])
}

export const insertPoint = (topo: Topology, segment: number, t: number): EditResult => {
  if (!topo.isSegment(segment)) return rejected("That segment is gone")
  if (!(t > 0 && t < 1)) return rejected("Pick a spot inside the segment")
  const tag = topo.tag(segment)
  const from = topo.from(segment)
  const to = topo.to(segment)
  const a = topo.point(from)
  const b = topo.point(to)
  const tail = topo.meta[segment]!
  let rows: Array<Row>
  let mode = corner
  if (tag === 2) {
    const [l, r] = splitCubic(topo.cubic(segment), t)
    const tol = allowance(...l, ...r)
    const supported = Math.hypot(l[6] - l[4], l[7] - l[5]) > tol && Math.hypot(r[2] - r[0], r[3] - r[1]) > tol
    mode = supported ? smooth : corner
    rows = [[2, [l[2], l[3], l[4], l[5], l[6], l[7]], mode], [2, [r[2], r[3], r[4], r[5], r[6], r[7]], tail]]
  } else if (tag === 3) {
    const q = topo.control(segment, 0)
    const [l, r] = splitQuad([a.x, a.y, q.x, q.y, b.x, b.y], t)
    const tol = allowance(...l, ...r)
    const supported = Math.hypot(l[4] - l[2], l[5] - l[3]) > tol && Math.hypot(r[2] - r[0], r[3] - r[1]) > tol
    mode = supported ? smooth : corner
    rows = [[3, [l[2], l[3], l[4], l[5]], mode], [3, [r[2], r[3], r[4], r[5]], tail]]
  } else {
    const x = a.x + (b.x - a.x) * t
    const y = a.y + (b.y - a.y) * t
    rows = tag === 4 ? [[1, [x, y], corner], [4, [], 0]] : [[1, [x, y], corner], [1, [b.x, b.y], tail]]
  }
  const path = splicePath(topo.path, segment, segment + 1, records(rows))
  const remap: Remap = (key) => key >= segment ? key + 1 : key
  const settled = new Topology(path)
  const patch = new Patch(settled)
  patch.reconcile([remap(from)!, remap(to)!])
  const built = patch.build()
  return { kind: "changed", path: built, remap, nodes: [segment], segments: [], focus: segment, fallback: false }
}

interface Knot {
  readonly key: number
  readonly x: number
  readonly y: number
  readonly mode: number
}

interface Span {
  readonly key: number
  readonly tag: number
  readonly c: ReadonlyArray<number>
}

interface Shape {
  readonly knots: ReadonlyArray<Knot>
  readonly spans: ReadonlyArray<Span>
  readonly closed: boolean
}

const shapeOf = (view: View, contour: Contour): Shape => {
  const knots = view.nodes(contour).map((key) => ({ key, ...view.point(key), mode: view.mode(key) }))
  const spans = view.segments(contour).map((key) => {
    const tag = view.tag(key)
    const c = tag === 2
      ? [view.coords[key * 6]!, view.coords[key * 6 + 1]!, view.coords[key * 6 + 2]!, view.coords[key * 6 + 3]!]
      : tag === 3
      ? [view.coords[key * 6]!, view.coords[key * 6 + 1]!]
      : []
    return { key, tag, c }
  })
  return { knots, spans, closed: contour.close >= 0 }
}

interface Written {
  readonly rows: Array<Row>
  readonly knots: Array<number>
  readonly spans: Array<number>
}

const writeShapes = (shapes: ReadonlyArray<Shape>): Written => {
  const rows: Array<Row> = []
  const knots: Array<number> = []
  const spans: Array<number> = []
  for (const shape of shapes) {
    if (shape.knots.length === 0) continue
    const first = shape.knots[0]!
    knots.push(rows.length)
    rows.push([0, [first.x, first.y], first.mode])
    shape.spans.forEach((span, i) => {
      const closing = shape.closed && i === shape.spans.length - 1
      const end = closing ? first : shape.knots[i + 1]!
      spans.push(rows.length)
      if (closing && span.tag === 4) {
        rows.push([4, [], 0])
        return
      }
      if (!closing) knots.push(rows.length)
      const tag = span.tag === 4 ? 1 : span.tag
      rows.push([tag, [...span.c, end.x, end.y], closing ? aliasBit : end.mode])
      if (closing) rows.push([4, [], 0])
    })
  }
  return { rows, knots, spans }
}

const interior = (span: Span): Span => span.tag === 4 ? { ...span, tag: 1 } : span

const reverseShape = (shape: Shape): Shape => {
  if (shape.closed) {
    const n = shape.knots.length
    const knots = [shape.knots[0]!, ...shape.knots.slice(1).reverse()]
    const spans: Array<Span> = []
    for (let i = n - 1; i >= 0; i--) spans.push(reverseSpan(interior(shape.spans[i]!)))
    return { knots, spans, closed: true }
  }
  return {
    knots: shape.knots.slice().reverse(),
    spans: shape.spans.slice().reverse().map((span) => reverseSpan(interior(span))),
    closed: false
  }
}

const reverseSpan = (span: Span): Span =>
  span.tag === 2 ? { ...span, c: [span.c[2]!, span.c[3]!, span.c[0]!, span.c[1]!] } : span

export const reversePath = (topo: Topology, contourIndex: number): PathData => {
  const contour = topo.contours[contourIndex]!
  return rebuild(topo, contourIndex, contourIndex, [reverseShape(shapeOf(topo, contour))]).path
}

const rotateShape = (shape: Shape, at: number): Shape => {
  if (!shape.closed || at === 0) return shape
  const n = shape.knots.length
  const knots: Array<Knot> = []
  const spans: Array<Span> = []
  for (let i = 0; i < n; i++) {
    knots.push(shape.knots[(at + i) % n]!)
    const span = shape.spans[(at + i) % n]!
    spans.push(i === n - 1 ? span : interior(span))
  }
  return { knots, spans, closed: true }
}

interface Rebuilt {
  readonly path: PathData
  readonly from: number
  readonly delta: number
  readonly knots: Map<number, number>
  readonly spans: Map<number, number>
  readonly written: Written
}

const rebuild = (topo: Topology, first: number, last: number, shapes: ReadonlyArray<Shape>): Rebuilt => {
  const from = topo.contours[first]!.start
  const to = contourEnd(topo.contours[last]!)
  const written = writeShapes(shapes)
  const knots = new Map<number, number>()
  const spans = new Map<number, number>()
  let k = 0
  let s = 0
  for (const shape of shapes) {
    if (shape.knots.length === 0) continue
    for (const knot of shape.knots) {
      const index = written.knots[k++]!
      if (knot.key >= 0) knots.set(knot.key, from + index)
    }
    for (const span of shape.spans) {
      const index = written.spans[s++]!
      if (span.key >= 0) spans.set(span.key, from + index)
    }
  }
  const path = writeRange(topo.path, from, to, records(written.rows))
  return { path, from, delta: written.rows.length - (to - from), knots, spans, written }
}

const remapOf = (topo: Topology, first: number, last: number, rebuilt: Rebuilt): Remap => {
  const from = topo.contours[first]!.start
  const to = contourEnd(topo.contours[last]!)
  return (key) => {
    if (key < from) return key
    if (key >= to) return key + rebuilt.delta
    return rebuilt.knots.get(key) ?? rebuilt.spans.get(key) ?? null
  }
}

export const writeRange = (path: PathData, from: number, to: number, next: PathRecords): PathData => {
  const old = path.records(from, to)
  const n = old.tags.length
  const m = next.tags.length
  const same = (i: number, j: number): boolean => {
    if (old.tags[i] !== next.tags[j] || old.meta[i] !== next.meta[j]) return false
    const count = old.tags[i] === 4 ? 0 : old.tags[i] === 2 ? 6 : old.tags[i] === 3 ? 4 : 2
    for (let k = 0; k < count; k++) if (!Object.is(old.coords[i * 6 + k], next.coords[j * 6 + k])) return false
    return true
  }
  let head = 0
  while (head < n && head < m && same(head, head)) head++
  let tail = 0
  while (tail < n - head && tail < m - head && same(n - 1 - tail, m - 1 - tail)) tail++
  if (head === n && head === m) return path
  if (n === m) {
    const edits: Array<RecordEdit> = []
    for (let i = head; i < n - tail; i++) {
      edits.push({ index: from + i, tag: next.tags[i]!, coords: next.coords.subarray(i * 6, i * 6 + 6), meta: next.meta[i]! })
    }
    return patchPath(path, edits)
  }
  const slice: PathRecords = {
    tags: next.tags.slice(head, m - tail),
    coords: next.coords.slice(head * 6, (m - tail) * 6),
    meta: next.meta.slice(head, m - tail)
  }
  return splicePath(path, from + head, from + n - tail, slice)
}

const finishShapes = (
  topo: Topology,
  first: number,
  last: number,
  shapes: ReadonlyArray<Shape>,
  reconcileKeys: ReadonlyArray<number>,
  pick: (rebuilt: Rebuilt, remap: Remap) => { nodes: ReadonlyArray<number>; segments: ReadonlyArray<number>; focus: number | null },
  fallback = false
): EditResult => {
  const rebuilt = rebuild(topo, first, last, shapes)
  if (sameChunks(rebuilt.path, topo.path)) return unchanged
  const remap = remapOf(topo, first, last, rebuilt)
  const settled = new Topology(rebuilt.path)
  const patch = new Patch(settled)
  const keys: Array<number> = []
  for (const key of reconcileKeys) {
    const next = remap(key)
    if (next !== null) keys.push(next)
  }
  patch.reconcile(keys)
  const path = patch.build()
  const chosen = pick(rebuilt, remap)
  return { kind: "changed", path, remap, nodes: chosen.nodes, segments: chosen.segments, focus: chosen.focus, fallback }
}

const spanCubic = (span: Span, a: Knot, b: Knot): Cubic => {
  if (span.tag === 2) return [a.x, a.y, span.c[0]!, span.c[1]!, span.c[2]!, span.c[3]!, b.x, b.y]
  if (span.tag === 3) return elevate([a.x, a.y, span.c[0]!, span.c[1]!, b.x, b.y])
  return [a.x, a.y, a.x, a.y, b.x, b.y, b.x, b.y]
}

const extent = (span: Span, a: Knot, b: Knot): boolean => {
  if (a.x !== b.x || a.y !== b.y) return true
  for (let i = 0; i < span.c.length; i += 2) if (span.c[i] !== a.x || span.c[i + 1] !== a.y) return true
  return false
}

interface Reconnect {
  readonly span: Span
  readonly fallback: boolean
}

const reconnect = (
  run: ReadonlyArray<Span>,
  knots: ReadonlyArray<Knot>,
  fit: boolean
): Reconnect => {
  const a = knots[0]!
  const b = knots[knots.length - 1]!
  if (run.every((span) => span.tag === 1 || span.tag === 4)) return { span: { key: -1, tag: 1, c: [] }, fallback: false }
  const exact = inverseRun(run, knots)
  if (exact !== null) return { span: exact, fallback: false }
  const firstCubic = spanCubic(run[0]!, knots[0]!, knots[1]!)
  const lastCubic = spanCubic(run[run.length - 1]!, knots[knots.length - 2]!, b)
  const plainC1 = run[0]!.tag === 1 || run[0]!.tag === 4 ? { x: a.x, y: a.y } : { x: firstCubic[2], y: firstCubic[3] }
  const lastSpan = run[run.length - 1]!
  const plainC2 = lastSpan.tag === 1 || lastSpan.tag === 4 ? { x: b.x, y: b.y } : { x: lastCubic[4], y: lastCubic[5] }
  const plain: Span = { key: -1, tag: 2, c: [plainC1.x, plainC1.y, plainC2.x, plainC2.y] }
  if (!fit) return { span: plain, fallback: false }
  const samples: Array<Vec> = []
  const lengths: Array<number> = [0]
  const per = 16
  let total = 0
  let prev: Vec = { x: a.x, y: a.y }
  for (let i = 0; i < run.length; i++) {
    const c = spanCubic(run[i]!, knots[i]!, knots[i + 1]!)
    for (let k = 1; k <= per; k++) {
      const p = cubicAt(c, k / per)
      total += Math.hypot(p.x - prev.x, p.y - prev.y)
      prev = p
      if (i === run.length - 1 && k === per) continue
      samples.push(p)
      lengths.push(total)
    }
  }
  const ts = lengths.slice(1).map((length) => total > 0 ? length / total : 0)
  const tangentStart = usable([firstCubic[2] - a.x, firstCubic[3] - a.y], [firstCubic[4] - a.x, firstCubic[5] - a.y], [firstCubic[6] - a.x, firstCubic[7] - a.y])
  const tangentEnd = usable([lastCubic[4] - b.x, lastCubic[5] - b.y], [lastCubic[2] - b.x, lastCubic[3] - b.y], [lastCubic[0] - b.x, lastCubic[1] - b.y])
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < run.length; i++) {
    const c = spanCubic(run[i]!, knots[i]!, knots[i + 1]!)
    for (let k = 0; k < 8; k += 2) {
      minX = Math.min(minX, c[k]!)
      maxX = Math.max(maxX, c[k]!)
      minY = Math.min(minY, c[k + 1]!)
      maxY = Math.max(maxY, c[k + 1]!)
    }
  }
  const fitted = fitFixedTangents({
    samples,
    ts,
    start: a,
    end: b,
    startTangent: tangentStart,
    endTangent: tangentEnd,
    bound: Math.hypot(maxX - minX, maxY - minY)
  })
  if (fitted === null) return { span: plain, fallback: true }
  return { span: { key: -1, tag: 2, c: [fitted[2], fitted[3], fitted[4], fitted[5]] }, fallback: false }
}

const usable = (...options: ReadonlyArray<readonly [number, number]>): Vec | null => {
  for (const [x, y] of options) if (x !== 0 || y !== 0) return { x, y }
  return null
}

const inverseRun = (run: ReadonlyArray<Span>, knots: ReadonlyArray<Knot>): Span | null => {
  if (run.length < 2) return null
  const tag = run[0]!.tag
  if (tag !== 2 && tag !== 3) return null
  if (!run.every((span) => span.tag === tag)) return null
  if (tag === 2) {
    let current: Cubic = spanCubic(run[0]!, knots[0]!, knots[1]!)
    for (let i = 1; i < run.length; i++) {
      const next = spanCubic(run[i]!, knots[i]!, knots[i + 1]!)
      const back = inverseCubic(current, next)
      if (back === null) return null
      current = back.cubic
    }
    return { key: -1, tag: 2, c: [current[2], current[3], current[4], current[5]] }
  }
  const quad = (i: number): Quad => {
    const span = run[i]!
    const a = knots[i]!
    const b = knots[i + 1]!
    return [a.x, a.y, span.c[0]!, span.c[1]!, b.x, b.y]
  }
  let current = quad(0)
  for (let i = 1; i < run.length; i++) {
    const back = inverseQuad(current, quad(i))
    if (back === null) return null
    current = back.quad
  }
  return { key: -1, tag: 3, c: [current[2], current[3]] }
}

interface Pruned {
  readonly shape: Shape | null
  readonly fallback: boolean
  readonly ends: ReadonlyArray<number>
}

const pruneShape = (shape: Shape, selected: (key: number) => boolean, fit: boolean): Pruned => {
  const n = shape.knots.length
  const keep = shape.knots.map((knot) => !selected(knot.key))
  const survivors = keep.filter(Boolean).length
  if (survivors === n) return { shape, fallback: false, ends: [] }
  if (survivors === 0) return { shape: null, fallback: false, ends: [] }
  let fallback = false
  const ends: Array<number> = []
  if (!shape.closed) {
    let lo = 0
    while (!keep[lo]) lo++
    let hi = n - 1
    while (!keep[hi]) hi--
    const knots: Array<Knot> = [shape.knots[lo]!]
    const spans: Array<Span> = []
    let i = lo
    while (i < hi) {
      let j = i + 1
      while (!keep[j]) j++
      if (j === i + 1) spans.push(shape.spans[i]!)
      else {
        const joined = reconnect(shape.spans.slice(i, j), shape.knots.slice(i, j + 1), fit)
        fallback ||= joined.fallback
        spans.push(joined.span)
        ends.push(shape.knots[i]!.key, shape.knots[j]!.key)
      }
      knots.push(shape.knots[j]!)
      i = j
    }
    if (spans.length === 0) return { shape: null, fallback, ends }
    return { shape: { knots, spans, closed: false }, fallback, ends }
  }
  let start = 0
  if (!keep[0]) {
    while (!keep[start]) start++
  }
  const rotated = rotateShape(shape, start)
  const rkeep = rotated.knots.map((knot) => !selected(knot.key))
  const knots: Array<Knot> = [rotated.knots[0]!]
  const spans: Array<Span> = []
  let i = 0
  while (i < n) {
    let j = i + 1
    while (j < n && !rkeep[j]) j++
    const target = j % n
    const closing = j >= n
    if (j === i + 1) spans.push(rotated.spans[i]!)
    else {
      const span = rotated.spans.slice(i, j)
      const around = [...rotated.knots.slice(i, Math.min(j, n)), ...(closing ? [rotated.knots[0]!] : [rotated.knots[j]!])]
      const joined = reconnect(span, around, fit)
      fallback ||= joined.fallback
      const head = rotated.knots[i]!
      const tail = rotated.knots[target]!
      if (closing && survivors === 1 && !extent(joined.span, head, tail)) return { shape: null, fallback, ends }
      spans.push(closing && joined.span.tag === 1 && survivors > 1 ? { ...joined.span, tag: 4 } : joined.span)
      ends.push(head.key, tail.key)
    }
    if (!closing) knots.push(rotated.knots[j]!)
    i = j
  }
  return { shape: { knots, spans, closed: true }, fallback, ends }
}

const selectedContours = (topo: Topology, keys: Iterable<number>): Array<number> => {
  const out = new Set<number>()
  for (const key of keys) {
    const at = topo.contourOf[key]
    if (at !== undefined && at >= 0) out.add(at)
  }
  return Array.from(out).sort((a, b) => a - b)
}

export const deletePoints = (topo: Topology, nodes: ReadonlyArray<number>, fit: boolean): EditResult => {
  const set = new Set(nodes.filter((node) => topo.isNode(node)))
  if (set.size === 0) return unchanged
  const contours = selectedContours(topo, set)
  const first = contours[0]!
  const last = contours[contours.length - 1]!
  const shapes: Array<Shape> = []
  const ends: Array<number> = []
  let fallback = false
  for (let c = first; c <= last; c++) {
    const shape = shapeOf(topo, topo.contours[c]!)
    if (!contours.includes(c)) {
      shapes.push(shape)
      continue
    }
    const pruned = pruneShape(shape, (key) => set.has(key), fit)
    fallback ||= pruned.fallback
    ends.push(...pruned.ends)
    if (pruned.shape !== null) shapes.push(pruned.shape)
  }
  const order = topo.allNodes()
  return finishShapes(topo, first, last, shapes, ends, (_, remap) => {
    let focus: number | null = null
    const at = order.indexOf(Math.max(...set))
    for (let i = at + 1; i < order.length && focus === null; i++) if (!set.has(order[i]!)) focus = remap(order[i]!)
    for (let i = at - 1; i >= 0 && focus === null; i--) if (!set.has(order[i]!)) focus = remap(order[i]!)
    return { nodes: [], segments: [], focus }
  }, fallback)
}

const splitRuns = (shape: Shape, cut: (key: number) => boolean): Array<Shape> => {
  const n = shape.knots.length
  if (!shape.closed) {
    const out: Array<Shape> = []
    let knots: Array<Knot> = [shape.knots[0]!]
    let spans: Array<Span> = []
    for (let i = 0; i < shape.spans.length; i++) {
      if (cut(shape.spans[i]!.key)) {
        if (spans.length > 0) out.push({ knots, spans, closed: false })
        knots = [shape.knots[i + 1]!]
        spans = []
        continue
      }
      spans.push(shape.spans[i]!)
      knots.push(shape.knots[i + 1]!)
    }
    if (spans.length > 0) out.push({ knots, spans, closed: false })
    return out
  }
  const d = shape.spans.findIndex((span) => cut(span.key))
  if (d < 0) return [shape]
  const knots: Array<Knot> = []
  const spans: Array<Span> = []
  for (let i = 0; i <= n; i++) {
    const at = (d + 1 + i) % n
    knots.push(i === n ? { ...shape.knots[at]!, key: -1 } : shape.knots[at]!)
    if (i < n) spans.push(interior(shape.spans[at]!))
  }
  return splitRuns({ knots, spans: spans.slice(0, n), closed: false }, cut)
}

export const deleteSegments = (topo: Topology, segments: ReadonlyArray<number>): EditResult => {
  const set = new Set(segments.filter((segment) => topo.isSegment(segment)))
  if (set.size === 0) return unchanged
  const contours = selectedContours(topo, set)
  const first = contours[0]!
  const last = contours[contours.length - 1]!
  const shapes: Array<Shape> = []
  for (let c = first; c <= last; c++) {
    const shape = shapeOf(topo, topo.contours[c]!)
    if (!contours.includes(c)) shapes.push(shape)
    else shapes.push(...splitRuns(shape, (key) => set.has(key)))
  }
  return finishShapes(topo, first, last, shapes, [], () => ({ nodes: [], segments: [], focus: null }))
}

export const canOpen = (topo: Topology, node: number): boolean =>
  topo.isNode(node) && topo.incoming(node) >= 0 && topo.outgoing(node) >= 0

export const openAt = (topo: Topology, node: number): EditResult => {
  if (!canOpen(topo, node)) return rejected("Pick a point with a segment on each side")
  const c = topo.contourOf[node]!
  const shape = shapeOf(topo, topo.contours[c]!)
  const at = shape.knots.findIndex((knot) => knot.key === node)
  let shapes: Array<Shape>
  if (shape.closed) {
    const rotated = rotateShape(shape, at)
    const head = rotated.knots[0]!
    shapes = [{
      knots: [...rotated.knots, { ...head, key: -1 }],
      spans: rotated.spans.map(interior),
      closed: false
    }]
  } else {
    shapes = [
      { knots: shape.knots.slice(0, at + 1), spans: shape.spans.slice(0, at), closed: false },
      { knots: [{ ...shape.knots[at]!, key: -1 }, ...shape.knots.slice(at + 1)], spans: shape.spans.slice(at), closed: false }
    ]
  }
  return finishShapes(topo, c, c, shapes, [], (rebuilt, remap) => {
    const from = rebuilt.from
    const knots = rebuilt.written.knots
    const fresh = shape.closed ? from + knots[knots.length - 1]! : from + knots[at + 1]!
    return { nodes: [remap(node)!, fresh], segments: [], focus: remap(node) }
  })
}

const mergedMode = (a: Knot, b: Knot): number => {
  const linked = (mode: number) => mode === smooth || mode === symmetric
  if (!linked(a.mode) || !linked(b.mode)) return corner
  return a.mode === symmetric && b.mode === symmetric ? symmetric : smooth
}

export const joinEnds = (topo: Topology, a: number, b: number): EditResult => {
  if (a === b || !topo.isEnd(a) || !topo.isEnd(b)) return rejected("Select exactly two open ends")
  const ca = topo.contourOf[a]!
  const cb = topo.contourOf[b]!
  const pa = topo.point(a)
  const pb = topo.point(b)
  const coincident = pa.x === pb.x && pa.y === pb.y
  if (ca === cb) {
    const shape = shapeOf(topo, topo.contours[ca]!)
    let closed: Shape
    let merged = -1
    if (coincident) {
      const head = shape.knots[0]!
      const tail = shape.knots[shape.knots.length - 1]!
      closed = { knots: [{ ...head, mode: mergedMode(head, tail) }, ...shape.knots.slice(1, -1)], spans: shape.spans, closed: true }
      merged = head.key
    } else {
      closed = { knots: shape.knots, spans: [...shape.spans, { key: -1, tag: 4, c: [] }], closed: true }
    }
    const ends = merged >= 0 ? [merged] : [shape.knots[0]!.key, shape.knots[shape.knots.length - 1]!.key]
    return finishShapes(topo, ca, ca, [closed], ends, (_, remap) => ({
      nodes: ends.map((key) => remap(key)!),
      segments: [],
      focus: remap(ends[0]!)
    }))
  }
  const lo = Math.min(ca, cb)
  const hi = Math.max(ca, cb)
  const [first, second] = ca < cb ? [a, b] : [b, a]
  let x = shapeOf(topo, topo.contours[lo]!)
  let y = shapeOf(topo, topo.contours[hi]!)
  if (x.knots[0]!.key === first && x.knots.length > 1) x = reverseShape(x)
  if (y.knots[y.knots.length - 1]!.key === second && y.knots.length > 1) y = reverseShape(y)
  let joined: Shape
  const keys: Array<number> = [first, second]
  if (coincident) {
    const tail = x.knots[x.knots.length - 1]!
    const head = y.knots[0]!
    joined = {
      knots: [...x.knots.slice(0, -1), { ...tail, mode: mergedMode(tail, head) }, ...y.knots.slice(1)],
      spans: [...x.spans, ...y.spans],
      closed: false
    }
    keys.pop()
  } else {
    joined = { knots: [...x.knots, ...y.knots], spans: [...x.spans, { key: -1, tag: 1, c: [] }, ...y.spans], closed: false }
  }
  const shapes: Array<Shape> = [joined]
  for (let c = lo + 1; c < hi; c++) shapes.push(shapeOf(topo, topo.contours[c]!))
  return finishShapes(topo, lo, hi, shapes, keys, (_, remap) => ({
    nodes: keys.map((key) => remap(key)!),
    segments: [],
    focus: remap(keys[0]!)
  }))
}

export const closeContour = (topo: Topology, contourIndex: number): EditResult => {
  const contour = topo.contours[contourIndex]
  if (contour === undefined || contour.close >= 0) return rejected("This contour is closed")
  if (contour.last === contour.start) return rejected("This contour has no segment")
  return joinEnds(topo, contour.start, contour.last)
}

export interface ContinueBase {
  readonly contour: number
  readonly reversed: boolean
  readonly knots: ReadonlyArray<Vec & { readonly mode: number }>
  readonly spans: ReadonlyArray<{ readonly tag: number; readonly c: ReadonlyArray<number> }>
  readonly inHandle: Vec | null
}

export const continueBase = (topo: Topology, node: number): ContinueBase | null => {
  if (!topo.isEnd(node)) return null
  const c = topo.contourOf[node]!
  let shape = shapeOf(topo, topo.contours[c]!)
  const reversed = shape.knots[0]!.key === node
  if (reversed) shape = reverseShape(shape)
  const last = shape.spans[shape.spans.length - 1]!
  const end = shape.knots[shape.knots.length - 1]!
  const inHandle = last.tag === 2
    ? { x: last.c[2]!, y: last.c[3]! }
    : last.tag === 3
    ? { x: end.x + (last.c[0]! - end.x) * 2 / 3, y: end.y + (last.c[1]! - end.y) * 2 / 3 }
    : null
  return {
    contour: c,
    reversed,
    knots: shape.knots.map((knot) => ({ x: knot.x, y: knot.y, mode: knot.mode })),
    spans: shape.spans.map((span) => ({ tag: span.tag, c: span.c })),
    inHandle
  }
}

export const continueHandle = (base: Vec, mode: number, inHandle: Vec | null, next: Vec): Vec => {
  if (inHandle === null) return base
  const dx = base.x - inHandle.x
  const dy = base.y - inHandle.y
  if (mode === symmetric) return { x: base.x + dx, y: base.y + dy }
  if (mode === smooth) {
    const dir = unit(dx, dy)
    if (dir === null) return base
    const length = Math.hypot(next.x - base.x, next.y - base.y) / 3
    return { x: base.x + dir.x * length, y: base.y + dir.y * length }
  }
  return base
}

export interface DraftShape {
  readonly knots: ReadonlyArray<Vec & { readonly mode: number }>
  readonly spans: ReadonlyArray<{ readonly tag: number; readonly c: ReadonlyArray<number> }>
  readonly closed: boolean
}

export const replaceContour = (topo: Topology, contourIndex: number, draft: DraftShape): EditResult => {
  const shape: Shape = {
    knots: draft.knots.map((knot) => ({ key: -1, x: knot.x, y: knot.y, mode: knot.mode })),
    spans: draft.spans.map((span) => ({ key: -1, tag: span.tag, c: span.c })),
    closed: draft.closed
  }
  const rebuilt = rebuild(topo, contourIndex, contourIndex, [shape])
  if (sameChunks(rebuilt.path, topo.path)) return unchanged
  const remap = remapOf(topo, contourIndex, contourIndex, rebuilt)
  const settled = new Topology(rebuilt.path)
  const patch = new Patch(settled)
  patch.reconcile(rebuilt.written.knots.map((index) => rebuilt.from + index))
  return { kind: "changed", path: patch.build(), remap, nodes: [], segments: [], focus: null, fallback: false }
}

export const draftRecords = (draft: DraftShape): PathRecords => {
  const shape: Shape = {
    knots: draft.knots.map((knot) => ({ key: -1, x: knot.x, y: knot.y, mode: knot.mode })),
    spans: draft.spans.map((span) => ({ key: -1, tag: span.tag, c: span.c })),
    closed: draft.closed
  }
  return records(writeShapes([shape]).rows)
}

const linkedModes = (path: PathData): boolean => {
  for (const chunk of path.chunks) {
    const meta = chunk.meta
    if (meta === null) continue
    for (let i = 0; i < meta.length; i++) if ((meta[i]! & modeBits) >= smooth) return true
  }
  return false
}

const scanVec = { x: 0, y: 0 }
const scanIn = { x: 0, y: 0 }
const scanOut = { x: 0, y: 0 }

const handleInto = (records: PathRecords, segment: number, side: 0 | 1, end: number, out: Vec & { x: number; y: number }): boolean => {
  const tag = records.tags[segment]!
  const c = records.coords
  if (tag === 2) {
    out.x = c[segment * 6 + side * 2]!
    out.y = c[segment * 6 + side * 2 + 1]!
    return true
  }
  if (tag !== 3) return false
  const ex = c[end * 6 + endSlot(records.tags[end]!) * 2]!
  const ey = c[end * 6 + endSlot(records.tags[end]!) * 2 + 1]!
  out.x = ex + (c[segment * 6]! - ex) * 2 / 3
  out.y = ey + (c[segment * 6 + 1]! - ey) * 2 / 3
  return true
}

export const modesNeedRepair = (path: PathData): boolean => {
  if (!path.hasMeta || !linkedModes(path)) return false
  const only = path.chunks.length === 1 ? path.chunks[0]! : null
  const records: PathRecords = only !== null && only.meta !== null
    ? { tags: only.tags, coords: only.coords, meta: only.meta }
    : path.records()
  const { tags, coords, meta } = records
  const n = tags.length
  let i = 0
  while (i < n) {
    if (tags[i] !== 0) {
      i++
      continue
    }
    const start = i
    let j = i + 1
    while (j < n && isSpan(tags[j]!)) j++
    const last = j - 1
    const close = j < n && tags[j] === 4 ? j : -1
    const alias = close >= 0 && last > start && (meta[last]! & aliasBit) !== 0
    const final = alias ? last - 1 : last
    for (let node = start; node <= final; node++) {
      const mode = meta[node]! & modeBits
      if (mode < smooth) continue
      const incoming = node !== start ? node : close < 0 || last === start ? -1 : alias ? last : close
      const outgoing = node === start ? (last > start ? start + 1 : -1) : node < last ? node + 1 : close >= 0 && !alias ? close : -1
      if (incoming < 0 || outgoing < 0) continue
      const from = tags[outgoing] === 4 ? last : outgoing - 1
      if (!handleInto(records, incoming, 1, node, scanIn) || !handleInto(records, outgoing, 0, from, scanOut)) continue
      const slot = endSlot(tags[node]!) * 2
      scanVec.x = coords[node * 6 + slot]!
      scanVec.y = coords[node * 6 + slot + 1]!
      if (modeFor(mode, scanVec, scanIn, scanOut) !== mode) return true
    }
    i = close >= 0 ? close + 1 : j
  }
  return false
}

export const repairModes = (path: PathData): { readonly path: PathData; readonly repaired: number } => {
  if (!modesNeedRepair(path)) return { path, repaired: 0 }
  const topo = new Topology(path)
  const patch = new Patch(topo)
  let repaired = 0
  for (const node of topo.allNodes()) {
    const mode = topo.fittedMode(node)
    if (mode === topo.mode(node)) continue
    patch.setMode(node, mode)
    repaired++
  }
  return repaired === 0 ? { path, repaired } : { path: patch.build(), repaired }
}

export const closedOf = (path: PathData): boolean => path.count > 0 && path.tagAt(path.count - 1) === 4

export const nodeCount = (topo: Topology): number => topo.allNodes().length

export const repairNotice = (count: number): string =>
  count === 1
    ? "Fixed 1 point type that did not match its handles"
    : `Fixed ${count.toLocaleString("en")} point types that did not match their handles`

const chain = (first: Changed, next: EditResult): EditResult => {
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

export const pullPair = (topo: Topology, node: number, target: Vec): EditResult => {
  if (!topo.isNode(node)) return rejected("That point is gone")
  const incident = [topo.incoming(node), topo.outgoing(node)].filter((segment) => segment >= 0)
  if (incident.length === 0) return rejected("That point has no segment")
  const p = topo.point(node)
  if (p.x === target.x && p.y === target.y) return unchanged
  const curved = curveSegments(topo, incident)
  const base = curved.kind === "changed" ? new Topology(curved.path) : topo
  const at = curved.kind === "changed" ? curved.remap(node)! : node
  const patch = new Patch(base)
  for (const segment of [patch.incoming(at), patch.outgoing(at)]) {
    if (segment >= 0) ensureCurve(patch, segment)
  }
  const mirror = { x: 2 * p.x - target.x, y: 2 * p.y - target.y }
  const out = patch.outgoing(at)
  const into = patch.incoming(at)
  if (out >= 0) patch.setControl(out, 0, target)
  if (into >= 0) patch.setControl(into, 1, out >= 0 ? mirror : target)
  patch.setMode(at, symmetric)
  patch.reconcile(neighbours(patch, [at]))
  const result = patched(patch, [at], [], at)
  if (curved.kind !== "changed") return result
  if (result.kind !== "changed") return { ...curved, nodes: [at], focus: at }
  return chain(curved, result)
}
