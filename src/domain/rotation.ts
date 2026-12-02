import type { Affine, Element, ImageElement, Point, Rect, RectElement, TextElement } from "./model.ts"

export type Turnable = RectElement | TextElement | ImageElement

export const turnable = (element: Element): element is Turnable =>
  element.type === "rect" || element.type === "text" || element.type === "image"

export const angleOf = (element: Element): number => turnable(element) ? element.rotation ?? 0 : 0

const exactAngles = [0, 90, -90, 180, -180] as const

export const normalizeAngle = (degrees: number): number => {
  if (!Number.isFinite(degrees)) return 0
  let a = degrees % 360
  if (a <= -180) a += 360
  else if (a > 180) a -= 360
  for (const exact of exactAngles) if (Math.abs(a - exact) <= 0.005) a = exact
  a = Math.round(a * 100) / 100
  if (a <= -180) a += 360
  return a === 0 ? 0 : a
}

export const quarterTurn = (degrees: number): boolean => {
  const a = ((degrees % 90) + 90) % 90
  return a === 0
}

export const cosSin = (degrees: number): readonly [number, number] => {
  const a = ((degrees % 360) + 360) % 360
  if (a === 0) return [1, 0]
  if (a === 90) return [0, 1]
  if (a === 180) return [-1, 0]
  if (a === 270) return [0, -1]
  const r = (degrees * Math.PI) / 180
  return [Math.cos(r), Math.sin(r)]
}

export const turnAbout = (degrees: number, px: number, py: number): Affine => {
  const [c, s] = cosSin(degrees)
  return { a: c, b: s, c: -s, d: c, e: px - c * px + s * py, f: py - s * px - c * py }
}

export const turnPoint = (degrees: number, px: number, py: number, x: number, y: number): Point => {
  const [c, s] = cosSin(degrees)
  const dx = x - px
  const dy = y - py
  return { x: px + c * dx - s * dy, y: py + s * dx + c * dy }
}

export const centreOf = (box: Rect): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })

export const toLocal = (element: Turnable, x: number, y: number): Point => {
  const angle = element.rotation ?? 0
  if (angle === 0) return { x, y }
  return turnPoint(-angle, element.x + element.width / 2, element.y + element.height / 2, x, y)
}

export const toWorld = (element: Turnable, x: number, y: number): Point => {
  const angle = element.rotation ?? 0
  if (angle === 0) return { x, y }
  return turnPoint(angle, element.x + element.width / 2, element.y + element.height / 2, x, y)
}

export const cornersOf = (box: Rect, degrees: number): ReadonlyArray<Point> => {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  return [
    turnPoint(degrees, cx, cy, box.x, box.y),
    turnPoint(degrees, cx, cy, box.x + box.width, box.y),
    turnPoint(degrees, cx, cy, box.x + box.width, box.y + box.height),
    turnPoint(degrees, cx, cy, box.x, box.y + box.height)
  ]
}

export const turnedBox = (x: number, y: number, width: number, height: number, degrees: number, out: Float64Array, offset: number): void => {
  if (degrees === 0) {
    out[offset] = x
    out[offset + 1] = y
    out[offset + 2] = x + width
    out[offset + 3] = y + height
    return
  }
  const [c, s] = cosSin(degrees)
  const hx = (Math.abs(c) * width + Math.abs(s) * height) / 2
  const hy = (Math.abs(s) * width + Math.abs(c) * height) / 2
  const cx = x + width / 2
  const cy = y + height / 2
  out[offset] = cx - hx
  out[offset + 1] = cy - hy
  out[offset + 2] = cx + hx
  out[offset + 3] = cy + hy
}

const boxScratch = new Float64Array(4)

export const outerBox = (box: Rect, degrees: number): Rect => {
  if (degrees === 0) return box
  turnedBox(box.x, box.y, box.width, box.height, degrees, boxScratch, 0)
  return { x: boxScratch[0]!, y: boxScratch[1]!, width: boxScratch[2]! - boxScratch[0]!, height: boxScratch[3]! - boxScratch[1]! }
}

export const withRotation = <E extends Turnable>(element: E, degrees: number): E => {
  const angle = normalizeAngle(degrees)
  if (angle === (element.rotation ?? 0) && (angle !== 0 || element.rotation === undefined)) return element
  if (angle !== 0) return { ...element, rotation: angle }
  const { rotation: _, ...rest } = element
  return rest as E
}

export const polygonsMeet = (a: ReadonlyArray<Point>, b: ReadonlyArray<Point>): boolean => {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!
      const q = poly[(i + 1) % poly.length]!
      const nx = q.y - p.y
      const ny = p.x - q.x
      let minA = Infinity
      let maxA = -Infinity
      for (const v of a) {
        const d = nx * v.x + ny * v.y
        if (d < minA) minA = d
        if (d > maxA) maxA = d
      }
      let minB = Infinity
      let maxB = -Infinity
      for (const v of b) {
        const d = nx * v.x + ny * v.y
        if (d < minB) minB = d
        if (d > maxB) maxB = d
      }
      if (maxA < minB || maxB < minA) return false
    }
  }
  return true
}
