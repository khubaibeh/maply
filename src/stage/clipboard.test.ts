import { describe, expect, it } from "vitest"
import type { Element } from "../domain/model.ts"
import { pathFromArrays } from "../domain/path.ts"
import { capPastedText, clipFromHtml, decodeClip, encodeClip, importAssets, plainText, rememberAsset, textSpot } from "./clipboard.ts"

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
  fill: "#fff",
  stroke: "#000",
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
  stroke: "#000",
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
  fill: "#111",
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

describe("clip codec", () => {
  it("round-trips shapes and paths through JSON", () => {
    const out = encodeClip("t1", [rect, path], box, plainText([rect, path]))
    const payload = decodeClip(out.json)!
    expect(payload.token).toBe("t1")
    expect(payload.elements[0]).toEqual(rect)
    const back = payload.elements[1]!
    expect(back.type).toBe("path")
    if (back.type !== "path") return
    expect(back.path.count).toBe(2)
    expect(back.path.pointAt(1, 0)).toEqual({ x: 10, y: 20 })
  })

  it("reads the clip back out of the HTML copy", () => {
    const out = encodeClip("t2", [note], box, plainText([note]))
    expect(clipFromHtml(out.html)?.elements[0]).toEqual(note)
    expect(clipFromHtml("<p>hello</p>")).toBe(null)
  })

  it("writes text content as plain text, else the names", () => {
    expect(plainText([rect, note])).toBe("line one\nline two")
    expect(plainText([rect, path])).toBe("box_1\npath_1")
  })

  it("rejects foreign or broken JSON", () => {
    expect(decodeClip("not json")).toBe(null)
    expect(decodeClip(JSON.stringify({ kind: "other" }))).toBe(null)
    const out = JSON.parse(encodeClip("t3", [rect], box, "").json) as { elements: Array<Record<string, unknown>> }
    out.elements[0]!.x = "ten"
    expect(decodeClip(JSON.stringify(out))).toBe(null)
  })

  it("carries image bytes and stores them on paste", async () => {
    rememberAsset("hash-1", Uint8Array.of(1, 2, 3).buffer, "image/png")
    const payload = decodeClip(encodeClip("t4", [image], box, "").json)!
    expect(Object.keys(payload.assets)).toEqual(["hash-1"])
    const stored: Array<number> = []
    const elements = await importAssets(payload, async (bytes) => {
      stored.push(...new Uint8Array(bytes))
      return "hash-2"
    })
    expect(stored).toEqual([1, 2, 3])
    expect(elements[0]).toMatchObject({ type: "image", assetId: "hash-2" })
  })
})

describe("text paste", () => {
  const view = { x: 0, y: 0, zoom: 1 }

  it("cuts a huge paste and keeps line breaks", () => {
    expect(capPastedText("a\r\nb\rc")).toEqual({ text: "a\nb\nc", cut: false })
    const big = capPastedText("x".repeat(60_000))
    expect(big.cut).toBe(true)
    expect(big.text.length).toBe(50_000)
  })

  it("centres a short text and puts a tall one's top-left at the pointer", () => {
    expect(textSpot({ width: 100, height: 40 }, { x: 300, y: 200 }, view, 800, 600)).toEqual({ x: 250, y: 180 })
    expect(textSpot({ width: 100, height: 4000 }, { x: 300, y: 200 }, view, 800, 600)).toEqual({ x: 300, y: 200 })
    expect(textSpot({ width: 100, height: 4000 }, null, view, 800, 600)).toEqual({ x: 350, y: 24 })
  })
})
