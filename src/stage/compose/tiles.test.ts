import { describe, expect, it } from "vitest"
import { translation } from "../../domain/geometry.ts"
import type { ChangeSet, Rect, RectElement } from "../../domain/model.ts"
import type { SceneChange } from "../../engine/publisher.ts"
import { emptySelection } from "../../engine/session.ts"
import { shiftBoxes, TileCache, tileLimits } from "./tiles.ts"

const scale = 0.5
const world = 1024
const span = 10

const fakeBitmap = (): ImageBitmap => ({ close: () => {}, width: 512, height: 512 }) as ImageBitmap

const filled = (revision: number): TileCache => {
  const tiles = new TileCache()
  tiles.reset(1, revision)
  for (let row = 0; row < span; row++) {
    for (let col = 0; col < span; col++) tiles.put(0, 1, revision, { scale, col, row }, fakeBitmap())
  }
  return tiles
}

const commit = (revision: number, changeSet: ChangeSet, direction: "forward" | "backward"): SceneChange => ({
  kind: "commit",
  commit: { generation: 1, revision, changeSet, direction, selection: emptySelection, invalidated: 0 }
})

const blockMove = (count: number, dx: number, dy: number, certified = true): ChangeSet => {
  const members = Int32Array.from({ length: count }, (_, i) => i)
  const ids = Array.from({ length: count }, (_, i) => `e${i}`)
  return {
    label: "Move",
    elements: [],
    moves: [{ ids, members, dx, dy }],
    ...(certified ? { transform: { matrix: translation(dx, dy), margin: 0, members, certified: true } } : {})
  }
}

const stale = (tiles: TileCache): Set<string> => {
  const out = new Set<string>()
  for (const entry of tiles.entries.values()) if (entry.revision !== tiles.revision) out.add(`${entry.spec.col},${entry.spec.row}`)
  return out
}

const touching = (boxes: ReadonlyArray<Rect>): Set<string> => {
  const out = new Set<string>()
  for (const box of boxes) {
    for (let row = Math.floor(box.y / world); row <= Math.floor((box.y + box.height) / world); row++) {
      for (let col = Math.floor(box.x / world); col <= Math.floor((box.x + box.width) / world); col++) {
        if (row >= 0 && row < span && col >= 0 && col < span) out.add(`${col},${row}`)
      }
    }
  }
  return out
}

describe("tile staleness for large certified moves", () => {
  it("marks only the tiles under the old and new box, for the move and its undo", () => {
    const tiles = filled(1)
    const moved = blockMove(tileLimits.boxLimit + 10, 3000, 2200)
    const pad = 4
    const home: Rect = { x: 1500, y: 1700, width: 900, height: 300 }
    const away: Rect = { x: home.x + 3000, y: home.y + 2200, width: home.width, height: home.height }
    const padded = (r: Rect): Rect => ({ x: r.x - pad, y: r.y - pad, width: r.width + 2 * pad, height: r.height + 2 * pad })
    const forward = commit(2, moved, "forward")
    tiles.invalidate(forward, shiftBoxes(forward, () => ({ box: away, pad })))
    tiles.process(null, 0)
    const want = touching([padded(home), padded(away)])
    expect(stale(tiles)).toEqual(want)
    expect(want.size).toBeLessThan(span * span / 4)
    for (const entry of tiles.entries.values()) entry.revision = 2
    const backward = commit(3, moved, "backward")
    tiles.invalidate(backward, shiftBoxes(backward, () => ({ box: home, pad })))
    tiles.process(null, 0)
    expect(stale(tiles)).toEqual(want)
  })

  it("keeps every tile stale for moves without a certified transform", () => {
    const tiles = filled(1)
    const moved = blockMove(10, 3000, 2200, false)
    const change = commit(2, moved, "forward")
    expect(shiftBoxes(change, () => ({ box: { x: 0, y: 0, width: 1, height: 1 }, pad: 0 }))).toBeNull()
    tiles.invalidate(change, null)
    tiles.process(null, 0)
    expect(stale(tiles).size).toBe(span * span)
  })

  it("leaves small certified moves to the per-element test", () => {
    const members = Int32Array.of(0)
    const change = commit(2, {
      label: "Move",
      elements: [],
      transform: { matrix: translation(5, 5), margin: 0, members, certified: true }
    }, "forward")
    expect(shiftBoxes(change, () => ({ box: { x: 0, y: 0, width: 1, height: 1 }, pad: 0 }))).toBeNull()
  })
})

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
