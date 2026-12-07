import { describe, expect, it } from "vitest"
import { translation } from "../../domain/geometry.ts"
import type { ChangeSet, Rect } from "../../domain/model.ts"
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
})

describe("tile trim", () => {
  it("counts a trim as a change only when it deletes a tile", () => {
    const tiles = new TileCache()
    tiles.reset(1, 1)
    for (let col = 0; col < 200; col++) tiles.put(0, 1, 1, { scale, col, row: 0 }, fakeBitmap())
    const edits = tiles.edits
    tiles.trim(new Set(tiles.entries.keys()))
    expect(tiles.entries.size).toBe(200)
    expect(tiles.edits).toBe(edits)
    tiles.trim(new Set())
    expect(tiles.entries.size).toBeLessThan(200)
    expect(tiles.edits).not.toBe(edits)
  })
})
