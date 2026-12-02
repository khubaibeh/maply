import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import type { KeyPlanInfo } from "../../queries/views.ts"
import { EngineAction } from "../engineAction.ts"
import { Field, fieldDefaults, FieldEvents, FieldMessage } from "./Field.ts"
import { assignedText, AssignEvents, AssignKeysNoDeps, AssignMessage, RunKeysAction, startRow, viewText } from "./AssignKeys.ts"

const plan: KeyPlanInfo = {
  active: true,
  shapes: 3,
  assigned: 2,
  left: 1,
  skipped: 0,
  keys: 2,
  first: "k_1",
  last: "k_2",
  viewFilter: "all",
  viewSorted: false,
  viewSearch: ""
}

describe("AssignKeys story", () => {
  it.effect("a new order or start row previews again, and Assign applies and reports the rest", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AssignKeysNoDeps, { readOnly: false })
      s.loaded("plan", plan)
      s.send(AssignMessage.ChoseOrder({ order: "grid" })).expectExact(RunKeysAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.PreviewKeys({ order: "grid", start: 1 }) })
      s.resolve(RunKeysAction, Component.noop)
      s.send(AssignMessage.UpdatedStart({ value: "1" })).expectNone()
      s.send(AssignMessage.UpdatedStart({ value: "4" })).expectExact(RunKeysAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.PreviewKeys({ order: "grid", start: 4 }) })
      s.resolve(RunKeysAction, Component.noop)
      s.send(AssignMessage.ClickedApply()).expectExact(RunKeysAction).emitted(AssignEvents.Closed({ text: "Assigned 2 keys. 1 shape got no key." }))
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.ApplyKeys() })
      s.resolve(RunKeysAction, Component.noop)
    }))

  it.effect("Cancel clears the preview, and read-only never applies", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(AssignKeysNoDeps, { readOnly: true })
      s.loaded("plan", plan)
      s.send(AssignMessage.ClickedApply()).expectNone()
      s.send(AssignMessage.ClickedCancel()).expectExact(RunKeysAction).emitted(AssignEvents.Closed({ text: null }))
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.ClearKeys() })
      s.resolve(RunKeysAction, Component.noop)
    }))

  it("words the start row, the result and the view order", () => {
    assert.strictEqual(startRow(" 12 "), 12)
    assert.strictEqual(startRow("0"), 1)
    assert.strictEqual(startRow("x"), 1)
    assert.strictEqual(assignedText({ ...plan, left: 0, assigned: 1 }), "Assigned 1 key.")
    assert.strictEqual(viewText(plan), "Grid order")
    assert.strictEqual(viewText({ ...plan, viewSorted: true, viewFilter: "missing", viewSearch: "door" }), "Names view: sorted, missing only, search “door”")
  })
})

describe("Field key list", () => {
  it.effect("arrows walk the options, Enter picks one, and typing reports the draft", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(Field, { ...fieldDefaults, value: "rect_1", listId: "keys", options: ["k_1", "k_2"] })
      s.send(FieldMessage.FocusedInput())
      s.send(FieldMessage.UpdatedDraft({ value: "k" })).emitted(FieldEvents.Drafted({ value: "k" }))
      s.send(FieldMessage.PressedKey({ key: "ArrowDown", shift: false, mod: false }))
      s.send(FieldMessage.PressedKey({ key: "ArrowDown", shift: false, mod: false }))
      assert.strictEqual(s.model.active, 1)
      s.send(FieldMessage.PressedKey({ key: "ArrowDown", shift: false, mod: false }))
      assert.strictEqual(s.model.active, 0)
      s.send(FieldMessage.PressedKey({ key: "Enter", shift: false, mod: false })).emitted(FieldEvents.Picked({ value: "k_1" }))
      assert.isNull(s.model.draft)
    }))

  it.effect("a click on an option picks it, and without options Enter commits the draft", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(Field, { ...fieldDefaults, value: "rect_1", listId: "keys", options: [] })
      s.send(FieldMessage.FocusedInput())
      s.send(FieldMessage.UpdatedDraft({ value: "door" })).emitted(FieldEvents.Drafted({ value: "door" }))
      s.send(FieldMessage.PressedKey({ key: "Enter", shift: false, mod: false })).emitted(FieldEvents.Committed({ value: "door" }))
      s.send(FieldMessage.PickedOption({ value: "k_2" })).emitted(FieldEvents.Picked({ value: "k_2" }))
    }))
})
