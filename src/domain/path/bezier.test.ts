import { describe, expect, it } from "vitest"
import {
  type Cubic,
  cubicAt,
  cubicBox,
  emptyBox,
  fitFixedTangents,
  inverseCubic,
  nearestOnCubic,
  splitCubic
} from "./bezier.ts"
import { random } from "../demo.ts"

const curves: ReadonlyArray<readonly [string, Cubic]> = [
  ["arch", [0, 0, 30, -60, 90, -60, 120, 0]],
  ["s-curve", [0, 0, 100, -80, 0, 80, 100, 0]],
  ["loop", [0, 0, 150, 100, -50, 100, 100, 0]],
  ["cusp", [0, 0, 100, 100, 0, 100, 100, 0]],
  ["collinear overshoot", [0, 0, 200, 0, -100, 0, 100, 0]]
]

const dense = (c: Cubic, n = 2000) => Array.from({ length: n + 1 }, (_, i) => cubicAt(c, i / n))

describe("split", () => {
  for (const [name, c] of curves) {
    it(`keeps the ${name} shape at dense samples`, () => {
      for (const t of [0.13, 0.5, 0.91]) {
        const [a, b] = splitCubic(c, t)
        for (let i = 0; i <= 50; i++) {
          const s = i / 50
          const left = cubicAt(a, s)
          const want = cubicAt(c, s * t)
          expect(left.x).toBeCloseTo(want.x, 9)
          expect(left.y).toBeCloseTo(want.y, 9)
          const right = cubicAt(b, s)
          const other = cubicAt(c, t + s * (1 - t))
          expect(right.x).toBeCloseTo(other.x, 9)
          expect(right.y).toBeCloseTo(other.y, 9)
        }
      }
    })
  }
})

describe("tight bounds", () => {
  for (const [name, c] of curves) {
    it(`matches dense sampling for the ${name}`, () => {
      const box = emptyBox(new Float64Array(4))
      cubicBox(c, box)
      const points = dense(c)
      const minX = Math.min(...points.map((p) => p.x))
      const maxX = Math.max(...points.map((p) => p.x))
      const minY = Math.min(...points.map((p) => p.y))
      const maxY = Math.max(...points.map((p) => p.y))
      expect(box[0]).toBeCloseTo(minX, 4)
      expect(box[2]).toBeCloseTo(maxX, 4)
      expect(box[1]).toBeCloseTo(minY, 4)
      expect(box[3]).toBeCloseTo(maxY, 4)
      expect(box[0]!).toBeLessThanOrEqual(minX + 1e-9)
      expect(box[3]!).toBeGreaterThanOrEqual(maxY - 1e-9)
    })
  }
})

describe("nearest point", () => {
  for (const [name, c] of curves) {
    for (const zoom of [1, 64]) {
      it(`stays within tolerance on the ${name} at zoom ${zoom}`, () => {
        const tolerance = 4 / zoom
        const rand = random(7)
        const points = dense(c, 4000)
        for (let k = 0; k < 30; k++) {
          const px = -20 + rand() * 160
          const py = -80 + rand() * 160
          const near = nearestOnCubic(c, px, py, Infinity, tolerance)
          let best = Infinity
          for (const p of points) best = Math.min(best, Math.hypot(p.x - px, p.y - py))
          expect(near.resolved).toBe(true)
          expect(near.distance).toBeLessThanOrEqual(best + tolerance / 4 + 1e-6)
        }
      })
    }
  }
})

describe("inverse split", () => {
  it("rebuilds the source exactly from both halves", () => {
    const c: Cubic = [0, 0, 30, -60, 90, -60, 120, 0]
    const [a, b] = splitCubic(c, 0.37)
    const back = inverseCubic(a, b)
    expect(back).not.toBeNull()
    for (let i = 0; i < 8; i++) expect(back!.cubic[i]).toBeCloseTo(c[i]!, 9)
  })
})

describe("fit", () => {
  const sample = (c: Cubic, n = 24) => {
    const ts = Array.from({ length: n }, (_, i) => (i + 1) / (n + 1))
    return { ts, samples: ts.map((t) => cubicAt(c, t)) }
  }

  it("restores a semicircle closely and repeats", () => {
    const k = 0.5522847498
    const r = 100
    const quarterA: Cubic = [-r, 0, -r, -k * r, -k * r, -r, 0, -r]
    const quarterB: Cubic = [0, -r, k * r, -r, r, -k * r, r, 0]
    const { ts } = sample(quarterA, 12)
    const samples = [...ts.map((t) => cubicAt(quarterA, t)), cubicAt(quarterA, 1), ...ts.map((t) => cubicAt(quarterB, t))]
    const all = samples.map((_, i) => (i + 1) / (samples.length + 1))
    const input = {
      samples,
      ts: all,
      start: { x: -r, y: 0 },
      end: { x: r, y: 0 },
      startTangent: { x: 0, y: -1 },
      endTangent: { x: 0, y: -1 },
      bound: Math.hypot(2 * r, r)
    }
    const fit = fitFixedTangents(input)
    const again = fitFixedTangents(input)
    expect(fit).not.toBeNull()
    expect(again).toEqual(fit)
    const top = cubicAt(fit!, 0.5)
    expect(Math.abs(top.y + r)).toBeLessThan(r * 0.1)
  })
})
