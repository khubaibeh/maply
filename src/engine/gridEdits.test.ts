import { describe, expect, it } from "vitest"
import { gridLimits, normalizeGrid } from "../domain/grid.ts"
import { makeElements } from "../domain/demo.ts"
import type { Element, NameGrid } from "../domain/model.ts"
import { canBind } from "../domain/model.ts"
import { applyAction, type ClipPort } from "./actions.ts"
import { EngineAction } from "../components/engineAction.ts"
import { removeElements, setFields } from "./edits.ts"
import type { EngineCore } from "./engine.ts"
import {
  addElementRows,
  addKeyRows,
  insertBlankRows,
  insertColumns,
  insertRows,
  moveRows,
  removeColumns,
  removeRows,
  renameHeader,
  replaceGrid,
  setCells,
  writeBlock
} from "./gridEdits.ts"
import { keyIssues, rowHasError, statusOf } from "./indexes/indexCore.ts"
import { rename } from "./nameEdits.ts"
import { loadedEngine } from "./testing.ts"

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

const shapes = (names: ReadonlyArray<string>): Array<Element> =>
  makeElements(names.length).map((element, i) => ({
    id: element.id,
    orderKey: element.orderKey,
    name: names[i]!,
    locked: false,
    visible: true,
    type: "rect",
    x: i * 30,
    y: 0,
    width: 20,
    height: 20,
    fill: "#000000",
    stroke: "none",
    strokeWidth: 0,
    bindable: true
  }))

const grid = (engine: EngineCore): NameGrid => engine.document.grid

const keys = (engine: EngineCore): Array<string> => grid(engine).rows.map((row) => row[0]!)

const recount = (engine: EngineCore) => {
  const keyRows = new Map<string, number>()
  for (const row of engine.document.grid.rows) keyRows.set(row[0]!, (keyRows.get(row[0]!) ?? 0) + 1)
  const bindCount = new Map<string, number>()
  const unbound = new Set<string>()
  let bindable = 0
  let live = 0
  for (const element of engine.document.byId.values()) {
    live++
    if (!element.bindable) continue
    bindable++
    if (element.name !== "") bindCount.set(element.name, (bindCount.get(element.name) ?? 0) + 1)
    if (element.name === "" || (keyRows.get(element.name) ?? 0) === 0) unbound.add(element.id)
  }
  const totals = { missing: 0, bound: 0, conflict: 0, issues: 0 }
  for (const [key, rows] of keyRows) {
    totals[key === "" ? "missing" : statusOf(bindCount.get(key) ?? 0)] += rows
    if (rowHasError(keyIssues(key, rows))) totals.issues += rows
  }
  return { keyRows, bindCount, unbound, totals, bindable, live }
}

const expectCounts = (engine: EngineCore) => {
  const want = recount(engine)
  const core = engine.indexes.core
  expect(new Map(core.keyRows)).toEqual(want.keyRows)
  expect(new Map(core.bindCount)).toEqual(want.bindCount)
  expect(new Set(core.unbound)).toEqual(want.unbound)
  expect({ ...core.rowTotals }).toEqual(want.totals)
  expect(core.bindableCount).toBe(want.bindable)
  expect(core.liveCount).toBe(want.live)
}

const random = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
}

describe("grid edits", () => {
  it("writes cells, cleans keys and skips writes that change nothing", () => {
    const engine = loadedEngine(shapes(["a", "b"]))
    engine.run(replaceGrid({ headers: ["name", "label"], rows: [["a", "x"], ["", ""]] }))
    expect(engine.run(setCells([{ row: 0, col: 0, value: " a " }])).kind).toBe("unchanged")
    engine.run(setCells([{ row: 1, col: 0, value: " b\u0007 " }, { row: 1, col: 1, value: " kept " }]))
    expect(grid(engine).rows[1]).toEqual(["b", " kept "])
    expect(engine.history.undo.at(-1)?.label).toBe("Edit cells")
    expect(engine.run(setCells([{ row: 5, col: 0, value: "x" }]))).toMatchObject({ kind: "rejected", error: { reason: { kind: "grid-range" } } })
    engine.run(setCells([{ row: 0, col: 1, value: "y" }, { row: 0, col: 1, value: "x" }]))
    expect(engine.history.undo.at(-1)?.label).toBe("Edit cells")
    expect(grid(engine).rows[0]).toEqual(["a", "x"])
  })

  it("pastes a block that grows rows and columns and undoes in one step", () => {
    const engine = loadedEngine(shapes(["a"]))
    engine.run(writeBlock(0, 0, [["a", "1"], ["b", "2", "3"]]))
    expect(grid(engine).headers).toEqual(["name", "column_2", "column_3"])
    expect(grid(engine).rows).toEqual([["a", "1", ""], ["b", "2", "3"]])
    expect(engine.history.undo).toHaveLength(1)
    engine.undo()
    expect(grid(engine)).toEqual({ headers: ["name"], rows: [] })
    expectCounts(engine)
  })

  it("adds key rows once and skips blank and known keys", () => {
    const engine = loadedEngine(shapes(["a", "b", "c d", ""]))
    engine.run(addKeyRows(["a", " a", "", "b"]))
    expect(keys(engine)).toEqual(["a", "b"])
    expect(engine.run(addKeyRows(["a", "b"])).kind).toBe("unchanged")
    engine.run(removeRows([0, 1]))
    engine.run(addElementRows(null))
    expect(keys(engine)).toEqual(["a", "b"])
    expect(engine.history.undo.at(-1)?.label).toBe("Add as rows")
  })

  it("removes, moves and inserts rows and columns but never the key column", () => {
    const engine = loadedEngine(shapes([]))
    engine.run(replaceGrid({ headers: ["name", "x"], rows: [["a", "1"], ["b", "2"], ["c", "3"], ["d", "4"]] }))
    engine.run(removeRows([3, 1]))
    expect(keys(engine)).toEqual(["a", "c"])
    expect(engine.history.undo.at(-1)?.label).toBe("Delete rows")
    engine.undo()
    expect(keys(engine)).toEqual(["a", "b", "c", "d"])
    engine.run(moveRows(0, 2, 2))
    expect(keys(engine)).toEqual(["c", "d", "a", "b"])
    engine.run(insertBlankRows(1, 2))
    expect(keys(engine)).toEqual(["c", "", "", "d", "a", "b"])
    engine.run(insertRows(0, [["z", "9", "extra"]]))
    expect(grid(engine).rows[0]).toEqual(["z", "9"])
    engine.run(insertColumns(1, ["price", ""]))
    expect(grid(engine).headers).toEqual(["name", "price", "", "x"])
    engine.run(renameHeader(0, "  "))
    expect(grid(engine).headers[0]).toBe("name")
    engine.run(renameHeader(1, "cost"))
    expect(grid(engine).headers[1]).toBe("cost")
    engine.run(removeColumns(1, 2))
    expect(grid(engine).headers).toEqual(["name", "x"])
    expect(grid(engine).rows[0]).toEqual(["z", "9"])
    engine.undo()
    expect(grid(engine).headers).toEqual(["name", "cost", "", "x"])
    const keyColumn = { kind: "rejected", error: { reason: { kind: "key-column" } } }
    expect(engine.run(removeColumns(0, 1))).toMatchObject(keyColumn)
    expect(engine.run(insertColumns(0, ["a"]))).toMatchObject(keyColumn)
    expectCounts(engine)
  })

  it("refuses edits past the grid limits and reports the problem", () => {
    const engine = loadedEngine(shapes(["a"]))
    engine.run(replaceGrid({ headers: Array.from({ length: gridLimits.columns }, (_, i) => i === 0 ? "name" : `c${i}`), rows: [] }))
    applyAction(engine, EngineAction.InsertColumns({ at: 1, headers: ["more"] }), clip)
    expect(engine.projections.get("grid").problem).toBe("columns")
    applyAction(engine, EngineAction.InsertRows({ at: 0, count: 2 }), clip)
    expect(engine.projections.get("grid").problem).toBeNull()
    applyAction(engine, EngineAction.RemoveColumns({ at: 0, count: 1 }), clip)
    expect(engine.projections.get("grid").problem).toBe("key-column")
    applyAction(engine, EngineAction.ClearGridProblem(), clip)
    expect(engine.projections.get("grid").problem).toBeNull()
    expect(engine.run(insertBlankRows(0, Math.floor(gridLimits.cells / gridLimits.columns)))).toMatchObject({
      kind: "rejected",
      error: { reason: { kind: "grid-limit", limit: "cells" } }
    })
  })

  it("holds rows past 100k while the cells fit", () => {
    const engine = loadedEngine(shapes(["a"]))
    expect(engine.run(insertBlankRows(0, 150_000)).kind).toBe("applied")
    expect(grid(engine).rows).toHaveLength(150_000)
    expect(normalizeGrid({ headers: ["name"], rows: Array.from({ length: 150_000 }, (_, i) => [`k${i}`]) }).notices).toEqual([])
  })

  it("normalizes grids at the import boundary", () => {
    const engine = loadedEngine(shapes(["a"]))
    engine.run(replaceGrid({ headers: [" ", "x"], rows: [[" a "], ["b", "1", "lost"]] }))
    expect(grid(engine)).toEqual({ headers: ["name", "x"], rows: [["a", ""], ["b", "1"]] })
    expect(normalizeGrid({ headers: [], rows: [] }).grid).toEqual({ headers: ["name"], rows: [] })
    const same: NameGrid = { headers: ["name"], rows: [["a"]] }
    expect(normalizeGrid(same).grid).toBe(same)
    const wide = normalizeGrid({ headers: Array.from({ length: 60 }, () => "c"), rows: [Array.from({ length: 60 }, () => "v")] })
    expect(wide.grid.headers).toHaveLength(gridLimits.columns)
    expect(wide.notices).toEqual([{ kind: "columns-cut", count: 10 }, { kind: "cells-cut", count: 10 }, { kind: "keys-cleaned", count: 0 }].filter((n) => n.count > 0))
  })
})

describe("binding counters", () => {
  it("tracks bound, unbound and off elements and row states", () => {
    const engine = loadedEngine(shapes(["a", "b", "b", ""]))
    const [ea, eb, eb2, blank] = engine.document.order
    engine.run(setFields([blank!], { bindable: false }))
    engine.run(replaceGrid({ headers: ["name"], rows: [["a"], ["b"], ["c"], [""], ["a"]] }))
    expect(engine.projections.get("grid").totals).toEqual({
      rows: { missing: 2, bound: 2, conflict: 1, issues: 3 },
      elements: { bound: 3, unbound: 0, off: 1 }
    })
    expect(engine.binding(ea!)).toEqual({ status: "bound", row: 0 })
    expect(engine.binding(blank!)).toEqual({ status: "off", row: -1 })
    engine.run(rename(eb2!, "d"))
    expect(engine.binding(eb2!)).toEqual({ status: "unbound", row: -1 })
    expect(engine.binding(eb!)).toEqual({ status: "bound", row: 1 })
    expectCounts(engine)
  })

  it("matches a full recount after random edits, undo and redo", () => {
    const pool = ["a", "b", "c", "d", "a b", "mappd-x", "1a", ""]
    for (const seed of [1, 2, 3, 4, 5]) {
      const rand = random(seed)
      const pick = <A>(items: ReadonlyArray<A>): A => items[Math.floor(rand() * items.length)]!
      const engine = loadedEngine(shapes(["a", "b", "c", "a", "d", "e"]))
      const snapshot = () => ({ grid: engine.document.grid, names: engine.document.order.map((id) => engine.document.byId.get(id)!.name) })
      const start = snapshot()
      for (let step = 0; step < 150; step++) {
        const order = engine.document.order
        const rows = engine.document.grid.rows.length
        const columns = engine.document.grid.headers.length
        const roll = rand()
        if (roll < 0.12 && order.length > 0) engine.run(rename(pick(order), pick(pool)))
        else if (roll < 0.2 && order.length > 0) engine.run(setFields([pick(order)], { bindable: rand() < 0.5 }))
        else if (roll < 0.24 && order.length > 2) engine.run(removeElements([pick(order)]))
        else if (roll < 0.4 && rows > 0) engine.run(setCells([{ row: Math.floor(rand() * rows), col: rand() < 0.8 ? 0 : columns - 1, value: pick(pool) }]))
        else if (roll < 0.5) engine.run(insertRows(Math.floor(rand() * (rows + 1)), [[pick(pool)], [pick(pool)]]))
        else if (roll < 0.58 && rows > 0) engine.run(removeRows([Math.floor(rand() * rows), Math.floor(rand() * rows)]))
        else if (roll < 0.64 && rows > 1) engine.run(moveRows(0, 1, rows - 1))
        else if (roll < 0.7) engine.run(writeBlock(Math.floor(rand() * (rows + 1)), 0, [[pick(pool), "x"], [pick(pool)]]))
        else if (roll < 0.74 && columns > 1) engine.run(removeColumns(1, 1))
        else if (roll < 0.78) engine.run(insertColumns(1, ["extra"]))
        else if (roll < 0.82) engine.run(addElementRows(null))
        else if (roll < 0.86) engine.run(replaceGrid({ headers: ["name"], rows: [[pick(pool)], [pick(pool)], [pick(pool)]] }))
        else if (roll < 0.94) engine.undo()
        else engine.redo()
        expectCounts(engine)
      }
      const final = snapshot()
      const depth = engine.history.undo.length
      for (let i = 0; i < depth; i++) {
        engine.undo()
        expectCounts(engine)
      }
      expect(snapshot()).toEqual(start)
      for (let i = 0; i < depth; i++) {
        engine.redo()
        expectCounts(engine)
      }
      expect(snapshot()).toEqual(final)
    }
  })

  it("puts grid edits through undo and redo with the same grid back", () => {
    const engine = loadedEngine(shapes(["a", "b"]))
    const grids: Array<NameGrid> = [grid(engine)]
    const steps = [
      replaceGrid({ headers: ["name", "x"], rows: [["a", "1"], ["b", "2"]] }),
      setCells([{ row: 0, col: 1, value: "9" }]),
      insertBlankRows(1, 1),
      writeBlock(2, 1, [["p", "q"]]),
      moveRows(0, 1, 2),
      removeRows([1]),
      renameHeader(1, "y"),
      removeColumns(1, 1),
      addKeyRows(["c"])
    ]
    for (const step of steps) {
      expect(engine.run(step).kind).toBe("applied")
      grids.push(grid(engine))
    }
    for (let i = steps.length - 1; i >= 0; i--) {
      engine.undo()
      expect(grid(engine)).toEqual(grids[i])
    }
    for (let i = 1; i <= steps.length; i++) {
      engine.redo()
      expect(grid(engine)).toEqual(grids[i])
    }
    expectCounts(engine)
  })

  it("treats only rects, circles and paths as bindable", () => {
    expect(canBind("rect") && canBind("circle") && canBind("path")).toBe(true)
    expect(canBind("text") || canBind("image")).toBe(false)
  })
})
