import { cubicBox, emptyBox, include, quadBox } from "./bezier.ts"

export type SegmentTag = "M" | "L" | "C" | "Q" | "Z"

export type NodeMode = "unspecified" | "corner" | "smooth" | "symmetric"

const tagNames: ReadonlyArray<SegmentTag> = ["M", "L", "C", "Q", "Z"]
const tagCodes: Readonly<Record<SegmentTag, number>> = { M: 0, L: 1, C: 2, Q: 3, Z: 4 }
const pointCounts: ReadonlyArray<number> = [1, 1, 3, 2, 0]

export const chunkBytes = 16_384
export const legacySegmentBytes = 49
export const segmentBytes = 50
export const legacyChunkSegments = Math.floor(chunkBytes / legacySegmentBytes)
export const chunkSegments = Math.floor(chunkBytes / segmentBytes)

export const modeBits = 3
export const aliasBit = 4
export const reservedMeta = 0xf8

export const modeCodes: Readonly<Record<NodeMode, number>> = { unspecified: 0, corner: 1, smooth: 2, symmetric: 3 }
const modeNames: ReadonlyArray<NodeMode> = ["unspecified", "corner", "smooth", "symmetric"]

export const modeName = (meta: number): NodeMode => modeNames[meta & modeBits]!

export const effectiveMode = (meta: number): "corner" | "smooth" | "symmetric" => {
  const mode = meta & modeBits
  return mode === 2 ? "smooth" : mode === 3 ? "symmetric" : "corner"
}

let nextStamp = 0

export const freshStamp = (): number => ++nextStamp

export const seenStamp = (stamp: number): void => {
  if (stamp > nextStamp) nextStamp = stamp
}

export const tagCode = (tag: SegmentTag): number => tagCodes[tag]

export const tagName = (code: number): SegmentTag => tagNames[code]!

export const pointCount = (code: number): number => pointCounts[code]!

export const endSlot = (code: number): number => code === 2 ? 2 : code === 3 ? 1 : 0

export const isSpan = (code: number): boolean => code === 1 || code === 2 || code === 3

export interface EntryContext {
  readonly x: number
  readonly y: number
  readonly startX: number
  readonly startY: number
  readonly current: boolean
}

export const startContext: EntryContext = { x: 0, y: 0, startX: 0, startY: 0, current: false }

export interface ChunkSummary {
  readonly entry: EntryContext
  readonly exit: EntryContext
  readonly box: Float64Array
  readonly anchors: Float64Array
  readonly spans: number
}

const sameEntry = (a: EntryContext, b: EntryContext): boolean =>
  a.x === b.x && a.y === b.y && a.startX === b.startX && a.startY === b.startY && a.current === b.current

export interface SpanVisitor {
  move(index: number, x: number, y: number): void
  line(index: number, x0: number, y0: number, x1: number, y1: number, closing: boolean): void
  quad(index: number, x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): void
  cubic(
    index: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number
  ): void
}

const walkRecords = (
  tags: Uint8Array,
  coords: Float64Array,
  base: number,
  entry: EntryContext,
  visitor: SpanVisitor
): EntryContext => {
  let cx = entry.x
  let cy = entry.y
  let sx = entry.startX
  let sy = entry.startY
  let current = entry.current
  for (let i = 0; i < tags.length; i++) {
    const o = i * 6
    const index = base + i
    switch (tags[i]) {
      case 0:
        cx = sx = coords[o]!
        cy = sy = coords[o + 1]!
        current = true
        visitor.move(index, cx, cy)
        break
      case 1:
        if (!current) {
          cx = sx = coords[o]!
          cy = sy = coords[o + 1]!
          current = true
          visitor.move(index, cx, cy)
          break
        }
        visitor.line(index, cx, cy, coords[o]!, coords[o + 1]!, false)
        cx = coords[o]!
        cy = coords[o + 1]!
        break
      case 2:
        if (!current) {
          cx = sx = coords[o]!
          cy = sy = coords[o + 1]!
          current = true
          visitor.move(index, cx, cy)
        }
        visitor.cubic(index, cx, cy, coords[o]!, coords[o + 1]!, coords[o + 2]!, coords[o + 3]!, coords[o + 4]!, coords[o + 5]!)
        cx = coords[o + 4]!
        cy = coords[o + 5]!
        break
      case 3:
        if (!current) {
          cx = sx = coords[o]!
          cy = sy = coords[o + 1]!
          current = true
          visitor.move(index, cx, cy)
        }
        visitor.quad(index, cx, cy, coords[o]!, coords[o + 1]!, coords[o + 2]!, coords[o + 3]!)
        cx = coords[o + 2]!
        cy = coords[o + 3]!
        break
      case 4:
        if (!current) break
        visitor.line(index, cx, cy, sx, sy, true)
        cx = sx
        cy = sy
        break
    }
  }
  return { x: cx, y: cy, startX: sx, startY: sy, current }
}

const summaryBox = new Float64Array(4)
const summaryAnchors = new Float64Array(4)
let summarySpans = 0
const cubicScratch: [number, number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 0, 0]
const quadScratch: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0]

const boxVisitor: SpanVisitor = {
  move: (_index, x, y) => include(summaryAnchors, x, y),
  line: (_index, x0, y0, x1, y1, closing) => {
    if (closing) return
    summarySpans++
    include(summaryBox, x0, y0)
    include(summaryBox, x1, y1)
    include(summaryAnchors, x1, y1)
  },
  quad: (_index, x0, y0, x1, y1, x2, y2) => {
    summarySpans++
    quadScratch[0] = x0
    quadScratch[1] = y0
    quadScratch[2] = x1
    quadScratch[3] = y1
    quadScratch[4] = x2
    quadScratch[5] = y2
    quadBox(quadScratch, summaryBox)
    include(summaryAnchors, x2, y2)
  },
  cubic: (_index, x0, y0, x1, y1, x2, y2, x3, y3) => {
    summarySpans++
    cubicScratch[0] = x0
    cubicScratch[1] = y0
    cubicScratch[2] = x1
    cubicScratch[3] = y1
    cubicScratch[4] = x2
    cubicScratch[5] = y2
    cubicScratch[6] = x3
    cubicScratch[7] = y3
    cubicBox(cubicScratch, summaryBox)
    include(summaryAnchors, x3, y3)
  }
}

export class PathChunk {
  readonly count: number
  readonly byteLength: number
  private summaryCache: ChunkSummary | null = null

  readonly id: number
  readonly version: number
  readonly tags: Uint8Array
  readonly coords: Float64Array
  readonly meta: Uint8Array | null

  constructor(id: number, version: number, tags: Uint8Array, coords: Float64Array, meta: Uint8Array | null = null) {
    this.id = id
    this.version = version
    this.tags = tags
    this.coords = coords
    this.meta = meta
    this.count = tags.length
    this.byteLength = tags.length * (meta === null ? legacySegmentBytes : segmentBytes)
  }

  tag(index: number): SegmentTag {
    return tagNames[this.tags[index]!]!
  }

  x(index: number, slot: number): number {
    return this.coords[index * 6 + slot * 2]!
  }

  y(index: number, slot: number): number {
    return this.coords[index * 6 + slot * 2 + 1]!
  }

  metaAt(index: number): number {
    return this.meta === null ? 0 : this.meta[index]!
  }

  summary(entry: EntryContext): ChunkSummary {
    const cached = this.summaryCache
    if (cached !== null && sameEntry(cached.entry, entry)) return cached
    emptyBox(summaryBox)
    emptyBox(summaryAnchors)
    summarySpans = 0
    const exit = walkRecords(this.tags, this.coords, 0, entry, boxVisitor)
    const summary: ChunkSummary = {
      entry,
      exit,
      box: Float64Array.from(summaryBox),
      anchors: Float64Array.from(summaryAnchors),
      spans: summarySpans
    }
    this.summaryCache = summary
    return summary
  }
}

export interface PathRecords {
  readonly tags: Uint8Array
  readonly coords: Float64Array
  readonly meta: Uint8Array
}

export class PathData {
  readonly count: number
  readonly byteLength: number
  readonly starts: Int32Array

  readonly chunks: ReadonlyArray<PathChunk>

  constructor(chunks: ReadonlyArray<PathChunk>) {
    this.chunks = chunks
    const starts = new Int32Array(chunks.length)
    let count = 0
    let bytes = 0
    for (let i = 0; i < chunks.length; i++) {
      starts[i] = count
      count += chunks[i]!.count
      bytes += chunks[i]!.byteLength
    }
    this.starts = starts
    this.count = count
    this.byteLength = bytes
  }

  static readonly empty = new PathData([])

  get hasMeta(): boolean {
    for (const chunk of this.chunks) if (chunk.meta !== null) return true
    return false
  }

  locate(index: number): number {
    const starts = this.starts
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid]! <= index) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  tagAt(index: number): number {
    const c = this.locate(index)
    return this.chunks[c]!.tags[index - this.starts[c]!]!
  }

  metaAt(index: number): number {
    const c = this.locate(index)
    return this.chunks[c]!.metaAt(index - this.starts[c]!)
  }

  coordAt(index: number, offset: number): number {
    const c = this.locate(index)
    return this.chunks[c]!.coords[(index - this.starts[c]!) * 6 + offset]!
  }

  pointAt(index: number, slot: number): { readonly x: number; readonly y: number } {
    const c = this.locate(index)
    const chunk = this.chunks[c]!
    const local = index - this.starts[c]!
    return { x: chunk.x(local, slot), y: chunk.y(local, slot) }
  }

  summaries(visit: (summary: ChunkSummary, chunk: number) => void): void {
    let entry = startContext
    for (let i = 0; i < this.chunks.length; i++) {
      const summary = this.chunks[i]!.summary(entry)
      visit(summary, i)
      entry = summary.exit
    }
  }

  bounds(out: Float64Array): Float64Array {
    emptyBox(out)
    const anchors = emptyBox(new Float64Array(4))
    let spans = 0
    this.summaries((summary) => {
      spans += summary.spans
      const b = summary.box
      if (b[0]! < out[0]!) out[0] = b[0]!
      if (b[1]! < out[1]!) out[1] = b[1]!
      if (b[2]! > out[2]!) out[2] = b[2]!
      if (b[3]! > out[3]!) out[3] = b[3]!
      const a = summary.anchors
      if (a[0]! < anchors[0]!) anchors[0] = a[0]!
      if (a[1]! < anchors[1]!) anchors[1] = a[1]!
      if (a[2]! > anchors[2]!) anchors[2] = a[2]!
      if (a[3]! > anchors[3]!) anchors[3] = a[3]!
    })
    if (spans === 0) out.set(anchors)
    if (out[0] === Infinity) out.fill(0)
    return out
  }

  spanCount(): number {
    let spans = 0
    this.summaries((summary) => {
      spans += summary.spans
    })
    return spans
  }

  records(from = 0, to = this.count): PathRecords {
    const n = Math.max(0, to - from)
    const tags = new Uint8Array(n)
    const coords = new Float64Array(n * 6)
    const meta = new Uint8Array(n)
    if (n === 0) return { tags, coords, meta }
    let c = this.locate(from)
    let at = 0
    while (at < n && c < this.chunks.length) {
      const chunk = this.chunks[c]!
      const base = this.starts[c]!
      const lo = Math.max(from, base) - base
      const hi = Math.min(to, base + chunk.count) - base
      for (let i = lo; i < hi; i++) {
        tags[at] = chunk.tags[i]!
        meta[at] = chunk.metaAt(i)
        coords.set(chunk.coords.subarray(i * 6, i * 6 + 6), at * 6)
        at++
      }
      c++
    }
    return { tags, coords, meta }
  }
}

export const walkPath = (path: PathData, visitor: SpanVisitor, legacyClosed = false): void => {
  let entry = startContext
  for (let i = 0; i < path.chunks.length; i++) {
    const chunk = path.chunks[i]!
    entry = walkRecords(chunk.tags, chunk.coords, path.starts[i]!, entry, visitor)
  }
  if (legacyClosed && entry.current && path.count > 0 && path.tagAt(path.count - 1) !== 4) {
    visitor.line(path.count, entry.x, entry.y, entry.startX, entry.startY, true)
  }
}

export class PathBuilder {
  private tags: Array<number> = []
  private coords: Array<number> = []
  private meta: Array<number> = []

  private push(code: number, points: ReadonlyArray<number>, meta: number): this {
    this.tags.push(code)
    this.meta.push(meta)
    for (let i = 0; i < 6; i++) this.coords.push(points[i] ?? 0)
    return this
  }

  moveTo(x: number, y: number, mode: NodeMode = "corner"): this {
    return this.push(0, [x, y], modeCodes[mode])
  }

  lineTo(x: number, y: number, mode: NodeMode = "corner"): this {
    return this.push(1, [x, y], modeCodes[mode])
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number, mode: NodeMode = "corner"): this {
    return this.push(2, [x1, y1, x2, y2, x, y], modeCodes[mode])
  }

  quadTo(x1: number, y1: number, x: number, y: number, mode: NodeMode = "corner"): this {
    return this.push(3, [x1, y1, x, y], modeCodes[mode])
  }

  cubicHome(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    return this.push(2, [x1, y1, x2, y2, x, y], aliasBit)
  }

  close(): this {
    return this.push(4, [], 0)
  }

  build(): PathData {
    return pathFromArrays(Uint8Array.from(this.tags), Float64Array.from(this.coords), Uint8Array.from(this.meta))
  }
}

export const pathFromArrays = (tags: Uint8Array, coords: Float64Array, meta: Uint8Array | null = null): PathData =>
  stampPath(new PathData(rechunk(tags, coords, meta, [])))

const rechunk = (
  tags: Uint8Array,
  coords: Float64Array,
  meta: Uint8Array | null,
  ids: ReadonlyArray<number>
): Array<PathChunk> => {
  const chunks: Array<PathChunk> = []
  const size = meta === null ? legacyChunkSegments : chunkSegments
  for (let start = 0, k = 0; start < tags.length; start += size, k++) {
    const end = Math.min(tags.length, start + size)
    chunks.push(
      new PathChunk(
        ids[k] ?? 0,
        0,
        tags.slice(start, end),
        coords.slice(start * 6, end * 6),
        meta === null ? null : meta.slice(start, end)
      )
    )
  }
  return chunks
}

export const stampPath = (path: PathData): PathData => {
  let changed = false
  const chunks = path.chunks.map((chunk) => {
    if (chunk.version !== 0 && chunk.id !== 0) return chunk
    changed = true
    return new PathChunk(chunk.id === 0 ? freshStamp() : chunk.id, freshStamp(), chunk.tags, chunk.coords, chunk.meta)
  })
  return changed ? new PathData(chunks) : path
}

export const unstamped = (path: PathData): boolean => path.chunks.some((chunk) => chunk.version === 0 || chunk.id === 0)

export interface RecordEdit {
  readonly index: number
  readonly tag?: number
  readonly coords?: ArrayLike<number>
  readonly meta?: number
}

export const patchPath = (path: PathData, edits: ReadonlyArray<RecordEdit>): PathData => {
  if (edits.length === 0) return path
  const touched = new Map<number, { tags: Uint8Array; coords: Float64Array; meta: Uint8Array | null }>()
  for (const edit of edits) {
    const c = path.locate(edit.index)
    const chunk = path.chunks[c]!
    let copy = touched.get(c)
    if (copy === undefined) {
      copy = { tags: chunk.tags.slice(), coords: chunk.coords.slice(), meta: chunk.meta === null ? null : chunk.meta.slice() }
      touched.set(c, copy)
    }
    const local = edit.index - path.starts[c]!
    if (edit.tag !== undefined) copy.tags[local] = edit.tag
    if (edit.coords !== undefined) for (let i = 0; i < 6; i++) copy.coords[local * 6 + i] = edit.coords[i] ?? 0
    if (edit.meta !== undefined) {
      if (copy.meta === null) {
        if (edit.meta === 0) continue
        copy.meta = new Uint8Array(chunk.count)
      }
      copy.meta[local] = edit.meta
    }
  }
  const chunks = path.chunks.slice()
  for (const [c, copy] of touched) {
    const chunk = path.chunks[c]!
    if (
      equalBytes(copy.tags, chunk.tags) && equalFloats(copy.coords, chunk.coords) && equalMeta(copy.meta, chunk.meta)
    ) continue
    chunks[c] = new PathChunk(chunk.id, 0, copy.tags, copy.coords, copy.meta)
  }
  return new PathData(chunks)
}

export const splicePath = (path: PathData, from: number, to: number, records: PathRecords): PathData => {
  if (path.chunks.length === 0) return new PathData(rechunk(records.tags, records.coords, records.meta, []))
  const c0 = from >= path.count ? path.chunks.length - 1 : path.locate(from)
  const c1 = to <= from ? c0 : Math.max(c0, path.locate(Math.min(to, path.count) - 1))
  const base = path.starts[c0]!
  const end = path.starts[c1]! + path.chunks[c1]!.count
  const before = path.records(base, from)
  const after = path.records(Math.max(to, from), end)
  const n = before.tags.length + records.tags.length + after.tags.length
  const tags = new Uint8Array(n)
  const coords = new Float64Array(n * 6)
  const meta = new Uint8Array(n)
  let at = 0
  for (const part of [before, records, after]) {
    tags.set(part.tags, at)
    coords.set(part.coords, at * 6)
    meta.set(part.meta, at)
    at += part.tags.length
  }
  const ids = path.chunks.slice(c0, c1 + 1).map((chunk) => chunk.id)
  const middle = rechunk(tags, coords, meta, ids)
  return new PathData([...path.chunks.slice(0, c0), ...middle, ...path.chunks.slice(c1 + 1)])
}

export const replaceRecords = (path: PathData, records: PathRecords): PathData =>
  splicePath(path, 0, path.count, records)

const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

const equalFloats = (a: Float64Array, b: Float64Array): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
  return true
}

const equalMeta = (a: Uint8Array | null, b: Uint8Array | null): boolean => {
  if (a === null || b === null) {
    const other = a ?? b
    return other === null || other.every((value) => value === 0)
  }
  return equalBytes(a, b)
}

export const samePath = (a: PathData, b: PathData): boolean => {
  if (a === b) return true
  if (a.count !== b.count) return false
  const ra = a.records()
  const rb = b.records()
  return equalBytes(ra.tags, rb.tags) && equalFloats(activeCoords(ra), activeCoords(rb)) && equalBytes(ra.meta, rb.meta)
}

export const activeCoords = (records: PathRecords): Float64Array => {
  const out = new Float64Array(records.coords.length)
  for (let i = 0; i < records.tags.length; i++) {
    const n = pointCounts[records.tags[i]!]! * 2
    for (let k = 0; k < n; k++) out[i * 6 + k] = records.coords[i * 6 + k]!
  }
  return out
}

export const mapPath = (path: PathData, sx: number, sy: number, ox: number, oy: number): PathData => {
  const chunks = path.chunks.map((chunk) => {
    const coords = new Float64Array(chunk.coords.length)
    for (let i = 0; i < chunk.count; i++) {
      const n = pointCounts[chunk.tags[i]!]!
      for (let p = 0; p < n; p++) {
        const o = i * 6 + p * 2
        coords[o] = ox + chunk.coords[o]! * sx
        coords[o + 1] = oy + chunk.coords[o + 1]! * sy
      }
    }
    return new PathChunk(chunk.id, freshStamp(), chunk.tags, coords, chunk.meta)
  })
  return new PathData(chunks)
}

export const mapPathLinear = (path: PathData, a: number, b: number, c: number, d: number): PathData => {
  const chunks = path.chunks.map((chunk) => {
    const coords = new Float64Array(chunk.coords.length)
    for (let i = 0; i < chunk.count; i++) {
      const n = pointCounts[chunk.tags[i]!]!
      for (let p = 0; p < n; p++) {
        const o = i * 6 + p * 2
        const x = chunk.coords[o]!
        const y = chunk.coords[o + 1]!
        coords[o] = a * x + c * y
        coords[o + 1] = b * x + d * y
      }
    }
    return new PathChunk(chunk.id, freshStamp(), chunk.tags, coords, chunk.meta)
  })
  return new PathData(chunks)
}

export const forEachSegment = (
  path: PathData,
  visit: (code: number, coords: Float64Array, offset: number) => void
): void => {
  for (const chunk of path.chunks) {
    const tags = chunk.tags
    for (let i = 0; i < tags.length; i++) visit(tags[i]!, chunk.coords, i * 6)
  }
}

export const setPoint = (path: PathData, index: number, slot: number, x: number, y: number): PathData => {
  const c = path.locate(index)
  const local = index - path.starts[c]!
  const coords = Array.from(path.chunks[c]!.coords.subarray(local * 6, local * 6 + 6))
  coords[slot * 2] = x
  coords[slot * 2 + 1] = y
  return stampPath(patchPath(path, [{ index, coords }]))
}

export type PathFault = "tag" | "number" | "meta" | "alias" | "grammar"

export const pathFault = (path: PathData): PathFault | null => {
  const strict = path.hasMeta
  let startX = 0
  let startY = 0
  let open = false
  let alias = -1
  for (let c = 0; c < path.chunks.length; c++) {
    const chunk = path.chunks[c]!
    const base = path.starts[c]!
    for (let i = 0; i < chunk.count; i++) {
      const tag = chunk.tags[i]!
      if (tag > 4) return "tag"
      const at = i * 6
      for (let k = 0; k < pointCounts[tag]! * 2; k++) if (!Number.isFinite(chunk.coords[at + k]!)) return "number"
      const meta = chunk.metaAt(i)
      if ((meta & reservedMeta) !== 0) return "meta"
      if (alias !== -1 && tag !== 4) return "alias"
      alias = -1
      if (tag === 0) {
        if ((meta & aliasBit) !== 0) return "alias"
        startX = chunk.coords[at]!
        startY = chunk.coords[at + 1]!
        open = true
        continue
      }
      if (tag === 4) {
        if (meta !== 0) return "meta"
        open = false
        continue
      }
      if (strict && !open) return "grammar"
      if ((meta & aliasBit) === 0) continue
      if ((meta & modeBits) !== 0) return "alias"
      const slot = at + endSlot(tag) * 2
      if (chunk.coords[slot] !== startX || chunk.coords[slot + 1] !== startY) return "alias"
      alias = base + i
    }
  }
  return alias === -1 ? null : "alias"
}

export const contourEnds = (path: PathData): boolean => path.count > 0 && path.tagAt(path.count - 1) === 4

export const normalizedRecords = (path: PathData, legacyClosed: boolean): PathRecords => {
  const records = path.records()
  const tags: Array<number> = []
  const coords: Array<number> = []
  const meta: Array<number> = []
  const push = (tag: number, from: Float64Array, at: number, value: number) => {
    tags.push(tag)
    meta.push(value)
    for (let k = 0; k < 6; k++) coords.push(k < pointCounts[tag]! * 2 ? from[at + k]! : 0)
  }
  const point = new Float64Array(6)
  const move = (x: number, y: number) => {
    point[0] = x
    point[1] = y
    push(0, point, 0, 0)
  }
  let current = false
  let open = false
  let spans = false
  let startX = 0
  let startY = 0
  for (let i = 0; i < records.tags.length; i++) {
    const tag = records.tags[i]!
    const at = i * 6
    const value = records.meta[i]!
    if (tag === 0) {
      push(0, records.coords, at, value)
      startX = records.coords[at]!
      startY = records.coords[at + 1]!
      current = true
      open = true
      spans = false
      continue
    }
    if (tag === 4) {
      if (open && spans) push(4, records.coords, at, 0)
      if (current) open = false
      continue
    }
    if (!current) {
      startX = records.coords[at]!
      startY = records.coords[at + 1]!
      move(startX, startY)
      current = true
      open = true
      spans = false
      if (tag === 1) continue
    } else if (!open) {
      move(startX, startY)
      open = true
      spans = false
    }
    push(tag, records.coords, at, value)
    spans = true
  }
  if (legacyClosed && open && spans) push(4, records.coords, 0, 0)
  return { tags: Uint8Array.from(tags), coords: Float64Array.from(coords), meta: Uint8Array.from(meta) }
}

export const normalizePath = (path: PathData, legacyClosed: boolean): PathData => {
  const records = normalizedRecords(path, legacyClosed)
  const same = records.tags.length === path.count &&
    samePath(path, new PathData(rechunk(records.tags, records.coords, records.meta, [])))
  return same ? path : replaceRecords(path, records)
}
