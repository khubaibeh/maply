import { describe, expect, it } from "vitest"
import { holds } from "./bounds.ts"
import { makeElements, makeTurnedElements } from "./demo.ts"
import { shapeRect } from "./geometry.ts"
import type { Element } from "./model.ts"
import { normalizeAngle, turnable } from "./rotation.ts"

const spot = (element: Element): string => element.type === "circle" ? `${element.cx},${element.cy}` : `${element.x},${element.y}`

describe("demo", () => {
  it("keeps every element inside the span", () => {
    const frame = { x: 0, y: 0, width: 10_000, height: 10_000 }
    const outside = makeElements(20_000, 3).filter((element) => !holds(frame, shapeRect(element)))
    expect(outside.map((element) => element.name)).toEqual([])
  })

  it("turns some shapes in place and keeps the rest", () => {
    const plain = makeElements(5_000, 3)
    const turned = makeTurnedElements(5_000, 3)
    const angles = turned.flatMap((element) => (turnable(element) && element.rotation !== undefined ? [element.rotation] : []))
    expect(turned.map((element) => element.id)).toEqual(plain.map((element) => element.id))
    expect(turned.map(spot)).toEqual(plain.map(spot))
    expect(angles.length).toBeGreaterThan(500)
    expect(angles.every((angle) => angle !== 0 && normalizeAngle(angle) === angle)).toBe(true)
    expect(turned.some((element) => element.type === "image")).toBe(true)
  })
})
