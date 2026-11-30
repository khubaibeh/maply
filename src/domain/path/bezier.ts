export interface Vec {
  readonly x: number
  readonly y: number
}

export type Cubic = readonly [number, number, number, number, number, number, number, number]

export type Quad = readonly [number, number, number, number, number, number]

export const relEps = 1e-9

export const allowance = (...values: ReadonlyArray<number>): number => {
  let scale = 1
  for (const value of values) {
    const a = Math.abs(value)
    if (a > scale) scale = a
  }
  return scale * relEps * 64
}

export const cubicAt = (c: Cubic, t: number): Vec => {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const d = 3 * u * t * t
  const e = t * t * t
  return { x: a * c[0] + b * c[2] + d * c[4] + e * c[6], y: a * c[1] + b * c[3] + d * c[5] + e * c[7] }
}

export const quadAt = (q: Quad, t: number): Vec => {
  const u = 1 - t
  return {
    x: u * u * q[0] + 2 * u * t * q[2] + t * t * q[4],
    y: u * u * q[1] + 2 * u * t * q[3] + t * t * q[5]
  }
}

export const cubicDerivative = (c: Cubic, t: number): Vec => {
  const u = 1 - t
  return {
    x: 3 * u * u * (c[2] - c[0]) + 6 * u * t * (c[4] - c[2]) + 3 * t * t * (c[6] - c[4]),
    y: 3 * u * u * (c[3] - c[1]) + 6 * u * t * (c[5] - c[3]) + 3 * t * t * (c[7] - c[5])
  }
}

export const splitCubic = (c: Cubic, t: number): readonly [Cubic, Cubic] => {
  const x01 = c[0] + (c[2] - c[0]) * t
  const y01 = c[1] + (c[3] - c[1]) * t
  const x12 = c[2] + (c[4] - c[2]) * t
  const y12 = c[3] + (c[5] - c[3]) * t
  const x23 = c[4] + (c[6] - c[4]) * t
  const y23 = c[5] + (c[7] - c[5]) * t
  const xa = x01 + (x12 - x01) * t
  const ya = y01 + (y12 - y01) * t
  const xb = x12 + (x23 - x12) * t
  const yb = y12 + (y23 - y12) * t
  const xm = xa + (xb - xa) * t
  const ym = ya + (yb - ya) * t
  return [
    [c[0], c[1], x01, y01, xa, ya, xm, ym],
    [xm, ym, xb, yb, x23, y23, c[6], c[7]]
  ]
}

export const splitQuad = (q: Quad, t: number): readonly [Quad, Quad] => {
  const x01 = q[0] + (q[2] - q[0]) * t
  const y01 = q[1] + (q[3] - q[1]) * t
  const x12 = q[2] + (q[4] - q[2]) * t
  const y12 = q[3] + (q[5] - q[3]) * t
  const xm = x01 + (x12 - x01) * t
  const ym = y01 + (y12 - y01) * t
  return [
    [q[0], q[1], x01, y01, xm, ym],
    [xm, ym, x12, y12, q[4], q[5]]
  ]
}

export const elevate = (q: Quad): Cubic => [
  q[0],
  q[1],
  q[0] + (2 / 3) * (q[2] - q[0]),
  q[1] + (2 / 3) * (q[3] - q[1]),
  q[4] + (2 / 3) * (q[2] - q[4]),
  q[5] + (2 / 3) * (q[3] - q[5]),
  q[4],
  q[5]
]

export const lineCubic = (x0: number, y0: number, x1: number, y1: number): Cubic => [
  x0,
  y0,
  x0 + (x1 - x0) / 3,
  y0 + (y1 - y0) / 3,
  x0 + ((x1 - x0) * 2) / 3,
  y0 + ((y1 - y0) * 2) / 3,
  x1,
  y1
]

const quadRoots = (a: number, b: number, c: number, out: Array<number>): void => {
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c))
  if (scale === 0) return
  const na = a / scale
  const nb = b / scale
  const nc = c / scale
  if (Math.abs(na) < 1e-12) {
    if (Math.abs(nb) < 1e-12) return
    out.push(-nc / nb)
    return
  }
  const disc = nb * nb - 4 * na * nc
  if (disc < 0) {
    if (disc > -1e-14) out.push(-nb / (2 * na))
    return
  }
  const root = Math.sqrt(disc)
  const q = -0.5 * (nb + (nb < 0 ? -root : root))
  out.push(q / na)
  if (q !== 0) out.push(nc / q)
}

const axisExtrema = (p0: number, p1: number, p2: number, p3: number, out: Array<number>): void => {
  const a = -p0 + 3 * p1 - 3 * p2 + p3
  const b = 2 * (p0 - 2 * p1 + p2)
  const c = p1 - p0
  quadRoots(a, b, c, out)
}

const rootScratch: Array<number> = []

export const cubicBox = (c: Cubic, box: Float64Array): void => {
  include(box, c[0], c[1])
  include(box, c[6], c[7])
  for (let axis = 0; axis < 2; axis++) {
    const p0 = c[axis]!
    const p1 = c[axis + 2]!
    const p2 = c[axis + 4]!
    const p3 = c[axis + 6]!
    const lo = Math.min(p0, p3)
    const hi = Math.max(p0, p3)
    if (p1 >= lo && p1 <= hi && p2 >= lo && p2 <= hi) continue
    rootScratch.length = 0
    axisExtrema(p0, p1, p2, p3, rootScratch)
    for (const t of rootScratch) {
      if (!(t > 0 && t < 1)) continue
      const u = 1 - t
      const v = u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3
      const at = axis
      if (v < box[at]!) box[at] = v
      if (v > box[at + 2]!) box[at + 2] = v
    }
  }
}

export const quadBox = (q: Quad, box: Float64Array): void => {
  include(box, q[0], q[1])
  include(box, q[4], q[5])
  for (let axis = 0; axis < 2; axis++) {
    const p0 = q[axis]!
    const p1 = q[axis + 2]!
    const p2 = q[axis + 4]!
    const lo = Math.min(p0, p2)
    const hi = Math.max(p0, p2)
    if (p1 >= lo && p1 <= hi) continue
    const d = p0 - 2 * p1 + p2
    if (d === 0) continue
    const t = (p0 - p1) / d
    if (!(t > 0 && t < 1)) continue
    const u = 1 - t
    const v = u * u * p0 + 2 * u * t * p1 + t * t * p2
    const at = axis
    if (v < box[at]!) box[at] = v
    if (v > box[at + 2]!) box[at + 2] = v
  }
}

export const include = (box: Float64Array, x: number, y: number): void => {
  if (x < box[0]!) box[0] = x
  if (y < box[1]!) box[1] = y
  if (x > box[2]!) box[2] = x
  if (y > box[3]!) box[3] = y
}

export const emptyBox = (box: Float64Array): Float64Array => {
  box[0] = Infinity
  box[1] = Infinity
  box[2] = -Infinity
  box[3] = -Infinity
  return box
}

export const wangSteps = (c: Cubic, tolerance: number): number => {
  const ddx = Math.max(Math.abs(c[0] - 2 * c[2] + c[4]), Math.abs(c[2] - 2 * c[4] + c[6]))
  const ddy = Math.max(Math.abs(c[1] - 2 * c[3] + c[5]), Math.abs(c[3] - 2 * c[5] + c[7]))
  const d = Math.hypot(ddx, ddy)
  if (!(tolerance > 0) || d === 0) return 1
  return Math.max(1, Math.ceil(Math.sqrt((3 * 2 * d) / (8 * tolerance))))
}

export interface Nearest {
  t: number
  distance: number
  x: number
  y: number
  resolved: boolean
}

const hullDistance = (c: Cubic, px: number, py: number): number => {
  let minX = c[0]
  let minY = c[1]
  let maxX = c[0]
  let maxY = c[1]
  for (let i = 2; i < 8; i += 2) {
    if (c[i]! < minX) minX = c[i]!
    if (c[i]! > maxX) maxX = c[i]!
    if (c[i + 1]! < minY) minY = c[i + 1]!
    if (c[i + 1]! > maxY) maxY = c[i + 1]!
  }
  const dx = px < minX ? minX - px : px > maxX ? px - maxX : 0
  const dy = py < minY ? minY - py : py > maxY ? py - maxY : 0
  return Math.hypot(dx, dy)
}

const flatness = (c: Cubic): number => {
  const ux = 3 * c[2] - 2 * c[0] - c[6]
  const uy = 3 * c[3] - 2 * c[1] - c[7]
  const vx = 3 * c[4] - c[0] - 2 * c[6]
  const vy = 3 * c[5] - c[1] - 2 * c[7]
  return Math.sqrt(Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy)) / 4
}

export const segmentNearest = (
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { readonly t: number; readonly distance: number } => {
  const dx = x1 - x0
  const dy = y1 - y0
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len))
  return { t, distance: Math.hypot(x0 + t * dx - px, y0 + t * dy - py) }
}

export const nearestOnCubic = (
  c: Cubic,
  px: number,
  py: number,
  reach: number,
  tolerance: number,
  budget = { left: 4096 }
): Nearest => {
  const best: Nearest = { t: 0, distance: Infinity, x: c[0], y: c[1], resolved: true }
  const stack: Array<{ c: Cubic; t0: number; t1: number }> = [{ c, t0: 0, t1: 1 }]
  const limit = Math.max(tolerance / 4, 1e-12)
  while (stack.length > 0) {
    const item = stack.pop()!
    if (budget.left-- <= 0) {
      best.resolved = false
      break
    }
    const cut = Math.min(reach, best.distance)
    if (hullDistance(item.c, px, py) > cut) continue
    if (flatness(item.c) <= limit || item.t1 - item.t0 < 1e-9) {
      const hit = segmentNearest(px, py, item.c[0], item.c[1], item.c[6], item.c[7])
      if (hit.distance < best.distance) {
        const t = item.t0 + (item.t1 - item.t0) * hit.t
        const at = cubicAt(c, t)
        best.t = t
        best.distance = Math.hypot(at.x - px, at.y - py)
        best.x = at.x
        best.y = at.y
      }
      continue
    }
    const [left, right] = splitCubic(item.c, 0.5)
    const mid = (item.t0 + item.t1) / 2
    const dl = hullDistance(left, px, py)
    const dr = hullDistance(right, px, py)
    if (dl <= dr) {
      stack.push({ c: right, t0: mid, t1: item.t1 })
      stack.push({ c: left, t0: item.t0, t1: mid })
    } else {
      stack.push({ c: left, t0: item.t0, t1: mid })
      stack.push({ c: right, t0: mid, t1: item.t1 })
    }
  }
  return best
}

const close = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol

const sameCubic = (a: Cubic, b: Cubic, tol: number): boolean => {
  for (let i = 0; i < 8; i++) if (!close(a[i]!, b[i]!, tol)) return false
  return true
}

const sameQuad = (a: Quad, b: Quad, tol: number): boolean => {
  for (let i = 0; i < 6; i++) if (!close(a[i]!, b[i]!, tol)) return false
  return true
}

const candidateTs = (ratio: number, extra: ReadonlyArray<number>): Array<number> => {
  const out: Array<number> = []
  if (Number.isFinite(ratio) && ratio > 0 && ratio < 1) out.push(ratio)
  for (const t of extra) if (Number.isFinite(t) && t > 1e-6 && t < 1 - 1e-6) out.push(t)
  return out
}

const polygonLength = (values: ReadonlyArray<number>, points: number): number => {
  let total = 0
  for (let i = 1; i < points; i++) {
    total += Math.hypot(values[i * 2]! - values[i * 2 - 2]!, values[i * 2 + 1]! - values[i * 2 - 1]!)
  }
  return total
}

const polygonRatio = (left: ReadonlyArray<number>, right: ReadonlyArray<number>, points: number): number => {
  const a = polygonLength(left, points)
  const b = polygonLength(right, points)
  return a + b === 0 ? NaN : a / (a + b)
}

export const inverseCubic = (left: Cubic, right: Cubic): { readonly cubic: Cubic; readonly t: number } | null => {
  if (left[6] !== right[0] || left[7] !== right[1]) return null
  const tol = allowance(...left, ...right)
  const l1 = Math.hypot(left[6] - left[4], left[7] - left[5])
  const r1 = Math.hypot(right[2] - right[0], right[3] - right[1])
  const ratio = l1 + r1 === 0 ? NaN : l1 / (l1 + r1)
  const trials = candidateTs(ratio, [polygonRatio(left, right, 4)])
  for (const t of trials) {
    if (!(t > 1e-6 && t < 1 - 1e-6)) continue
    const u = 1 - t
    const p1x = left[0] + (left[2] - left[0]) / t
    const p1y = left[1] + (left[3] - left[1]) / t
    const p2x = right[6] + (right[4] - right[6]) / u
    const p2y = right[7] + (right[5] - right[7]) / u
    const cubic: Cubic = [left[0], left[1], p1x, p1y, p2x, p2y, right[6], right[7]]
    if (!cubic.every(Number.isFinite)) continue
    const [a, b] = splitCubic(cubic, t)
    const local = Math.max(tol, allowance(...cubic) * Math.max(1, 1 / Math.min(t, u)))
    if (sameCubic(a, left, local) && sameCubic(b, right, local)) return { cubic, t }
  }
  return null
}

export const inverseQuad = (left: Quad, right: Quad): { readonly quad: Quad; readonly t: number } | null => {
  if (left[4] !== right[0] || left[5] !== right[1]) return null
  const tol = allowance(...left, ...right)
  const l1 = Math.hypot(left[4] - left[2], left[5] - left[3])
  const r1 = Math.hypot(right[2] - right[0], right[3] - right[1])
  const ratio = l1 + r1 === 0 ? NaN : l1 / (l1 + r1)
  const trials = candidateTs(ratio, [polygonRatio(left, right, 3)])
  for (const t of trials) {
    const u = 1 - t
    const qx = left[0] + (left[2] - left[0]) / t
    const qy = left[1] + (left[3] - left[1]) / t
    const quad: Quad = [left[0], left[1], qx, qy, right[4], right[5]]
    if (!quad.every(Number.isFinite)) continue
    const [a, b] = splitQuad(quad, t)
    const local = Math.max(tol, allowance(...quad) * Math.max(1, 1 / Math.min(t, u)))
    if (sameQuad(a, left, local) && sameQuad(b, right, local)) return { quad, t }
  }
  return null
}

export interface FitInput {
  readonly samples: ReadonlyArray<Vec>
  readonly ts: ReadonlyArray<number>
  readonly start: Vec
  readonly end: Vec
  readonly startTangent: Vec | null
  readonly endTangent: Vec | null
  readonly bound: number
}

export interface FitResult {
  readonly cubic: Cubic
  readonly fallback: boolean
}

const unit = (v: Vec | null): Vec | null => {
  if (v === null) return null
  const len = Math.hypot(v.x, v.y)
  if (!(len > 0) || !Number.isFinite(len)) return null
  return { x: v.x / len, y: v.y / len }
}

export const fitFixedTangents = (input: FitInput): Cubic | null => {
  const t1 = unit(input.startTangent)
  const t2 = unit(input.endTangent)
  const p0 = input.start
  const p3 = input.end
  const bound = input.bound
  const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y)
  if (t1 === null || t2 === null) return null
  const fallbackLength = chord > 0 ? Math.min(bound, chord / 3) : bound / 3
  let c00 = 0
  let c01 = 0
  let c11 = 0
  let x0 = 0
  let x1 = 0
  for (let i = 0; i < input.samples.length; i++) {
    const t = input.ts[i]!
    const u = 1 - t
    const b0 = u * u * u
    const b1 = 3 * u * u * t
    const b2 = 3 * u * t * t
    const b3 = t * t * t
    const a1x = t1.x * b1
    const a1y = t1.y * b1
    const a2x = t2.x * b2
    const a2y = t2.y * b2
    c00 += a1x * a1x + a1y * a1y
    c01 += a1x * a2x + a1y * a2y
    c11 += a2x * a2x + a2y * a2y
    const s = input.samples[i]!
    const rx = s.x - (b0 + b1) * p0.x - (b2 + b3) * p3.x
    const ry = s.y - (b0 + b1) * p0.y - (b2 + b3) * p3.y
    x0 += a1x * rx + a1y * ry
    x1 += a2x * rx + a2y * ry
  }
  const det = c00 * c11 - c01 * c01
  let alpha: number
  let beta: number
  const scale = Math.max(c00 * c11, 1e-300)
  if (Math.abs(det) <= 1e-12 * scale || !Number.isFinite(det)) {
    alpha = fallbackLength
    beta = fallbackLength
  } else {
    alpha = (x0 * c11 - c01 * x1) / det
    beta = (c00 * x1 - c01 * x0) / det
    if (!Number.isFinite(alpha) || !Number.isFinite(beta)) {
      alpha = fallbackLength
      beta = fallbackLength
    }
  }
  alpha = Math.max(0, Math.min(bound, alpha))
  beta = Math.max(0, Math.min(bound, beta))
  const cubic: Cubic = [p0.x, p0.y, p0.x + t1.x * alpha, p0.y + t1.y * alpha, p3.x + t2.x * beta, p3.y + t2.y * beta, p3.x, p3.y]
  return cubic.every(Number.isFinite) ? cubic : null
}

export interface BendSolve {
  readonly dx1: number
  readonly dy1: number
  readonly dx2: number
  readonly dy2: number
  readonly gain: number
}

export const bendCubic = (t: number, dx: number, dy: number): BendSolve => {
  const u = 1 - t
  const w1 = 3 * u * u * t
  const w2 = 3 * u * t * t
  const norm = w1 * w1 + w2 * w2
  if (!(norm > 0)) return { dx1: 0, dy1: 0, dx2: 0, dy2: 0, gain: Infinity }
  const k1 = w1 / norm
  const k2 = w2 / norm
  return { dx1: dx * k1, dy1: dy * k1, dx2: dx * k2, dy2: dy * k2, gain: Math.max(k1, k2) }
}

export const bendQuad = (t: number, dx: number, dy: number): { readonly dx: number; readonly dy: number; readonly gain: number } => {
  const w = 2 * t * (1 - t)
  if (!(w > 0)) return { dx: 0, dy: 0, gain: Infinity }
  return { dx: dx / w, dy: dy / w, gain: (2 / 3) / w }
}

export const autoTangent = (prev: Vec | null, at: Vec, next: Vec | null): Vec | null => {
  if (prev !== null && next !== null) {
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    if (dx !== 0 || dy !== 0) return { x: dx, y: dy }
    const cx = at.x - prev.x
    const cy = at.y - prev.y
    if (cx !== 0 || cy !== 0) return { x: -cy, y: cx }
    return null
  }
  if (next !== null) {
    const dx = next.x - at.x
    const dy = next.y - at.y
    return dx !== 0 || dy !== 0 ? { x: dx, y: dy } : null
  }
  if (prev !== null) {
    const dx = at.x - prev.x
    const dy = at.y - prev.y
    return dx !== 0 || dy !== 0 ? { x: dx, y: dy } : null
  }
  return null
}

export const snapAngle = (from: Vec, to: Vec): Vec => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return to
  const step = Math.PI / 4
  const angle = Math.round(Math.atan2(dy, dx) / step) * step
  const cos = Math.abs(Math.cos(angle)) < 1e-12 ? 0 : Math.cos(angle)
  const sin = Math.abs(Math.sin(angle)) < 1e-12 ? 0 : Math.sin(angle)
  return { x: from.x + cos * length, y: from.y + sin * length }
}

