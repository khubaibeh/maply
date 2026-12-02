import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { emptyGrid } from "../engine/document.ts"
import { fileStem, parseProjectFile, projectLimits, type ProjectSnapshot, writeProjectFile } from "./projectFile.ts"
import { encodeShape } from "./shape.ts"
import { type Bytes, openZip, readEntry, writeZip } from "./zip.ts"

const png = (): Bytes => {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 3])
  return bytes
}

const sha = async (bytes: Bytes): Promise<string> =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("")

const image = (assetId: string, name = "image_1"): Element => ({
  id: "x",
  orderKey: "a0",
  name,
  type: "image",
  locked: true,
  visible: false,
  x: 1,
  y: 2,
  width: 30,
  height: 40,
  assetId,
  crop: { x: 0.25, y: 0, width: 0.5, height: 1 },
  bindable: false
})

const snapshot = (shapes: ReadonlyArray<Element>): ProjectSnapshot => ({
  name: "Plan B",
  canvas: { x: 0, y: 0, width: 800, height: 600, color: "#fafafa" },
  grid: { headers: ["name", "room"], rows: [["rect_1", "kitchen"]] },
  camera: { x: 10, y: -4, zoom: 2 },
  shapes
})

const store = (images: ReadonlyMap<string, Bytes>) => (hash: string) =>
  Effect.succeed(images.has(hash) ? { bytes: images.get(hash)!.slice().buffer } : null)

const bytesOf = (blob: Blob) => Effect.promise(async () => new Uint8Array(await blob.arrayBuffer()))

const never = () => Effect.succeed(false)

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.result(effect))

const zipOf = (manifest: unknown, lines = "") =>
  writeZip([
    { name: "mappd.json", parts: [new TextEncoder().encode(JSON.stringify(manifest))], method: "deflate" },
    { name: "elements.jsonl", parts: [new TextEncoder().encode(lines)], method: "deflate" }
  ]).pipe(Effect.flatMap(bytesOf))

const header = { kind: "mappd-project", format: 1, app: "test", name: "n", canvas: { x: 0, y: 0, width: 10, height: 10, color: "none" }, grid: emptyGrid, shapes: 0, images: [] }

describe("project file", () => {
  it("keeps every shape, the header and the images through a round trip", async () => {
    const bytes = png()
    const hash = await sha(bytes)
    const shapes = [...makeElements(400, 7), image(hash)]
    const out = await Effect.runPromise(
      Effect.gen(function*() {
        const written = yield* writeProjectFile(snapshot(shapes), store(new Map([[hash, bytes]])))
        expect(written.missing).toEqual([])
        return yield* parseProjectFile(yield* bytesOf(written.blob), never)
      })
    )
    expect(out.project.name).toBe("Plan B")
    expect(out.project.canvas).toEqual(snapshot([]).canvas)
    expect(out.project.grid).toEqual(snapshot([]).grid)
    expect(out.camera).toEqual({ x: 10, y: -4, zoom: 2 })
    expect(out.images.map((stored) => stored.hash)).toEqual([hash])
    expect(Array.from(out.images[0]!.bytes)).toEqual(Array.from(bytes))
    expect(out.repaired).toBe(0)
    expect(out.project.elements.map((element) => element.id)).toEqual(shapes.map((_, i) => `e${i}`))
    expect(out.project.elements.map(encodeShape)).toEqual(shapes.map(encodeShape))
    const keys = out.project.elements.map((element) => element.orderKey)
    expect([...keys].sort()).toEqual(keys)
  })

  it("writes format 2 only when a shape is turned and keeps the angle", async () => {
    const plain = makeElements(20, 3)
    const turned = plain.map((shape, i) => shape.type === "rect" && i % 2 === 0 ? { ...shape, rotation: 12.5 } : shape)
    const formats = await Effect.runPromise(
      Effect.gen(function*() {
        const out: Array<number> = []
        for (const shapes of [plain, turned]) {
          const written = yield* writeProjectFile(snapshot(shapes), store(new Map()))
          const bytes = yield* bytesOf(written.blob)
          const archive = yield* openZip(bytes, projectLimits)
          const manifest = yield* readEntry(archive, archive.entries.get("mappd.json")!)
          out.push((JSON.parse(new TextDecoder().decode(manifest)) as { format: number }).format)
          const parsed = yield* parseProjectFile(bytes, never)
          expect(parsed.project.elements.map(encodeShape)).toEqual(shapes.map(encodeShape))
        }
        return out
      })
    )
    expect(formats).toEqual([1, 2])
    expect(turned.some((shape) => shape.type === "rect" && shape.rotation === 12.5)).toBe(true)
  })

  it("names shapes without image data and relinks only images this browser holds", async () => {
    const shapes = [image("a".repeat(64), "image_1"), image("b".repeat(64), "image_2")]
    const written = await Effect.runPromise(writeProjectFile(snapshot(shapes), store(new Map())))
    expect(written.missing).toEqual(["image_1", "image_2"])
    const bytes = await Effect.runPromise(bytesOf(written.blob))
    const out = await Effect.runPromise(parseProjectFile(bytes, (hash) => Effect.succeed(hash.startsWith("a"))))
    expect(out.project.elements.map((element) => element.type === "image" ? element.assetId : "")).toEqual(["a".repeat(64), null])
  })

  it("stops on a newer format, a foreign file and a wrong shape count", async () => {
    const newer = await Effect.runPromise(zipOf({ ...header, format: 3 }))
    const foreign = await Effect.runPromise(zipOf({ kind: "other" }))
    const count = await Effect.runPromise(zipOf({ ...header, shapes: 2 }, "{}\n"))
    const reasons = await Promise.all([newer, foreign, count, new Uint8Array(64)].map((bytes) => run(parseProjectFile(bytes, never))))
    expect(reasons.map((result) => result._tag === "Failure" && "reason" in result.failure ? result.failure.reason : "ok")).toEqual([
      "newer",
      "not-project",
      "broken",
      "not-project"
    ])
  })

  it("rejects a changed image, a bad crc and an entry that unpacks past its size", async () => {
    const bytes = png()
    const hash = await sha(bytes)
    const written = await Effect.runPromise(writeProjectFile(snapshot([image(hash)]), store(new Map([[hash, bytes]]))))
    const good = await Effect.runPromise(bytesOf(written.blob))
    const at = good.findIndex((_, i) => good[i] === 0x49 && good[i + 1] === 0x48 && good[i + 2] === 0x44 && good[i + 3] === 0x52)
    const changed = good.slice()
    changed[at + 15] = 7
    const bomb = await Effect.runPromise(
      writeZip([
        { name: "mappd.json", parts: [new Uint8Array(4096)], method: "deflate" }
      ]).pipe(Effect.flatMap(bytesOf))
    )
    const view = new DataView(bomb.buffer)
    const central = bomb.length - 22 - (46 + "mappd.json".length)
    view.setUint32(central + 24, 16, true)
    const results = await Promise.all([changed, bomb].map((file) => run(parseProjectFile(file, never))))
    expect(results.map((result) => result._tag === "Failure" && "reason" in result.failure ? result.failure.reason : "ok")).toEqual([
      "broken",
      "too-big"
    ])
  })

  it("rejects duplicate entry names", async () => {
    const one = new TextEncoder().encode(JSON.stringify(header))
    const zip = await Effect.runPromise(
      writeZip([
        { name: "mappd.json", parts: [one], method: "store" },
        { name: "mappd.json", parts: [one], method: "store" }
      ]).pipe(Effect.flatMap(bytesOf))
    )
    const result = await run(parseProjectFile(zip, never))
    expect(result._tag === "Failure" && "reason" in result.failure ? result.failure.reason : "ok").toBe("broken")
  })

  it("keeps safe file names", () => {
    expect(fileStem("Plan B: v2")).toBe("Plan_B_v2")
    expect(fileStem("üï ä")).toBe("mappd-project")
    expect(fileStem("a-b_c")).toBe("a-b_c")
  })
})
