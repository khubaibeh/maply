import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { makeElements } from "../../domain/demo.ts"
import type { Element } from "../../domain/model.ts"
import { replaceGrid } from "../../engine/gridEdits.ts"
import { EngineInstance } from "../../engine/service.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { ElementRows, GridInfoView, GridRows } from "../../queries/views.ts"
import { ClipboardStore } from "../../stage/input/clipboard.ts"
import { EngineActions } from "../engineAction.ts"
import { NamesView } from "./NamesView.ts"

const named = (names: ReadonlyArray<string>): ReadonlyArray<Element> =>
  makeElements(names.length).map((element, i) => ({
    id: element.id,
    name: names[i]!,
    orderKey: element.orderKey,
    locked: false,
    visible: true,
    type: "rect",
    x: 100 + i * 80,
    y: 100,
    width: 40,
    height: 40,
    fill: "#88aaff",
    stroke: "none",
    strokeWidth: 1,
    bindable: true
  }))

const engineLayer = Layer.sync(EngineInstance, () => {
  const engine = loadedEngine(named(["door_1", "wall", "gate"]))
  engine.run(replaceGrid({ headers: ["name", "label"], rows: [["door_1", "Front"], ["stair", ""]] }))
  return engine
})

const layer = Layer.mergeAll(GridInfoView.layer, GridRows.layer, ElementRows.layer, EngineActions.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(engineLayer, ClipboardStore.layer)),
  Layer.provideMerge(TestHost.layer())
)

const flushed = Effect.gen(function*() {
  const engine = yield* EngineInstance
  engine.flush()
  yield* TestHost.settle
})

const grid = HtmlLocator.role("grid", { name: "Name rows" })
const keys = (rows: ReadonlyArray<ReadonlyArray<string>>) => rows.map((row) => row[0])

it.layer(layer, { buildPerTest: true })("NamesView as a Play", (it) => {
  it.effect("typing a key binds the row, and one undo takes it back", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(NamesView, { readOnly: false, locate: null })
      yield* play.expect(HtmlLocator.role("gridcell", { name: "stair" })).toExist()
      yield* play.keydown(grid, "ArrowDown")
      yield* play.keydown(grid, "w")
      const editor = HtmlLocator.role("textbox", { name: "Edit name on row 2" })
      yield* play.type(editor, "wall")
      yield* play.keydown(editor, "Enter")
      yield* flushed
      assert.deepStrictEqual(keys(engine.document.grid.rows), ["door_1", "wall"])
      yield* play.expect(HtmlLocator.role("button", { name: "Bound, 2" })).toExist()
      engine.undo()
      yield* flushed
      assert.deepStrictEqual(keys(engine.document.grid.rows), ["door_1", "stair"])
      yield* play.expect(HtmlLocator.role("button", { name: "Missing, 1" })).toExist()
    }))

  it.effect("pasting a block grows the grid, and Add as rows adds the elements left", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(NamesView, { readOnly: false, locate: null })
      yield* play.expect(HtmlLocator.role("gridcell", { name: "stair" })).toExist()
      yield* play.keydown(grid, "ArrowDown")
      yield* play.fire(grid, "paste", { text: "lift\tUp\nramp\tDown" })
      yield* flushed
      assert.deepStrictEqual(engine.document.grid.rows.map((row) => [...row]), [["door_1", "Front"], ["lift", "Up"], ["ramp", "Down"]])
      yield* play.click(HtmlLocator.role("button", { name: "Elements without a row, 2" }))
      yield* flushed
      yield* play.click(HtmlLocator.role("button", { name: "Add as rows" }))
      yield* flushed
      assert.deepStrictEqual(keys(engine.document.grid.rows), ["door_1", "lift", "ramp", "wall", "gate"])
      yield* play.expect(HtmlLocator.role("button", { name: "Elements without a row, 0" })).toExist()
    }))

  it.effect("a pasted import merges by key in one undo step", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(NamesView, { readOnly: false, locate: null })
      yield* play.expect(HtmlLocator.role("gridcell", { name: "stair" })).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "Import" }))
      yield* play.fire(HtmlLocator.role("textbox", { name: "Paste rows" }), "paste", { text: "Floor;Code;label\n1;wall;West\n2;door_1;Main" })
      yield* play.expect(HtmlLocator.role("button", { name: "Merge rows" })).toHaveAttribute("disabled", false)
      yield* play.expect(HtmlLocator.role("columnheader", { name: "Code" })).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "Merge rows" }))
      yield* flushed
      assert.deepStrictEqual(engine.document.grid.headers, ["name", "label", "Floor"])
      assert.deepStrictEqual(engine.document.grid.rows.map((row) => [...row]), [["door_1", "Main", "2"], ["stair", "", ""], ["wall", "West", "1"]])
      yield* play.expect(HtmlLocator.role("dialog")).toBeAbsent()
      engine.undo()
      yield* flushed
      assert.deepStrictEqual(engine.document.grid.rows.map((row) => [...row]), [["door_1", "Front"], ["stair", ""]])
    }))
})
