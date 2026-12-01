import { describe, expect, it } from "vitest"
import { holds } from "./bounds.ts"
import { makeElements } from "./demo.ts"
import { shapeRect } from "./geometry.ts"

describe("demo", () => {
  it("keeps every element inside the span", () => {
    const frame = { x: 0, y: 0, width: 10_000, height: 10_000 }
    const outside = makeElements(20_000, 3).filter((element) => !holds(frame, shapeRect(element)))
    expect(outside.map((element) => element.name)).toEqual([])
  })
})
