export type SegmentTag = "M" | "L" | "C" | "Q" | "Z"

const tagNames: ReadonlyArray<SegmentTag> = ["M", "L", "C", "Q", "Z"]
const tagCodes: Readonly<Record<SegmentTag, number>> = { M: 0, L: 1, C: 2, Q: 3, Z: 4 }
const pointCounts: ReadonlyArray<number> = [1, 1, 3, 2, 0]

export const chunkBytes = 16_384
export const segmentBytes = 49
export const chunkSegments = Math.floor(chunkBytes / segmentBytes)

let nextStamp = Date.now() * 1000

export const freshStamp = (): number => ++nextStamp

export const seenStamp = (stamp: number): void => {
  if (stamp > nextStamp) nextStamp = stamp
}

export const tagCode = (tag: SegmentTag): number => tagCodes[tag]

export const tagName = (code: number): SegmentTag => tagNames[code]!

export const pointCount = (code: number): number => pointCounts[code]!

export const endSlot = (code: number): number => code === 2 ? 2 : code === 3 ? 1 : 0

export class PathChunk {
  readonly count: number
  readonly byteLength: number
  private box: Float64Array | null = null

  readonly id: number
  readonly version: number
  readonly tags: Uint8Array
  readonly coords: Float64Array

  constructor(id: number, version: number, tags: Uint8Array, coords: Float64Array) {
    this.id = id
    this.version = version
    this.tags = tags
    this.coords = coords
    this.count = tags.length
    this.byteLength = tags.length * segmentBytes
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

  bounds(): Float64Array {
    if (this.box !== null) return this.box
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const tags = this.tags
    const coords = this.coords
    for (let i = 0; i < tags.length; i++) {
      const points = pointCounts[tags[i]!]!
      for (let p = 0; p < points; p++) {
        const x = coords[i * 6 + p * 2]!
        const y = coords[i * 6 + p * 2 + 1]!
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
    this.box = Float64Array.of(minX, minY, maxX, maxY)
    return this.box
  }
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

  pointAt(index: number, slot: number): { readonly x: number; readonly y: number } {
    const c = this.locate(index)
    const chunk = this.chunks[c]!
    const local = index - this.starts[c]!
    return { x: chunk.x(local, slot), y: chunk.y(local, slot) }
  }

  bounds(out: Float64Array): Float64Array {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const chunk of this.chunks) {
      const box = chunk.bounds()
      if (box[0]! < minX) minX = box[0]!
      if (box[1]! < minY) minY = box[1]!
      if (box[2]! > maxX) maxX = box[2]!
      if (box[3]! > maxY) maxY = box[3]!
    }
    if (minX === Infinity) {
      minX = 0
      minY = 0
      maxX = 0
      maxY = 0
    }
    out[0] = minX
    out[1] = minY
    out[2] = maxX
    out[3] = maxY
    return out
  }
}

export class PathBuilder {
  private tags: Array<number> = []
  private coords: Array<number> = []

  private push(code: number, points: ReadonlyArray<number>): this {
    this.tags.push(code)
    for (let i = 0; i < 6; i++) this.coords.push(points[i] ?? 0)
    return this
  }

  moveTo(x: number, y: number): this {
    return this.push(0, [x, y])
  }

  lineTo(x: number, y: number): this {
    return this.push(1, [x, y])
  }

  cubicTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number): this {
    return this.push(2, [x1, y1, x2, y2, x, y])
  }

  quadTo(x1: number, y1: number, x: number, y: number): this {
    return this.push(3, [x1, y1, x, y])
  }

  close(): this {
    return this.push(4, [])
  }

  build(): PathData {
    return pathFromArrays(Uint8Array.from(this.tags), Float64Array.from(this.coords))
  }
}

export const pathFromArrays = (tags: Uint8Array, coords: Float64Array): PathData => {
  const chunks: Array<PathChunk> = []
  for (let start = 0; start < tags.length; start += chunkSegments) {
    const end = Math.min(tags.length, start + chunkSegments)
    chunks.push(
      new PathChunk(freshStamp(), freshStamp(), tags.slice(start, end), coords.slice(start * 6, end * 6))
    )
  }
  return new PathData(chunks)
}

export const setPoint = (path: PathData, index: number, slot: number, x: number, y: number): PathData => {
  const c = path.locate(index)
  const chunk = path.chunks[c]!
  const local = index - path.starts[c]!
  const coords = chunk.coords.slice()
  coords[local * 6 + slot * 2] = x
  coords[local * 6 + slot * 2 + 1] = y
  const chunks = path.chunks.slice()
  chunks[c] = new PathChunk(chunk.id, freshStamp(), chunk.tags, coords)
  return new PathData(chunks)
}

export const mapPath = (path: PathData, sx: number, sy: number, ox: number, oy: number): PathData => {
  const chunks = path.chunks.map((chunk) => {
    const coords = new Float64Array(chunk.coords.length)
    for (let i = 0; i < coords.length; i += 2) {
      coords[i] = ox + chunk.coords[i]! * sx
      coords[i + 1] = oy + chunk.coords[i + 1]! * sy
    }
    return new PathChunk(chunk.id, freshStamp(), chunk.tags, coords)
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
