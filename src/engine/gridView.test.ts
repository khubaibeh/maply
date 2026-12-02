import { describe, expect, it } from "vitest"
import { EngineAction } from "../components/engineAction.ts"
import { readBinding, readGridPage, readRows } from "../queries/views.ts"
import { applyAction, type ClipPort } from "./actions.ts"
import { makeElements } from "../domain/demo.ts"
import type { Element } from "../domain/model.ts"
import type { EngineCore } from "./engine.ts"
import { replaceGrid, setCells } from "./gridEdits.ts"
import { type GridQuery, keySuggestion, plainGrid } from "./gridView.ts"
import { rename } from "./nameEdits.ts"
import { loadedEngine } from "./testing.ts"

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

const listed = (engine: EngineCore, query: Partial<GridQuery> = {}, start = 0, count = 100) =>
  engine.gridRows({ generation: engine.document.generation, ...plainGrid, ...query, start, count, colStart: 0, colCount: 10 })!

const keysOf = (engine: EngineCore, query: Partial<GridQuery> = {}) => listed(engine, query).rows.map((row) => row.cells[0])

describe("grid rows", () => {
  const setup = () => {
    const engine = loadedEngine(shapes(["a", "b", "b", "seat_10"]))
    engine.run(replaceGrid({
      headers: ["name", "floor"],
      rows: [["seat_2", "2"], ["a", "1"], ["b", "10"], ["", "x"], ["seat_10", "3"], ["a b", "1"]]
    }))
    return engine
  }

  it("serves rows with status, issues and holder count", () => {
    const engine = setup()
    const window = listed(engine)
    expect(window.total).toBe(6)
    expect(window.rows.map((row) => [row.index, row.status, row.holders])).toEqual([
      [0, "missing", 0],
      [1, "bound", 1],
      [2, "conflict", 2],
      [3, "missing", 0],
      [4, "bound", 1],
      [5, "missing", 0]
    ])
    expect(window.rows[3]!.issues).toEqual(["blank-key"])
    expect(window.rows[5]!.issues).toEqual(["key-error"])
    expect(engine.gridRows({ generation: -1, ...plainGrid, start: 0, count: 1, colStart: 0, colCount: 1 })).toBeNull()
  })

  it("filters, searches and sorts with numbers in order", () => {
    const engine = setup()
    expect(keysOf(engine, { filter: "missing" })).toEqual(["seat_2", "", "a b"])
    expect(keysOf(engine, { filter: "bound" })).toEqual(["a", "seat_10"])
    expect(keysOf(engine, { filter: "conflict" })).toEqual(["b"])
    expect(keysOf(engine, { filter: "issues" })).toEqual(["", "a b"])
    expect(keysOf(engine, { search: "SEAT" })).toEqual(["seat_2", "seat_10"])
    expect(keysOf(engine, { search: "10" })).toEqual(["b", "seat_10"])
    expect(keysOf(engine, { sort: { col: 0, dir: "asc" } })).toEqual(["a", "a b", "b", "seat_2", "seat_10", ""])
    expect(keysOf(engine, { sort: { col: 0, dir: "desc" } })).toEqual(["seat_10", "seat_2", "b", "a b", "a", ""])
    expect(keysOf(engine, { sort: { col: 1, dir: "asc" } })).toEqual(["a", "a b", "seat_2", "seat_10", "b", ""])
  })

  it("updates a status filter when a binding changes", () => {
    const engine = setup()
    expect(keysOf(engine, { filter: "missing" })).toEqual(["seat_2", "", "a b"])
    engine.run(rename(engine.document.order[2]!, "seat_2"))
    expect(keysOf(engine, { filter: "missing" })).toEqual(["", "a b"])
    engine.run(setCells([{ row: 3, col: 0, value: "b" }]))
    expect(keysOf(engine, { filter: "missing" })).toEqual(["a b"])
  })

  it("limits a window by the cell budget and slices columns", () => {
    const engine = setup()
    const window = engine.gridRows({ generation: engine.document.generation, ...plainGrid, start: 4, count: 10, colStart: 1, colCount: 1 })!
    expect(window.start).toBe(4)
    expect(window.colStart).toBe(1)
    expect(window.rows.map((row) => row.cells)).toEqual([["3"], ["1"]])
    expect(engine.projections.firstRow("seat_10")).toBe(4)
    expect(engine.projections.firstRow("nope")).toBe(-1)
  })
})

const clip: ClipPort = { copy: () => undefined, cut: () => undefined }

describe("key suggestions", () => {
  it("cleans a broken key and keeps it free among the grid keys", () => {
    const taken = new Set(["wall", "rect-1"])
    expect(keySuggestion("wall", ["duplicate-key"], taken)).toBe("wall_1")
    expect(keySuggestion("rect 1", ["key-error"], taken)).toBe("rect-1_1")
    expect(keySuggestion("door", ["key-error"], taken)).toBeNull()
    expect(keySuggestion("", ["blank-key"], taken)).toBeNull()
    expect(keySuggestion("gate", [], taken)).toBeNull()
  })
})

describe("names of elements and rows", () => {
  const setup = () => {
    const engine = loadedEngine(shapes(["a", "b", "b", "c"]))
    engine.run(replaceGrid({ headers: ["name"], rows: [["b"], ["x"]] }))
    return engine
  }

  const idsOf = (engine: EngineCore, name: string) => engine.document.order.filter((id) => engine.document.byId.get(id)!.name === name)

  it("lists only bindable elements without a row and follows binding changes", () => {
    const engine = setup()
    const unbound = () => readRows(engine, { search: "", types: [], issuesOnly: false, unboundOnly: true, page: 0 }).rows.map((row) => row.name)
    expect(unbound().sort()).toEqual(["a", "c"])
    engine.run(setCells([{ row: 1, col: 0, value: "c" }]))
    expect(unbound()).toEqual(["a"])
    applyAction(engine, EngineAction.SelectListed({ search: "", types: [], issuesOnly: false, unboundOnly: true }), clip)
    expect([...engine.session.selection.ids]).toEqual(idsOf(engine, "a"))
  })

  it("selects the top holder of a key and reads one element's binding", () => {
    const engine = setup()
    applyAction(engine, EngineAction.SelectKey({ key: "b" }), clip)
    const top = [...idsOf(engine, "b")].sort((x, y) => (engine.document.rank.get(y) ?? 0) - (engine.document.rank.get(x) ?? 0))[0]
    expect([...engine.session.selection.ids]).toEqual([top])
    expect(readBinding(engine)).toMatchObject({ row: 0, name: "b" })
    applyAction(engine, EngineAction.SelectSet({ ids: [idsOf(engine, "b")[0]!] }), clip)
    expect(readBinding(engine)).toMatchObject({ status: "bound", row: 0, name: "b" })
    applyAction(engine, EngineAction.SelectSet({ ids: idsOf(engine, "a") }), clip)
    expect(readBinding(engine)).toMatchObject({ status: "unbound", row: -1, name: "a" })
    applyAction(engine, EngineAction.AddElementRows({ ids: idsOf(engine, "a") }), clip)
    expect(readBinding(engine)).toMatchObject({ status: "bound", row: 2 })
  })

  it("pages grid rows in view order", () => {
    const engine = setup()
    const page = readGridPage(engine, { search: "", filter: "all", sortCol: 0, sortDir: "desc", page: 0 })
    expect(page.total).toBe(2)
    expect(page.rows.map((row) => [row.index, row.cells[0], row.status, row.holders])).toEqual([[1, "x", "missing", 0], [0, "b", "conflict", 2]])
  })
})
