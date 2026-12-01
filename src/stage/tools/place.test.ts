import { describe, expect, it } from "vitest"
import { containIn, placeImages, roomOf } from "./imagePlace.ts"

const canvas = { x: 0, y: 0, width: 1000, height: 800 }

describe("placeImages", () => {
  it("lays images side by side around the drop point in whole units", () => {
    const boxes = placeImages([{ width: 100, height: 50 }, { width: 41, height: 41 }], null, { x: 200.4, y: 100.6 }, canvas, canvas)
    expect(boxes).toEqual([
      { x: 122, y: 76, width: 100, height: 50 },
      { x: 238, y: 80, width: 41, height: 41 }
    ])
  })

  it("fits one image inside a drawn box, centred, with its ratio kept", () => {
    const rect = { x: 100, y: 100, width: 300, height: 100 }
    expect(placeImages([{ width: 400, height: 200 }], rect, null, canvas, canvas)).toEqual([{ x: 150, y: 100, width: 200, height: 100 }])
    expect(containIn({ width: 10, height: 40 }, rect)).toEqual({ x: 238, y: 100, width: 25, height: 100 })
  })

  it("never upscales a placed image", () => {
    const room = roomOf(canvas, { x: 0, y: 0, width: 1000, height: 800 }, 32)
    expect(placeImages([{ width: 64, height: 48 }], null, null, canvas, room)).toEqual([{ x: 468, y: 376, width: 64, height: 48 }])
  })

  it("scales a large image down to the visible part of the canvas with a margin", () => {
    const room = roomOf(canvas, { x: 500, y: -200, width: 1200, height: 700 }, 50)
    expect(room).toEqual({ x: 550, y: 50, width: 400, height: 400 })
    const [box] = placeImages([{ width: 3000, height: 1500 }], null, null, canvas, room)
    expect(box).toEqual({ x: 550, y: 150, width: 400, height: 200 })
  })

  it("keeps a drop near the edge inside the canvas", () => {
    const [box] = placeImages([{ width: 200, height: 100 }], null, { x: 990, y: 790 }, canvas, canvas)
    expect(box).toEqual({ x: 800, y: 700, width: 200, height: 100 })
  })
})
