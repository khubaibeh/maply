import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { Element } from "../../domain/model.ts"
import { pathFromArrays } from "../../domain/path/path.ts"
import { Clipboard, decodeClip, plainText, readClipHtml } from "./clipboard.ts"

const base = { locked: false, visible: true }

const rect: Element = {
  ...base,
  id: "a",
  name: "box_1",
  orderKey: "a0",
  type: "rect",
  x: 10,
  y: 20,
  width: 30,
  height: 40,
  fill: "#ffffff",
  stroke: "#000000",
  strokeWidth: 1,
  bindable: true
}

const path: Element = {
  ...base,
  id: "b",
  name: "path_1",
  orderKey: "a1",
  type: "path",
  x: 5,
  y: 6,
  path: pathFromArrays(Uint8Array.of(0, 1), Float64Array.of(0, 0, 0, 0, 0, 0, 10, 20, 0, 0, 0, 0)),
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: false
}

const note: Element = {
  ...base,
  id: "c",
  name: "text_1",
  orderKey: "a2",
  type: "text",
  x: 0,
  y: 0,
  width: 50,
  height: 30,
  text: "line one\nline two",
  fontSize: 24,
  fill: "#111111",
  bindable: false
}

const image: Element = {
  ...base,
  id: "d",
  name: "image_1",
  orderKey: "a3",
  type: "image",
  x: 0,
  y: 0,
  width: 4,
  height: 4,
  assetId: "hash-1",
  crop: { x: 0, y: 0, width: 1, height: 1 },
  bindable: false
}

const box = { x: 0, y: 0, width: 100, height: 100 }

const clipboard = new Clipboard(() => "token")

describe("clip codec", () => {
  it("round-trips shapes and paths through JSON", () => {
    const out = clipboard.encode("t1", [rect, path], box, plainText([rect, path]))
    const payload = decodeClip(out.json)!
    expect(payload.token).toBe("t1")
    expect(payload.elements[0]).toEqual({ ...rect, id: "clip_0", orderKey: "" })
    const back = payload.elements[1]!
    expect(back.type).toBe("path")
    if (back.type !== "path") return
    expect(back.path.count).toBe(2)
    expect(back.path.pointAt(1, 0)).toEqual({ x: 10, y: 20 })
  })

  it("writes version 3 only for a turned shape and keeps its angle", () => {
    const turned: Element = { ...rect, rotation: 37.5 } as Element
    const plain = JSON.parse(clipboard.encode("t7", [rect], box, "").json) as { version: number }
    const out = clipboard.encode("t8", [rect, turned], box, "")
    expect(plain.version).toBe(2)
    expect((JSON.parse(out.json) as { version: number }).version).toBe(3)
    const back = decodeClip(out.json)!.elements
    expect("rotation" in back[0]!).toBe(false)
    expect(back[1]).toMatchObject({ rotation: 37.5 })
  })

  it("rejects colours, sizes, crops and font sizes the app never writes", () => {
    const clip = (element: Record<string, unknown>) => JSON.stringify({ kind: "mappd-clip", version: 2, token: "x", box, elements: [element], assets: {} })
    const good = JSON.parse(clipboard.encode("t8", [rect, note, image], box, "").json) as { elements: Array<Record<string, unknown>> }
    const [r, t, i] = good.elements as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>]
    expect(decodeClip(clip(r))).not.toBe(null)
    for (const fill of ["#fff", "red", "#FFFFFF", "url(#a)", ""]) expect(decodeClip(clip({ ...r, fill }))).toBe(null)
    expect(decodeClip(clip({ ...r, width: -1 }))).toBe(null)
    expect(decodeClip(clip({ ...r, strokeWidth: null }))).toBe(null)
    expect(decodeClip(clip({ ...t, fontSize: 0 }))).toBe(null)
    expect(decodeClip(clip({ ...t, fill: "none" }))).not.toBe(null)
    expect(decodeClip(clip({ ...i, crop: { x: 0, y: 0, width: 1.5, height: 1 } }))).toBe(null)
    expect(decodeClip(clip({ ...i, crop: { x: -0.1, y: 0, width: 1, height: 1 } }))).toBe(null)
  })

  it("reads the clip back out of the HTML copy", () => {
    const out = clipboard.encode("t2", [note], box, plainText([note]))
    const read = readClipHtml(out.html)
    expect(read.kind === "clip" ? read.payload.elements[0] : null).toEqual({ ...note, id: "clip_0", orderKey: "" })
    expect(readClipHtml("<p>hello</p>")).toEqual({ kind: "none" })
  })

  it("rejects foreign or broken JSON", () => {
    expect(decodeClip("not json")).toBe(null)
    expect(decodeClip(JSON.stringify({ kind: "other" }))).toBe(null)
    const out = JSON.parse(clipboard.encode("t3", [rect], box, "").json) as { elements: Array<Record<string, unknown>> }
    out.elements[0]!.x = "ten"
    expect(decodeClip(JSON.stringify(out))).toBe(null)
  })

  it("carries image bytes and stores them on paste", async () => {
    clipboard.remember("hash-1", Uint8Array.of(1, 2, 3).buffer, "image/png")
    const payload = decodeClip(clipboard.encode("t4", [image], box, "").json)!
    expect(Object.keys(payload.assets)).toEqual(["hash-1"])
    const stored: Array<number> = []
    const elements = await Effect.runPromise(clipboard.importAssets(payload, (bytes) =>
      Effect.sync(() => {
        stored.push(...new Uint8Array(bytes))
        return "hash-2"
      })))
    expect(stored).toEqual([1, 2, 3])
    expect(elements[0]).toMatchObject({ type: "image", assetId: "hash-2" })
  })
})
