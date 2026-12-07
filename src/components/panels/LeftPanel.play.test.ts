import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { TestHost } from "@effect/ui/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import type { Element } from "../../domain/model.ts"
import { EngineInstance } from "../../engine/service.ts"
import { loadedEngine } from "../../engine/testing.ts"
import { makeElements } from "../../domain/demo.ts"
import { DocView, ElementRows, KeySuggestions, NameSuggestion, SelectedRowView } from "../../queries/views.ts"
import { ClipboardStore } from "../../stage/input/clipboard.ts"
import { rename } from "../../engine/edits.ts"
import { EngineActions } from "../engineAction.ts"
import { LeftPanel } from "./LeftPanel.ts"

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

const engineLayer = Layer.sync(EngineInstance, () => loadedEngine(named(["door_1", "wall"])))

const layer = Layer.mergeAll(DocView.layer, SelectedRowView.layer, ElementRows.layer, NameSuggestion.layer, KeySuggestions.layer, EngineActions.layer).pipe(
  Layer.provideMerge(Layer.mergeAll(engineLayer, ClipboardStore.layer)),
  Layer.provideMerge(TestHost.layer())
)

const flushed = Effect.gen(function*() {
  const engine = yield* EngineInstance
  engine.flush()
  yield* TestHost.settle
})

const door = HtmlLocator.role("button", { name: "door_1, Rectangle" })
const wall = HtmlLocator.role("button", { name: "wall, Rectangle" })
const pointer = { button: 2, x: 30, y: 200, shift: false, ctrl: false, alt: false, meta: false, pointerId: 1, pointerType: "mouse" as const }

it.layer(layer, { buildPerTest: true })("LeftPanel as a Play", (it) => {
  it.effect("right-click selects the row, and Delete in its menu removes only that element", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(LeftPanel, { readOnly: false, reveal: null, issues: null })
      yield* play.expect(wall).toExist()
      yield* play.fire(wall, "contextmenu", pointer)
      yield* flushed
      assert.deepStrictEqual([...engine.session.selection.ids], ["e1"])
      yield* play.expect(HtmlLocator.role("menu", { name: "Actions for wall" })).toExist()
      yield* play.click(HtmlLocator.role("menuitem", { name: "Delete" }))
      yield* flushed
      assert.strictEqual(engine.document.byId.size, 1)
      yield* play.expect(wall).toBeAbsent()
      yield* play.expect(door).toExist()
      yield* play.expect(HtmlLocator.role("menu", { name: "Actions for wall" })).toBeAbsent()
    }))

  it.effect("double-click renames through the engine, and one undo restores the name", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(LeftPanel, { readOnly: false, reveal: null, issues: null })
      const field = HtmlLocator.role("combobox", { name: "New name for door_1" })
      yield* play.fire(door, "dblclick", { ...pointer, button: 0 })
      yield* flushed
      yield* play.type(field, "door_2")
      yield* play.keydown(field, "Enter")
      yield* flushed
      assert.strictEqual(engine.document.byId.get("e0")?.name, "door_2")
      yield* play.expect(HtmlLocator.role("button", { name: "door_2, Rectangle" })).toExist()
      engine.undo()
      yield* flushed
      assert.strictEqual(engine.document.byId.get("e0")?.name, "door_1")
      yield* play.expect(door).toExist()
    }))

  it.effect("a search closed and opened again shows the current names", () =>
    Effect.gen(function*() {
      const engine = yield* EngineInstance
      const play = yield* HtmlPlay.make(LeftPanel, { readOnly: false, reveal: null, issues: null })
      const search = HtmlLocator.role("searchbox", { name: "Search element names" })
      yield* play.type(search, "wall")
      yield* flushed
      yield* play.expect(wall).toExist()
      yield* play.expect(door).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Clear search" }))
      yield* flushed
      yield* play.expect(door).toExist()
      engine.run(rename("e0", "wall_2"))
      yield* flushed
      yield* play.type(search, "wall")
      yield* flushed
      yield* play.expect(wall).toExist()
      yield* play.expect(HtmlLocator.role("button", { name: "wall_2, Rectangle" })).toExist()
    }))
})
