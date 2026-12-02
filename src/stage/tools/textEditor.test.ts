import { describe, expect, it } from "vitest"
import type { TextElement } from "../../domain/model.ts"
import { toWorld } from "../../domain/rotation.ts"
import { pinnedSpot } from "./textEditor.ts"

const text: TextElement = {
  id: "t",
  orderKey: "a0",
  type: "text",
  name: "t",
  locked: false,
  visible: true,
  x: 100,
  y: 200,
  width: 120,
  height: 30,
  text: "hello",
  fontSize: 24,
  fill: "#000000",
  bindable: false,
  rotation: 30
}

describe("turned text edits", () => {
  it("keep the same spot when the size does not change", () => {
    const spot = pinnedSpot({ angle: 30, pin: toWorld(text, text.x, text.y) }, text.width, text.height)
    expect(spot.x).toBeCloseTo(text.x, 9)
    expect(spot.y).toBeCloseTo(text.y, 9)
  })

  it("pin the turned top-left corner while the box grows", () => {
    for (const angle of [30, 90, 180, -135]) {
      const turned = { ...text, rotation: angle }
      const pin = toWorld(turned, turned.x, turned.y)
      const spot = pinnedSpot({ angle, pin }, 260, 75)
      const grown = { ...turned, ...spot, width: 260, height: 75 }
      const corner = toWorld(grown, grown.x, grown.y)
      expect(corner.x).toBeCloseTo(pin.x, 9)
      expect(corner.y).toBeCloseTo(pin.y, 9)
    }
  })
})
