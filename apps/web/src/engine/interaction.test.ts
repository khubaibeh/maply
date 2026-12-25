import { describe, expect, it } from "vitest"
import type { Element } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { duplicate } from "./edits.ts"
import { loadedEngine } from "./testing.ts"

const keys = sequentialKeys(10)
const rect = (i: number, x: number, y: number, width: number, height: number, extra: Partial<Element> = {}): Element =>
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
    ...extra
  }) as Element

const sample = (x: number, y: number, extra: { shift?: boolean; alt?: boolean; mod?: boolean } = {}) => ({
  x,
  y,
  shift: extra.shift ?? false,
  alt: extra.alt ?? false,
  mod: extra.mod ?? false
})

describe("copy names", () => {
  it("gives every duplicate its own name", () => {
    const engine = loadedEngine([rect(0, 0, 0, 10, 10), rect(1, 20, 0, 10, 10)])
    engine.select({ kind: "set", ids: ["r0", "r1"] })
    engine.run(duplicate())
    const names = [...engine.document.byId.values()].map((element) => element.name)
    expect(new Set(names).size).toBe(names.length)
    expect(names.length).toBe(4)
  })
})

describe("settle before busy", () => {
  it("lets the stage commit a released gesture before an edit", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50), rect(1, 100, 0, 50, 50)])
    engine.setSnap(false)
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    engine.moveGesture(started.id, sample(30, 10))
    let calls = 0
    const detach = engine.attachStage(undefined, () => {
      calls++
      engine.commitGesture(started.id, sample(30, 10))
    })
    expect(engine.undo().kind).toBe("applied")
    expect(calls).toBe(1)
    const back = engine.document.byId.get("r0")!
    expect(back.type === "rect" && back.x).toBe(0)
    detach()
  })

  it("stays busy while the gesture is still held", () => {
    const engine = loadedEngine([rect(0, 0, 0, 50, 50)])
    engine.select({ kind: "set", ids: ["r0"] })
    const started = engine.startGesture({ kind: "move", at: { x: 10, y: 10 } })
    if (started.kind !== "started") throw new Error("not started")
    const detach = engine.attachStage(undefined, () => {})
    const outcome = engine.select({ kind: "none" })
    expect(outcome.kind === "rejected" && outcome.error.kind).toBe("busy")
    engine.cancelGesture(started.id)
    detach()
  })
})
