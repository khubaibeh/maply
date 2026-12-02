import { describe, expect, it } from "vitest"
import type { RectElement } from "../../domain/model.ts"
import { TileCache } from "./tiles.ts"

const bitmap = { close: () => {}, width: 1, height: 1 } as unknown as ImageBitmap

const bar: RectElement = {
  id: "bar",
  orderKey: "a0",
  type: "rect",
  name: "bar",
  locked: false,
  visible: true,
  x: 10,
  y: 600,
  width: 400,
  height: 20,
  fill: "#000000",
  stroke: "none",
  strokeWidth: 0,
  bindable: true
}

const turned: RectElement = { ...bar, rotation: 90 }

describe("tiles", () => {
  it("mark the tile under a turned corner stale on the turn and on the undo", () => {
    const cache = new TileCache()
    cache.reset(1, 0)
    cache.put(0, 1, 0, { scale: 1, col: 0, row: 0 }, bitmap)
    cache.invalidate({ kind: "remote", revision: 1, changeSet: { label: "Rotate", turn: true, elements: [{ kind: "update", before: bar, after: turned }] } })
    cache.process(null, -1)
    expect(cache.at("0|1|0|0", 1)).toBeUndefined()
    cache.put(0, 1, 1, { scale: 1, col: 0, row: 0 }, bitmap)
    cache.invalidate({ kind: "remote", revision: 2, changeSet: { label: "Rotate", elements: [{ kind: "update", before: turned, after: bar }] } })
    cache.process(null, -1)
    expect(cache.at("0|1|0|0", 2)).toBeUndefined()
  })

  it("keep a tile that neither box reaches", () => {
    const cache = new TileCache()
    cache.reset(1, 0)
    cache.put(0, 1, 0, { scale: 1, col: 3, row: 0 }, bitmap)
    cache.invalidate({ kind: "remote", revision: 1, changeSet: { label: "Rotate", turn: true, elements: [{ kind: "update", before: bar, after: turned }] } })
    cache.process(null, -1)
    expect(cache.at("0|1|3|0", 1)).toBeDefined()
  })
})
