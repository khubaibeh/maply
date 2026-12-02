import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { Element } from "../../domain/model.ts"
import { aliasBit, modeName, PathBuilder, pathFromArrays } from "../../domain/path/path.ts"
import { capPastedText, Clipboard, clipNewer, clipType, clipUnreadable, decodeClip, plainText, readClipData, readClipHtml, textSpot } from "./clipboard.ts"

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

  it("writes version 2 and keeps point modes and the seam alias", () => {
    const curved: Element = {
      ...path,
      path: new PathBuilder().moveTo(0, 0, "smooth").cubicTo(5, -5, 10, -5, 15, 0, "symmetric")
        .cubicHome(20, 5, -5, 5, 0, 0).close().build(),
      closed: true
    }
    const out = clipboard.encode("t5", [curved], box, "")
    expect((JSON.parse(out.json) as { version: number }).version).toBe(2)
    const back = decodeClip(out.json)!.elements[0]!
    if (back.type !== "path") throw new Error("not a path")
    expect(modeName(back.path.metaAt(0))).toBe("smooth")
    expect(modeName(back.path.metaAt(1))).toBe("symmetric")
    expect(back.path.metaAt(2)).toBe(aliasBit)
    expect(back.closed).toBe(true)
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

  it("rejects a bad angle and an angle on a path", () => {
    const out = JSON.parse(clipboard.encode("t9", [rect], box, "").json) as { version: number; elements: Array<Record<string, unknown>> }
    const bad = structuredClone(out)
    bad.elements[0]!.rotation = "45"
    const odd = structuredClone(out)
    odd.elements[0]!.rotation = 400
    const onPath = JSON.parse(clipboard.encode("t10", [path], box, "").json) as { elements: Array<Record<string, unknown>> }
    onPath.elements[0]!.rotation = 10
    expect(decodeClip(JSON.stringify(bad))).toBe(null)
    expect(decodeClip(JSON.stringify(odd))!.elements[0]).toMatchObject({ rotation: 40 })
    expect(decodeClip(JSON.stringify(onPath))).toBe(null)
    expect(decodeClip(JSON.stringify({ ...out, version: 4 }))).toBe(null)
  })

  it("pastes a version 1 clip with an explicit move and a final close", () => {
    const legacy = {
      kind: "mappd-clip",
      version: 1,
      token: "old",
      box,
      elements: [{
        ...path,
        closed: true,
        path: { tags: [1, 1, 1], coords: [0, 0, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, 10, 10, 0, 0, 0, 0] }
      }],
      assets: {}
    }
    const back = decodeClip(JSON.stringify(legacy))!.elements[0]!
    if (back.type !== "path") throw new Error("not a path")
    expect(Array.from(back.path.records().tags)).toEqual([0, 1, 1, 4])
    expect(back.closed).toBe(true)
  })

  it("rejects a version 2 path with a bad meta count or a broken alias", () => {
    const out = JSON.parse(clipboard.encode("t6", [path], box, "").json) as {
      elements: Array<{ path: { meta: Array<number> } }>
    }
    const short = structuredClone(out)
    short.elements[0]!.path.meta.pop()
    expect(decodeClip(JSON.stringify(short))).toBe(null)
    const alias = structuredClone(out)
    alias.elements[0]!.path.meta[1] = aliasBit
    expect(decodeClip(JSON.stringify(alias))).toBe(null)
    const reserved = structuredClone(out)
    reserved.elements[0]!.path.meta[1] = 64
    expect(decodeClip(JSON.stringify(reserved))).toBe(null)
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

  it("names a clip that does not decode, so the paste never falls back to its names", () => {
    const out = JSON.parse(clipboard.encode("t7", [path], box, "").json) as { version: number; elements: Array<{ path: { meta: Array<number> } }> }
    const reserved = structuredClone(out)
    reserved.elements[0]!.path.meta[1]! |= 8
    const data = (json: string) => ({ getData: (type: string) => (type === clipType ? json : type === "text/plain" ? "path_1" : "") })
    expect(readClipData(data(JSON.stringify(reserved)))).toEqual({ kind: "bad", notice: clipUnreadable })
    const newer = { ...structuredClone(out), version: 4 }
    expect(readClipData(data(JSON.stringify(newer)))).toEqual({ kind: "bad", notice: clipNewer })
    expect(readClipHtml('<pre data-mappd-clip="{}">path_1</pre>')).toEqual({ kind: "bad", notice: clipUnreadable })
    expect(readClipData(data(""))).toEqual({ kind: "none" })
  })

  it("writes text content as plain text, else the names", () => {
    expect(plainText([rect, note])).toBe("line one\nline two")
    expect(plainText([rect, path])).toBe("box_1\npath_1")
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
