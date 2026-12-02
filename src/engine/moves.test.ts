import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { anchorX, anchorY, paintBounds, placeElement, shapeRect, translateElement } from "../domain/geometry.ts"
import type { Element, ElementChange, Id } from "../domain/model.ts"
import { type Command, planned } from "./commands.ts"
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

  it("charges history for the old places a move keeps for an exact undo", () => {
    const placed = (offset: number) => makeElements(size, 18).map((element, i) => placeElement(element, i + offset, i * 2 + offset))
    const exact = loadedEngine(placed(0))
    allSelected(exact)
    exact.run(moveBy(1, 2))
    const plain = exact.history.undo[exact.history.undo.length - 1]!.structuralBytes
    const engine = loadedEngine(placed(0.1))
    allSelected(engine)
    engine.run(moveBy(0.2, 0.7))
    const kept = engine.history.undo[engine.history.undo.length - 1]!.structuralBytes
    expect(kept - plain).toBeGreaterThanOrEqual(size * 16)
    engine.run(moveBy(0.2, 0.7))
    expect(engine.history.retainedBytes).toBeGreaterThanOrEqual(size * 32)
  })

  it("charges the kept places of every step when nudges coalesce", () => {
    const engine = loadedEngine(makeElements(size, 19).map((element, i) => placeElement(element, i + 0.1, i + 0.3)))
    allSelected(engine)
    engine.run(moveBy(0.2, 0.7, "nudge"))
    engine.run(moveBy(0.2, 0.7, "nudge"))
    expect(engine.history.undo).toHaveLength(1)
    expect(engine.history.undo[0]!.structuralBytes).toBeGreaterThanOrEqual(size * 32)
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
    for (const element of Array.from(start.values()).slice(0, 300)) expect(findable(engine, element)).toBe(true)
    engine.redo()
    expect(snapshot(engine)).toEqual(after)
    for (const element of Array.from(after.values()).slice(300, 600)) expect(findable(engine, element)).toBe(true)
    engine.undo()
    for (const element of Array.from(start.values()).slice(600, 900)) expect(findable(engine, element)).toBe(true)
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

  it("merges a nudge of a small selection with a nudge of a large one, in both orders", () => {
    for (const largeFirst of [true, false]) {
      const engine = loadedEngine(makeElements(size, 25).map((element, i) => placeElement(element, 100 + i, 100 + i * 2)))
      const start = snapshot(engine)
      const few = engine.document.order.slice(0, 40)
      const nudgeAll = () => {
        allSelected(engine)
        expect(engine.run(moveBy(-3, 2, "nudge")).kind).toBe("applied")
      }
      const nudgeFew = () => {
        engine.select({ kind: "set", ids: few })
        expect(engine.run(moveBy(5, -1, "nudge")).kind).toBe("applied")
      }
      if (largeFirst) {
        nudgeAll()
        nudgeFew()
      } else {
        nudgeFew()
        nudgeAll()
      }
      expect(engine.history.undo).toHaveLength(1)
      const after = new Map(Array.from(start, ([id, element]) => [id, translateElement(element, few.includes(id) ? 2 : -3, few.includes(id) ? 1 : 2)]))
      expect(snapshot(engine)).toEqual(after)
      engine.undo()
      expect(snapshot(engine)).toEqual(start)
      engine.redo()
      expect(snapshot(engine)).toEqual(after)
      engine.undo()
      expect(snapshot(engine)).toEqual(start)
    }
  })

  it("keeps a small nudge apart when its undo would not round trip", () => {
    const base = makeElements(size, 26).map((element, i) => placeElement(element, i === 0 ? 0.1 : 100 + i, 100 + i))
    expect(0.1 + 0.2 - 0.2).not.toBe(0.1)
    const engine = loadedEngine(base)
    const start = snapshot(engine)
    engine.select({ kind: "set", ids: base.slice(0, 40).map((element) => element.id) })
    engine.run(moveBy(0.2, 0, "nudge"))
    allSelected(engine)
    engine.run(moveBy(1, 1, "nudge"))
    expect(engine.history.undo).toHaveLength(2)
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

  it("reads each element with its moved anchor and keeps the move unbuilt", () => {
    const engine = loadedEngine(makeElements(size, 20))
    const start = snapshot(engine)
    allSelected(engine)
    engine.run(moveBy(4, -3))
    const at = new Float64Array(2)
    for (const [id, element] of start) {
      expect(engine.document.placed(id, at, 0)).toBe(element)
      expect([at[0], at[1]]).toEqual([anchorX(element) + 4, anchorY(element) - 3])
    }
    expect(engine.document.placed("missing", at, 0)).toBeUndefined()
    engine.undo()
    for (const [id, element] of engine.document.byId) expect(element).toBe(start.get(id))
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

const replacement = (engine: EngineCore) => {
  const gone = Array.from(engine.document.byId.values()).slice(0, shiftFloor + 50)
  const fresh = gone.map((element): Element => ({ ...translateElement(element, 5, 5), id: `${element.id}_n` }))
  return { gone, fresh }
}

describe("large replaces", () => {
  it("finds the added elements of a change that also removes as many, through undo and redo", () => {
    const engine = loadedEngine(makeElements(size + 2500, 23))
    const start = snapshot(engine)
    const { gone, fresh } = replacement(engine)
    const elements: Array<ElementChange> = [
      ...gone.map((before): ElementChange => ({ kind: "remove", before })),
      ...fresh.map((after): ElementChange => ({ kind: "add", after }))
    ]
    const replace: Command = () => planned({ changeSet: { label: "Replace", elements }, selectionAfter: { kind: "none" } })
    expect(engine.run(replace).kind).toBe("applied")
    for (const element of fresh.slice(0, 300)) expect(findable(engine, element)).toBe(true)
    for (const element of gone.slice(0, 100)) expect(findable(engine, element)).toBe(false)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
    for (const element of gone.slice(0, 300)) expect(findable(engine, element)).toBe(true)
    for (const element of fresh.slice(0, 100)) expect(findable(engine, element)).toBe(false)
    engine.redo()
    for (const element of fresh.slice(300, 600)) expect(findable(engine, element)).toBe(true)
    for (const element of gone.slice(100, 200)) expect(findable(engine, element)).toBe(false)
  })

  it("finds the added elements of a remote patch that also removes as many", () => {
    const engine = loadedEngine(makeElements(size + 2500, 24))
    const { gone, fresh } = replacement(engine)
    engine.setMode("read-only")
    expect(engine.applyRemote(engine.document.generation, { elements: fresh, removed: gone.map((element) => element.id) }).kind)
      .toBe("installed")
    for (const element of fresh.slice(0, 600)) expect(findable(engine, element)).toBe(true)
    for (const element of gone.slice(0, 100)) expect(findable(engine, element)).toBe(false)
  })
})

const sample = (x: number, y: number) => ({ x, y, shift: false, alt: false, mod: false })

const drag = (engine: EngineCore, dx: number, dy: number) => {
  engine.setSnap(false)
  const started = engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })
  if (started.kind !== "started") throw new Error("not started")
  engine.moveGesture(started.id, sample(dx, dy))
  return engine.commitGesture(started.id, sample(dx, dy))
}

const lastChange = (engine: EngineCore) => engine.history.undo[engine.history.undo.length - 1]!.changeSet

describe("large drags", () => {
  it("records a slot move that undoes to the same objects and redoes to equal values", () => {
    const base = makeElements(size, 21).map((element, i): Element =>
      i % 3 === 0 && element.type === "rect" ? { ...element, x: 0.1 + i, y: 0.7 + i } : element
    )
    const engine = loadedEngine(base)
    const start = snapshot(engine)
    allSelected(engine)
    const box = unionBox(start.values())
    expect(drag(engine, 40.3, 25.6).kind).toBe("applied")
    const dx = Math.round(box.x + 40.3) - box.x
    const dy = Math.round(box.y + 25.6) - box.y
    const change = lastChange(engine)
    expect(change.elements).toHaveLength(0)
    expect(change.moves).toHaveLength(1)
    expect(change.moves![0]!.dx).toBe(dx)
    expect(change.moves![0]!.dy).toBe(dy)
    expect(change.transform?.certified).toBe(true)
    const moved = shifted(start, [[dx, dy]])
    expect(snapshot(engine)).toEqual(moved)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
    engine.redo()
    expect(snapshot(engine)).toEqual(moved)
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("undoes an unread drag to the same element objects", () => {
    const engine = loadedEngine(makeElements(size, 24))
    const start = snapshot(engine)
    allSelected(engine)
    expect(drag(engine, 40, 25).kind).toBe("applied")
    engine.undo()
    for (const [id, element] of engine.document.byId) expect(element).toBe(start.get(id))
  })

  it("clamps at the canvas edge like the per-element path", () => {
    const engine = loadedEngine(makeElements(size, 22))
    const start = snapshot(engine)
    allSelected(engine)
    const box = unionBox(start.values())
    const frame = engine.document.canvas
    expect(drag(engine, 50_000, -50_000).kind).toBe("applied")
    const dx = frame.x + frame.width - (box.x + box.width)
    const dy = frame.y - box.y
    const change = lastChange(engine)
    expect(change.elements).toHaveLength(0)
    expect(change.moves![0]!.dx).toBeCloseTo(dx, 9)
    expect(change.moves![0]!.dy).toBeCloseTo(dy, 9)
    expect(snapshot(engine)).toEqual(shifted(start, [[change.moves![0]!.dx, change.moves![0]!.dy]]))
    for (const element of engine.document.byId.values()) {
      const r = shapeRect(element)
      expect(r.x + r.width).toBeLessThanOrEqual(frame.x + frame.width + 1e-6)
      expect(r.y).toBeGreaterThanOrEqual(frame.y - 1e-6)
    }
    engine.undo()
    expect(snapshot(engine)).toEqual(start)
  })

  it("keeps one change per element below the floor", () => {
    const engine = loadedEngine(makeElements(size, 23))
    engine.select({ kind: "set", ids: engine.document.order.slice(0, 100) })
    expect(drag(engine, 30, 20).kind).toBe("applied")
    const change = lastChange(engine)
    expect(change.moves).toBeUndefined()
    expect(change.elements).toHaveLength(100)
  })
})
