import "fake-indexeddb/auto"
import { IDBFactory } from "fake-indexeddb"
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
import { databaseVersion, openDatabase } from "./records.ts"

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

  it("rejects reserved meta bits, a mode on Z and an alias on M", () => {
    const points = flat([0, 0], [5, 5], [])
    expect(roundTrip([element(raw([0, 1, 4], points, [1, 1 | 8, 0]))])).toMatchObject({ reason: "meta" })
    expect(roundTrip([element(raw([0, 1, 4], points, [1, 1, 2]))])).toMatchObject({ reason: "meta" })
    expect(roundTrip([element(raw([0, 1, 4], points, [aliasBit, 1, 0]))])).toMatchObject({ reason: "alias" })
  })

  it("checks alias placement across the whole path", () => {
    const home = flat([0, 0], [10, 0], [0, 0], [])
    expect(roundTrip([element(raw([0, 1, 1, 4], home, [1, 1, aliasBit, 0]))]).kind).toBe("page")
    expect(roundTrip([element(raw([0, 1, 1, 4], home, [1, aliasBit, 0, 0]))])).toMatchObject({ reason: "alias" })
    const off = flat([0, 0], [10, 0], [0, 1e-9], [])
    expect(roundTrip([element(raw([0, 1, 1, 4], off, [1, 1, aliasBit, 0]))])).toMatchObject({ reason: "alias" })
    expect(roundTrip([element(raw([0, 1, 1, 4], home, [1, 1, aliasBit | 2, 0]))])).toMatchObject({ reason: "alias" })
    expect(roundTrip([element(raw([0, 1, 1], flat([0, 0], [10, 0], [0, 0]), [1, 1, aliasBit]))]))
      .toMatchObject({ reason: "alias" })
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

  it("adds no bytes for a shape without an angle", () => {
    const plain = shapes.map((shape) => shape.type === "circle" || shape.type === "path" ? shape : (({ rotation: _, ...rest }) => rest)(shape) as Element)
    const turned = encodePage(shapes, { versionOf: () => 1 }).byteLength
    const flat = encodePage(plain, { versionOf: () => 1 }).byteLength
    expect(turned - flat).toBe(3 * 8)
  })

  it("sets a flag bit that an old reader rejects", () => {
    const data = encodePage([shapes[0]!], { versionOf: () => 1 })
    const view = new DataView(data)
    const offset = view.getUint32(10 + tableBytes(view), true)
    const flags = view.getUint8(offset + 1)
    expect(flags & 16).toBe(16)
    expect((flags & ~15) !== 0).toBe(true)
  })

  it("rejects the turn flag on a circle", () => {
    const circle: Element = { id: "c", name: "c", orderKey: "a0", locked: false, visible: true, type: "circle", cx: 0, cy: 0, r: 1, fill: "none", stroke: "none", strokeWidth: 0, bindable: false }
    const data = encodePage([circle], { versionOf: () => 1 })
    const view = new DataView(data)
    const offset = view.getUint32(10 + tableBytes(view), true)
    view.setUint8(offset + 1, view.getUint8(offset + 1) | 16)
    expect(decodePage(1, data, { payload: () => null })).toMatchObject({ kind: "corrupt", reason: "tag" })
  })
})

const tableBytes = (view: DataView): number => {
  let at = 10
  const size = view.getUint16(8, true)
  for (let i = 0; i < size; i++) at += 4 + view.getUint32(at, true) * 2
  return at - 10
}

describe("database version", () => {
  it("waits on a blocked open, settles once and clears the notice", async () => {
    const factory = new IDBFactory()
    const old = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open("fence", 1)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    const notices: Array<boolean> = []
    const results: Array<IDBDatabase | Error> = []
    const opened = new Promise<void>((resolve) => {
      openDatabase(factory, "fence", (result) => {
        results.push(result)
        resolve()
      }, (waiting) => {
        notices.push(waiting)
        if (waiting) setTimeout(() => old.close(), 5)
      })
    })
    await opened
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(notices).toEqual([true, false])
    expect(results.length).toBe(1)
    const db = results[0] as IDBDatabase
    expect(db.version).toBe(databaseVersion)
    expect(databaseVersion).toBe(3)
    db.close()
  })

  it("closes a late success after a cancel", async () => {
    const factory = new IDBFactory()
    const old = await new Promise<IDBDatabase>((resolve) => {
      const request = factory.open("late", 1)
      request.onsuccess = () => resolve(request.result)
    })
    const results: Array<unknown> = []
    let cancel = () => {}
    const blocked = new Promise<void>((resolve) => {
      cancel = openDatabase(factory, "late", (result) => results.push(result), (waiting) => {
        if (waiting) resolve()
      })
    })
    await blocked
    cancel()
    old.close()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(results).toEqual([])
    const again = await new Promise<IDBDatabase>((resolve) => {
      openDatabase(factory, "late", (result) => resolve(result as IDBDatabase))
    })
    expect(again.version).toBe(3)
    again.close()
  })
})
