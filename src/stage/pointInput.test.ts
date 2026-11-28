import { describe, expect, it } from "vitest"
import type { PathElement } from "../domain/model.ts"
import { sequentialKeys } from "../domain/order.ts"
import { PathBuilder } from "../domain/path.ts"
import { loadedEngine } from "../engine/testing.ts"
import { pressPoints } from "./pointInput.ts"

const element: PathElement = {
  id: "p0",
  name: "path_1",
  orderKey: sequentialKeys(1)[0]!,
  locked: false,
  visible: true,
  type: "path",
  x: 0,
  y: 0,
  path: new PathBuilder().moveTo(0, 0).lineTo(100, 0).lineTo(200, 50).build(),
  closed: false,
  fill: "none",
  stroke: "#000000",
  strokeWidth: 2,
  bindable: true
}

const editing = () => {
  const engine = loadedEngine([element])
  if (engine.enterPoints("p0").kind !== "entered") throw new Error("no entry")
  return engine
}

const press = (double: boolean, mods: { shift?: boolean; alt?: boolean } = {}) => ({
  at: { x: 100, y: 0 },
  touch: false,
  shift: mods.shift ?? false,
  alt: mods.alt ?? false,
  double
})

describe("anchor double press", () => {
  it("acts as a plain press, so a quick click and drag still moves the anchor", () => {
    const engine = editing()
    const first = pressPoints(engine, press(false))
    if (first.kind !== "start") throw new Error(first.kind)
    first.before()
    const second = pressPoints(engine, press(true))
    expect(second.kind).toBe("start")
    if (second.kind !== "start") return
    expect(second.intent).toMatchObject({ kind: "anchors", node: 1, pull: false })
  })

  it("does nothing with Shift or Alt, so it never toggles or converts", () => {
    const engine = editing()
    expect(pressPoints(engine, press(true, { shift: true })).kind).toBe("done")
    expect(pressPoints(engine, press(true, { alt: true })).kind).toBe("done")
    expect(engine.session.points.marks.anchors).toEqual([])
  })
})
