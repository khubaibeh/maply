import { describe, expect, it } from "vitest"
import { makeElements } from "../../domain/demo.ts"
import type { Element } from "../../domain/model.ts"
import { applyAction, type ClipPort } from "../../engine/actions.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { replaceGrid } from "../../engine/gridEdits.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { EngineAction } from "../engineAction.ts"
import { followedRow, type GridOpArgs, planGridOp } from "./gridOps.ts"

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

const setup = () => {
  const engine = loadedEngine(shapes(["a", "c"]))
  engine.run(replaceGrid({ headers: ["name", "label"], rows: [["c", "3"], ["a", "1"], ["b", "2"]] }))
  return engine
}

const base: GridOpArgs = { op: "copy", search: "", filter: "all", sortCol: -1, sortDir: "asc", rowFrom: 0, rowTo: 0, colFrom: 0, colTo: 0, text: "" }

const apply = (engine: EngineCore, args: Partial<GridOpArgs>) => {
  const plan = planGridOp(engine, { ...base, ...args })
  for (const action of plan.actions) applyAction(engine, action, clip)
  return plan
}

const rows = (engine: EngineCore) => engine.document.grid.rows.map((row) => [...row])

describe("grid ops", () => {
  it("copies a range as TSV in view order", () => {
    const engine = setup()
    expect(apply(engine, { rowFrom: 0, rowTo: 1, colFrom: 0, colTo: 1 }).copied).toBe("c\t3\na\t1")
    expect(apply(engine, { sortCol: 0, rowFrom: 0, rowTo: 2, colFrom: 0, colTo: 0 }).copied).toBe("a\nb\nc")
  })

  it("cut copies and blanks the range in one step", () => {
    const engine = setup()
    const plan = apply(engine, { op: "cut", rowFrom: 1, rowTo: 1, colFrom: 0, colTo: 1 })
    expect(plan.copied).toBe("a\t1")
    expect(rows(engine)).toEqual([["c", "3"], ["", ""], ["b", "2"]])
    engine.undo()
    expect(rows(engine)).toEqual([["c", "3"], ["a", "1"], ["b", "2"]])
  })

  it("clear skips blank cells and does nothing on a blank range", () => {
    const engine = setup()
    apply(engine, { op: "clear", rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1 })
    expect(rows(engine)[0]).toEqual(["c", ""])
    expect(apply(engine, { op: "clear", rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1 }).actions).toEqual([])
  })

  it("writes through a sorted view to the right grid row", () => {
    const engine = setup()
    apply(engine, { op: "write", sortCol: 0, rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1, text: "one" })
    expect(rows(engine)[1]).toEqual(["a", "one"])
  })

  it("an edit in a sorted view reports where the row moved", () => {
    const engine = setup()
    const args = { ...base, op: "edit" as const, sortCol: 0, rowFrom: 0, rowTo: 0, colFrom: 0, colTo: 0, text: "z" }
    const plan = apply(engine, args)
    expect(rows(engine)[1]).toEqual(["z", "1"])
    expect(followedRow(engine, args, plan)).toBe(2)
    const still = { ...base, op: "edit" as const, sortCol: 0, rowFrom: 2, rowTo: 2, colFrom: 1, colTo: 1, text: "9" }
    expect(followedRow(engine, still, apply(engine, still))).toBe(-1)
    const plain = { ...base, op: "edit" as const, rowFrom: 0, rowTo: 0, colFrom: 0, colTo: 0, text: "a" }
    expect(apply(engine, plain).follow).toBeUndefined()
  })

  it("pastes a block at the active cell and grows the grid in a plain view", () => {
    const engine = setup()
    apply(engine, { op: "paste", rowFrom: 2, rowTo: 2, colFrom: 0, colTo: 0, text: "x\t9\ny\t8\n" })
    expect(rows(engine)).toEqual([["c", "3"], ["a", "1"], ["x", "9"], ["y", "8"]])
    engine.undo()
    expect(rows(engine)).toEqual([["c", "3"], ["a", "1"], ["b", "2"]])
  })

  it("pastes into a filtered view only on the rows it shows", () => {
    const engine = setup()
    apply(engine, { op: "paste", filter: "missing", rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1, text: "m\nn" })
    expect(rows(engine)).toEqual([["c", "3"], ["a", "1"], ["b", "m"]])
  })

  it("fills a whole range from one copied value", () => {
    const engine = setup()
    apply(engine, { op: "paste", rowFrom: 0, rowTo: 2, colFrom: 1, colTo: 1, text: "z" })
    expect(rows(engine).map((row) => row[1])).toEqual(["z", "z", "z"])
  })

  it("deletes the selected rows through the view and inserts a row under the active one", () => {
    const engine = setup()
    const removed = apply(engine, { op: "deleteRows", sortCol: 0, rowFrom: 0, rowTo: 1 })
    expect(rows(engine)).toEqual([["c", "3"]])
    expect(removed.row).toBe(0)
    const added = apply(engine, { op: "insertRow", rowFrom: 0, rowTo: 0 })
    expect(rows(engine)).toEqual([["c", "3"], ["", ""]])
    expect(added.row).toBe(1)
    expect(planGridOp(engine, { ...base, op: "insertRow", rowTo: -1 }).actions).toEqual([EngineAction.InsertRows({ at: 2, count: 1 })])
  })
})
