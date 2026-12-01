import { describe, expect, it } from "vitest"
import { evalNumber } from "./Field.ts"

describe("number fields", () => {
  it("evaluates sums and products", () => {
    expect(evalNumber("200+50")).toBe(250)
    expect(evalNumber("10 * 3 - 4")).toBe(26)
    expect(evalNumber("(10+2)/4")).toBe(3)
    expect(evalNumber("-5")).toBe(-5)
    expect(evalNumber("1,5")).toBe(1.5)
    expect(evalNumber(".5")).toBe(0.5)
  })

  it("rejects text that is not a sum", () => {
    expect(evalNumber("")).toBeNull()
    expect(evalNumber("abc")).toBeNull()
    expect(evalNumber("200+")).toBeNull()
    expect(evalNumber("1/0")).toBeNull()
    expect(evalNumber("(2")).toBeNull()
  })
})
