import { describe, expect, it } from "vitest"
import { untitledName } from "./workspace.ts"

describe("new project names", () => {
  it("numbers each new Untitled project", () => {
    expect(untitledName([])).toBe("Untitled")
    expect(untitledName(["Untitled"])).toBe("Untitled 2")
    expect(untitledName(["Untitled", "Untitled 2", "Untitled 4"])).toBe("Untitled 3")
    expect(untitledName(["Demo 50,000"])).toBe("Untitled")
  })
})
