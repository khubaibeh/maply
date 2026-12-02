import { describe, expect, it } from "vitest"
import { hitElement, paintBounds } from "../../domain/geometry.ts"
import type { Id, Rect } from "../../domain/model.ts"
import { addElements, moveBy, removeElements, rotateBy, setFields, setRotation } from "../edits.ts"
import type { EngineCore } from "../engine.ts"
import { buildIndex, type IndexInput } from "./indexes.ts"
import { loadedEngine } from "../testing.ts"
import { makeElements, random } from "../../domain/demo.ts"

const box = new Float64Array(4)

const bruteSearch = (engine: EngineCore, rect: Rect): Array<Id> => {
  const out: Array<Id> = []
  for (const element of engine.document.byId.values()) {
    paintBounds(element, box, 0)
    if (box[0]! > rect.x + rect.width || box[2]! < rect.x || box[1]! > rect.y + rect.height || box[3]! < rect.y) {
      continue
    }
    out.push(element.id)
  }
  return out.sort()
}

const brutePick = (engine: EngineCore, x: number, y: number, tolerance: number): Id | null => {
  const order = engine.document.order
  for (let i = order.length - 1; i >= 0; i--) {
    const element = engine.document.byId.get(order[i]!)!
    if (hitElement(element, x, y, tolerance)) return element.id
  }
  return null
}

const check = (engine: EngineCore, rand: () => number, rounds = 12) => {
  const into: Array<Id> = []
  for (let q = 0; q < rounds; q++) {
    const rect = { x: rand() * 10_000 - 500, y: rand() * 10_000 - 500, width: rand() * 1500, height: rand() * 1500 }
    engine.queryRect(rect, into)
    expect(into.slice().sort()).toEqual(bruteSearch(engine, rect))
  }
  for (let q = 0; q < rounds; q++) {
    const x = rand() * 10_000
    const y = rand() * 10_000
    expect(engine.pickAt({ x, y }, 2)).toEqual(brutePick(engine, x, y, 2))
  }
}

const pickSome = (engine: EngineCore, rand: () => number, max: number): Array<Id> => {
  const order = engine.document.order
  const ids = new Set<Id>()
  const n = 1 + Math.floor(rand() * max)
  for (let i = 0; i < n; i++) ids.add(order[Math.floor(rand() * order.length)]!)
  return Array.from(ids)
}

describe("indexes", () => {
  it("match a brute-force scan through groups, forest, undo and installs", () => {
    const rand = random(7)
    const engine = loadedEngine(makeElements(3000, 3))
    let pending: IndexInput | null = null
    check(engine, rand)
    for (let step = 0; step < 400; step++) {
      const roll = rand()
      if (roll < 0.3) {
        engine.select({ kind: "set", ids: pickSome(engine, rand, rand() < 0.2 ? 2000 : 50) })
        engine.run(moveBy(rand() * 400 - 200, rand() * 400 - 200))
      } else if (roll < 0.4) {
        engine.select({ kind: "set", ids: pickSome(engine, rand, 30) })
        engine.run(setFields("selection", { width: 10 + rand() * 50, strokeWidth: 1 + Math.floor(rand() * 5) }))
      } else if (roll < 0.47) {
        engine.run(addElements([{
          type: "rect",
          name: "added",
          locked: false,
          visible: true,
          x: rand() * 10_000,
          y: rand() * 10_000,
          width: 40,
          height: 40,
          fill: "#000000",
          stroke: "none",
          strokeWidth: 1,
          bindable: true
        }]))
      } else if (roll < 0.52) {
        engine.select({ kind: "set", ids: pickSome(engine, rand, 20) })
        engine.run(removeElements())
      } else if (roll < 0.72) {
        engine.undo()
      } else if (roll < 0.82) {
        engine.redo()
      } else if (roll < 0.9) {
        pending ??= engine.indexInput()
      } else if (pending !== null) {
        engine.installIndex({ ...buildIndex(pending), generation: engine.document.generation })
        pending = null
      } else {
        engine.select({ kind: "set", ids: pickSome(engine, rand, 40) })
        const started = engine.startGesture({ kind: "move", at: { x: 0, y: 0 } })
        if (started.kind === "started") {
          engine.moveGesture(started.id, { x: 30, y: -12, shift: false, alt: false, mod: true })
          engine.commitGesture(started.id, { x: 55, y: -20, shift: false, alt: false, mod: true })
        }
      }
      check(engine, rand, 4)
      expect(engine.indexes.forest.length).toBeLessThanOrEqual(4)
      expect(engine.indexes.groups.filter((g) => g !== null).length).toBeLessThanOrEqual(16)
    }
  }, 20_000)

  it("match a brute-force scan with turned shapes through turns, moves and undo", () => {
    const rand = random(17)
    const engine = loadedEngine(makeElements(3000, 3).map((element, i) =>
      element.type !== "circle" && element.type !== "path" && i % 2 === 0 ? { ...element, rotation: (i % 170) + 5 } : element
    ))
    check(engine, rand)
    for (let step = 0; step < 200; step++) {
      const roll = rand()
      engine.select({ kind: "set", ids: pickSome(engine, rand, rand() < 0.1 ? 2500 : 30) })
      if (roll < 0.3) engine.run(rotateBy(rand() * 360 - 180))
      else if (roll < 0.45) engine.run(setRotation("selection", rand() < 0.3 ? 0 : rand() * 360 - 180))
      else if (roll < 0.6) engine.run(moveBy(rand() * 400 - 200, rand() * 400 - 200))
      else if (roll < 0.7) engine.run(setFields("selection", { width: 10 + rand() * 50 }))
      else if (roll < 0.85) engine.undo()
      else engine.redo()
      check(engine, rand, 4)
    }
  }, 20_000)

  it("moves 50k elements with one affine group and no tree build", () => {
    const engine = loadedEngine(makeElements(50_000, 11, 9_000))
    engine.select({ kind: "all" })
    const base = engine.indexes.base
    const start = performance.now()
    const outcome = engine.run(moveBy(120, 40))
    const elapsed = performance.now() - start
    expect(outcome.kind).toBe("applied")
    expect(engine.indexes.base).toBe(base)
    expect(engine.indexes.forest.length).toBe(0)
    expect(engine.indexes.groups.filter((g) => g !== null).length).toBe(1)
    console.log(`50k move commit: ${elapsed.toFixed(1)} ms`)
    check(engine, random(5), 6)
    engine.undo()
    expect(engine.indexes.groups.filter((g) => g !== null).length).toBe(0)
    check(engine, random(6), 6)
  })

  it("replays an install catch-up within the cost cap", () => {
    const engine = loadedEngine(makeElements(50_000, 12))
    const rand = random(9)
    const input = engine.indexInput()
    for (let i = 0; i < 12; i++) {
      engine.select({ kind: "set", ids: pickSome(engine, rand, 40) })
      engine.run(rand() < 0.5 ? moveBy(5, 5) : setFields("selection", { width: 33 }))
    }
    const built = { ...buildIndex(input), generation: engine.document.generation }
    expect(engine.indexes.replayCost).toBeLessThanOrEqual(engine.indexes.limits.replayWeight)
    const start = performance.now()
    expect(engine.installIndex(built)).toBe("installed")
    const elapsed = performance.now() - start
    console.log(`install replay of 12 commits: ${elapsed.toFixed(2)} ms`)
    check(engine, rand, 6)
  })

  it("drops twice over the cap, then replays in slices", () => {
    const engine = loadedEngine(makeElements(20_000, 13))
    const rand = random(10)
    const input = engine.indexInput()
    for (let i = 0; i < 30; i++) {
      engine.select({ kind: "set", ids: pickSome(engine, rand, 100) })
      engine.run(setFields("selection", { width: 10 + i }))
    }
    const built = () => ({ ...buildIndex(input), generation: engine.document.generation })
    expect(engine.installIndex(built())).toBe("over-cap")
    expect(engine.installIndex(built())).toBe("over-cap")
    expect(engine.indexes.pending).not.toBeNull()
    let slices = 0
    while (engine.indexes.pending !== null) {
      engine.replayIndex(1)
      slices++
    }
    expect(slices).toBeGreaterThan(0)
    check(engine, rand, 8)
  })

  it("builds a 50k tree within budget", () => {
    const engine = loadedEngine(makeElements(50_000, 14))
    const input = engine.indexInput()
    const start = performance.now()
    buildIndex(input)
    console.log(`50k STR build: ${(performance.now() - start).toFixed(1)} ms`)
  })
})

describe("search limit", () => {
  it("stops once the limit is reached and resets for the next search", () => {
    const engine = loadedEngine(makeElements(3000, 5))
    const all = { x: -1000, y: -1000, width: 20_000, height: 20_000 }
    const into: Array<Id> = []
    engine.queryRect(all, into, 50)
    expect(into.length).toBe(50)
    engine.queryRect(all, into)
    expect(into.length).toBe(3000)
  })
})
