import { describe, expect, it } from "vitest"
import { clampView, doublePress, edgePan, fitRect, nextZoom, wheelPixels, wheelZoomFactor, zoomAt, zoomLabel, zoomLadder, zoomMax, zoomMin } from "./camera.ts"

describe("zoom steps", () => {
  it("walks the ladder up and down", () => {
    expect(nextZoom(1, 1)).toBe(1.5)
    expect(nextZoom(1, -1)).toBe(0.75)
    expect(nextZoom(1.2, 1)).toBe(1.5)
    expect(nextZoom(1.2, -1)).toBe(1)
    expect(nextZoom(zoomMax, 1)).toBe(zoomMax)
    expect(nextZoom(zoomMin, -1)).toBe(zoomMin)
  })

  it("visits every rung from the bottom to the top", () => {
    const seen = [zoomMin]
    let zoom = zoomMin
    while (zoom < zoomMax) {
      zoom = nextZoom(zoom, 1)
      seen.push(zoom)
    }
    expect(seen).toEqual([...zoomLadder])
  })

  it("shows whole percents", () => {
    expect(zoomLabel(1)).toBe("100%")
    expect(zoomLabel(1.0049)).toBe("100%")
    expect(zoomLabel(0.333)).toBe("33%")
    expect(zoomLabel(0.05)).toBe("5%")
    expect(zoomLabel(0.025)).toBe("2.5%")
  })
})

describe("wheel", () => {
  it("turns lines and pages into pixels", () => {
    expect(wheelPixels(3, 0, 800)).toBe(3)
    expect(wheelPixels(3, 1, 800)).toBe(60)
    expect(wheelPixels(1, 2, 800)).toBe(800)
  })

  it("limits each event to about 1.2x", () => {
    expect(wheelZoomFactor(-1000)).toBeCloseTo(1.2)
    expect(wheelZoomFactor(1000)).toBeCloseTo(1 / 1.2)
    expect(wheelZoomFactor(-4)).toBeGreaterThan(1)
    expect(wheelZoomFactor(-4)).toBeLessThan(1.05)
    expect(wheelZoomFactor(0)).toBe(1)
  })

  it("keeps the point under the pointer still", () => {
    const view = { x: 100, y: 50, zoom: 1 }
    const next = zoomAt(view, 2, 200, 100)
    expect(next.x + 200 / next.zoom).toBeCloseTo(300)
    expect(next.y + 100 / next.zoom).toBeCloseTo(150)
  })
})

describe("camera clamp", () => {
  const world = { x: 0, y: 0, width: 1000, height: 1000 }

  it("leaves a view inside the world alone", () => {
    const view = { x: 100, y: 100, zoom: 1 }
    expect(clampView(view, 800, 600, world)).toBe(view)
  })

  it("keeps part of the world on screen", () => {
    const far = clampView({ x: 50_000, y: -50_000, zoom: 1 }, 800, 600, world)
    expect(far.x).toBe(1000 - 96)
    expect(far.y).toBe(96 - 600)
  })

  it("fits a rect at the centre", () => {
    const view = fitRect({ x: 0, y: 0, width: 400, height: 200 }, 800, 600, 1, 64)
    expect(view.zoom).toBe(2)
    expect(view.x).toBe(0)
    expect(view.y).toBe(100 - 150)
  })
})

describe("edge pan", () => {
  it("pans only near the edges and faster further out", () => {
    expect(edgePan(400, 300, 800, 600)).toEqual({ dx: 0, dy: 0 })
    expect(edgePan(2, 300, 800, 600).dx).toBeLessThan(0)
    expect(edgePan(798, 300, 800, 600).dx).toBeGreaterThan(0)
    expect(Math.abs(edgePan(-20, 300, 800, 600).dx)).toBeGreaterThan(Math.abs(edgePan(10, 300, 800, 600).dx))
  })
})

describe("double press", () => {
  const mark = (time: number, x = 10, context = "select|0|0") => ({ time, x, y: 10, context })

  it("pairs two near presses in one context", () => {
    expect(doublePress(mark(0), mark(300))).toBe(true)
    expect(doublePress(null, mark(300))).toBe(false)
    expect(doublePress(mark(0), mark(450))).toBe(false)
    expect(doublePress(mark(0), mark(100, 20))).toBe(false)
  })

  it("never pairs across a tool, point session or draft change", () => {
    expect(doublePress(mark(0, 10, "path|0|3"), mark(100, 10, "select|0|4"))).toBe(false)
    expect(doublePress(mark(0, 10, "select|0|4"), mark(100, 10, "select|7|4"))).toBe(false)
    expect(doublePress(mark(0, 10, "path|0|4"), mark(100, 10, "path|0|5"))).toBe(false)
  })
})
