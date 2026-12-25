import { paintBounds, transformElement } from "../../domain/geometry.ts"
import type { Affine, Element, Id } from "../../domain/model.ts"
import { type Assets, beginDraw, type Context2D, drawElement, setFill } from "./draw.ts"

const cellSize = 512
const bigCells = 64

export interface TileSpec {
  readonly scale: number
  readonly col: number
  readonly row: number
}

export const tilePx = 512

const tinyPx = 2

const tinyColor = (element: Element): string | null => {
  if (element.type === "image") return null
  if (element.fill !== "none") return element.fill
  if (element.type === "text") return null
  return element.stroke !== "none" && element.strokeWidth > 0 ? element.stroke : null
}

export const tileWorld = (scale: number): number => tilePx / scale

const cellKey = (r: number, c: number): number => (r + 32768) * 65536 + (c + 32768)

export class RasterScene {
  readonly byId = new Map<Id, Element>()
  readonly counts = { rebuilds: 0, patches: 0 }
  generation = 0
  revision = 0
  private sorted: Array<Element> = []
  private boxes = new Float64Array(0)
  private cells = new Map<number, Array<number>>()
  private big: Array<number> = []
  private seen = new Uint32Array(0)
  private marks = new Uint8Array(0)
  private stamp = 0
  private structural = true
  private readonly patched = new Set<Id>()
  readonly bounds = new Float64Array(4)

  reset(generation: number, revision: number): void {
    this.byId.clear()
    this.generation = generation
    this.revision = revision
    this.structural = true
    this.patched.clear()
  }

  put(element: Element): void {
    const before = this.byId.get(element.id)
    this.byId.set(element.id, element)
    if (this.structural) return
    if (before !== undefined && before.orderKey === element.orderKey) this.patched.add(element.id)
    else this.structural = true
  }

  remove(id: Id): void {
    if (this.byId.delete(id)) this.structural = true
  }

  transform(ids: ReadonlyArray<Id>, matrix: Affine): void {
    for (const id of ids) {
      const element = this.byId.get(id)
      if (element === undefined) continue
      this.byId.set(id, transformElement(element, matrix))
      if (!this.structural) this.patched.add(id)
    }
  }

  get size(): number {
    return this.byId.size
  }

  private settle(): void {
    if (this.structural || this.patched.size * 2 > this.sorted.length) this.rebuild()
    else if (this.patched.size > 0) this.patch()
    this.structural = false
    this.patched.clear()
  }

  private rebuild(): void {
    this.counts.rebuilds++
    const sorted = Array.from(this.byId.values())
    sorted.sort((a, b) =>
      a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    )
    this.sorted = sorted
    const n = sorted.length
    const boxes = new Float64Array(n * 4)
    this.boxes = boxes
    this.cells = new Map<number, Array<number>>()
    this.big = []
    for (let i = 0; i < n; i++) {
      paintBounds(sorted[i]!, boxes, i * 4)
      this.enter(i)
    }
    if (this.seen.length < n) this.seen = new Uint32Array(n)
    if (this.marks.length < n) this.marks = new Uint8Array(n)
    this.stamp = 0
    this.seen.fill(0)
    this.scanBounds()
  }

  private enter(i: number): void {
    const boxes = this.boxes
    const c0 = Math.floor(boxes[i * 4]! / cellSize)
    const c1 = Math.floor(boxes[i * 4 + 2]! / cellSize)
    const r0 = Math.floor(boxes[i * 4 + 1]! / cellSize)
    const r1 = Math.floor(boxes[i * 4 + 3]! / cellSize)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > bigCells) {
      this.big.push(i)
      return
    }
    const cells = this.cells
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const key = cellKey(r, c)
        const list = cells.get(key)
        if (list === undefined) cells.set(key, [i])
        else list.push(i)
      }
    }
  }

  private scanBounds(): void {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    const boxes = this.boxes
    const sorted = this.sorted
    for (let i = 0; i < sorted.length; i++) {
      if (!sorted[i]!.visible) continue
      if (boxes[i * 4]! < minX) minX = boxes[i * 4]!
      if (boxes[i * 4 + 1]! < minY) minY = boxes[i * 4 + 1]!
      if (boxes[i * 4 + 2]! > maxX) maxX = boxes[i * 4 + 2]!
      if (boxes[i * 4 + 3]! > maxY) maxY = boxes[i * 4 + 3]!
    }
    this.bounds[0] = minX
    this.bounds[1] = minY
    this.bounds[2] = maxX
    this.bounds[3] = maxY
  }

  private indexOf(element: Element): number {
    const sorted = this.sorted
    const key = element.orderKey
    const id = element.id
    let lo = 0
    let hi = sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const at = sorted[mid]!
      if (at.orderKey < key || (at.orderKey === key && at.id < id)) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  private patch(): void {
    this.counts.patches++
    const sorted = this.sorted
    const boxes = this.boxes
    const bounds = this.bounds
    const marks = this.marks
    const touched = new Set<number>()
    const changed = new Int32Array(this.patched.size)
    let n = 0
    let bigTouched = false
    let edge = false
    for (const id of this.patched) {
      const i = this.indexOf(this.byId.get(id)!)
      changed[n++] = i
      marks[i] = 1
      const x0 = boxes[i * 4]!
      const y0 = boxes[i * 4 + 1]!
      const x1 = boxes[i * 4 + 2]!
      const y1 = boxes[i * 4 + 3]!
      if (sorted[i]!.visible && (x0 <= bounds[0]! || y0 <= bounds[1]! || x1 >= bounds[2]! || y1 >= bounds[3]!)) edge = true
      const c0 = Math.floor(x0 / cellSize)
      const c1 = Math.floor(x1 / cellSize)
      const r0 = Math.floor(y0 / cellSize)
      const r1 = Math.floor(y1 / cellSize)
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > bigCells) {
        bigTouched = true
        continue
      }
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) touched.add(cellKey(r, c))
    }
    const cells = this.cells
    for (const key of touched) {
      const list = cells.get(key)!
      let k = 0
      for (let j = 0; j < list.length; j++) if (marks[list[j]!] !== 1) list[k++] = list[j]!
      if (k === 0) cells.delete(key)
      else list.length = k
    }
    if (bigTouched) {
      const big = this.big
      let k = 0
      for (let j = 0; j < big.length; j++) if (marks[big[j]!] !== 1) big[k++] = big[j]!
      big.length = k
    }
    for (let j = 0; j < n; j++) {
      const i = changed[j]!
      marks[i] = 0
      const element = this.byId.get(sorted[i]!.id)!
      sorted[i] = element
      paintBounds(element, boxes, i * 4)
      this.enter(i)
      if (edge || !element.visible) continue
      if (boxes[i * 4]! < bounds[0]!) bounds[0] = boxes[i * 4]!
      if (boxes[i * 4 + 1]! < bounds[1]!) bounds[1] = boxes[i * 4 + 1]!
      if (boxes[i * 4 + 2]! > bounds[2]!) bounds[2] = boxes[i * 4 + 2]!
      if (boxes[i * 4 + 3]! > bounds[3]!) bounds[3] = boxes[i * 4 + 3]!
    }
    if (edge) this.scanBounds()
  }

  query(minX: number, minY: number, maxX: number, maxY: number, out: Array<number>): Array<number> {
    this.settle()
    out.length = 0
    const stamp = ++this.stamp
    const seen = this.seen
    const boxes = this.boxes
    const test = (i: number) => {
      if (seen[i] === stamp) return
      seen[i] = stamp
      if (boxes[i * 4]! > maxX || boxes[i * 4 + 2]! < minX || boxes[i * 4 + 1]! > maxY || boxes[i * 4 + 3]! < minY) {
        return
      }
      out.push(i)
    }
    const c0 = Math.floor(minX / cellSize)
    const c1 = Math.floor(maxX / cellSize)
    const r0 = Math.floor(minY / cellSize)
    const r1 = Math.floor(maxY / cellSize)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > this.cells.size) {
      for (let i = 0; i < this.sorted.length; i++) test(i)
      return out
    }
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const list = this.cells.get(cellKey(r, c))
        if (list !== undefined) for (let k = 0; k < list.length; k++) test(list[k]!)
      }
    }
    for (const i of this.big) test(i)
    out.sort((a, b) => a - b)
    return out
  }

  at(index: number): Element {
    return this.sorted[index]!
  }

  sceneBounds(): Float64Array {
    this.settle()
    return this.bounds
  }

  draw(
    ctx: Context2D,
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    scale: number,
    assets: Assets,
    filter: ((element: Element) => boolean) | null,
    scratch: Array<number>
  ): number {
    const hits = this.query(minX, minY, maxX, maxY, scratch)
    const boxes = this.boxes
    const tiny = tinyPx / scale
    let drawn = 0
    beginDraw(ctx)
    for (let k = 0; k < hits.length; k++) {
      const i = hits[k]!
      const element = this.sorted[i]!
      if (filter !== null && !filter(element)) continue
      drawn++
      const x = boxes[i * 4]!
      const y = boxes[i * 4 + 1]!
      const w = boxes[i * 4 + 2]! - x
      const h = boxes[i * 4 + 3]! - y
      if (w < tiny && h < tiny && element.type !== "image") {
        if (!element.visible) continue
        const color = tinyColor(element)
        if (color === null) continue
        setFill(ctx, color)
        ctx.fillRect(x, y, w, h)
        continue
      }
      drawElement(ctx, element, assets, scale)
    }
    return drawn
  }
}

export const renderTile = (
  ctx: Context2D,
  scene: RasterScene,
  spec: TileSpec,
  assets: Assets,
  filter: ((element: Element) => boolean) | null,
  scratch: Array<number>
): void => {
  const world = tileWorld(spec.scale)
  const x0 = spec.col * world
  const y0 = spec.row * world
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, tilePx, tilePx)
  ctx.setTransform(spec.scale, 0, 0, spec.scale, -x0 * spec.scale, -y0 * spec.scale)
  scene.draw(ctx, x0, y0, x0 + world, y0 + world, spec.scale, assets, filter, scratch)
}

export const renderRegion = (
  ctx: Context2D,
  scene: RasterScene,
  x: number,
  y: number,
  scale: number,
  width: number,
  height: number,
  assets: Assets,
  filter: ((element: Element) => boolean) | null,
  scratch: Array<number>
): void => {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, width, height)
  ctx.setTransform(scale, 0, 0, scale, -x * scale, -y * scale)
  scene.draw(ctx, x, y, x + width / scale, y + height / scale, scale, assets, filter, scratch)
}
