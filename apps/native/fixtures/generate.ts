import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const web = join(here, "..", "..", "web")
const src = (path: string) => import(pathToFileURL(join(web, "src", path)).href)
const webRequire = createRequire(join(web, "package.json"))
const dep = (name: string) => import(pathToFileURL(webRequire.resolve(name)).href)

const { Effect } = await dep("effect")
const { makeElements } = await src("domain/demo.ts")
const { writeProjectFile, projectLimits } = await src("transfer/projectFile.ts")
const { openZip, readEntry } = await src("transfer/zip.ts")
const { encodeClip } = await src("stage/input/clipboard.ts")

const out = here
mkdirSync(join(out, "sample"), { recursive: true })

const png = (): Uint8Array => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3])
  return bytes
}

const sha = async (bytes: Uint8Array): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("")

const image = png()
const hash = await sha(image)
const photo = {
  id: "img",
  orderKey: "zz",
  name: "photo_1",
  type: "image",
  locked: true,
  visible: false,
  x: 1,
  y: 2,
  width: 30,
  height: 40,
  assetId: hash,
  crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
  bindable: false
}
const turned = {
  id: "turned",
  orderKey: "zzz",
  name: "turned_1",
  type: "rect",
  locked: false,
  visible: true,
  x: 40.5,
  y: -12.25,
  width: 64,
  height: 32,
  fill: "#ff000080",
  stroke: "none",
  strokeWidth: 0,
  bindable: true,
  rotation: 33.33
}
const shapes = [...makeElements(120, 7), photo, turned]

const snapshot = {
  name: "Plan B",
  canvas: { x: 0, y: 0, width: 800, height: 600, color: "#fafafa" },
  grid: { headers: ["name", "room"], rows: [["rect_1", "kitchen"], ["circle_1", ""]] },
  camera: { x: 10, y: -4, zoom: 2 },
  shapes
}

const written = await Effect.runPromise(writeProjectFile(snapshot, (key: string) => Effect.succeed(key === hash ? { bytes: image.slice().buffer } : null)))
const zipped = new Uint8Array(await written.blob.arrayBuffer())
writeFileSync(join(out, "sample.mappd"), zipped)
const archive = await Effect.runPromise(openZip(zipped, projectLimits))
for (const name of ["mappd.json", "elements.jsonl"]) {
  const bytes = await Effect.runPromise(readEntry(archive, archive.entries.get(name)))
  writeFileSync(join(out, "sample", name), bytes)
}

const assets = new Map([[hash, { bytes: image.slice().buffer, type: "image/png" }]])
const clip = encodeClip("tok-1", [...makeElements(12, 9), photo, turned], { x: 0, y: 0, width: 100, height: 50 }, "hello <b> & \"you\"", assets)
writeFileSync(join(out, "clip.json"), clip.json)
writeFileSync(join(out, "clip.html"), clip.html)
const plainShapes = makeElements(6, 11).filter((element: { rotation?: number }) => element.rotation === undefined)
const plainClip = encodeClip("tok-2", plainShapes, { x: 1, y: 2, width: 3, height: 4 }, "", new Map())
writeFileSync(join(out, "clip-plain.json"), plainClip.json)
console.log(`wrote fixtures to ${out}`)
