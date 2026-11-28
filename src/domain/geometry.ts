import type { Affine, Element, Rect } from "./model.ts"
import { forEachSegment, mapPath } from "./path.ts"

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
      const s = element.stroke === "none" ? 0 : element.strokeWidth / 2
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

export const transformElement = (element: Element, m: Affine): Element => {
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
      return { ...element, x: Math.round(element.x), y: Math.round(element.y) }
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

const segmentDistance = (px: number, py: number, x0: number, y0: number, x1: number, y1: number): number => {
  const dx = x1 - x0
  const dy = y1 - y0
  const len = dx * dx + dy * dy
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len))
  const qx = x0 + t * dx - px
  const qy = y0 + t * dy - py
  return Math.sqrt(qx * qx + qy * qy)
}

const curveSteps = 12

const pathHit = (element: Element & { readonly type: "path" }, px: number, py: number, tolerance: number): boolean => {
  const reach = tolerance + (element.stroke === "none" ? 0 : element.strokeWidth / 2)
  const lx = px - element.x
  const ly = py - element.y
  let startX = 0
  let startY = 0
  let cx = 0
  let cy = 0
  let crossings = 0
  let hit = false
  const edge = (x0: number, y0: number, x1: number, y1: number) => {
    if (segmentDistance(lx, ly, x0, y0, x1, y1) <= reach) hit = true
    if ((y0 > ly) !== (y1 > ly) && lx < ((x1 - x0) * (ly - y0)) / (y1 - y0) + x0) crossings++
  }
  forEachSegment(element.path, (code, c, o) => {
    if (hit) return
    switch (code) {
      case 0:
        if (cx !== startX || cy !== startY) edge(cx, cy, startX, startY)
        cx = startX = c[o]!
        cy = startY = c[o + 1]!
        return
      case 1:
        edge(cx, cy, c[o]!, c[o + 1]!)
        cx = c[o]!
        cy = c[o + 1]!
        return
      case 2: {
        let x0 = cx
        let y0 = cy
        for (let s = 1; s <= curveSteps; s++) {
          const t = s / curveSteps
          const u = 1 - t
          const x = u * u * u * cx + 3 * u * u * t * c[o]! + 3 * u * t * t * c[o + 2]! + t * t * t * c[o + 4]!
          const y = u * u * u * cy + 3 * u * u * t * c[o + 1]! + 3 * u * t * t * c[o + 3]! + t * t * t * c[o + 5]!
          edge(x0, y0, x, y)
          x0 = x
          y0 = y
        }
        cx = c[o + 4]!
        cy = c[o + 5]!
        return
      }
      case 3: {
        let x0 = cx
        let y0 = cy
        for (let s = 1; s <= curveSteps; s++) {
          const t = s / curveSteps
          const u = 1 - t
          const x = u * u * cx + 2 * u * t * c[o]! + t * t * c[o + 2]!
          const y = u * u * cy + 2 * u * t * c[o + 1]! + t * t * c[o + 3]!
          edge(x0, y0, x, y)
          x0 = x
          y0 = y
        }
        cx = c[o + 2]!
        cy = c[o + 3]!
        return
      }
      case 4:
        edge(cx, cy, startX, startY)
        cx = startX
        cy = startY
        return
    }
  })
  if (hit) return true
  if (element.fill === "none" || !element.closed) return false
  if (cx !== startX || cy !== startY) edge(cx, cy, startX, startY)
  return hit || (crossings & 1) === 1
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
      return pathHit(element, px, py, tolerance)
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
