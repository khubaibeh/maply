import { describe, expect, it } from "vitest"
import { makeElements } from "../../domain/demo.ts"
import { paintBounds, shapeRect } from "../../domain/geometry.ts"
import type { Element, Id } from "../../domain/model.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { setFields, shiftFloor } from "../../engine/edits.ts"
import type { SnapIndex } from "../../engine/indexes/indexes.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { shiftBoxes, TileCache } from "../compose/tiles.ts"
import { Mirror } from "./mirror.ts"
import type { FromWorker } from "./protocol.ts"
import { RasterCore } from "./raster.ts"
import { RasterScene } from "./scene.ts"

const scale = 0.5
const world = 1024
const span = 10

const fakeBitmap = (): ImageBitmap => ({ close: () => {}, width: 512, height: 512 }) as ImageBitmap

const sample = (x: number, y: number) => ({ x, y, shift: false, alt: false, mod: false })

const drag = (engine: EngineCore, dx: number, dy: number) => {
  engine.setSnap(false)
  const started = engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })
  if (started.kind !== "started") throw new Error("not started")
  engine.moveGesture(started.id, sample(dx, dy))
  return engine.commitGesture(started.id, sample(dx, dy))
}

type Box = readonly [number, number, number, number]

const paintUnion = (elements: Iterable<Element>): Box => {
  const box = new Float64Array(4)
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const element of elements) {
    paintBounds(element, box, 0)
    x0 = Math.min(x0, box[0]!)
    y0 = Math.min(y0, box[1]!)
    x1 = Math.max(x1, box[2]!)
    y1 = Math.max(y1, box[3]!)
  }
  return [x0, y0, x1, y1]
}

const tilesUnder = (boxes: ReadonlyArray<Box>): Set<string> => {
  const out = new Set<string>()
  for (const [x0, y0, x1, y1] of boxes) {
    for (let row = Math.floor(y0 / world); row <= Math.floor(y1 / world); row++) {
      for (let col = Math.floor(x0 / world); col <= Math.floor(x1 / world); col++) out.add(`${col},${row}`)
    }
  }
  return out
}

const rig = (elements: ReadonlyArray<Element>) => {
  const engine = loadedEngine(elements)
  const posted: Array<FromWorker> = []
  const core = new RasterCore((message) => posted.push(message))
  const mirror = new Mirror(() => engine.document, () => performance.now())
  const tiles = new TileCache()
  tiles.reset(engine.document.generation, engine.document.revision)
  for (let row = 0; row < span; row++) {
    for (let col = 0; col < span; col++) {
      tiles.put(0, engine.document.generation, engine.document.revision, { scale, col, row }, fakeBitmap())
    }
  }
  engine.onScene((change) => {
    mirror.enqueue(change)
    tiles.invalidate(change, shiftBoxes(change, (slots) => engine.indexes.core.measure(slots)))
  })
  const pump = () => {
    while (!mirror.idle) mirror.encode(1000, (message) => core.handle(message))
  }
  mirror.snapshot()
  pump()
  let job = 0
  let held: { readonly build: number; readonly snap: SnapIndex } | null = null
  const snap = (have = held?.build ?? 0): SnapIndex => {
    core.handle({ kind: "snap", job: ++job, selectionRevision: engine.session.selection.revision, have })
    const reply = posted.pop()!
    if (reply.kind !== "snap") throw new Error("no snap reply")
    const built = reply.snap ??
      (held !== null && held.build === reply.build
        ? { ...held.snap, revision: reply.revision, selectionRevision: reply.selectionRevision }
        : null)
    if (built === null) throw new Error("reuse of a snap the main side does not hold")
    held = { build: reply.build, snap: built }
    expect(engine.installSnap(built)).toBe(true)
    return built
  }
  const staleTiles = (): Set<string> => {
    tiles.process(null, 0)
    const out = new Set<string>()
    for (const entry of tiles.entries.values()) {
      if (entry.revision !== tiles.revision) out.add(`${entry.spec.col},${entry.spec.row}`)
      entry.revision = tiles.revision
    }
    return out
  }
  return { engine, core, pump, snap, staleTiles }
}

const sameAsRebuild = (scene: RasterScene): void => {
  const fresh = new RasterScene()
  for (const element of scene.byId.values()) fresh.put(element)
  const rects: ReadonlyArray<Box> = [[-1e6, -1e6, 1e6, 1e6], [0, 0, 3000, 3000], [2500, 1200, 6100, 5200], [5000, 5000, 5001, 5001]]
  for (const [x0, y0, x1, y1] of rects) {
    const got = scene.query(x0, y0, x1, y1, []).map((i) => scene.at(i).id)
    const want = fresh.query(x0, y0, x1, y1, []).map((i) => fresh.at(i).id)
    expect(got).toEqual(want)
  }
  const order: Array<Id> = []
  const want: Array<Id> = []
  for (let i = 0; i < scene.size; i++) {
    order.push(scene.at(i).id)
    want.push(fresh.at(i).id)
  }
  expect(order).toEqual(want)
  expect(Array.from(scene.sceneBounds())).toEqual(Array.from(fresh.sceneBounds()))
}

const blockOf = (elements: ReadonlyArray<Element>): Array<Id> =>
  elements.filter((element) => {
    const r = shapeRect(element)
    return r.x + r.width < 4000 && r.y + r.height < 5000
  }).map((element) => element.id)

describe("drop and undo of a large block", () => {
  it("patches the worker scene, reuses the snap index and stales only tiles under the block", () => {
    const elements = makeElements(14_000, 31)
    const block = blockOf(elements)
    expect(block.length).toBeGreaterThanOrEqual(shiftFloor)
    const { engine, core, pump, snap, staleTiles } = rig(elements)
    engine.select({ kind: "set", ids: block })
    const selection = engine.session.selection
    core.handle({ kind: "lift", variant: selection.revision, ids: selection.ids })
    const first = snap()
    core.scene.sceneBounds()
    const rebuilds = core.scene.counts.rebuilds
    const builds = core.counts.snapBuilds
    const home = paintUnion(block.map((id) => engine.document.byId.get(id)!))

    expect(drag(engine, 1500, 1000).kind).toBe("applied")
    const change = engine.history.undo[engine.history.undo.length - 1]!.changeSet
    expect(change.elements).toHaveLength(0)
    const { dx, dy } = change.moves![0]!
    const away: Box = [home[0] + dx, home[1] + dy, home[2] + dx, home[3] + dy]
    const allowed = tilesUnder([home, away])
    expect(allowed.size).toBeLessThan(span * span / 2)
    pump()
    const dropped = staleTiles()
    expect(dropped.size).toBeGreaterThan(0)
    for (const key of dropped) expect(allowed).toContain(key)
    const afterDrop = snap()
    core.scene.sceneBounds()
    sameAsRebuild(core.scene)

    engine.undo()
    pump()
    const undone = staleTiles()
    expect(undone.size).toBeGreaterThan(0)
    for (const key of undone) expect(allowed).toContain(key)
    const afterUndo = snap()
    core.scene.sceneBounds()
    sameAsRebuild(core.scene)

    expect(core.scene.counts.rebuilds).toBe(rebuilds)
    expect(core.scene.counts.patches).toBe(2)
    expect(core.counts.snapBuilds).toBe(builds)
    expect(core.counts.snapReuses).toBe(2)
    expect(afterDrop.xs).toBe(first.xs)
    expect(afterUndo.revision).toBe(engine.document.revision)

    const order: Array<Id> = []
    for (let i = 0; i < core.scene.size; i++) order.push(core.scene.at(i).id)
    expect(order).toEqual(engine.document.order)
    const rebuilt = snap(0)
    expect(core.counts.snapBuilds).toBe(builds + 1)
    expect(Array.from(rebuilt.xs)).toEqual(Array.from(first.xs))
    expect(Array.from(rebuilt.ys)).toEqual(Array.from(first.ys))
  })

  it("builds the snap index again when a change reaches an element it holds", () => {
    const elements = makeElements(3000, 32)
    const { engine, core, pump, snap } = rig(elements)
    const block = elements.slice(0, 50).map((element) => element.id)
    engine.select({ kind: "set", ids: block })
    const selection = engine.session.selection
    core.handle({ kind: "lift", variant: selection.revision, ids: selection.ids })
    snap()
    engine.run(setFields([elements[100]!.id], { fill: "#123456" }))
    pump()
    snap()
    expect(core.counts.snapBuilds).toBe(2)
    expect(core.counts.snapReuses).toBe(0)
  })

  it("builds the snap index again when the selection is not lifted, so it holds the selected elements", () => {
    const elements = makeElements(3000, 33)
    const { engine, core, pump, snap } = rig(elements)
    engine.select({ kind: "set", ids: elements.slice(0, 50).map((element) => element.id) })
    snap()
    engine.run(setFields("selection", { fill: "#123456" }))
    pump()
    snap()
    expect(core.counts.snapBuilds).toBe(2)
    expect(core.counts.snapReuses).toBe(0)
  })
})
