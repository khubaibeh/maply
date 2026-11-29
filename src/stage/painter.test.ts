import { describe, expect, it } from "vitest"
import { type Canvas2D, planSet, runPlan } from "./painter.ts"
import { TileCache, type TileEntry, tileKey, visibleRange } from "./tiles.ts"

const view = { x: 0, y: 0, zoom: 1 }
const place = { view, k: 1, ox: 0, oy: 0 }
const backdrop = { revision: 3, x: 0, y: 0, scale: 0.1, bitmap: { width: 100, height: 100 } }

const stubCache = (keys: ReadonlySet<string>, scales: ReadonlyArray<number>) => {
  const counter = { lookups: 0 }
  const cache = {
    at: (key: string): TileEntry | undefined => {
      counter.lookups++
      return keys.has(key) ? ({ key, bitmap: { key } } as unknown as TileEntry) : undefined
    },
    scales: () => scales
  } as unknown as TileCache
  return { cache, counter }
}

interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const inside = (r: Rect, x: number, y: number): boolean => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h

const sourceCounter = (width: number, height: number, step: number) => {
  const hits = new Map<string, number>()
  const stack: Array<Array<{ readonly rects: ReadonlyArray<Rect>; readonly rule: string }>> = []
  let clips: Array<{ readonly rects: ReadonlyArray<Rect>; readonly rule: string }> = []
  let path: Array<Rect> = []
  const clipped = (x: number, y: number): boolean =>
    clips.every((clip) => {
      const n = clip.rects.filter((r) => inside(r, x, y)).length
      return clip.rule === "evenodd" ? n % 2 === 1 : n > 0
    })
  const ctx: Canvas2D = {
    save: () => void stack.push(clips),
    restore: () => void (clips = stack.pop() ?? []),
    beginPath: () => void (path = []),
    rect: (x, y, w, h) => void path.push({ x, y, w, h }),
    clip: (rule) => void (clips = [...clips, { rects: path, rule: rule ?? "nonzero" }]),
    drawImage: (_image, x, y, w, h) => {
      for (let py = step / 2; py < height; py += step) {
        for (let px = step / 2; px < width; px += step) {
          if (!inside({ x, y, w, h }, px, py) || !clipped(px, py)) continue
          const at = `${px},${py}`
          hits.set(at, (hits.get(at) ?? 0) + 1)
        }
      }
    }
  }
  return { ctx, hits }
}

describe("planSet", () => {
  it("fills gaps in the full scene from the overview", () => {
    const plan = planSet(new TileCache(), backdrop, visibleRange(view, 800, 600, 1), 0, 3, place)
    expect(plan.gaps).toBe(0)
    expect(plan.ops.some((op) => op.kind === "backdrop")).toBe(true)
  })

  it("never fills a lifted set from the overview, which still holds the selection", () => {
    const plan = planSet(new TileCache(), backdrop, visibleRange(view, 800, 600, 1), 4, 3, place)
    expect(plan.gaps).toBeGreaterThan(0)
    expect(plan.ops.some((op) => op.kind === "backdrop")).toBe(false)
  })

  it("bounds the fallback search when only a far finer scale is cached", () => {
    const low = { x: 0, y: 0, zoom: 0.03125 }
    const range = visibleRange(low, 511, 511, 1)
    const { cache, counter } = stubCache(new Set([tileKey(0, 64, 0, 0)]), [64])
    const started = performance.now()
    const plan = planSet(cache, { ...backdrop, revision: 3 }, range, 0, 3, { view: low, k: low.zoom, ox: 0, oy: 0 })
    const cells = (range.c1 - range.c0 + 1) * (range.r1 - range.r0 + 1)
    expect(counter.lookups).toBeLessThanOrEqual(cells * 17)
    expect(performance.now() - started).toBeLessThan(20)
    expect(plan.gaps).toBe(0)
  })

  it("draws each pixel from one source when an older tile covers part of a cell over the overview", () => {
    const range = visibleRange(view, 800, 600, 1)
    const { cache } = stubCache(new Set([tileKey(0, 2, 0, 0)]), [2])
    const plan = planSet(cache, backdrop, range, 0, 3, place)
    expect(plan.ops.some((op) => op.kind === "patch")).toBe(true)
    const { ctx, hits } = sourceCounter(800, 600, 8)
    runPlan(ctx, plan, { ...backdrop, bitmap: { width: 100, height: 100 } as unknown as ImageBitmap }, place)
    const counts = new Set(hits.values())
    expect(hits.size).toBe((800 / 8) * (600 / 8))
    expect([...counts]).toEqual([1])
  })
})
