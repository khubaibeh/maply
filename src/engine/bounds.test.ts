import { describe, expect, it } from "vitest"
import { shapeRect } from "../domain/geometry.ts"
import type { Element } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { align, duplicate, moveBy, resizeSelection, setFields } from "./edits.ts"
import type { GestureSample } from "./session.ts"
import type { EngineCore } from "./engine.ts"
import { project, testEngine } from "./testing.ts"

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
  const engine = testEngine()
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

  it("leaves old documents with elements outside as they are", () => {
    const engine = engineWith([rect(0, 1500, 900, 100, 100)])
    expect(box(engine, "r0")).toEqual({ x: 1500, y: 900, width: 100, height: 100 })
    engine.run(setFields(["r0"], { fill: "#ff0000" }))
    expect(box(engine, "r0")).toEqual({ x: 1500, y: 900, width: 100, height: 100 })
  })
})
