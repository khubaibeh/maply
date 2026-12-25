import { describe, expect, it } from "vitest"
import { makeElements } from "../../domain/demo.ts"
import type { Element } from "../../domain/model.ts"
import { applyAction, type ClipPort } from "../../engine/actions.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { replaceGrid } from "../../engine/gridEdits.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { type GridOpArgs, planGridOp } from "./gridOps.ts"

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
  it("writes through a sorted view to the right grid row", () => {
    const engine = setup()
    apply(engine, { op: "write", sortCol: 0, rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1, text: "one" })
    expect(rows(engine)[1]).toEqual(["a", "one"])
  })

  it("pastes into a filtered view only on the rows it shows", () => {
    const engine = setup()
    apply(engine, { op: "paste", filter: "missing", rowFrom: 0, rowTo: 0, colFrom: 1, colTo: 1, text: "m\nn" })
    expect(rows(engine)).toEqual([["c", "3"], ["a", "1"], ["b", "m"]])
  })
})
