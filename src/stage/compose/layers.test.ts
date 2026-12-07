import { describe, expect, it } from "vitest"
import { translation } from "../../domain/geometry.ts"
import type { Affine, View } from "../../domain/model.ts"
import { layerCovers, layerOffset, type LayerWindow, layerWindow } from "./layers.ts"

const box = { x: 0, y: 0, width: 10_000, height: 10_000 }
const width = 1000
const height = 800

const windowAt = (view: View, drag: Affine | null = null): LayerWindow => {
  const area = layerWindow(box, view, width, height, 1, drag)
  if (area === null) throw new Error("no window")
  return area
}

const layerOf = (area: LayerWindow) => ({
  x: area.x0,
  y: area.y0,
  scale: area.scale,
  bitmap: { width: Math.ceil((area.x1 - area.x0) * area.scale), height: Math.ceil((area.y1 - area.y0) * area.scale) }
})

describe("selection layer cover", () => {
  const start = { x: 0, y: 0, zoom: 1 }
  const layer = layerOf(windowAt(start))

  it("keeps the layer while the view stays inside it", () => {
    const view = { x: 300, y: 200, zoom: 1 }
    const area = windowAt(view)
    expect(area.key).not.toBe(windowAt(start).key)
    expect(layerCovers(layer, area, view, width, height, null)).toBe(true)
  })

  it("asks again when the view leaves the layer or the scale changes", () => {
    const far = { x: 1200, y: 0, zoom: 1 }
    expect(layerCovers(layer, windowAt(far), far, width, height, null)).toBe(false)
    expect(layerCovers({ ...layer, scale: 2 }, windowAt(start), start, width, height, null)).toBe(false)
  })

  it("follows the drag offset", () => {
    const near = translation(500, 0)
    expect(layerCovers(layer, windowAt(start, near), start, width, height, near)).toBe(true)
    const away = translation(-1500, 0)
    expect(layerCovers(layer, windowAt(start, away), start, width, height, away)).toBe(false)
  })

  it("checks a copy drag at the offset the layer draws at", () => {
    const view = { x: 300, y: 0, zoom: 1 }
    const copy = { matrix: translation(-900, 0), copy: true, moves: true }
    expect(layerCovers(layer, windowAt(view), view, width, height, null)).toBe(true)
    expect(layerCovers(layer, windowAt(view), view, width, height, layerOffset(copy, null))).toBe(false)
  })
})
