import { Data, Effect } from "effect"
import { smoothCurve } from "../domain/demo.ts"
import { bindableByDefault, type Point } from "../domain/model.ts"
import { emptyGrid, type LoadedProject } from "../engine/document.ts"
import { nextTask } from "../persistence/install.ts"
import { withIds } from "../transfer/projectFile.ts"
import type { Shape } from "../transfer/shape.ts"
import starryNightUrl from "./starry-night.bin?url"

export type Demo = "starry-night"

const demoParam = "starry-night-demo"

export const parseDemoLink = (search: string): Demo | null =>
  new URLSearchParams(search).get(demoParam) === "true" ? "starry-night" : null

export const demoHref = (href: string, demo: Demo | null): string => {
  const url = new URL(href)
  if (demo === null) url.searchParams.delete(demoParam)
  else url.searchParams.set(demoParam, "true")
  return url.href
}

export class DemoError extends Data.TaggedError("DemoError")<{
  readonly reason: "download" | "broken"
  readonly detail: string
}> {}

const magic = [0x4d, 0x50, 0x44, 0x53]
const formatVersion = 1
const headBytes = 17
const sliceSize = 2000
const seam = 0.6
const base = { locked: false, visible: true }

const broken = (detail: string) => new DemoError({ reason: "broken", detail })

const hex = (r: number, g: number, b: number): string => `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`

const gunzip = (packed: Uint8Array<ArrayBuffer>) =>
  Effect.tryPromise({
    try: () => new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
    catch: (error) => broken(`not gzip: ${String(error)}`)
  })

interface Layout {
  readonly cell: number
  readonly width: number
  readonly height: number
  readonly background: string
  readonly cols: number
  readonly rects: number
  readonly marks: number
  readonly heads: number
  readonly radii: number
  readonly colors: number
  readonly xs: number
  readonly ys: number
  readonly dxs: number
  readonly dys: number
}

const readLayout = (data: DataView): Effect.Effect<Layout, DemoError> => {
  if (data.byteLength < headBytes) return Effect.fail(broken("too short"))
  if (magic.some((byte, i) => data.getUint8(i) !== byte)) return Effect.fail(broken("not a demo file"))
  if (data.getUint8(4) !== formatVersion) return Effect.fail(broken(`version ${data.getUint8(4)}`))
  const cell = data.getUint8(5)
  const width = data.getUint16(9, true)
  const height = data.getUint16(11, true)
  const marks = data.getUint32(13, true)
  if (cell === 0 || width === 0 || height === 0) return Effect.fail(broken("empty canvas"))
  const cols = Math.ceil(width / cell)
  const rects = cols * Math.ceil(height / cell)
  const heads = headBytes + rects * 3
  if (heads + marks > data.byteLength) return Effect.fail(broken("too short"))
  let steps = 0
  for (let i = 0; i < marks; i++) {
    const head = data.getUint8(heads + i)
    const knots = head & 7
    if (knots === 0 || head >> 3 === 0) return Effect.fail(broken(`mark ${i + 1} is not valid`))
    steps += knots - 1
  }
  const radii = heads + marks
  const colors = radii + marks
  const xs = colors + marks * 3
  const ys = xs + marks * 2
  const dxs = ys + marks * 2
  const dys = dxs + steps
  if (dys + steps !== data.byteLength) return Effect.fail(broken(`${data.byteLength} bytes, layout needs ${dys + steps}`))
  const background = hex(data.getUint8(6), data.getUint8(7), data.getUint8(8))
  return Effect.succeed({ cell, width, height, background, cols, rects, marks, heads, radii, colors, xs, ys, dxs, dys })
}

const underpaint = (data: DataView, layout: Layout, shapes: Array<Shape>): void => {
  const { cell, width, height, cols, rects } = layout
  const at = headBytes
  for (let i = 0; i < rects; i++) {
    const row = Math.floor(i / cols)
    const col = i % cols
    const x = col * cell
    const y = row * cell
    shapes.push({
      ...base,
      type: "rect",
      name: `base_r${row}_c${col}`,
      x,
      y,
      width: Math.min(cell, width - x) + (x + cell < width ? seam : 0),
      height: Math.min(cell, height - y) + (y + cell < height ? seam : 0),
      fill: hex(data.getUint8(at + i), data.getUint8(at + rects + i), data.getUint8(at + rects * 2 + i)),
      stroke: "none",
      strokeWidth: 0,
      bindable: bindableByDefault.rect
    })
  }
}

const strokes = (data: DataView, layout: Layout, shapes: Array<Shape>) =>
  Effect.gen(function*() {
    const { marks } = layout
    const dabCount = new Int32Array(32)
    const strokeCount = new Int32Array(32)
    let step = 0
    for (let i = 0; i < marks; i++) {
      if (i > 0 && i % sliceSize === 0) yield* nextTask
      const head = data.getUint8(layout.heads + i)
      const layer = head >> 3
      const knots = head & 7
      const r = data.getUint8(layout.radii + i) / 8
      const fill = hex(data.getUint8(layout.colors + i), data.getUint8(layout.colors + marks + i), data.getUint8(layout.colors + marks * 2 + i))
      const x = data.getUint16(layout.xs + i * 2, true) / 2
      const y = data.getUint16(layout.ys + i * 2, true) / 2
      if (knots === 1) {
        const name = `dab_l${layer}_${++dabCount[layer]}`
        shapes.push({ ...base, type: "circle", name, cx: x, cy: y, r, fill, stroke: "none", strokeWidth: 0, bindable: bindableByDefault.circle })
        continue
      }
      const points: Array<Point> = [{ x: 0, y: 0 }]
      let px = 0
      let py = 0
      for (let k = 1; k < knots; k++) {
        px += data.getInt8(layout.dxs + step) / 2
        py += data.getInt8(layout.dys + step) / 2
        step++
        points.push({ x: px, y: py })
      }
      shapes.push({
        ...base,
        type: "path",
        name: `stroke_l${layer}_${++strokeCount[layer]}`,
        x,
        y,
        path: smoothCurve(points, false),
        closed: false,
        fill: "none",
        stroke: fill,
        strokeWidth: r * 2,
        bindable: bindableByDefault.path
      })
    }
  })

export const parseStarryNight = (packed: Uint8Array<ArrayBuffer>): Effect.Effect<LoadedProject, DemoError> =>
  Effect.gen(function*() {
    const data = new DataView(yield* gunzip(packed))
    const layout = yield* readLayout(data)
    const shapes: Array<Shape> = []
    underpaint(data, layout, shapes)
    yield* strokes(data, layout, shapes)
    return {
      name: "starry-night",
      canvas: { x: 0, y: 0, width: layout.width, height: layout.height, color: layout.background },
      grid: emptyGrid,
      elements: withIds(shapes)
    }
  })

const download = (detail: unknown) => new DemoError({ reason: "download", detail: String(detail) })

export const loadStarryNight: Effect.Effect<LoadedProject, DemoError> = Effect.gen(function*() {
  const response = yield* Effect.tryPromise({ try: () => fetch(starryNightUrl), catch: download })
  if (!response.ok) return yield* download(`HTTP ${response.status}`)
  const bytes = yield* Effect.tryPromise({ try: () => response.arrayBuffer(), catch: download })
  return yield* parseStarryNight(new Uint8Array(bytes))
})
