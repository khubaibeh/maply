import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { anchorX, anchorY, paintBounds, shapeRect, translateElement } from "../domain/geometry.ts"
import type { Element, Id } from "../domain/model.ts"
import { moveBy, removeElements, rename, shiftFloor } from "./edits.ts"
import type { EngineCore } from "./engine.ts"
import { loadedEngine } from "./testing.ts"

const size = shiftFloor + 500

const snapshot = (engine: EngineCore): Map<Id, Element> => new Map(engine.document.byId)

const shifted = (from: ReadonlyMap<Id, Element>, steps: ReadonlyArray<readonly [number, number]>) =>
  new Map(Array.from(from, ([id, element]) => [id, steps.reduce((e, [dx, dy]) => translateElement(e, dx, dy), element)]))

const unionBox = (elements: Iterable<Element>) => {
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity
  for (const element of elements) {
    const r = shapeRect(element)
    x0 = Math.min(x0, r.x)
    y0 = Math.min(y0, r.y)
    x1 = Math.max(x1, r.x + r.width)
    y1 = Math.max(y1, r.y + r.height)
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

const allSelected = (engine: EngineCore) => {
  engine.select({ kind: "all" })
  expect(engine.session.selection.size).toBe(engine.document.byId.size)
}

describe("large group moves", () => {
  it("moves every element by the exact stepwise amount", () => {
    const engine = loadedEngine(makeElements(size, 11))
    const start = snapshot(engine)
    allSelected(engine)
    const steps = [[0.1, -0.3], [-0.7, 0.2]] as const
    for (const [dx, dy] of steps) expect(engine.run(moveBy(dx, dy)).kind).toBe("applied")
    expect(engine.history.undo[engine.history.undo.length - 1]!.changeSet.elements).toHaveLength(0)
    expect(snapshot(engine)).toEqual(shifted(start, steps))
    expect(engine.projections.get("selection").box).toEqual(unionBox(engine.document.byId.values()))
  })

  it("undoes to the same element objects and redoes to equal values", () => {
    const engine = loadedEngine(makeElements(size, 12))
    const start = snapshot(engine)
    allSelected(engine)
    engine.run(moveBy(3, -2))
    const moved = shifted(start, [[3, -2]])
    engine.undo()
    for (const [id, element] of engine.document.byId) expect(element).toBe(start.get(id))
    engine.redo()
    expect(snapshot(engine)).toEqual(moved)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("restores exact values when a step does not round trip", () => {
    const base = makeElements(size, 13).map((element, i): Element =>
      i % 3 === 0 && element.type === "rect" ? { ...element, x: 0.1 + i, y: 0.7 + i } : element
    )
    const engine = loadedEngine(base)
    const start = snapshot(engine)
    allSelected(engine)
    engine.run(moveBy(0.2, 0.1))
    expect(engine.document.byId.get(base[0]!.id)).toEqual(translateElement(start.get(base[0]!.id)!, 0.2, 0.1))
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("merges coalesced nudges into one entry that undoes and redoes", () => {
    const engine = loadedEngine(makeElements(size, 14))
    const start = snapshot(engine)
    allSelected(engine)
    const steps = [[0.5, 0], [0.25, -1], [-2, 0.75], [1, 1]] as const
    for (const [dx, dy] of steps) expect(engine.run(moveBy(dx, dy, "nudge")).kind).toBe("applied")
    expect(engine.history.undo).toHaveLength(1)
    const after = shifted(start, steps)
    expect(snapshot(engine)).toEqual(after)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
    engine.redo()
    expect(snapshot(engine)).toEqual(after)
  })

  it("keeps coalesced nudges of different selections apart and undoes both", () => {
    const engine = loadedEngine(makeElements(size + 2500, 15))
    const start = snapshot(engine)
    allSelected(engine)
    engine.run(moveBy(1, 0, "nudge"))
    engine.select({ kind: "set", ids: engine.document.order.slice(0, shiftFloor + 10) })
    engine.run(moveBy(0, 1, "nudge"))
    engine.undo()
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("edits a moved element and undoes back through the move", () => {
    const engine = loadedEngine(makeElements(size, 16))
    const start = snapshot(engine)
    allSelected(engine)
    engine.run(moveBy(5, 5))
    const id = engine.document.order[7]!
    engine.run(rename(id, "renamed"))
    expect(engine.document.byId.get(id)).toEqual({ ...translateElement(start.get(id)!, 5, 5), name: "renamed" })
    engine.undo()
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("picks, searches and measures at the moved place", () => {
    const engine = loadedEngine(makeElements(size, 17))
    allSelected(engine)
    engine.run(moveBy(-40, 25))
    engine.flush()
    const target = Array.from(engine.document.byId.values()).find((e) => e.type === "rect" && e.fill !== "none")!
    const box = new Float64Array(4)
    paintBounds(target, box, 0)
    const found: Array<Id> = []
    engine.queryRect({ x: box[0]!, y: box[1]!, width: box[2]! - box[0]!, height: box[3]! - box[1]! }, found)
    expect(found).toContain(target.id)
    const hit = engine.pickAt({ x: anchorX(target) + 0.5, y: anchorY(target) + 0.5 }, 0)
    expect(hit).not.toBeNull()
    engine.select({ kind: "set", ids: [target.id] })
    expect(engine.projections.get("selection").box).toEqual(shapeRect(target))
  })
})

const findable = (engine: EngineCore, element: Element): boolean => {
  const box = new Float64Array(4)
  paintBounds(element, box, 0)
  const found: Array<Id> = []
  engine.queryRect({ x: box[0]!, y: box[1]!, width: box[2]! - box[0]!, height: box[3]! - box[1]! }, found)
  return found.includes(element.id)
}

describe("large deletes", () => {
  it("undoes and redoes a delete of a large selection and finds every element again", () => {
    const engine = loadedEngine(makeElements(size, 21))
    const start = snapshot(engine)
    allSelected(engine)
    expect(engine.run(removeElements()).kind).toBe("applied")
    expect(engine.document.byId.size).toBe(0)
    expect(engine.session.selection.size).toBe(0)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
    for (const element of Array.from(start.values()).slice(0, 300)) expect(findable(engine, element)).toBe(true)
    engine.redo()
    expect(engine.document.byId.size).toBe(0)
    const sample = Array.from(start.values())[5]!
    expect(engine.pickAt({ x: anchorX(sample), y: anchorY(sample) }, 2)).toBeNull()
    engine.undo()
    for (const element of Array.from(start.values()).slice(300, 600)) expect(findable(engine, element)).toBe(true)
  })

  it("finds moved elements after a delete and its undo", () => {
    const engine = loadedEngine(makeElements(size, 22))
    allSelected(engine)
    engine.run(moveBy(12, -7))
    const moved = snapshot(engine)
    engine.run(removeElements())
    engine.undo()
    expect(snapshot(engine)).toEqual(moved)
    for (const element of Array.from(moved.values()).slice(0, 400)) expect(findable(engine, element)).toBe(true)
  })
})
