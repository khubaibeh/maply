import { describe, expect, it } from "vitest"
import { EngineAction } from "./engineAction.ts"
import { shortcut } from "./shortcuts.ts"

const press = (key: string, code: string, shift: boolean, alt: boolean) => shortcut({ key, code, mod: false, shift, alt })

describe("turn keys", () => {
  it("turns right with Shift+R and left with Alt+Shift+R by the key code", () => {
    expect(press("R", "KeyR", true, false)).toEqual({ kind: "edit", action: EngineAction.Rotate({ by: 90, to: null, coalesce: null }) })
    expect(press("‰", "KeyR", true, true)).toEqual({ kind: "edit", action: EngineAction.Rotate({ by: -90, to: null, coalesce: null }) })
  })

  it("leaves R alone as the rect tool", () => {
    expect(press("r", "KeyR", false, false)).toEqual({ kind: "tool", tool: "rect" })
    expect(shortcut({ key: "R", code: "KeyR", mod: true, shift: true, alt: false })).toBeNull()
  })
})

describe("screen key", () => {
  it("switches between Canvas and Names with N", () => {
    expect(press("n", "KeyN", false, false)).toEqual({ kind: "screen" })
    expect(press("N", "KeyN", true, false)).toBeNull()
  })
})
