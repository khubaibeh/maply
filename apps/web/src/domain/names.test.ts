import { describe, expect, it } from "vitest"
import {
  nameIssues,
  nameLimit,
  NamePass,
  sanitizeName
} from "./names.ts"

describe("name issues", () => {
  it("turns any name into one with no error", () => {
    expect(sanitizeName("door 1", "rect_1")).toBe("door-1")
    expect(sanitizeName("Café crème", "rect_1")).toBe("Cafe-creme")
    expect(sanitizeName("1st floor", "rect_1")).toBe("_1st-floor")
    expect(sanitizeName("mappd-x", "rect_1")).toBe("_mappd-x")
    expect(sanitizeName("  ", "rect_1")).toBe("rect_1")
    expect(sanitizeName("日本", "circle_1")).toBe("circle_1")
    expect(sanitizeName("a .. b", "rect_1")).toBe("a-b")
    expect(sanitizeName(" -a- ", "rect_1")).toBe("a")
    for (const raw of ["", "a b", "mappd-1", "-x", "1 2", "ü ö", "x".repeat(400)]) {
      const name = sanitizeName(raw, "rect_1")
      expect(nameIssues(name)).toEqual([])
      expect(name.length).toBeLessThanOrEqual(nameLimit)
    }
  })
})

describe("free names", () => {
  it("never hands out one name twice in a pass", () => {
    const pass = new NamePass(new Set(["rect_1"]))
    const names = Array.from({ length: 50 }, () => pass.take("rect_1"))
    expect(new Set(names).size).toBe(50)
    expect(names[0]).toBe("rect_2")
    expect(names).not.toContain("rect_1")
    expect(pass.take("gate")).toBe("gate")
    expect(pass.take("gate")).toBe("gate_1")
  })
})
