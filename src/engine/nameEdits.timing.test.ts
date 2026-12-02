import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import { fixNames } from "./nameEdits.ts"
import { loadedEngine } from "./testing.ts"

const broken = (count: number, errors: number): Array<Element> =>
  makeElements(count, 5).map((element, i) =>
    i % (count / errors) !== 0 ? element : { ...element, name: i % 3 === 0 ? `room ${i}` : i % 3 === 1 ? "dup" : `mappd-${i}` }
  )

describe("fix names at scale", () => {
  it("fixes 10k errors among 50k elements in one quick step", () => {
    const engine = loadedEngine(broken(50_000, 10_000))
    expect(engine.indexes.core.issueCount).toBe(10_000)
    const start = performance.now()
    const outcome = engine.run(fixNames(null))
    const spent = performance.now() - start
    console.log(`fix names, 10k errors of 50k: ${spent.toFixed(0)} ms`)
    expect(outcome.kind).toBe("applied")
    expect(engine.indexes.core.issueCount).toBe(0)
    expect(engine.history.undo).toHaveLength(1)
    const undo = performance.now()
    engine.undo()
    console.log(`undo fix names: ${(performance.now() - undo).toFixed(0)} ms`)
    expect(engine.indexes.core.issueCount).toBe(10_000)
    expect(spent).toBeLessThan(400)
  })
})
