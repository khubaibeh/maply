import { describe, expect, it } from "vitest"
import { chooseComposition, type ComposeInput, planLayers } from "./layers.ts"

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
