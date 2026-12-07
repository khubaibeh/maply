import "fake-indexeddb/auto"
import { describe, expect, it } from "vitest"
import type { Element, PathElement } from "../../domain/model.ts"
import {
  aliasBit,
  legacyChunkSegments,
  modeName,
  PathBuilder,
  PathChunk,
  PathData,
  pathFromArrays
} from "../../domain/path/path.ts"
import { decodePage, decodePayload, encodePage, encodePayload, type Payload, refKey } from "./codec.ts"

const element = (path: PathData): PathElement => ({
  id: "p1",
  name: "path_1",
  orderKey: "a0",
  locked: false,
  visible: true,
  type: "path",
  x: 0,
  y: 0,
  path,
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 1,
  bindable: true
})

const roundTrip = (elements: ReadonlyArray<Element>, tamper?: (data: ArrayBuffer, offset: number) => ArrayBuffer) => {
  const entries: Array<readonly [{ element: string; chunk: number; version: number }, Payload]> = []
  for (const item of elements) {
    if (item.type !== "path") continue
    for (const chunk of item.path.chunks) entries.push([{ element: item.id, chunk: chunk.id, version: chunk.version }, chunk])
  }
  const packed = encodePayload(entries)
  const data = tamper === undefined ? packed.data : tamper(packed.data.slice(0), packed.entries[0]!.offset)
  const payloads = new Map<string, Payload>()
  const fault = decodePayload(1, data, packed.entries, payloads)
  if (fault !== null) return fault
  return decodePage(1, encodePage(elements, { versionOf: () => 1 }), { payload: (ref) => payloads.get(refKey(ref)) ?? null })
}

const raw = (tags: ReadonlyArray<number>, coords: ReadonlyArray<number>, meta: ReadonlyArray<number>) =>
  new PathData([new PathChunk(91_001, 91_002, Uint8Array.from(tags), Float64Array.from(coords), Uint8Array.from(meta))])

const flat = (...points: ReadonlyArray<ReadonlyArray<number>>) => points.flatMap((p) => [...p, 0, 0, 0, 0, 0, 0].slice(0, 6))

describe("path payload format", () => {
  it("keeps point modes and the seam alias through save and load", () => {
    const path = new PathBuilder()
      .moveTo(0, 0, "smooth")
      .cubicTo(10, -10, 20, -10, 30, 0, "symmetric")
      .lineTo(40, 10, "corner")
      .cubicHome(20, 20, -10, 10, 0, 0)
      .close()
      .build()
    const decoded = roundTrip([element(path)])
    if (decoded.kind !== "page") throw new Error(decoded.reason)
    const back = (decoded.elements[0] as PathElement).path
    expect(back.chunks[0]!.meta).not.toBeNull()
    expect(modeName(back.metaAt(0))).toBe("smooth")
    expect(modeName(back.metaAt(1))).toBe("symmetric")
    expect(back.metaAt(3)).toBe(aliasBit)
    expect(Array.from(back.records().coords)).toEqual(Array.from(path.records().coords))
  })

  it("loads legacy framing with no meta and a 334-record chunk", () => {
    const n = legacyChunkSegments + 10
    const tags = new Uint8Array(n).fill(1)
    tags[0] = 0
    const coords = new Float64Array(n * 6)
    for (let i = 0; i < n; i++) coords[i * 6] = i
    const path = pathFromArrays(tags, coords)
    expect(path.chunks[0]!.count).toBe(legacyChunkSegments)
    expect(path.chunks[0]!.meta).toBeNull()
    const decoded = roundTrip([element(path)])
    if (decoded.kind !== "page") throw new Error(decoded.reason)
    const back = (decoded.elements[0] as PathElement).path
    expect(back.chunks.map((chunk) => chunk.count)).toEqual([legacyChunkSegments, 10])
    expect(back.chunks[0]!.meta).toBeNull()
    expect(back.metaAt(5)).toBe(0)
  })

  it("rejects reserved flag bits and a wrong meta byte count", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(5, 5).build()
    const flagged = roundTrip([element(path)], (data, offset) => {
      new DataView(data).setUint32(offset + 4, 3, true)
      return data
    })
    expect(flagged).toMatchObject({ kind: "corrupt", reason: "flags" })
    const legacy = new PathData([new PathChunk(91_010, 91_011, Uint8Array.of(0, 1), new Float64Array(12), null)])
    const shortMeta = roundTrip([element(legacy)], (data, offset) => {
      new DataView(data).setUint32(offset + 4, 1, true)
      return data
    })
    expect(shortMeta).toMatchObject({ kind: "corrupt", reason: "framing" })
  })

  it("checks alias placement when Z sits in the next chunk", () => {
    const first = new PathChunk(91_020, 91_021, Uint8Array.of(0, 1, 1), Float64Array.from(flat([0, 0], [9, 0], [0, 0])), Uint8Array.of(1, 1, aliasBit))
    const good = new PathChunk(91_022, 91_023, Uint8Array.of(4), new Float64Array(6), Uint8Array.of(0))
    const bad = new PathChunk(91_024, 91_025, Uint8Array.of(1), Float64Array.from(flat([3, 3])), Uint8Array.of(1))
    expect(roundTrip([element(new PathData([first, good]))]).kind).toBe("page")
    expect(roundTrip([element(new PathData([first, bad]))])).toMatchObject({ reason: "alias" })
  })

  it("rejects bad grammar in new-format data", () => {
    expect(roundTrip([element(raw([1, 1], flat([0, 0], [5, 5]), [1, 1]))])).toMatchObject({ reason: "grammar" })
    expect(roundTrip([element(raw([0, 1, 4, 1], flat([0, 0], [5, 5], [], [9, 9]), [1, 1, 0, 1]))]))
      .toMatchObject({ reason: "grammar" })
  })
})

describe("turned shapes in pages", () => {
  const shapes: ReadonlyArray<Element> = [
    { id: "r1", name: "r", orderKey: "a0", locked: false, visible: true, type: "rect", x: 1.5, y: 2, width: 30, height: 10, rotation: 33.25, fill: "#112233", stroke: "#000000", strokeWidth: 2, bindable: true },
    { id: "t1", name: "t", orderKey: "a1", locked: true, visible: true, type: "text", x: 0, y: 0, width: 50, height: 20, rotation: -90, text: "Hi", fontSize: 12, fill: "#000000", bindable: false },
    { id: "i1", name: "i", orderKey: "a2", locked: false, visible: false, type: "image", x: 5, y: 5, width: 8, height: 4, rotation: 180, assetId: null, crop: { x: 0, y: 0, width: 1, height: 1 }, bindable: false },
    { id: "r2", name: "plain", orderKey: "a3", locked: false, visible: true, type: "rect", x: 0, y: 0, width: 3, height: 3, fill: "none", stroke: "none", strokeWidth: 0, bindable: false }
  ]

  it("keeps the angle through save and load and leaves plain shapes alone", () => {
    const out = roundTrip(shapes)
    if (out.kind !== "page") throw new Error(out.kind)
    expect(out.elements).toEqual(shapes)
    expect("rotation" in out.elements[3]!).toBe(false)
  })

  it("sets a flag bit that an old reader rejects", () => {
    const data = encodePage([shapes[0]!], { versionOf: () => 1 })
    const view = new DataView(data)
    const offset = view.getUint32(10 + tableBytes(view), true)
    const flags = view.getUint8(offset + 1)
    expect(flags & 16).toBe(16)
    expect((flags & ~15) !== 0).toBe(true)
  })
})

const tableBytes = (view: DataView): number => {
  let at = 10
  const size = view.getUint16(8, true)
  for (let i = 0; i < size; i++) at += 4 + view.getUint32(at, true) * 2
  return at - 10
}
