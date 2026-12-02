import { describe, expect, it } from "vitest"
import {
  cleanName,
  defaultName,
  errorsOf,
  hasNameError,
  isSafeName,
  issueLevel,
  nameIssues,
  nameLimit,
  NamePass,
  nameStem,
  nextFreeName,
  sanitizeName
} from "./names.ts"
import { readingOrder } from "./reading.ts"

describe("name issues", () => {
  it("tells errors from notes", () => {
    expect(nameIssues("")).toEqual(["empty"])
    expect(nameIssues("door 1")).toEqual(["spaces"])
    expect(nameIssues("mappd-shape-1")).toEqual(["reserved"])
    expect(nameIssues("1door")).toEqual(["starts-with-number"])
    expect(nameIssues("-door")).toEqual(["starts-with-hyphen"])
    expect(nameIssues("door.1")).toEqual(["invalid-symbols"])
    expect(nameIssues("Tür")).toEqual(["invalid-symbols"])
    expect(nameIssues("door_1")).toEqual([])
    expect(issueLevel("empty")).toBe("error")
    expect(issueLevel("spaces")).toBe("error")
    expect(issueLevel("duplicate")).toBe("error")
    expect(issueLevel("reserved")).toBe("error")
    expect(issueLevel("starts-with-number")).toBe("note")
    expect(issueLevel("starts-with-hyphen")).toBe("note")
    expect(issueLevel("invalid-symbols")).toBe("note")
    expect(hasNameError(nameIssues("1door"))).toBe(false)
    expect(hasNameError(nameIssues("1 door"))).toBe(true)
    expect(errorsOf(nameIssues("1 door"))).toEqual(["spaces"])
    expect(isSafeName("door_1")).toBe(true)
    expect(isSafeName("door.1")).toBe(false)
  })

  it("cleans control characters, outer spaces and overlong names", () => {
    expect(cleanName("  a\u0000b\u0007c\u0085 ")).toBe("abc")
    expect(cleanName("\t\n")).toBe("")
    expect(cleanName("x".repeat(300))).toHaveLength(nameLimit)
    const emoji = `${"x".repeat(nameLimit - 1)}😀`
    expect(cleanName(emoji)).toBe("x".repeat(nameLimit - 1))
    expect(cleanName(`${"x".repeat(nameLimit - 1)} y`)).toBe("x".repeat(nameLimit - 1))
  })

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
  it("keeps a free base and counts up from _1 when taken", () => {
    const taken = new Set(["door", "door_1", "door_2", "wall_4"])
    expect(nextFreeName("gate", taken)).toBe("gate")
    expect(nextFreeName("door", taken)).toBe("door_3")
    expect(nextFreeName("door_2", taken)).toBe("door_3")
    expect(nextFreeName("wall_4", taken)).toBe("wall_1")
    expect(nameStem("rect_12")).toBe("rect")
    expect(nameStem("_12")).toBe("_12")
    expect(nameStem("a_b")).toBe("a_b")
    expect(defaultName("text")).toBe("txt_1")
    expect(defaultName("image")).toBe("img_1")
  })

  it("never hands out one name twice in a pass", () => {
    const pass = new NamePass(new Set(["rect_1"]))
    const names = Array.from({ length: 50 }, () => pass.take("rect_1"))
    expect(new Set(names).size).toBe(50)
    expect(names[0]).toBe("rect_2")
    expect(names).not.toContain("rect_1")
    expect(pass.take("gate")).toBe("gate")
    expect(pass.take("gate")).toBe("gate_1")
  })

  it("keeps a long name inside the limit when it adds a suffix", () => {
    const long = "x".repeat(nameLimit)
    const name = nextFreeName(long, new Set([long]))
    expect(name.length).toBeLessThanOrEqual(nameLimit)
    expect(name.endsWith("_1")).toBe(true)
  })
})

describe("reading order", () => {
  it("reads lines from top to bottom and each line from left to right", () => {
    const box = (x: number, y: number, height = 10) => ({ x, y, width: 10, height })
    const order = readingOrder([
      { id: "c", box: box(50, 2) },
      { id: "e", box: box(0, 40) },
      { id: "a", box: box(0, 0) },
      { id: "b", box: box(20, 4) },
      { id: "d", box: box(80, 41) }
    ])
    expect(order).toEqual(["a", "b", "c", "e", "d"])
    expect(readingOrder([])).toEqual([])
  })
})
