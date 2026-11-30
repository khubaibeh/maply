import { describe, expect, it } from "vitest"
import { paintBounds, translateElement } from "../domain/geometry.ts"
import type { ChangeSet, Element } from "../domain/model.ts"
import { PathBuilder } from "../domain/path.ts"
import { chooseComposition, type ComposeInput, planLayers } from "./layers.ts"
import { makeElements, random } from "../domain/demo.ts"
import { fromPlain, toPlain } from "./draw.ts"
import { Mirror } from "./mirror.ts"
import type { ToWorker } from "./protocol.ts"
import { RasterScene, tileWorld } from "./scene.ts"
import { bucketFor, TileCache, tileKey, visibleRange } from "./tiles.ts"

const fakeBitmap = () => ({ close: () => undefined }) as unknown as ImageBitmap

const commitOf = (revision: number, changeSet: ChangeSet) => ({
  kind: "commit" as const,
  commit: {
    generation: 1,
    revision,
    changeSet,
    direction: "forward" as const,
    selection: { revision: 0, size: 0, ids: [], membership: new Set<string>(), slots: new Int32Array(0), primary: null },
    invalidated: 0
  }
})

describe("tile buckets", () => {
  it("steps by the square root of two and covers the zoom", () => {
    for (const zoom of [0.03, 0.08, 0.5, 1, 1.3, 4, 17]) {
      const bucket = bucketFor(zoom, 1)
      expect(bucket).toBeGreaterThanOrEqual(zoom - 1e-9)
      expect(bucket / Math.SQRT2).toBeLessThan(zoom + 1e-9)
    }
    expect(bucketFor(1, 2)).toBeCloseTo(2)
  })

  it("lists the tiles under the view", () => {
    const range = visibleRange({ x: 0, y: 0, zoom: 1 }, 1280, 800, 1)
    expect(range.world).toBe(512)
    expect([range.c0, range.c1, range.r0, range.r1]).toEqual([0, 2, 0, 1])
  })
})

describe("raster scene", () => {
  const elements = makeElements(4000, 11)

  it("matches a full scan and keeps paint order", () => {
    const scene = new RasterScene()
    for (const element of elements) scene.put(fromPlain(toPlain(element)))
    const rand = random(5)
    const box = new Float64Array(4)
    for (let round = 0; round < 40; round++) {
      const x = rand() * 10_000
      const y = rand() * 10_000
      const w = rand() * 3000
      const h = rand() * 3000
      const hits = scene.query(x, y, x + w, y + h, []).map((i) => scene.at(i).id)
      const expected = elements
        .filter((element) => {
          paintBounds(element, box, 0)
          return box[0]! <= x + w && box[2]! >= x && box[1]! <= y + h && box[3]! >= y
        })
        .sort((a, b) => (a.orderKey < b.orderKey ? -1 : a.orderKey > b.orderKey ? 1 : 0))
        .map((element) => element.id)
      expect(hits).toEqual(expected)
    }
  })

  it("moves elements by a matrix", () => {
    const scene = new RasterScene()
    for (const element of elements.slice(0, 10)) scene.put(element)
    const ids = elements.slice(0, 5).map((element) => element.id)
    scene.transform(ids, { a: 1, b: 0, c: 0, d: 1, e: 100, f: -50 })
    const moved = scene.byId.get(ids[0]!)!
    expect(moved).toEqual(translateElement(elements[0]!, 100, -50))
  })
})

describe("worker copy", () => {
  it("keeps chunk ids, versions and meta through the plain form", () => {
    const path = new PathBuilder().moveTo(0, 0, "smooth").cubicTo(1, 2, 3, 4, 5, 6, "symmetric").close().build()
    const element: Element = {
      id: "p",
      name: "p",
      orderKey: "a0",
      locked: false,
      visible: true,
      type: "path",
      x: 0,
      y: 0,
      path,
      closed: true,
      fill: "#000000",
      stroke: "none",
      strokeWidth: 1,
      bindable: true
    }
    const back = fromPlain(structuredClone(toPlain(element)))
    if (back.type !== "path") throw new Error("not a path")
    expect(back.path.chunks[0]!.id).toBe(path.chunks[0]!.id)
    expect(back.path.chunks[0]!.version).toBe(path.chunks[0]!.version)
    expect(Array.from(back.path.chunks[0]!.meta!)).toEqual(Array.from(path.chunks[0]!.meta!))
  })
})

describe("tile cache", () => {
  const spec = (col: number, row: number) => ({ scale: 1, col, row })
  const rect = (id: string, x: number, y: number): Element => ({
    id,
    name: id,
    orderKey: "a0",
    locked: false,
    visible: true,
    type: "rect",
    x,
    y,
    width: 10,
    height: 10,
    fill: "#000000",
    stroke: "none",
    strokeWidth: 0,
    bindable: true
  })

  it("carries tiles that no change touches", () => {
    const cache = new TileCache()
    cache.reset(1, 0)
    cache.put(0, 1, 0, spec(0, 0), fakeBitmap())
    cache.put(0, 1, 0, spec(5, 5), fakeBitmap())
    const before = rect("r", 10, 10)
    const after = rect("r", 30, 10)
    cache.invalidate(commitOf(1, { label: "Move", elements: [{ kind: "update", before, after }] }))
    cache.process(null, 0)
    expect(cache.entries.get(tileKey(0, 1, 0, 0))!.revision).toBe(0)
    expect(cache.entries.get(tileKey(0, 1, 5, 5))!.revision).toBe(1)
    expect(cache.revision).toBe(1)
  })

  it("keeps the lifted base when only lifted elements change", () => {
    const cache = new TileCache()
    cache.reset(1, 0)
    cache.put(7, 1, 0, spec(0, 0), fakeBitmap())
    const before = rect("r", 10, 10)
    const after = rect("r", 30, 10)
    cache.invalidate(commitOf(1, { label: "Move", elements: [{ kind: "update", before, after }] }))
    cache.process(new Set(["r"]), 7)
    expect(cache.entries.get(tileKey(7, 1, 0, 0))!.revision).toBe(1)
  })

  it("refuses an older tile and promotes a variant", () => {
    const cache = new TileCache()
    cache.reset(1, 3)
    expect(cache.put(0, 1, 3, spec(0, 0), fakeBitmap())).toBe(true)
    expect(cache.put(0, 1, 2, spec(0, 0), fakeBitmap())).toBe(false)
    expect(cache.put(0, 2, 3, spec(0, 0), fakeBitmap())).toBe(false)
    cache.put(-1, 1, 4, spec(0, 0), fakeBitmap())
    cache.promote(-1, 0)
    expect(cache.entries.get(tileKey(0, 1, 0, 0))!.revision).toBe(4)
    expect(cache.entries.has(tileKey(-1, 1, 0, 0))).toBe(false)
  })

  it("sizes tiles by scale", () => {
    expect(tileWorld(0.5)).toBe(1024)
  })
})

describe("mirror", () => {
  it("resets in chunks and sends certified moves as ids", () => {
    const elements = makeElements(4500, 3)
    const document = {
      generation: 1,
      revision: 0,
      byId: new Map(elements.map((element) => [element.id, element]))
    }
    const mirror = new Mirror(() => document as never)
    mirror.snapshot()
    const sent: Array<ToWorker> = []
    while (mirror.encode(1000, (message) => sent.push(message))) continue
    expect(sent[0]!.kind).toBe("reset")
    const applies = sent.filter((message) => message.kind === "apply")
    expect(applies.length).toBe(3)
    expect(applies.reduce((n, message) => n + (message.kind === "apply" ? message.put.length : 0), 0)).toBe(4500)
    expect(mirror.idle).toBe(true)
    sent.length = 0
    const matrix = { a: 1, b: 0, c: 0, d: 1, e: 5, f: 6 }
    mirror.enqueue(commitOf(1, {
      label: "Move",
      elements: elements.slice(0, 3).map((before) => ({ kind: "update", before, after: translateElement(before, 5, 6) })),
      transform: { matrix, margin: 0, members: new Int32Array([0, 1, 2]), certified: true }
    }))
    while (mirror.encode(1000, (message) => sent.push(message))) continue
    const apply = sent[0]!
    expect(apply.kind).toBe("apply")
    if (apply.kind === "apply") {
      expect(apply.transform?.ids).toEqual(elements.slice(0, 3).map((element) => element.id))
      expect(apply.put.length).toBe(0)
    }
  })
})

const base: ComposeInput = {
  plan: "none",
  liftVariant: 0,
  liftIds: null,
  transform: null,
  hold: null,
  live: null,
  edited: null,
  layer: null,
  cover: null,
  editsAlone: () => false,
  liftReady: () => true
}

const move = { matrix: { a: 1, b: 0, c: 0, d: 1, e: 5, f: 7 }, copy: false, moves: true }

describe("layer plan", () => {
  it("lifts a part of the document and keeps the whole one whole", () => {
    const ids = new Set(["a"])
    expect(planLayers({ size: 0, revision: 3, membership: ids }, 4, false)).toEqual({ kind: "none" })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 1, false)).toEqual({ kind: "all", variant: 3 })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 4, false)).toEqual({ kind: "lift", variant: 3, ids })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 4, true)).toEqual({ kind: "none" })
  })
})

describe("compose choice", () => {
  it("moves the whole set by the transform", () => {
    expect(chooseComposition({ ...base, plan: "all", transform: move })).toEqual({ kind: "moved", dx: 5, dy: 7 })
  })

  it("moves the whole set by a held offset", () => {
    const hold = { dx: 2, dy: 3, plan: "all" as const, variant: 1, revision: 1, live: false }
    expect(chooseComposition({ ...base, plan: "all", hold })).toEqual({ kind: "moved", dx: 2, dy: 3 })
  })

  it("draws a lift on the tiles only once the lift tiles are ready", () => {
    const lift = { ...base, plan: "lift" as const, liftVariant: 4, transform: move }
    expect(chooseComposition({ ...lift, liftReady: () => false }).kind).toBe("tiles")
    expect(chooseComposition(lift).kind).toBe("lift-tiles")
  })

  it("falls back to plain tiles with nothing in flight", () => {
    expect(chooseComposition(base)).toEqual({ kind: "tiles" })
  })
})
