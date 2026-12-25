import { scaling, shapeRect, transformElement, translateElement } from "./geometry.ts"
import type { ChangeSet, Element, ElementChange, Rect } from "./model.ts"
import { angleOf, quarterTurn } from "./rotation.ts"

export const slanted = (element: Element): boolean => !quarterTurn(angleOf(element))

const slack = 1e-6

export const unionRect = (a: Rect, b: Rect): Rect => {
  const x0 = Math.min(a.x, b.x)
  const y0 = Math.min(a.y, b.y)
  const x1 = Math.max(a.x + a.width, b.x + b.width)
  const y1 = Math.max(a.y + a.height, b.y + b.height)
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

export const unionOf = (rects: ReadonlyArray<Rect>): Rect | null =>
  rects.length === 0 ? null : rects.reduce(unionRect)

export const holdsEdges = (outer: Rect, x0: number, y0: number, x1: number, y1: number): boolean =>
  x0 >= outer.x - slack && y0 >= outer.y - slack && x1 <= outer.x + outer.width + slack &&
  y1 <= outer.y + outer.height + slack

export const holds = (outer: Rect, inner: Rect): boolean =>
  holdsEdges(outer, inner.x, inner.y, inner.x + inner.width, inner.y + inner.height)

export const limitsFor = (canvas: Rect, box: Rect): Rect => unionRect(canvas, box)

const clamp = (value: number, lo: number, hi: number): number => hi < lo ? lo : Math.min(hi, Math.max(lo, value))

export const clampShift = (box: Rect, limits: Rect, dx: number, dy: number): { readonly dx: number; readonly dy: number } => ({
  dx: clamp(dx, limits.x - box.x, limits.x + limits.width - box.x - box.width),
  dy: clamp(dy, limits.y - box.y, limits.y + limits.height - box.y - box.height)
})

export interface Edges {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export const reach = (lo: number, hi: number, anchor: number, min: number, max: number): number => {
  let t = 1
  for (const value of [lo, hi]) {
    const d = value - anchor
    if (value > max + slack && d > 0) t = Math.min(t, (max - anchor) / d)
    if (value < min - slack && d < 0) t = Math.min(t, (min - anchor) / d)
  }
  return Math.max(0, t)
}

export const scaleInto = (edges: Edges, limits: Rect, ax: number, ay: number, uniform: boolean): Edges => {
  const tx = reach(edges.x0, edges.x1, ax, limits.x, limits.x + limits.width)
  const ty = reach(edges.y0, edges.y1, ay, limits.y, limits.y + limits.height)
  const sx = uniform ? Math.min(tx, ty) : tx
  const sy = uniform ? Math.min(tx, ty) : ty
  if (sx >= 1 && sy >= 1) return edges
  return {
    x0: ax + (edges.x0 - ax) * sx,
    x1: ax + (edges.x1 - ax) * sx,
    y0: ay + (edges.y0 - ay) * sy,
    y1: ay + (edges.y1 - ay) * sy
  }
}

export const clampEdges = (edges: Edges, limits: Rect): Edges => ({
  x0: clamp(edges.x0, limits.x, limits.x + limits.width),
  x1: clamp(edges.x1, limits.x, limits.x + limits.width),
  y0: clamp(edges.y0, limits.y, limits.y + limits.height),
  y1: clamp(edges.y1, limits.y, limits.y + limits.height)
})

export const fitScale = (size: { readonly width: number; readonly height: number }, room: { readonly width: number; readonly height: number }): number => {
  const sx = size.width > 0 ? room.width / size.width : Infinity
  const sy = size.height > 0 ? room.height / size.height : Infinity
  return Math.min(1, sx, sy)
}

const shrink = (element: Element, s: number, ox: number, oy: number): Element => {
  if (element.type === "text") {
    return {
      ...element,
      x: ox + (element.x - ox) * s,
      y: oy + (element.y - oy) * s,
      width: Math.max(1, element.width * s),
      height: Math.max(1, element.height * s),
      fontSize: Math.max(1, element.fontSize * s)
    }
  }
  return transformElement(element, scaling(s, s, ox, oy))
}

const snap = (value: number): number => {
  const whole = Math.round(value)
  return Math.abs(value - whole) < 1e-7 ? whole : value
}

export const tidy = <E extends Element>(element: E): E => {
  switch (element.type) {
    case "path":
      return element
    case "circle":
      return { ...element, cx: snap(element.cx), cy: snap(element.cy), r: snap(element.r) }
    default:
      return { ...element, x: snap(element.x), y: snap(element.y), width: snap(element.width), height: snap(element.height) }
  }
}

export const fitInside = (element: Element, limits: Rect): Element => {
  let r = shapeRect(element)
  if (holds(limits, r)) return element
  let out = element
  const s = fitScale(r, limits)
  if (s < 1) {
    out = shrink(out, s, r.x, r.y)
    r = shapeRect(out)
  }
  const shift = clampShift(r, limits, 0, 0)
  return tidy(shift.dx === 0 && shift.dy === 0 ? out : translateElement(out, shift.dx, shift.dy))
}

const anchorOn = (after: number, size: number, before: number, beforeSize: number, lo: number, hi: number): number => {
  if (Math.abs(after - before) <= slack) return after
  if (Math.abs(after + size - before - beforeSize) <= slack) return after + size
  return clamp(before + beforeSize / 2, lo, hi)
}

export const fitChange = (before: Element, after: Element, limits: Rect): Element => {
  const r = shapeRect(after)
  if (holds(limits, r)) return after
  const b = shapeRect(before)
  let out = after
  let box = r
  if (Math.abs(r.width - b.width) > slack || Math.abs(r.height - b.height) > slack) {
    const ax = anchorOn(r.x, r.width, b.x, b.width, limits.x, limits.x + limits.width)
    const ay = anchorOn(r.y, r.height, b.y, b.height, limits.y, limits.y + limits.height)
    const edges = scaleInto({ x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height }, limits, ax, ay, after.type === "image" || slanted(after))
    const sx = r.width > 0 ? (edges.x1 - edges.x0) / r.width : 1
    const sy = r.height > 0 ? (edges.y1 - edges.y0) / r.height : 1
    if (sx !== 1 || sy !== 1) {
      out = translateElement(transformElement(after, scaling(sx, sy, r.x, r.y)), edges.x0 - r.x, edges.y0 - r.y)
      box = shapeRect(out)
    }
  }
  if (!holds(limits, box)) {
    const shift = clampShift(box, limits, 0, 0)
    out = translateElement(out, shift.dx, shift.dy)
    box = shapeRect(out)
  }
  return holds(limits, box) ? tidy(out) : fitInside(out, limits)
}

export const frameAround = (frame: Rect, held: Rect | null, minimum = 1): Rect => {
  let x0 = frame.x
  let y0 = frame.y
  let x1 = frame.x + Math.max(minimum, frame.width)
  let y1 = frame.y + Math.max(minimum, frame.height)
  if (held !== null) {
    x0 = Math.min(x0, Math.floor(held.x))
    y0 = Math.min(y0, Math.floor(held.y))
    x1 = Math.max(x1, Math.ceil(held.x + held.width))
    y1 = Math.max(y1, Math.ceil(held.y + held.height))
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
}

const sameRect = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

export const turnShift = (
  befores: ReadonlyArray<Element>,
  afters: ReadonlyArray<Element>,
  canvas: Rect
): { readonly dx: number; readonly dy: number } | null => {
  const before = unionOf(befores.map(shapeRect))
  const after = unionOf(afters.map(shapeRect))
  if (before === null || after === null) return { dx: 0, dy: 0 }
  const limits = limitsFor(canvas, before)
  if (holds(limits, after)) return { dx: 0, dy: 0 }
  const shift = clampShift(after, limits, 0, 0)
  const moved = { x: after.x + shift.dx, y: after.y + shift.dy, width: after.width, height: after.height }
  return holds(limits, moved) ? shift : null
}

const confineTurn = (changeSet: ChangeSet, frame: Rect): ChangeSet => {
  const befores: Array<Element> = []
  const afters: Array<Element> = []
  for (const change of changeSet.elements) {
    if (change.kind !== "update") continue
    befores.push(change.before)
    afters.push(change.after)
  }
  const shift = turnShift(befores, afters, frame)
  if (shift === null || (shift.dx === 0 && shift.dy === 0)) return changeSet
  const elements = changeSet.elements.map((change): ElementChange =>
    change.kind === "update" ? { kind: "update", before: change.before, after: translateElement(change.after, shift.dx, shift.dy) } : change
  )
  return { ...changeSet, elements }
}

export const confine = (changeSet: ChangeSet, canvas: Rect): ChangeSet => {
  const frame = changeSet.canvas?.after ?? canvas
  if (changeSet.turn === true) return confineTurn(changeSet, frame)
  let out: Array<ElementChange> | null = null
  changeSet.elements.forEach((change, i) => {
    if (change.kind === "remove") return
    let after = change.after
    if (change.kind === "add") after = fitInside(after, frame)
    else {
      const before = shapeRect(change.before)
      const now = shapeRect(after)
      if (sameRect(before, now)) return
      after = fitChange(change.before, after, limitsFor(frame, before))
    }
    if (after === change.after) return
    if (out === null) out = changeSet.elements.slice()
    out[i] = change.kind === "add" ? { kind: "add", after } : { kind: "update", before: change.before, after }
  })
  if (out === null) return changeSet
  const { transform: _, ...rest } = changeSet
  return { ...rest, elements: out }
}

export const fitGroup = <E extends Element>(elements: ReadonlyArray<E>, limits: Rect): ReadonlyArray<E> => {
  const box = unionOf(elements.map(shapeRect))
  if (box === null || holds(limits, box)) return elements
  const s = fitScale(box, limits)
  const scaled = s < 1 ? elements.map((element) => tidy(shrink(element, s, box.x, box.y)) as E) : elements
  const after = s < 1 ? { x: box.x, y: box.y, width: box.width * s, height: box.height * s } : box
  const { dx, dy } = clampShift(after, limits, 0, 0)
  return dx === 0 && dy === 0 ? scaled : scaled.map((element) => translateElement(element, dx, dy))
}
