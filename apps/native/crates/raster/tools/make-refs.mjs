import { createRequire } from "node:module"
import { readFileSync, readdirSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"

const [crateDir, webDir] = process.argv.slice(2).map((p) => resolve(p))
const require = createRequire(join(process.cwd(), "index.js"))
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas")
const web = (file) => import(pathToFileURL(join(webDir, "src", file)).href)
const { RasterScene, renderTile } = await web("stage/raster/scene.ts")
const { PathBuilder } = await web("domain/path/path.ts")
const { smoothCurve } = await web("domain/demo.ts")

GlobalFonts.registerFromPath("C:/Windows/Fonts/segoeui.ttf", "system-ui")

const pad = (i) => String(i).padStart(6, "0")
const hex = (r, g, b) => `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`

const gridElements = (grid) => {
  const out = []
  for (let r = 0; r < grid.rows; r++) {
    for (let c = 0; c < grid.cols; c++) {
      const i = r * grid.cols + c
      const x = c * grid.step
      const y = r * grid.step
      const color = hex((i * 97) % 256, (i * 57) % 256, (i * 31) % 256)
      const kind = i % 3
      if (kind === 0) out.push({ type: "rect", x, y, width: 40, height: 30, fill: color, stroke: "none", strokeWidth: 0 })
      else if (kind === 1) out.push({ type: "circle", cx: x + 20, cy: y + 20, r: 20, fill: "none", stroke: color, strokeWidth: 4 })
      else out.push({ type: "path", x, y, closed: false, fill: "none", stroke: color, strokeWidth: 6, segments: [["M", 0, 0], ["L", 30, 20]] })
    }
  }
  return out
}

const pathOf = (segments) => {
  const builder = new PathBuilder()
  for (const [tag, ...v] of segments) {
    if (tag === "M") builder.moveTo(v[0], v[1])
    else if (tag === "L") builder.lineTo(v[0], v[1])
    else if (tag === "C") builder.cubicTo(v[0], v[1], v[2], v[3], v[4], v[5])
    else if (tag === "Q") builder.quadTo(v[0], v[1], v[2], v[3])
    else builder.close()
  }
  return builder.build()
}

const toElement = (spec, i) => {
  const base = { id: `e${pad(i)}`, orderKey: `k${pad(i)}`, name: `n${i}`, locked: false, visible: true }
  if (spec.type === "path" && spec.pathData !== undefined) {
    const { pathData, ...rest } = spec
    return { ...base, ...rest, path: pathData, bindable: true }
  }
  if (spec.type === "path") {
    const { segments, ...rest } = spec
    return { ...base, ...rest, path: pathOf(segments), bindable: true }
  }
  if (spec.type === "image") return { ...base, ...spec, bindable: false }
  if (spec.type === "text") return { ...base, ...spec, bindable: false }
  return { ...base, ...spec, bindable: true }
}

const starryElements = (packed) => {
  const data = new DataView(gunzipSync(packed).buffer.slice(0))
  const cell = data.getUint8(5)
  const width = data.getUint16(9, true)
  const height = data.getUint16(11, true)
  const marks = data.getUint32(13, true)
  const cols = Math.ceil(width / cell)
  const rects = cols * Math.ceil(height / cell)
  const heads = 17 + rects * 3
  let steps = 0
  for (let i = 0; i < marks; i++) steps += (data.getUint8(heads + i) & 7) - 1
  const radii = heads + marks
  const colors = radii + marks
  const xs = colors + marks * 3
  const ys = xs + marks * 2
  const dxs = ys + marks * 2
  const dys = dxs + steps
  const out = []
  for (let i = 0; i < rects; i++) {
    const x = (i % cols) * cell
    const y = Math.floor(i / cols) * cell
    out.push({
      type: "rect",
      x,
      y,
      width: Math.min(cell, width - x) + (x + cell < width ? 0.6 : 0),
      height: Math.min(cell, height - y) + (y + cell < height ? 0.6 : 0),
      fill: hex(data.getUint8(17 + i), data.getUint8(17 + rects + i), data.getUint8(17 + rects * 2 + i)),
      stroke: "none",
      strokeWidth: 0
    })
  }
  let step = 0
  for (let i = 0; i < marks; i++) {
    const knots = data.getUint8(heads + i) & 7
    const r = data.getUint8(radii + i) / 8
    const fill = hex(data.getUint8(colors + i), data.getUint8(colors + marks + i), data.getUint8(colors + marks * 2 + i))
    const x = data.getUint16(xs + i * 2, true) / 2
    const y = data.getUint16(ys + i * 2, true) / 2
    if (knots === 1) {
      out.push({ type: "circle", cx: x, cy: y, r, fill, stroke: "none", strokeWidth: 0 })
      continue
    }
    const points = [{ x: 0, y: 0 }]
    let px = 0
    let py = 0
    for (let k = 1; k < knots; k++) {
      px += data.getInt8(dxs + step) / 2
      py += data.getInt8(dys + step) / 2
      step++
      points.push({ x: px, y: py })
    }
    out.push({ type: "path", x, y, closed: false, fill: "none", stroke: fill, strokeWidth: r * 2, pathData: smoothCurve(points, false) })
  }
  return out
}

const patternImage = (size) => {
  const canvas = createCanvas(size.width, size.height)
  const ctx = canvas.getContext("2d")
  const image = ctx.createImageData(size.width, size.height)
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const o = (y * size.width + x) * 4
      image.data[o] = x * 32
      image.data[o + 1] = y * 40
      image.data[o + 2] = 128 + ((x + y) % 2) * 100
      image.data[o + 3] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  return canvas
}

const fixtures = join(crateDir, "tests", "fixtures")
for (const file of readdirSync(fixtures).filter((f) => f.endsWith(".json"))) {
  const name = file.replace(/\.json$/, "")
  const fixture = JSON.parse(readFileSync(join(fixtures, file), "utf8"))
  const specs = fixture.demo === "starry-night"
    ? starryElements(readFileSync(join(webDir, "src", "demos", "starry-night.bin")))
    : [...(fixture.grid ? gridElements(fixture.grid) : []), ...(fixture.elements ?? [])]
  const scene = new RasterScene()
  specs.forEach((spec, i) => scene.put(toElement(spec, i)))
  const images = new Map(Object.entries(fixture.images ?? {}).map(([id, size]) => [id, patternImage(size)]))
  const assets = { image: (id) => images.get(id) ?? null, size: (id) => images.get(id) ?? null }
  for (const [step, col, row] of fixture.tiles) {
    const canvas = createCanvas(512, 512)
    const ctx = canvas.getContext("2d")
    renderTile(ctx, scene, { scale: Math.pow(2, step / 2), col, row }, assets, null, [])
    const out = join(crateDir, "tests", "refs", `${name}_${step}_${col}_${row}.png`)
    writeFileSync(out, canvas.toBuffer("image/png"))
    console.log(out)
  }
}
