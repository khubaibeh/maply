import { describe, expect, it } from "vitest"
import {
  bendCubic,
  type Cubic,
  cubicAt,
  cubicBox,
  elevate,
  emptyBox,
  fitFixedTangents,
  inverseCubic,
  inverseQuad,
  nearestOnCubic,
  type Quad,
  quadAt,
  quadBox,
  splitCubic,
  splitQuad
} from "./bezier.ts"
import { random } from "../engine/testing.ts"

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

  it("splits a quadratic exactly", () => {
    const q: Quad = [0, 0, 50, 90, 100, 0]
    const [a, b] = splitQuad(q, 0.3)
    for (let i = 0; i <= 20; i++) {
      const s = i / 20
      expect(quadAt(a, s).x).toBeCloseTo(quadAt(q, s * 0.3).x, 10)
      expect(quadAt(b, s).y).toBeCloseTo(quadAt(q, 0.3 + s * 0.7).y, 10)
    }
  })
})

describe("elevation", () => {
  it("turns a quadratic into the same cubic", () => {
    const q: Quad = [3, 4, 70, -40, 120, 30]
    const c = elevate(q)
    for (let i = 0; i <= 40; i++) {
      const t = i / 40
      expect(cubicAt(c, t).x).toBeCloseTo(quadAt(q, t).x, 10)
      expect(cubicAt(c, t).y).toBeCloseTo(quadAt(q, t).y, 10)
    }
  })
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

  it("handles a linear derivative and a constant one", () => {
    const line: Cubic = [0, 0, 10, 10, 20, 20, 30, 30]
    const box = emptyBox(new Float64Array(4))
    cubicBox(line, box)
    expect(Array.from(box)).toEqual([0, 0, 30, 30])
    const flat: Cubic = [5, 5, 5, 5, 5, 5, 5, 5]
    cubicBox(flat, emptyBox(box))
    expect(Array.from(box)).toEqual([5, 5, 5, 5])
  })

  it("is tighter than the control hull for an arch", () => {
    const box = emptyBox(new Float64Array(4))
    cubicBox([0, 0, 0, -100, 100, -100, 100, 0], box)
    expect(box[1]).toBeCloseTo(-75, 9)
  })

  it("bounds a quadratic", () => {
    const box = emptyBox(new Float64Array(4))
    quadBox([0, 0, 50, 100, 100, 0], box)
    expect(box[3]).toBeCloseTo(50, 9)
  })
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

  it("checks along the chord as well as across it", () => {
    const c: Cubic = [0, 0, 200, 0, -100, 0, 100, 0]
    const near = nearestOnCubic(c, 130, 0, Infinity, 0.1)
    const far = Math.max(...dense(c).map((p) => p.x))
    expect(near.distance).toBeCloseTo(Math.max(0, 130 - far), 1)
  })
})

describe("inverse split", () => {
  it("rebuilds the source exactly from both halves", () => {
    const c: Cubic = [0, 0, 30, -60, 90, -60, 120, 0]
    const [a, b] = splitCubic(c, 0.37)
    const back = inverseCubic(a, b)
    expect(back).not.toBeNull()
    for (let i = 0; i < 8; i++) expect(back!.cubic[i]).toBeCloseTo(c[i]!, 9)
  })

  it("accepts a near match and rejects two unrelated curves", () => {
    const c: Cubic = [0, 0, 30, -60, 90, -60, 120, 0]
    const [a, b] = splitCubic(c, 0.5)
    const nudged: Cubic = [b[0], b[1], b[2] + 1e-12, b[3], b[4], b[5], b[6], b[7]]
    expect(inverseCubic(a, nudged)).not.toBeNull()
    const bent: Cubic = [b[0], b[1], b[2], b[3] + 9, b[4], b[5], b[6], b[7]]
    expect(inverseCubic(a, bent)).toBeNull()
  })

  it("falls back on a stationary split with a 0/0 ratio", () => {
    const c: Cubic = [0, 0, 100, 100, 0, 100, 100, 0]
    const [a, b] = splitCubic(c, 0.5)
    const back = inverseCubic(a, b)
    if (back !== null) {
      const [x, y] = splitCubic(back.cubic, back.t)
      for (let i = 0; i < 8; i++) {
        expect(x[i]).toBeCloseTo(a[i]!, 6)
        expect(y[i]).toBeCloseTo(b[i]!, 6)
      }
    }
  })

  it("rebuilds a quadratic", () => {
    const q: Quad = [0, 0, 50, 90, 100, 0]
    const [a, b] = splitQuad(q, 0.61)
    const back = inverseQuad(a, b)
    expect(back).not.toBeNull()
    expect(back!.quad[2]).toBeCloseTo(50, 9)
    expect(back!.quad[3]).toBeCloseTo(90, 9)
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

  it("keeps lengths inside [0, H]", () => {
    const c: Cubic = [0, 0, 100, -80, 0, 80, 100, 0]
    const { ts, samples } = sample(c)
    for (const bound of [0, 10, 1000]) {
      const fit = fitFixedTangents({
        samples,
        ts,
        start: { x: 0, y: 0 },
        end: { x: 100, y: 0 },
        startTangent: { x: 1, y: -0.8 },
        endTangent: { x: 1, y: 0.8 },
        bound
      })!
      expect(Math.hypot(fit[2] - fit[0], fit[3] - fit[1])).toBeLessThanOrEqual(bound + 1e-9)
      expect(Math.hypot(fit[4] - fit[6], fit[5] - fit[7])).toBeLessThanOrEqual(bound + 1e-9)
    }
  })

  it("uses H/3 for a zero chord with a lobe when the solve is singular", () => {
    const fit = fitFixedTangents({
      samples: [],
      ts: [],
      start: { x: 0, y: 0 },
      end: { x: 0, y: 0 },
      startTangent: { x: 1, y: 0 },
      endTangent: { x: 1, y: 0 },
      bound: 90
    })!
    expect(fit[2]).toBeCloseTo(30, 9)
  })

  it("uses min(H, chord/3) for a singular solve", () => {
    const fit = fitFixedTangents({
      samples: [],
      ts: [],
      start: { x: 0, y: 0 },
      end: { x: 90, y: 0 },
      startTangent: { x: 1, y: 0 },
      endTangent: { x: -1, y: 0 },
      bound: 10
    })!
    expect(fit[2]).toBeCloseTo(10, 9)
  })
})

describe("bend", () => {
  it("moves the picked point by the pointer delta", () => {
    const c: Cubic = [0, 0, 30, 0, 70, 0, 100, 0]
    const t = 0.4
    const solve = bendCubic(t, 0, 20)
    const bent: Cubic = [c[0], c[1], c[2] + solve.dx1, c[3] + solve.dy1, c[4] + solve.dx2, c[5] + solve.dy2, c[6], c[7]]
    expect(cubicAt(bent, t).y).toBeCloseTo(cubicAt(c, t).y + 20, 9)
  })

  it("reports a high gain near an end", () => {
    expect(bendCubic(0.5, 1, 0).gain).toBeLessThan(2)
    expect(bendCubic(0.02, 1, 0).gain).toBeGreaterThan(8)
  })
})
