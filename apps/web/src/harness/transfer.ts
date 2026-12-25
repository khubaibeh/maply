import { Duration, Effect } from "effect"
import { makeTurnedElements as makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { defaultCanvas, emptyGrid } from "../engine/document.ts"
import { beginDraw, drawElement, noAssets } from "../stage/raster/draw.ts"
import { browserMeasure } from "../transfer/measure.ts"
import { parseProjectFile, writeProjectFile } from "../transfer/projectFile.ts"
import { writeSvg } from "../transfer/svgExport.ts"
import { parseSvg } from "../transfer/svgImport.ts"

const timed = <A, E>(effect: Effect.Effect<A, E>) =>
  Effect.map(Effect.timed(effect), ([elapsed, value]) => [value, Duration.toMillis(elapsed)] as const)

const bytes = (blob: Blob) => Effect.map(Effect.promise(() => blob.arrayBuffer()), (buffer) => new Uint8Array(buffer))

const context2d = (canvas: OffscreenCanvas) => Effect.orDie(Effect.fromNullishOr(canvas.getContext("2d")))

export const transfer = (count: number, seed: number) =>
  Effect.gen(function*() {
    const shapes = makeElements(count, seed)
    const canvas = { ...defaultCanvas, width: 11_000, height: 11_000 }
    const [written, projectWrite] = yield* timed(
      writeProjectFile({ name: "harness", canvas, grid: emptyGrid, camera: null, shapes }, () => Effect.succeed(null))
    )
    const [project, projectRead] = yield* timed(
      Effect.flatMap(bytes(written.blob), (data) => parseProjectFile(data, () => Effect.succeed(false)))
    )
    const [svg, svgWrite] = yield* timed(
      Effect.suspend(() => writeSvg({ name: "harness", canvas, shapes, area: canvas, background: "canvas" }, [], browserMeasure()))
    )
    const [back, svgRead] = yield* timed(Effect.flatMap(bytes(svg), (data) => parseSvg(data, () => Effect.succeed(false))))
    return {
      projectBytes: written.blob.size,
      projectWrite,
      projectRead,
      svgBytes: svg.size,
      svgWrite,
      svgRead,
      same: project.project.elements.length === count && back.shapes.length === count
    }
  }).pipe(Effect.orDie)

const sampleShapes = (): Array<Element> => {
  const base = { orderKey: "a0", locked: false, visible: true }
  return [
    ...makeElements(160, 5, 760),
    {
      ...base,
      id: "s1",
      name: "note",
      type: "text",
      x: 40,
      y: 40,
      width: 220,
      height: 80,
      text: "Plan & notes for the west wing",
      fontSize: 18,
      fill: "#1a1a1a",
      bindable: false
    },
    { ...base, id: "s2", name: "line", type: "rect", x: 300, y: 40, width: 0, height: 120, fill: "none", stroke: "#aa0000", strokeWidth: 3, bindable: true },
    {
      ...base,
      id: "s3",
      name: "photo",
      type: "image",
      x: 500,
      y: 300,
      width: 120,
      height: 90,
      assetId: null,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      bindable: false
    }
  ]
}

const pixels = (source: CanvasImageSource, width: number, height: number) =>
  Effect.map(context2d(new OffscreenCanvas(width, height)), (ctx) => {
    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(source, 0, 0)
    return ctx.getImageData(0, 0, width, height).data
  })

const decoded = (svg: Blob) =>
  Effect.acquireUseRelease(
    Effect.sync(() => URL.createObjectURL(svg)),
    (url) =>
      Effect.promise(async () => {
        const image = new Image()
        image.src = url
        await image.decode()
        return image
      }),
    (url) => Effect.sync(() => URL.revokeObjectURL(url))
  )

export const svgMatch = Effect.gen(function*() {
  const shapes = sampleShapes()
  const canvas = { x: 0, y: 0, width: 800, height: 520, color: "#fdfdf8" }
  const drawn = new OffscreenCanvas(canvas.width, canvas.height)
  const ctx = yield* context2d(drawn)
  ctx.fillStyle = canvas.color
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  beginDraw(ctx)
  for (const shape of shapes) drawElement(ctx, shape, noAssets, 1)
  const svg = yield* writeSvg({ name: "match", canvas, shapes, area: canvas, background: "canvas" }, [], browserMeasure())
  const image = yield* decoded(svg)
  const a = yield* pixels(drawn, canvas.width, canvas.height)
  const b = yield* pixels(image, canvas.width, canvas.height)
  let off = 0
  let ink = 0
  for (let i = 0; i < a.length; i += 4) {
    if (Math.abs(a[i] - b[i]) > 64 || Math.abs(a[i + 1] - b[i + 1]) > 64 || Math.abs(a[i + 2] - b[i + 2]) > 64) off++
    if (a[i] !== 0xfd || a[i + 1] !== 0xfd || a[i + 2] !== 0xf8) ink++
  }
  const area = canvas.width * canvas.height
  return { off: off / area, ink: ink / area }
}).pipe(Effect.orDie)
