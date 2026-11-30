import {
  type Cubic,
  cubicAt,
  elevate,
  fitFixedTangents,
  inverseCubic,
  inverseQuad,
  type Quad,
  type Vec
} from "./bezier.ts"
import {
  aliasBit,
  patchPath,
  PathData,
  type PathRecords,
  type RecordEdit,
  splicePath
} from "./path.ts"

import {
  type Contour,
  contourEnd,
  corner,
  type EditResult,
  Patch,
  records,
  rejected,
  type Remap,
  type Row,
  sameChunks,
  smooth,
  symmetric,
  Topology,
  unchanged,
  unit,
  View
} from "./pathEdit.ts"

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

const writeRange = (path: PathData, from: number, to: number, next: PathRecords): PathData => {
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
  if (!canOpen(topo, node)) return rejected("needs-two-sides")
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
  if (a === b || !topo.isEnd(a) || !topo.isEnd(b)) return rejected("two-ends")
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
  if (contour === undefined || contour.close >= 0) return rejected("contour-closed")
  if (contour.last === contour.start) return rejected("contour-empty")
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
