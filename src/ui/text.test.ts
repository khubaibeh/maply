import { describe, expect, it } from "vitest"
import { shortCount } from "./text.ts"

describe("shortCount", () => {
  it("keeps counts under 1k, shows one decimal under 10k and whole thousands after", () => {
    const cases: Array<[number, string]> = [
      [0, "0"],
      [999, "999"],
      [1000, "1.0k"],
      [1250, "1.2k"],
      [9999, "9.9k"],
      [10_000, "10k"],
      [95_357, "95k"],
      [149_999, "149k"]
    ]
    for (const [count, text] of cases) expect(shortCount(count)).toBe(text)
  })
})
