import { describe, expect, it } from "vitest"
import { chooseComposition, type ComposeInput, layerWindow, planLayers } from "./layers.ts"

const base: ComposeInput = {
  plan: "none",
  liftVariant: 0,
  liftIds: null,
  transform: null,
  hold: null,
  live: null,
  edited: null,
  layer: null,
  cover: null,
  editsAlone: () => false,
  liftReady: () => true
}

const move = { matrix: { a: 1, b: 0, c: 0, d: 1, e: 5, f: 7 }, copy: false, moves: true }

describe("layer plan", () => {
  it("lifts a part of the document and keeps the whole one whole", () => {
    const ids = new Set(["a"])
    expect(planLayers({ size: 0, revision: 3, membership: ids }, 4, false)).toEqual({ kind: "none" })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 1, false)).toEqual({ kind: "all", variant: 3 })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 4, false)).toEqual({ kind: "lift", variant: 3, ids })
    expect(planLayers({ size: 1, revision: 3, membership: ids }, 4, true)).toEqual({ kind: "none" })
  })
})

describe("compose choice", () => {
  it("moves the whole set by the transform", () => {
    expect(chooseComposition({ ...base, plan: "all", transform: move })).toEqual({ kind: "moved", dx: 5, dy: 7 })
  })

  it("moves the whole set by a held offset", () => {
    const hold = { dx: 2, dy: 3, plan: "all" as const, variant: 1, revision: 1, live: false }
    expect(chooseComposition({ ...base, plan: "all", hold })).toEqual({ kind: "moved", dx: 2, dy: 3 })
  })

  it("draws a lift on the tiles only once the lift tiles are ready", () => {
    const lift = { ...base, plan: "lift" as const, liftVariant: 4, transform: move }
    expect(chooseComposition({ ...lift, liftReady: () => false }).kind).toBe("tiles")
    expect(chooseComposition(lift).kind).toBe("lift-tiles")
  })

  it("falls back to plain tiles with nothing in flight", () => {
    expect(chooseComposition(base)).toEqual({ kind: "tiles" })
  })
})

describe("layer window", () => {
  const view = { x: 0, y: 0, zoom: 1 }
  const box = { x: 500, y: 300, width: 20_000, height: 20_000 }
  const shift = (e: number, f: number) => ({ a: 1, b: 0, c: 0, d: 1, e, f })

  it("covers the part of the selection that a drag brings into view", () => {
    for (let e = -3000; e <= 3000; e += 137) {
      for (let f = -2400; f <= 2400; f += 211) {
        const area = layerWindow(box, view, 1000, 800, 1, shift(e, f))
        const left = Math.max(box.x, view.x - e)
        const right = Math.min(box.x + box.width, view.x - e + 1000)
        const top = Math.max(box.y, view.y - f)
        const bottom = Math.min(box.y + box.height, view.y - f + 800)
        if (left >= right || top >= bottom) continue
        expect(area).not.toBeNull()
        expect([area!.x0 <= left, area!.x1 >= right, area!.y0 <= top, area!.y1 >= bottom]).toEqual([true, true, true, true])
      }
    }
  })

  it("asks again when only the far edge moves, and not within one step", () => {
    const still = layerWindow(box, view, 1000, 800, 1, null)!
    const left = layerWindow(box, view, 1000, 800, 1, shift(-400, 0))!
    expect(left.x0).toBe(still.x0)
    expect(left.x1).toBeGreaterThan(still.x1)
    expect(left.key).not.toBe(still.key)
    expect(layerWindow(box, view, 1000, 800, 1, shift(-100, 0))!.key).toBe(still.key)
    const up = layerWindow(box, view, 1000, 800, 1, shift(0, -300))!
    expect(up.y0).toBe(still.y0)
    expect(up.key).not.toBe(still.key)
  })
})
