import { type Cubic, nearestOnCubic, segmentNearest, splitCubic } from "./bezier.ts"
import type { Affine, Element, PathElement, Rect } from "./model.ts"
import { mapPath, type SpanVisitor, walkPath } from "./path.ts"

export const identity: Affine = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }

export const translation = (dx: number, dy: number): Affine => ({ a: 1, b: 0, c: 0, d: 1, e: dx, f: dy })

export const scaling = (sx: number, sy: number, ox: number, oy: number): Affine => ({
  a: sx,
  b: 0,
  c: 0,
  d: sy,
  e: ox - ox * sx,
  f: oy - oy * sy
})

export const compose = (m: Affine, n: Affine): Affine => ({
  a: m.a * n.a + m.c * n.b,
  b: m.b * n.a + m.d * n.b,
  c: m.a * n.c + m.c * n.d,
  d: m.b * n.c + m.d * n.d,
  e: m.a * n.e + m.c * n.f + m.e,
  f: m.b * n.e + m.d * n.f + m.f
})

export const determinant = (m: Affine): number => m.a * m.d - m.b * m.c

export const invert = (m: Affine): Affine => {
  const det = determinant(m)
  return {
    a: m.d / det,
    b: -m.b / det,
    c: -m.c / det,
    d: m.a / det,
    e: (m.c * m.f - m.d * m.e) / det,
    f: (m.b * m.e - m.a * m.f) / det
  }
}

export const isIdentity = (m: Affine): boolean =>
  m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1 && m.e === 0 && m.f === 0

export const isTranslation = (m: Affine): boolean => m.a === 1 && m.b === 0 && m.c === 0 && m.d === 1

export const conditionNumber = (m: Affine): number => {
  const p = m.a * m.a + m.b * m.b + m.c * m.c + m.d * m.d
  const det = Math.abs(determinant(m))
  if (det === 0) return Infinity
  const q = Math.sqrt(Math.max(0, p * p - 4 * det * det))
  return Math.sqrt((p + q) / Math.max(p - q, Number.MIN_VALUE))
}

export const isSingular = (m: Affine): boolean => Math.abs(determinant(m)) < 1e-9 || conditionNumber(m) > 1e6

const ulp = (value: number): number => Math.abs(value) * 1e-12 + 1e-9

export const mapBox = (m: Affine, box: Float64Array, out: Float64Array): Float64Array => {
  const x0 = box[0]!
  const y0 = box[1]!
  const x1 = box[2]!
  const y1 = box[3]!
  const ax0 = m.a * x0
  const ax1 = m.a * x1
  const cy0 = m.c * y0
  const cy1 = m.c * y1
  const bx0 = m.b * x0
  const bx1 = m.b * x1
  const dy0 = m.d * y0
  const dy1 = m.d * y1
  const minX = Math.min(ax0, ax1) + Math.min(cy0, cy1) + m.e
  const maxX = Math.max(ax0, ax1) + Math.max(cy0, cy1) + m.e
  const minY = Math.min(bx0, bx1) + Math.min(dy0, dy1) + m.f
  const maxY = Math.max(bx0, bx1) + Math.max(dy0, dy1) + m.f
  out[0] = minX - ulp(minX)
  out[1] = minY - ulp(minY)
  out[2] = maxX + ulp(maxX)
  out[3] = maxY + ulp(maxY)
  return out
}

const pathBox = new Float64Array(4)

export const rasterPad = 1

export const textOverhang = (fontSize: number): number => Math.max(2, fontSize * 0.3)

export const paintBounds = (element: Element, out: Float64Array, offset: number): void => {
  switch (element.type) {
    case "rect": {
      const s = element.stroke === "none" ? 0 : element.strokeWidth / 2
      out[offset] = element.x - s
      out[offset + 1] = element.y - s
      out[offset + 2] = element.x + element.width + s
      out[offset + 3] = element.y + element.height + s
      return
    }
    case "circle": {
      const r = element.r + (element.stroke === "none" ? 0 : element.strokeWidth / 2)
      out[offset] = element.cx - r
      out[offset + 1] = element.cy - r
      out[offset + 2] = element.cx + r
      out[offset + 3] = element.cy + r
      return
    }
    case "path": {
      const s = (element.stroke === "none" ? 0 : element.strokeWidth / 2) + rasterPad
      element.path.bounds(pathBox)
      out[offset] = element.x + pathBox[0]! - s
      out[offset + 1] = element.y + pathBox[1]! - s
      out[offset + 2] = element.x + pathBox[2]! + s
      out[offset + 3] = element.y + pathBox[3]! + s
      return
    }
    case "text": {
      const o = textOverhang(element.fontSize)
      out[offset] = element.x - o
      out[offset + 1] = element.y - o
      out[offset + 2] = element.x + element.width + o
      out[offset + 3] = element.y + element.height + o
      return
    }
    case "image": {
      out[offset] = element.x
      out[offset + 1] = element.y
      out[offset + 2] = element.x + element.width
      out[offset + 3] = element.y + element.height
      return
    }
  }
}

export const shapeRect = (element: Element): Rect => {
  switch (element.type) {
    case "circle":
      return { x: element.cx - element.r, y: element.cy - element.r, width: element.r * 2, height: element.r * 2 }
    case "path": {
      element.path.bounds(pathBox)
      return {
        x: element.x + pathBox[0]!,
        y: element.y + pathBox[1]!,
        width: pathBox[2]! - pathBox[0]!,
        height: pathBox[3]! - pathBox[1]!
      }
    }
    default:
      return { x: element.x, y: element.y, width: element.width, height: element.height }
  }
}

export const sizeOf = (element: Element): { readonly width: number; readonly height: number } => {
  switch (element.type) {
    case "circle":
      return { width: element.r * 2, height: element.r * 2 }
    case "path": {
      element.path.bounds(pathBox)
      return { width: pathBox[2]! - pathBox[0]!, height: pathBox[3]! - pathBox[1]! }
    }
    default:
      return { width: element.width, height: element.height }
  }
}

const moved = (e: Element, dx: number, dy: number): Element => {
  switch (e.type) {
    case "rect":
      return {
        id: e.id,
        name: e.name,
        orderKey: e.orderKey,
        locked: e.locked,
        visible: e.visible,
        type: "rect",
        x: e.x + dx,
        y: e.y + dy,
        width: e.width,
        height: e.height,
        fill: e.fill,
        stroke: e.stroke,
        strokeWidth: e.strokeWidth,
        bindable: e.bindable
      }
    case "circle":
      return {
        id: e.id,
        name: e.name,
        orderKey: e.orderKey,
        locked: e.locked,
        visible: e.visible,
        type: "circle",
        cx: e.cx + dx,
        cy: e.cy + dy,
        r: e.r,
        fill: e.fill,
        stroke: e.stroke,
        strokeWidth: e.strokeWidth,
        bindable: e.bindable
      }
    case "path":
      return {
        id: e.id,
        name: e.name,
        orderKey: e.orderKey,
        locked: e.locked,
        visible: e.visible,
        type: "path",
        x: e.x + dx,
        y: e.y + dy,
        path: e.path,
        closed: e.closed,
        fill: e.fill,
        stroke: e.stroke,
        strokeWidth: e.strokeWidth,
        bindable: e.bindable
      }
    case "text":
      return { ...e, x: e.x + dx, y: e.y + dy }
    case "image":
      return { ...e, x: e.x + dx, y: e.y + dy }
  }
}

export const translateElement = <E extends Element>(element: E, dx: number, dy: number): E =>
  moved(element, dx, dy) as E

export type ScaleProblem = "non-finite" | "shear" | "zero-axis" | "reflection" | "singular"

export const scaleProblem = (m: Affine, reflect: boolean): ScaleProblem | null => {
  if (![m.a, m.b, m.c, m.d, m.e, m.f].every(Number.isFinite)) return "non-finite"
  if (m.b !== 0 || m.c !== 0) return "shear"
  if (m.a === 0 || m.d === 0) return "zero-axis"
  if (!reflect && (m.a < 0 || m.d < 0)) return "reflection"
  if (isSingular(m)) return "singular"
  return null
}

export const scaleReason = (problem: ScaleProblem): string => {
  switch (problem) {
    case "non-finite":
      return "the size is not a finite number"
    case "shear":
      return "shear and rotation are not supported"
    case "zero-axis":
      return "a size of zero is not allowed"
    case "reflection":
      return "the size must be positive"
    case "singular":
      return "the scale is too extreme"
  }
}

export const transformElement = (element: Element, m: Affine): Element => {
  if (m.b !== 0 || m.c !== 0) throw new Error("shear and rotation are not supported")
  if (isTranslation(m)) return translateElement(element, m.e, m.f)
  const sx = m.a
  const sy = m.d
  switch (element.type) {
    case "circle":
      return {
        ...element,
        cx: sx * element.cx + m.e,
        cy: sy * element.cy + m.f,
        r: element.r * Math.min(Math.abs(sx), Math.abs(sy))
      }
    case "path": {
      const x = sx * element.x + m.e
      const y = sy * element.y + m.f
      return { ...element, x, y, path: mapPath(element.path, sx, sy, 0, 0) }
    }
    default: {
      const x0 = sx * element.x + m.e
      const y0 = sy * element.y + m.f
      const x1 = sx * (element.x + element.width) + m.e
      const y1 = sy * (element.y + element.height) + m.f
      return {
        ...element,
        x: Math.min(x0, x1),
        y: Math.min(y0, y1),
        width: Math.abs(x1 - x0),
        height: Math.abs(y1 - y0)
      }
    }
  }
}

export const roundElement = (element: Element): Element => {
  switch (element.type) {
    case "circle":
      return { ...element, cx: Math.round(element.cx), cy: Math.round(element.cy), r: Math.max(1, Math.round(element.r)) }
    case "path":
      return element
    default: {
      const x0 = Math.round(element.x)
      const y0 = Math.round(element.y)
      const x1 = Math.round(element.x + element.width)
      const y1 = Math.round(element.y + element.height)
      return { ...element, x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) }
    }
  }
}

export const resizeMember = (element: Element, m: Affine, inGroup: boolean): Element => {
  if (element.type === "text" && inGroup) {
    const cx = m.a * (element.x + element.width / 2) + m.e
    const cy = m.d * (element.y + element.height / 2) + m.f
    return { ...element, x: Math.round(cx - element.width / 2), y: Math.round(cy - element.height / 2) }
  }
  return roundElement(transformElement(element, m))
}

export const pickBudget = 20_000

interface PickState {
  px: number
  py: number
  reach: number
  fillReach: number
  tolerance: number
  stroke: boolean
  fill: boolean
  hit: boolean
  crossings: number
  budget: { left: number }
  unresolved: boolean
}

const pick: PickState = {
  px: 0,
  py: 0,
  reach: 0,
  fillReach: 0,
  tolerance: 0,
  stroke: false,
  fill: false,
  hit: false,
  crossings: 0,
  budget: { left: 0 },
  unresolved: false
}

const crossLine = (x0: number, y0: number, x1: number, y1: number): void => {
  const ly = pick.py
  if ((y0 > ly) !== (y1 > ly) && pick.px < ((x1 - x0) * (ly - y0)) / (y1 - y0) + x0) pick.crossings++
}

const edgeLine = (x0: number, y0: number, x1: number, y1: number, stroked: boolean): void => {
  const d = segmentNearest(pick.px, pick.py, x0, y0, x1, y1).distance
  if (stroked && pick.stroke && d <= pick.reach) pick.hit = true
  if (pick.fill && d <= pick.fillReach) pick.hit = true
}

const crossCubic = (c: Cubic): void => {
  const stack: Array<Cubic> = [c]
  const limit = pick.tolerance / 4
  const ly = pick.py
  while (stack.length > 0) {
    const item = stack.pop()!
    if (pick.budget.left-- <= 0) {
      pick.unresolved = true
      return
    }
    const minY = Math.min(item[1], item[3], item[5], item[7])
    const maxY = Math.max(item[1], item[3], item[5], item[7])
    if (ly < minY || ly > maxY) continue
    const maxX = Math.max(item[0], item[2], item[4], item[6])
    if (maxX <= pick.px) continue
    const minX = Math.min(item[0], item[2], item[4], item[6])
    if (minX > pick.px) {
      if ((item[1] > ly) !== (item[7] > ly)) pick.crossings++
      continue
    }
    const ux = 3 * item[2] - 2 * item[0] - item[6]
    const uy = 3 * item[3] - 2 * item[1] - item[7]
    const vx = 3 * item[4] - item[0] - 2 * item[6]
    const vy = 3 * item[5] - item[1] - 2 * item[7]
    const flat = Math.sqrt(Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy)) / 4
    if (flat <= limit || maxX - minX < 1e-12) {
      crossLine(item[0], item[1], item[6], item[7])
      continue
    }
    const [left, right] = splitCubic(item, 0.5)
    stack.push(right, left)
  }
}

const edgeCubic = (c: Cubic): void => {
  const reach = Math.max(pick.stroke ? pick.reach : 0, pick.fill ? pick.fillReach : 0)
  const near = nearestOnCubic(c, pick.px, pick.py, reach, pick.tolerance, pick.budget)
  if (!near.resolved) pick.unresolved = true
  if (pick.stroke && near.distance <= pick.reach) pick.hit = true
  if (pick.fill && near.distance <= pick.fillReach) pick.hit = true
}

let subpathX = 0
let subpathY = 0
let lastX = 0
let lastY = 0
let open = false

const closeFill = (): void => {
  if (!open) return
  if (pick.fill && (lastX !== subpathX || lastY !== subpathY)) {
    crossLine(lastX, lastY, subpathX, subpathY)
    edgeLine(lastX, lastY, subpathX, subpathY, false)
  }
  open = false
}

const pickVisitor: SpanVisitor = {
  move: (_index, x, y) => {
    closeFill()
    subpathX = lastX = x
    subpathY = lastY = y
    open = true
  },
  line: (_index, x0, y0, x1, y1, closing) => {
    if (pick.hit) return
    if (pick.fill) crossLine(x0, y0, x1, y1)
    edgeLine(x0, y0, x1, y1, true)
    lastX = x1
    lastY = y1
    if (closing) {
      open = true
      lastX = subpathX
      lastY = subpathY
    }
  },
  quad: (_index, x0, y0, x1, y1, x2, y2) => {
    if (pick.hit) return
    const c: Cubic = [x0, y0, x0 + (2 / 3) * (x1 - x0), y0 + (2 / 3) * (y1 - y0), x2 + (2 / 3) * (x1 - x2), y2 + (2 / 3) * (y1 - y2), x2, y2]
    if (pick.fill) crossCubic(c)
    edgeCubic(c)
    lastX = x2
    lastY = y2
  },
  cubic: (_index, x0, y0, x1, y1, x2, y2, x3, y3) => {
    if (pick.hit) return
    const c: Cubic = [x0, y0, x1, y1, x2, y2, x3, y3]
    if (pick.fill) crossCubic(c)
    edgeCubic(c)
    lastX = x3
    lastY = y3
  }
}

export type PathPick = "hit" | "miss" | "unresolved"

export const pickPath = (element: PathElement, px: number, py: number, tolerance: number, budget = pickBudget): PathPick => {
  const stroke = element.stroke !== "none" && element.strokeWidth > 0
  const fill = element.fill !== "none"
  if (!stroke && !fill) return "miss"
  pick.px = px - element.x
  pick.py = py - element.y
  pick.tolerance = tolerance
  pick.reach = tolerance + (stroke ? element.strokeWidth / 2 : 0)
  pick.fillReach = tolerance
  pick.stroke = stroke
  pick.fill = fill
  pick.hit = false
  pick.crossings = 0
  pick.budget = { left: budget }
  pick.unresolved = false
  open = false
  walkPath(element.path, pickVisitor, element.closed)
  if (!pick.hit) closeFill()
  if (pick.hit) return "hit"
  if (fill && (pick.crossings & 1) === 1) return pick.unresolved ? "unresolved" : "hit"
  return pick.unresolved ? "unresolved" : "miss"
}

export const hitElement = (element: Element, px: number, py: number, tolerance: number): boolean => {
  if (!element.visible) return false
  switch (element.type) {
    case "rect": {
      const s = (element.stroke === "none" ? 0 : element.strokeWidth / 2) + tolerance
      const inside = px >= element.x - s && px <= element.x + element.width + s && py >= element.y - s &&
        py <= element.y + element.height + s
      if (!inside) return false
      if (element.fill !== "none") return true
      const ix = px >= element.x + s && px <= element.x + element.width - s
      const iy = py >= element.y + s && py <= element.y + element.height - s
      return !(ix && iy)
    }
    case "circle": {
      const s = (element.stroke === "none" ? 0 : element.strokeWidth / 2) + tolerance
      const d = Math.hypot(px - element.cx, py - element.cy)
      if (d > element.r + s) return false
      return element.fill !== "none" || d >= element.r - s
    }
    case "path":
      return pickPath(element, px, py, tolerance) === "hit"
    default:
      return px >= element.x - tolerance && px <= element.x + element.width + tolerance &&
        py >= element.y - tolerance && py <= element.y + element.height + tolerance
  }
}

export const rectContains = (outer: Rect, x0: number, y0: number, x1: number, y1: number): boolean =>
  x0 >= outer.x && y0 >= outer.y && x1 <= outer.x + outer.width && y1 <= outer.y + outer.height

export const rectsIntersect = (r: Rect, x0: number, y0: number, x1: number, y1: number): boolean =>
  x0 <= r.x + r.width && x1 >= r.x && y0 <= r.y + r.height && y1 >= r.y

export const normalizeRect = (x0: number, y0: number, x1: number, y1: number): Rect => ({
  x: Math.min(x0, x1),
  y: Math.min(y0, y1),
  width: Math.abs(x1 - x0),
  height: Math.abs(y1 - y0)
})
