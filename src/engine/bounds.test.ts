import { describe, expect, it } from "vitest"
import { shapeRect } from "../domain/geometry.ts"
import type { Element } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path.ts"
import { Topology } from "../domain/pathEdit.ts"
import { addElements, align, duplicate, moveBy, resizeSelection, setCanvas, setFields } from "./edits.ts"
import type { GestureSample } from "./session.ts"
import { EngineCore } from "./engine.ts"
import { project } from "./testing.ts"

const keys = sequentialKeys(10)
const rect = (i: number, x: number, y: number, width: number, height: number): Element =>
  ({
    id: `r${i}`,
    name: `rect_${i}`,
    orderKey: keys[i]!,
    locked: false,
    visible: true,
    type: "rect",
    x,
    y,
    width,
    height,
    fill: "#888888",
    stroke: "none",
    strokeWidth: 0,
    bindable: true
  }) as Element

const sample = (x: number, y: number, extra: Partial<GestureSample> = {}): GestureSample => ({
  x,
  y,
  shift: false,
  alt: false,
  mod: false,
  ...extra
})

const frame = { x: 0, y: 0, width: 1000, height: 800, color: "#ffffff" }

const engineWith = (elements: ReadonlyArray<Element>) => {
  const engine = new EngineCore({ schedule: () => () => {} })
  const prepared = engine.prepare({ kind: "load", project: { ...project(elements), canvas: frame } }, "fresh")
  while (!prepared.step(1000)) continue
  engine.install(prepared)
  engine.setMode("ready")
  engine.setSnap(false)
  return engine
}

const box = (engine: EngineCore, id: string) => shapeRect(engine.document.byId.get(id)!)

const inside = (engine: EngineCore, id: string) => {
  const r = box(engine, id)
  const c = engine.document.canvas
  return r.x >= c.x && r.y >= c.y && r.x + r.width <= c.x + c.width && r.y + r.height <= c.y + c.height
}

describe("canvas bounds", () => {
  it("returns a corner dragged far out and back to the exact start", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 120)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 220 }, handle: "se" })
    if (started.kind !== "started") throw new Error("not started")
    for (const [x, y] of [[400, 300], [5000, 4000], [-3000, -2000], [710.3, 333.7], [300, 220]] as const) {
      engine.moveGesture(started.id, sample(x, y))
    }
    engine.commitGesture(started.id, sample(300, 220))
    expect(box(engine, "r0")).toEqual({ x: 100, y: 100, width: 200, height: 120 })
  })

  it("keeps the grabbed corner under the pointer inside the canvas", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 120)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 298, y: 218 }, handle: "se" })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(5000, 5000))
    engine.moveGesture(started.id, sample(448, 318))
    engine.commitGesture(started.id, sample(448, 318))
    expect(box(engine, "r0")).toEqual({ x: 100, y: 100, width: 350, height: 220 })
  })

  it("stops a resize at the canvas edge", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 120)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 220 }, handle: "se" })
    if (started.kind !== "started") throw new Error("not started")
    engine.commitGesture(started.id, sample(5000, 6000))
    expect(box(engine, "r0")).toEqual({ x: 100, y: 100, width: 900, height: 700 })
  })

  it("stops a uniform resize at the first edge and keeps the ratio", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 200 }, handle: "se" })
    if (started.kind !== "started") throw new Error("not started")
    engine.commitGesture(started.id, sample(5000, 5000, { shift: true }))
    const r = box(engine, "r0")
    expect(r.x + r.width).toBeLessThanOrEqual(1000)
    expect(r.y + r.height).toBeLessThanOrEqual(800)
    expect(r.width / r.height).toBeCloseTo(2, 1)
    expect(r.width).toBe(900)
  })

  it("stops a drag move at the canvas edge on both axes", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 120)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 150, y: 150 } })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(-4000, 9000))
    engine.commitGesture(started.id, sample(-4000, 9000))
    expect(box(engine, "r0")).toEqual({ x: 0, y: 680, width: 200, height: 120 })
  })

  it("lets an element outside the canvas move in but never further out", () => {
    const engine = engineWith([rect(0, 1100, 100, 100, 100)])
    engine.select({ kind: "set", ids: ["r0"] })
    engine.run(moveBy(50, 0))
    expect(box(engine, "r0").x).toBe(1100)
    engine.run(moveBy(-300, 0))
    expect(box(engine, "r0").x).toBe(800)
    engine.run(moveBy(500, 0))
    expect(box(engine, "r0").x).toBe(900)
  })

  it("clamps nudges, inspector moves and sizes, duplicates and align", () => {
    const engine = engineWith([rect(0, 900, 700, 80, 80), rect(1, 10, 10, 50, 50)])
    engine.select({ kind: "set", ids: ["r0"] })
    engine.run(moveBy(100, 100))
    expect(box(engine, "r0")).toEqual({ x: 920, y: 720, width: 80, height: 80 })
    engine.run(setFields("selection", { x: 5000 }))
    expect(inside(engine, "r0")).toBe(true)
    engine.run(resizeSelection(box(engine, "r0"), { width: 4000 }))
    expect(inside(engine, "r0")).toBe(true)
    engine.run(duplicate())
    const copy = engine.session.selection.ids[0]!
    expect(copy).not.toBe("r0")
    expect(inside(engine, copy)).toBe(true)
    engine.select({ kind: "set", ids: ["r1"] })
    engine.run(align("right"))
    expect(box(engine, "r1").x).toBe(950)
  })

  it("scales a new element larger than the canvas down with its ratio kept", () => {
    const engine = engineWith([])
    engine.run(addElements([{
      type: "rect",
      name: "big",
      locked: false,
      visible: true,
      x: -200,
      y: 50,
      width: 4000,
      height: 1000,
      fill: "#000000",
      stroke: "none",
      strokeWidth: 0,
      bindable: true
    }]))
    const id = engine.session.selection.ids[0]!
    const r = box(engine, id)
    expect(inside(engine, id)).toBe(true)
    expect(r.width / r.height).toBeCloseTo(4, 6)
    expect(r.width).toBeCloseTo(1000, 3)
  })

  it("stops a canvas shrink at the elements it held", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 120), rect(1, 2000, 100, 50, 50)])
    engine.run(setCanvas({ ...frame, width: 50, height: 50 }))
    expect(engine.document.canvas).toMatchObject({ x: 0, y: 0, width: 300, height: 220 })
    engine.run(setCanvas({ ...frame, x: 250, y: 150, width: 50, height: 70 }))
    expect(engine.document.canvas).toMatchObject({ x: 100, y: 100, width: 200, height: 120 })
  })

  it("leaves old documents with elements outside as they are", () => {
    const engine = engineWith([rect(0, 1500, 900, 100, 100)])
    expect(box(engine, "r0")).toEqual({ x: 1500, y: 900, width: 100, height: 100 })
    engine.run(setFields(["r0"], { fill: "#ff0000" }))
    expect(box(engine, "r0")).toEqual({ x: 1500, y: 900, width: 100, height: 100 })
  })
})

describe("canvas bounds for points", () => {
  it("stops a dragged knot at the canvas edge", () => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(200, 50).build()
    const engine = engineWith([{
      id: "p0",
      name: "path_0",
      orderKey: keys[0]!,
      locked: false,
      visible: true,
      type: "path",
      x: 100,
      y: 100,
      path,
      closed: false,
      fill: "none",
      stroke: "#000000",
      strokeWidth: 2,
      bindable: true
    }])
    const entered = engine.enterPoints("p0")
    if (entered.kind !== "entered") throw new Error(JSON.stringify(entered))
    const started = engine.startGesture({ kind: "anchors", at: { x: 300, y: 150 }, node: new Topology(path).allNodes()[2]!, pull: false })
    if (started.kind !== "started") throw new Error(JSON.stringify(started))
    engine.moveGesture(started.id, sample(4000, 3000))
    engine.commitGesture(started.id, sample(4000, 3000))
    const r = box(engine, "p0")
    expect(r.x + r.width).toBeLessThanOrEqual(1000.01)
    expect(r.y + r.height).toBeLessThanOrEqual(800.01)
    expect(r.x + r.width).toBeGreaterThan(990)
  })
})

const image = (i: number, x: number, y: number, width: number, height: number): Element => ({
  id: `i${i}`,
  name: `image_${i}`,
  orderKey: keys[i]!,
  locked: false,
  visible: true,
  type: "image",
  x,
  y,
  width,
  height,
  assetId: null,
  crop: { x: 0, y: 0, width: 1, height: 1 },
  bindable: false
})

describe("image ratio", () => {
  it("keeps the ratio on a corner handle drag", () => {
    const engine = engineWith([image(0, 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["i0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 200 }, handle: "se" })
    if (started.kind !== "started") throw new Error("not started")
    engine.commitGesture(started.id, sample(500, 210))
    expect(box(engine, "i0")).toEqual({ x: 100, y: 100, width: 400, height: 200 })
  })

  it("scales the other side around its middle on an edge handle drag", () => {
    const engine = engineWith([image(0, 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["i0"] })
    const started = engine.startGesture({ kind: "resize", at: { x: 300, y: 150 }, handle: "e" })
    if (started.kind !== "started") throw new Error("not started")
    engine.commitGesture(started.id, sample(500, 150))
    expect(box(engine, "i0")).toEqual({ x: 100, y: 50, width: 400, height: 200 })
  })

  it("keeps the ratio for inspector width and height", () => {
    const engine = engineWith([image(0, 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["i0"] })
    engine.run(resizeSelection(box(engine, "i0"), { width: 300 }))
    expect(box(engine, "i0")).toEqual({ x: 100, y: 100, width: 300, height: 150 })
    engine.run(resizeSelection(box(engine, "i0"), { height: 50 }))
    expect(box(engine, "i0")).toEqual({ x: 100, y: 100, width: 100, height: 50 })
  })
})
