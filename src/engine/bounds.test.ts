import { describe, expect, it } from "vitest"
import { shapeRect } from "../domain/geometry.ts"
import type { Element } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path/path.ts"
import { Topology } from "../domain/path/pathEdit.ts"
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

describe("inspector sizes at the canvas edge", () => {
  it("stops the typed side at the edge and leaves the other side alone", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 50), rect(1, 0, 300, 80, 80)])
    engine.select({ kind: "set", ids: ["r0"] })
    engine.run(resizeSelection(box(engine, "r0"), { width: 5000 }))
    expect(box(engine, "r0")).toEqual({ x: 100, y: 100, width: 900, height: 50 })
    engine.select({ kind: "set", ids: ["r1"] })
    engine.run(resizeSelection(box(engine, "r1"), { width: 4000 }))
    expect(box(engine, "r1")).toEqual({ x: 0, y: 300, width: 1000, height: 80 })
    engine.run(resizeSelection(box(engine, "r1"), { height: 9000 }))
    expect(box(engine, "r1")).toEqual({ x: 0, y: 300, width: 1000, height: 500 })
  })

  it("stops a width typed in the fields at the edge without squashing the height", () => {
    const engine = engineWith([rect(0, 100, 100, 200, 50)])
    engine.select({ kind: "set", ids: ["r0"] })
    engine.run(setFields("selection", { width: 5000 }))
    expect(box(engine, "r0")).toEqual({ x: 100, y: 100, width: 900, height: 50 })
  })

  it("keeps an image's ratio when the typed width hits the edge", () => {
    const engine = engineWith([image(0, 100, 100, 200, 100)])
    engine.select({ kind: "set", ids: ["i0"] })
    engine.run(resizeSelection(box(engine, "i0"), { width: 5000 }))
    expect(box(engine, "i0")).toEqual({ x: 100, y: 100, width: 900, height: 450 })
  })

  it("clamps a group resize as a whole", () => {
    const engine = engineWith([rect(0, 0, 100, 100, 100), rect(1, 800, 100, 100, 100)])
    engine.select({ kind: "set", ids: ["r0", "r1"] })
    engine.run(resizeSelection({ x: 0, y: 100, width: 900, height: 100 }, { width: 1350 }))
    const a = box(engine, "r0")
    const b = box(engine, "r1")
    expect(a.x).toBe(0)
    expect(a.width).toBeCloseTo(111.111, 2)
    expect(b.x).toBeCloseTo(888.889, 2)
    expect(b.x + b.width).toBe(1000)
    expect(a.height).toBe(100)
  })

  it("keeps the ratio of more than 2,000 selected images", () => {
    const many: Array<Element> = []
    const order = sequentialKeys(2001)
    for (let i = 0; i < 2001; i++) many.push({ ...image(0, (i % 50) * 2, Math.floor(i / 50) * 2, 100, 50), id: `m${i}`, name: `image_${i}`, orderKey: order[i]! })
    const engine = engineWith(many)
    engine.select({ kind: "set", ids: many.map((e) => e.id) })
    const before = unionBox(engine, many)
    engine.run(resizeSelection(before, { width: before.width * 2 }))
    const r = box(engine, "m0")
    expect(r.width / r.height).toBeCloseTo(2, 9)
  })
})

const unionBox = (engine: EngineCore, elements: ReadonlyArray<Element>) => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const e of elements) {
    const r = box(engine, e.id)
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

describe("point nudges and fields at the canvas edge", () => {
  const knots = (engine: EngineCore) => {
    const element = engine.document.byId.get("p0")!
    if (element.type !== "path") throw new Error("not a path")
    const topo = new Topology(element.path)
    return topo.allNodes().map((node) => {
      const p = topo.point(node)
      return { x: element.x + p.x, y: element.y + p.y }
    })
  }
  const pathAt = (lastX: number) => {
    const path = new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(lastX, 50).build()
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
    } as Element])
    const entered = engine.enterPoints("p0")
    if (entered.kind !== "entered") throw new Error(JSON.stringify(entered))
    engine.selectPoints({ kind: "anchor", node: new Topology(path).allNodes()[2]!, toggle: false })
    return engine
  }

  it("stops a nudged knot at the edge and leaves the others put", () => {
    const engine = pathAt(895)
    const start = knots(engine)
    engine.nudgePoints(10, 0)
    expect(knots(engine)[2]!.x).toBe(1000)
    engine.nudgePoints(10, 0)
    engine.nudgePoints(10, 0)
    const end = knots(engine)
    expect(end[0]).toEqual(start[0])
    expect(end[1]).toEqual(start[1])
    expect(end[2]).toEqual({ x: 1000, y: start[2]!.y })
  })

  it("stops a knot typed past the edge and keeps the path's shape", () => {
    const engine = pathAt(200)
    const start = knots(engine)
    engine.setPointField({ kind: "point", x: 5000 })
    const end = knots(engine)
    expect(end[0]).toEqual(start[0])
    expect(end[1]).toEqual(start[1])
    expect(end[2]).toEqual({ x: 1000, y: start[2]!.y })
  })
})
