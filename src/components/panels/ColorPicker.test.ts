import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { ColorPickerEvents, ColorPickerMessage, ColorPickerNoDeps } from "./ColorPicker.ts"

const props = { value: "#d4d4d4", allowNone: false, disabled: false, anchor: "chip-fill", label: "Fill" }
const documentKeys = `@effect/ui/html/document:"keydown","capture"`

describe("ColorPicker story", () => {
  it.effect("a format pick sets the format, and Escape waits for the open list to close", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ColorPickerNoDeps, props)
      s.send(ColorPickerMessage.RequestedOpenModeSelect())
      assert.throws(() => s.subscription(documentKeys, ColorPickerMessage.PressedEscape()), /inactive/)
      s.send(ColorPickerMessage.PickedMode({ mode: "rgb" })).send(ColorPickerMessage.RequestedCloseModeSelect())
      assert.strictEqual(s.model.mode, "rgb")
      assert.isFalse(s.model.modeOpen)
      s.subscription(documentKeys, ColorPickerMessage.PressedEscape()).emitted(ColorPickerEvents.RequestedClose())
    }))
})
