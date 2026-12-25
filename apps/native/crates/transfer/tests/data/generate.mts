import { createHash } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { createRequire, registerHooks } from "node:module"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const out = process.argv[2]!
const web = process.argv[3]!
const src = (path: string) => import(pathToFileURL(join(web, "src", path)).href)
const webRequire = createRequire(join(web, "package.json"))
const dep = (name: string) => import(pathToFileURL(webRequire.resolve(name)).href)

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.endsWith(".bin?url")) return { url: new URL(specifier, context.parentURL).href, shortCircuit: true }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (url.endsWith(".bin?url")) {
      const file = new URL(url.slice(0, -4))
      const data = readFileSync(file).toString("base64")
      return { format: "module", source: `export default ${JSON.stringify(`data:application/octet-stream;base64,${data}`)}`, shortCircuit: true }
    }
    return next(url, context)
  }
})

const { Effect } = await dep("effect")
const { makeElements } = await src("domain/demo.ts")
const { writeProjectFile, sha256 } = await src("transfer/projectFile.ts")
const { encodeShape } = await src("transfer/shape.ts")
const { writeSvg } = await src("transfer/svgExport.ts")
const { encodeClip } = await src("stage/input/clipboard.ts")
const { loadStarryNight } = await src("demos/starryNight.ts")

const run = <A>(effect: unknown): Promise<A> => Effect.runPromise(effect)
const lines = (shapes: ReadonlyArray<unknown>) => shapes.map((shape) => `${JSON.stringify(encodeShape(shape))}\n`).join("")
const write = (name: string, data: string | Uint8Array) => writeFileSync(join(out, name), data)

const png = (w: number, h: number): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, w, 0, 0, 0, h])
  return bytes
}

for (const [count, seed] of [[300, 3], [400, 7], [5, 1], [12, 9]]) write(`demo-${count}-${seed}.jsonl`, lines(makeElements(count, seed)))

const starry = await run<{ name: string; canvas: unknown; elements: Array<unknown> }>(loadStarryNight)
const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")
const starryDigests: Record<string, unknown> = { name: starry.name, canvas: starry.canvas, shapes: starry.elements.length, lines: digest(lines(starry.elements)) }

const measure = { lines: (text: string) => text.split("\n"), ascent: 0.8 }
const base = { id: "x", orderKey: "a0", locked: false, visible: true }
const svgImage = png(20, 10)
const svgHash = await run<string>(sha256(svgImage))
const extras = (hash: string) => [
  { ...base, name: "note 1", type: "text", x: 3, y: 4, width: 120, height: 50, text: "a & <b> \"q\"\n\ttab\r\u0001 \\x", fontSize: 16, fill: "#112233", bindable: false },
  { ...base, name: "empty", type: "text", x: 0, y: 0, width: 10, height: 10, text: "", fontSize: 12, fill: "none", bindable: false },
  { ...base, name: "photo", type: "image", locked: true, x: 10, y: 10, width: 40, height: 20, assetId: hash, crop: { x: 0.25, y: 0.5, width: 0.001, height: 0.5 }, bindable: false },
  { ...base, name: "lost", type: "image", x: 10, y: 10, width: 40, height: 20, assetId: null, crop: { x: 0, y: 0, width: 1, height: 1 }, bindable: false },
  { ...base, name: "photo", type: "rect", x: 1, y: 1, width: 0, height: 9, fill: "none", stroke: "#000000", strokeWidth: 2, bindable: true },
  { ...base, name: "hidden", visible: false, type: "rect", x: 1, y: 1, width: 5, height: 9, fill: "none", stroke: "none", strokeWidth: 0, bindable: false }
]
const rect = (name: string, extra: Record<string, unknown> = {}) =>
  ({ ...base, name, type: "rect", x: 1, y: 2, width: 3, height: 4, fill: "#000000", stroke: "none", strokeWidth: 0, bindable: true, ...extra })
const ids = [
  rect("door_1"), rect("dup"), rect("dup"), rect("gate", { visible: false }), rect("ghost", { visible: false, bindable: false }),
  rect("bad name"), rect("mappd-x"), rect("zone&1"), rect("loose", { bindable: false }),
  { ...base, name: "label", type: "text", x: 0, y: 0, width: 10, height: 10, text: "", fontSize: 12, fill: "none", bindable: false }
]
const input = (shapes: ReadonlyArray<unknown>, background = "canvas") => ({
  name: "Plan \"B\" \\ <1>",
  canvas: { x: 0, y: 0, width: 800, height: 600, color: "#fafafa" },
  shapes,
  area: { x: -10, y: -10, width: 900, height: 700 },
  background
})
const svgText = async (name: string, shapes: ReadonlyArray<unknown>, images: ReadonlyArray<unknown>, background = "canvas") => {
  const blob = await run<Blob>(writeSvg(input(shapes, background), images, measure))
  write(name, await blob.text())
  write(name.replace(".svg", ".jsonl"), lines(shapes))
}
const stored = [{ hash: svgHash, type: "image/png", bytes: svgImage }]
await svgText("svg-all.svg", [...makeElements(300, 3), ...extras(svgHash)], stored)
await svgText("svg-five.svg", makeElements(5, 1), [])
await svgText("svg-photo.svg", extras(svgHash).slice(2, 3), stored)
await svgText("svg-ids.svg", ids, [])
starryDigests.svg = digest(await (await run<Blob>(writeSvg(input(starry.elements, "transparent"), [], measure))).text())

const projectImage = png(2, 3)
const projectHash = await run<string>(sha256(projectImage))
const image = { ...base, name: "image_1", type: "image", locked: true, visible: false, x: 1, y: 2, width: 30, height: 40, assetId: projectHash, crop: { x: 0.25, y: 0, width: 0.5, height: 1 }, bindable: false }
const snapshot = {
  name: "Plan B",
  canvas: { x: 0, y: 0, width: 800, height: 600, color: "#fafafa" },
  grid: { headers: ["name", "room"], rows: [["rect_1", "kitchen"]] },
  camera: { x: 10, y: -4, zoom: 2 },
  shapes: [...makeElements(400, 7), image]
}
const written = await run<{ blob: Blob }>(writeProjectFile(snapshot, (key: string) => Effect.succeed(key === projectHash ? { bytes: projectImage.slice().buffer } : null)))
write("project.mappd", new Uint8Array(await written.blob.arrayBuffer()))
write("project.jsonl", lines(snapshot.shapes))
const starryProject = await run<{ blob: Blob }>(writeProjectFile({ name: starry.name, canvas: starry.canvas, grid: { headers: ["name"], rows: [] }, camera: null, shapes: starry.elements }, () => Effect.succeed(null)))
const starryZip = new Uint8Array(await starryProject.blob.arrayBuffer())
const { openZip, readEntry } = await src("transfer/zip.ts")
const { projectLimits } = await src("transfer/projectFile.ts")
const archive = await run<{ entries: Map<string, unknown> }>(openZip(starryZip, projectLimits))
starryDigests.manifest = new TextDecoder().decode(await run<Uint8Array>(readEntry(archive, archive.entries.get("mappd.json"))))
starryDigests.elements = digest(await run<Uint8Array>(readEntry(archive, archive.entries.get("elements.jsonl"))))
write("starry.json", JSON.stringify(starryDigests, null, 1))

const clipShapes = makeElements(12, 9)
const clip = encodeClip("t9", clipShapes, { x: 0, y: 0, width: 100, height: 100 }, "hi", new Map([["hash-1", { bytes: Uint8Array.of(1, 2, 3).buffer, type: "image/png" }]]))
write("clip-demo.json", clip.json)
write("clip-demo.html", clip.html)
console.log(`wrote fixtures to ${out}`)
