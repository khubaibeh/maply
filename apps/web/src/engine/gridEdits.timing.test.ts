import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import type { NameGrid } from "../domain/model.ts"
import { setFields } from "./edits.ts"
import { replaceGrid, setCells } from "./gridEdits.ts"
import { plainGrid } from "./gridView.ts"
import { loadedEngine } from "./testing.ts"

const timed = (label: string, run: () => void): number => {
  const start = performance.now()
  run()
  const spent = performance.now() - start
  console.log(`${label}: ${spent.toFixed(1)} ms`)
  return spent
}

describe("grid at scale", () => {
  it("binds 100k rows to 50k elements and keeps single edits cheap", () => {
    const elements = makeElements(50_000, 3)
    const engine = loadedEngine(elements)
    const rows: Array<Array<string>> = []
    for (let i = 0; i < 100_000; i++) rows.push([i < elements.length ? elements[i]!.name : `extra_${i}`, String(i % 97)])
    const grid: NameGrid = { headers: ["name", "floor"], rows }
    const load = timed("replace grid, 100k rows", () => engine.run(replaceGrid(grid)))
    const generation = engine.document.generation
    const edit = timed("edit one key", () => engine.run(setCells([{ row: 0, col: 0, value: "moved" }])))
    engine.select({ kind: "all" })
    const all = timed("turn off bindable on 50k", () => engine.run(setFields("selection", { bindable: false })))
    expect(engine.projections.get("grid").totals.elements.bound).toBe(0)
    const back = timed("undo bindable", () => engine.undo())
    const sorted = timed("sort 100k rows", () => engine.gridRows({ generation, ...plainGrid, sort: { col: 1, dir: "asc" }, start: 0, count: 50, colStart: 0, colCount: 2 }))
    const missing = timed("missing filter", () => engine.gridRows({ generation, ...plainGrid, filter: "missing", start: 0, count: 50, colStart: 0, colCount: 2 }))
    const window = engine.gridRows({ generation, ...plainGrid, filter: "missing", start: 0, count: 50, colStart: 0, colCount: 2 })!
    const bindable = elements.filter((element) => element.bindable).length
    expect(window.total).toBe(100_000 - bindable + 1)
    expect(engine.projections.get("grid").totals.rows.bound).toBe(bindable - 1)
    expect(load).toBeLessThan(600)
    expect(edit).toBeLessThan(30)
    expect(all + back).toBeLessThan(1500)
    expect(sorted).toBeLessThan(800)
    expect(missing).toBeLessThan(150)
  })
})
