import {
  allowance,
  autoTangent,
  bendCubic,
  bendQuad,
  splitCubic,
  splitQuad,
  type Vec
} from "./bezier.ts"
import {
  aliasBit,
  splicePath
} from "./path.ts"

import {
  bendGainLimit,
  chain,
  changed,
  corner,
  type EditResult,
  neighbours,
  Patch,
  patched,
  records,
  rejected,
  type Remap,
  type Row,
  sameKeys,
  smooth,
  symmetric,
  Topology,
  unchanged,
  unit,
  View
} from "./pathEdit.ts"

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

export const setHandle = (
  topo: Topology,
  ref: HandleRef,
  target: Vec,
  independent: boolean
): EditResult => {
  if (!topo.isNode(ref.node)) return rejected("point-gone")
  const segment = handleSegment(topo, ref)
  if (segment < 0 || !topo.curved(segment)) return rejected("no-handle")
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
  if (at === null) return rejected("no-handle")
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
  if (!topo.isNode(node)) return rejected("point-gone")
  const segment = side === "in" ? topo.incoming(node) : topo.outgoing(node)
  if (segment < 0 || topo.tag(segment) === 4) return rejected("no-segment")
  const dir = autoDirection(topo, node)
  if (dir === null) return rejected("no-direction")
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

export const bendAllowed = (topo: Topology, segment: number, t: number): boolean => {
  if (!topo.isSegment(segment)) return false
  const gain = topo.tag(segment) === 3 ? bendQuad(t, 1, 0).gain : bendCubic(t, 1, 0).gain
  return gain <= bendGainLimit
}

export const bendSegment = (
  topo: Topology,
  segment: number,
  t: number,
  dx: number,
  dy: number,
  independent: boolean
): EditResult => {
  if (!topo.isSegment(segment)) return rejected("segment-gone")
  if (topo.tag(segment) === 4) {
    const curved = curveSegments(topo, [segment])
    if (curved.kind !== "changed") return curved
    const next = bendSegment(new Topology(curved.path), segment, t, dx, dy, independent)
    if (next.kind !== "changed") return next
    return { ...next, path: next.path, remap: curved.remap }
  }
  if (!bendAllowed(topo, segment, t)) return rejected("near-end")
  const tag = topo.tag(segment)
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
  if (!topo.isSegment(segment)) return rejected("segment-gone")
  if (!(t > 0 && t < 1)) return rejected("outside-segment")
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

export const pullPair = (topo: Topology, node: number, target: Vec): EditResult => {
  if (!topo.isNode(node)) return rejected("point-gone")
  const incident = [topo.incoming(node), topo.outgoing(node)].filter((segment) => segment >= 0)
  if (incident.length === 0) return rejected("point-no-segment")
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
