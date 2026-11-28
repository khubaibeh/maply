import { describe, expect, it } from "vitest"
import { placeImages } from "./DrawStage.ts"

describe("placeImages", () => {
  it("lays images side by side around the drop point in whole units", () => {
    const boxes = placeImages([{ width: 100, height: 50 }, { width: 41, height: 41 }], null, { x: 200.4, y: 100.6 })
    expect(boxes).toEqual([
      { x: 122, y: 76, width: 100, height: 50 },
      { x: 238, y: 80, width: 41, height: 41 }
    ])
  })

  it("uses a drawn rect for one image", () => {
    const rect = { x: 1, y: 2, width: 30, height: 40 }
    expect(placeImages([{ width: 5, height: 5 }], rect, { x: 0, y: 0 })).toEqual([rect])
  })
})
