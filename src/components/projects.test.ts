import { describe, expect, it } from "vitest"
import { ago, matchProjects, shapeCount, untitledName } from "./projects.ts"

describe("new project names", () => {
  it("numbers each new Untitled project", () => {
    expect(untitledName([])).toBe("Untitled")
    expect(untitledName(["Untitled"])).toBe("Untitled 2")
    expect(untitledName(["Untitled", "Untitled 2", "Untitled 4"])).toBe("Untitled 3")
    expect(untitledName(["Demo 50,000"])).toBe("Untitled")
  })
})

describe("project list", () => {
  const rows = [
    { project: "a", name: "Site plan", savedAt: 3, count: 12, current: true },
    { project: "b", name: "Untitled 2", savedAt: 2, count: null, current: false }
  ]

  it("searches names without case", () => {
    expect(matchProjects(rows, "  site ").map((row) => row.project)).toEqual(["a"])
    expect(matchProjects(rows, "").length).toBe(2)
  })

  it("words the shape count and the age", () => {
    expect(shapeCount(1)).toBe("1 shape")
    expect(shapeCount(50_000)).toBe("50,000 shapes")
    expect(shapeCount(null)).toBe("Shapes not counted yet")
    expect(ago(0, 30_000)).toBe("just now")
    expect(ago(0, 5 * 60_000)).toBe("5 min ago")
  })
})
