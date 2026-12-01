import { reach } from "../../domain/bounds.ts"
import type { Point, Rect } from "../../domain/model.ts"
import { corner, modeFor, symmetric } from "../../domain/path/pathEdit.ts"
import { continueHandle, type DraftShape } from "../../domain/path/pathShape.ts"
import type { Guide } from "../../engine/session.ts"

export const dragPx = 3
export const closePx = 8
export const snapPx = 6

export interface PenMods {
  readonly shift: boolean
  readonly alt: boolean
  readonly mod: boolean
}

export interface PenKnot {
  readonly x: number
  readonly y: number
  readonly inH: Point | null
  readonly outH: Point | null
  readonly mode: number
}

export interface PenSpan {
  readonly tag: number
  readonly c: ReadonlyArray<number>
}

export interface PenState {
  readonly knots: ReadonlyArray<PenKnot>
  readonly fixed: ReadonlyArray<PenSpan>
  readonly autoOut: boolean
  readonly closed: boolean
}

export interface AxisSnap {
  readonly x: number
  readonly y: number
  readonly snappedX: boolean
  readonly snappedY: boolean
}

export type Snapper = (at: Point) => AxisSnap

export interface PenInput {
  readonly at: Point
  readonly mods: PenMods
  readonly zoom: number
  readonly radius: number
  readonly snap: Snapper | null
  readonly frame: Rect | null
}

const keepPull = (p: Point, h: Point, frame: Rect | null): Point => {
  if (frame === null) return h
  const m = mirror(p, h)
  const t = Math.min(
    reach(Math.min(h.x, m.x), Math.max(h.x, m.x), p.x, frame.x, frame.x + frame.width),
    reach(Math.min(h.y, m.y), Math.max(h.y, m.y), p.y, frame.y, frame.y + frame.height)
  )
  return t >= 1 ? h : { x: p.x + (h.x - p.x) * t, y: p.y + (h.y - p.y) * t }
}

export type PenTarget = "close" | "last" | "none"

export type PressOutcome =
  | { readonly kind: "place" }
  | { readonly kind: "last" }
  | { readonly kind: "close" }
  | { readonly kind: "finish" }
  | { readonly kind: "ignored" }

export type ReleaseOutcome = { readonly kind: "step" } | { readonly kind: "close" } | { readonly kind: "none" }

interface Press {
  readonly kind: "place" | "last" | "close"
  readonly base: PenState
  readonly from: Point
  anchor: Point
  moved: boolean
  held: Point | null
}

export const emptyPen: PenState = { knots: [], fixed: [], autoOut: false, closed: false }

export const continueState = (
  knots: ReadonlyArray<Point & { readonly mode: number }>,
  spans: ReadonlyArray<PenSpan>,
  inHandle: Point | null
): PenState => ({
  knots: knots.map((knot, i) => ({
    x: knot.x,
    y: knot.y,
    inH: i === knots.length - 1 ? inHandle : null,
    outH: null,
    mode: knot.mode
  })),
  fixed: spans,
  autoOut: true,
  closed: false
})

const same = (a: Point | null, b: Point | null): boolean =>
  a === b || (a !== null && b !== null && a.x === b.x && a.y === b.y)

const sameState = (a: PenState, b: PenState): boolean =>
  a.closed === b.closed && a.autoOut === b.autoOut && a.fixed === b.fixed && a.knots.length === b.knots.length &&
  a.knots.every((knot, i) => {
    const other = b.knots[i]!
    return knot.x === other.x && knot.y === other.y && knot.mode === other.mode && same(knot.inH, other.inH) &&
      same(knot.outH, other.outH)
  })

export const constrain45 = (from: Point, to: Point): Point => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length === 0) return to
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4)
  return { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length }
}

const mirror = (p: Point, h: Point): Point => ({ x: 2 * p.x - h.x, y: 2 * p.y - h.y })

const collapsed = (p: Point, h: Point | null): Point | null => h === null || (h.x === p.x && h.y === p.y) ? null : h

export const prefixOf = (state: PenState): number => state.fixed.length === 0 ? 0 : state.fixed.length + 1

const outOf = (state: PenState, i: number, next: Point): Point | null => {
  const knot = state.knots[i]!
  if (i === state.fixed.length && state.autoOut && state.fixed.length > 0) {
    return collapsed(knot, continueHandle(knot, knot.mode, knot.inH, next))
  }
  return collapsed(knot, knot.outH)
}

export const spanOf = (state: PenState, i: number, ghost?: Point): PenSpan => {
  if (i < state.fixed.length) return state.fixed[i]!
  const a = state.knots[i]!
  const closing = i === state.knots.length - 1
  const b: Point = ghost ?? (closing ? state.knots[0]! : state.knots[i + 1]!)
  const out = outOf(state, i, b)
  const inH = ghost === undefined ? collapsed(b, (closing ? state.knots[0]! : state.knots[i + 1]!).inH) : null
  if (out === null && inH === null) return { tag: closing && ghost === undefined ? 4 : 1, c: [] }
  return { tag: 2, c: [out?.x ?? a.x, out?.y ?? a.y, inH?.x ?? b.x, inH?.y ?? b.y] }
}

export const modeAt = (state: PenState, i: number): number => {
  const knot = state.knots[i]!
  const n = state.knots.length
  const hasIn = state.closed || i > 0
  const hasOut = state.closed || i < n - 1
  if (!hasIn || !hasOut || i < state.fixed.length) return knot.mode
  const a = hasIn ? spanIn(state, i) : null
  const b = hasOut ? spanOut(state, i) : null
  if (a === null || b === null) return knot.mode
  return modeFor(knot.mode, knot, a, b)
}

const spanIn = (state: PenState, i: number): Point | null => {
  const n = state.knots.length
  const span = spanOf(state, i === 0 ? n - 1 : i - 1)
  return span.tag === 2 ? { x: span.c[2]!, y: span.c[3]! } : null
}

const spanOut = (state: PenState, i: number): Point | null => {
  const span = spanOf(state, i)
  return span.tag === 2 ? { x: span.c[0]!, y: span.c[1]! } : null
}

export const shapeOf = (state: PenState): DraftShape => {
  const n = state.knots.length
  const count = state.closed ? n : n - 1
  const spans: Array<PenSpan> = []
  for (let i = 0; i < count; i++) spans.push(spanOf(state, i))
  return {
    knots: state.knots.map((knot, i) => ({ x: knot.x, y: knot.y, mode: modeAt(state, i) })),
    spans,
    closed: state.closed
  }
}

export interface PenPreview {
  readonly state: PenState
  readonly ghost: Point | null
  readonly target: PenTarget
  readonly guides: ReadonlyArray<Guide>
  readonly lit: ReadonlyArray<number>
  readonly pressing: boolean
}

export class PenDraft {
  state: PenState
  revision = 0
  independent = false
  private readonly start: PenState
  private undos: Array<PenState> = []
  private redos: Array<PenState> = []
  private press: Press | null = null
  private last: PenInput | null = null
  private ghostAt: Point | null = null
  private targetAt: PenTarget = "none"
  private guideList: ReadonlyArray<Guide> = []

  constructor(start: PenState = emptyPen) {
    this.state = start
    this.start = start
  }

  get continued(): boolean {
    return this.start.fixed.length > 0
  }

  get pressing(): boolean {
    return this.press !== null
  }

  get changed(): boolean {
    return !sameState(this.state, this.start)
  }

  get canFinish(): boolean {
    if (this.continued) return this.state.knots.length > this.start.knots.length || this.state.closed
    return this.state.knots.length >= 2
  }

  get canClose(): boolean {
    return !this.state.closed && this.state.knots.length >= 2
  }

  get canUndo(): boolean {
    return this.press !== null || this.undos.length > 0
  }

  get canRedo(): boolean {
    return this.redos.length > 0
  }

  preview(): PenPreview {
    return {
      state: this.state,
      ghost: this.press === null ? this.ghostAt : null,
      target: this.press === null ? this.targetAt : this.press.kind === "close" ? "close" : "none",
      guides: this.guideList,
      lit: this.litSpans(),
      pressing: this.press !== null
    }
  }

  targetOf(input: PenInput): PenTarget {
    const knots = this.state.knots
    if (knots.length === 0 || this.state.closed) return "none"
    const first = knots[0]!
    if (this.canClose && Math.hypot(input.at.x - first.x, input.at.y - first.y) * input.zoom <= closePx) return "close"
    const last = knots[knots.length - 1]!
    if (Math.hypot(input.at.x - last.x, input.at.y - last.y) * input.zoom <= input.radius) return "last"
    return "none"
  }

  hover(input: PenInput): void {
    this.last = input
    if (this.press !== null) return
    this.targetAt = this.targetOf(input)
    if (this.targetAt !== "none" || this.state.closed) {
      const knots = this.state.knots
      const knot = this.targetAt === "close" ? knots[0]! : knots[knots.length - 1]!
      this.ghostAt = this.targetAt === "close" ? { x: knot.x, y: knot.y } : null
      this.guideList = []
    } else {
      const resolved = this.anchorOf(input)
      this.ghostAt = this.state.knots.length === 0 ? null : resolved.point
      this.guideList = resolved.guides
    }
    this.revision++
  }

  down(input: PenInput, double: boolean): PressOutcome {
    this.last = input
    if (this.state.closed) return { kind: "ignored" }
    if (double) {
      if (this.canFinish) return { kind: "finish" }
      return { kind: "ignored" }
    }
    const target = this.targetOf(input)
    const base = this.state
    if (target === "close") {
      const first = base.knots[0]!
      this.press = { kind: "close", base, from: input.at, anchor: { x: first.x, y: first.y }, moved: false, held: null }
    } else if (target === "last") {
      const knot = base.knots[base.knots.length - 1]!
      this.press = { kind: "last", base, from: input.at, anchor: { x: knot.x, y: knot.y }, moved: false, held: null }
    } else {
      const resolved = this.anchorOf(input)
      this.guideList = resolved.guides
      this.press = { kind: "place", base, from: input.at, anchor: resolved.point, moved: false, held: null }
    }
    this.evaluate(input)
    return { kind: this.press.kind }
  }

  move(input: PenInput): void {
    if (this.press === null) {
      this.hover(input)
      return
    }
    this.last = input
    this.evaluate(input)
  }

  modifiers(mods: PenMods): void {
    const last = this.last
    if (last === null) return
    const next = { ...last, mods }
    if (this.press === null) this.hover(next)
    else this.move(next)
  }

  up(): ReleaseOutcome {
    const press = this.press
    if (press === null) return { kind: "none" }
    this.press = null
    this.guideList = []
    this.revision++
    if (press.kind === "close") {
      this.state = { ...this.state, closed: true }
      this.record(press.base)
      return { kind: "close" }
    }
    if (sameState(this.state, press.base)) {
      this.state = press.base
      return { kind: "none" }
    }
    this.record(press.base)
    return { kind: "step" }
  }

  cancelPress(): boolean {
    const press = this.press
    if (press === null) return false
    this.press = null
    this.state = press.base
    this.guideList = []
    this.revision++
    return true
  }

  undo(): boolean {
    if (this.cancelPress()) return true
    const previous = this.undos.pop()
    if (previous === undefined) return false
    this.redos.push(this.state)
    this.state = previous
    this.revision++
    this.rehover()
    return true
  }

  redo(): boolean {
    if (this.press !== null) return false
    const next = this.redos.pop()
    if (next === undefined) return false
    this.undos.push(this.state)
    this.state = next
    this.revision++
    this.rehover()
    return true
  }

  backspace(): boolean {
    if (this.cancelPress()) return true
    const knots = this.state.knots
    const floor = this.continued ? this.start.knots.length : 0
    if (knots.length <= floor) return false
    const base = this.state
    this.state = { ...base, knots: knots.slice(0, -1) }
    this.record(base)
    this.rehover()
    return true
  }

  close(): boolean {
    if (this.press !== null || !this.canClose) return false
    const base = this.state
    this.state = { ...base, closed: true }
    this.record(base)
    return true
  }

  private record(base: PenState): void {
    this.undos.push(base)
    this.redos = []
    this.revision++
  }

  private rehover(): void {
    if (this.last !== null && this.press === null) this.hover(this.last)
  }

  private litSpans(): ReadonlyArray<number> {
    const press = this.press
    if (press === null || !press.moved) return []
    const n = this.state.knots.length
    if (press.kind === "close") return n >= 2 ? [0, n - 1] : []
    if (press.kind === "last") return []
    return n >= 2 ? [n - 2] : []
  }

  private anchorOf(input: PenInput, knots: ReadonlyArray<PenKnot> = this.state.knots): { readonly point: Point; readonly guides: ReadonlyArray<Guide> } {
    const previous = knots.length === 0 ? null : knots[knots.length - 1]!
    const raw = input.mods.shift && previous !== null ? constrain45(previous, input.at) : input.at
    if (input.mods.mod || input.snap === null) return { point: raw, guides: [] }
    const reach = snapPx / input.zoom
    const own = ownSnap(knots, raw, reach)
    const other = input.snap(raw)
    const outside = { x: false, y: false }
    const pick = (axis: "x" | "y"): number | null => {
      const value = axis === "x" ? raw.x : raw.y
      const mine = axis === "x" ? own.x : own.y
      const theirs = (axis === "x" ? other.snappedX : other.snappedY) ? (axis === "x" ? other.x : other.y) : null
      const near = (v: number | null): v is number => v !== null && Math.abs(v - value) <= reach
      if (!near(mine) && !near(theirs)) return null
      const best = near(mine) && (!near(theirs) || Math.abs(mine - value) <= Math.abs(theirs - value)) ? mine : theirs!
      outside[axis] = best !== mine
      return best
    }
    let sx = pick("x")
    let sy = pick("y")
    let point: Point = { x: sx ?? raw.x, y: sy ?? raw.y }
    if (input.mods.shift && previous !== null && (sx !== null || sy !== null)) {
      const dx = raw.x - previous.x
      const dy = raw.y - previous.y
      const length = Math.hypot(dx, dy)
      const ux = length === 0 ? 0 : dx / length
      const uy = length === 0 ? 0 : dy / length
      const options: Array<{ point: Point; x: boolean; y: boolean }> = []
      if (sx !== null && Math.abs(ux) > 1e-9) {
        const t = (sx - previous.x) / ux
        options.push({ point: { x: sx, y: previous.y + uy * t }, x: true, y: Math.abs(uy) < 1e-9 && sy !== null })
      }
      if (sy !== null && Math.abs(uy) > 1e-9) {
        const t = (sy - previous.y) / uy
        options.push({ point: { x: previous.x + ux * t, y: sy }, x: Math.abs(ux) < 1e-9 && sx !== null, y: true })
      }
      const near = options
        .filter((option) => Math.hypot(option.point.x - raw.x, option.point.y - raw.y) <= reach)
        .sort((a, b) => Math.hypot(a.point.x - raw.x, a.point.y - raw.y) - Math.hypot(b.point.x - raw.x, b.point.y - raw.y))[0]
      if (near === undefined) return { point: raw, guides: [] }
      point = near.point
      sx = near.x ? point.x : null
      sy = near.y ? point.y : null
    }
    const guides: Array<Guide> = []
    if (sx !== null) guides.push(outside.x ? lineGuide("x", point) : guideFor("x", point, knots))
    if (sy !== null) guides.push(outside.y ? lineGuide("y", point) : guideFor("y", point, knots))
    return { point, guides }
  }

  private evaluate(input: PenInput): void {
    const press = this.press!
    const base = press.base
    const at = input.at
    if (!press.moved && Math.hypot(at.x - press.from.x, at.y - press.from.y) * input.zoom >= dragPx) press.moved = true
    if (press.kind === "place" && !press.moved) {
      const resolved = this.anchorOf({ ...input, at: press.from }, press.base.knots)
      press.anchor = resolved.point
      this.guideList = resolved.guides
    }
    const free = input.mods.alt || this.independent
    const p = press.anchor
    const drag = { x: p.x + at.x - press.from.x, y: p.y + at.y - press.from.y }
    const pull = !press.moved ? null : input.mods.shift ? constrain45(p, drag) : drag
    const handle = pull === null || (pull.x === p.x && pull.y === p.y) ? null : keepPull(p, pull, input.frame)
    if (press.kind === "place") {
      if (!free) press.held = handle === null ? null : mirror(p, handle)
      const knot: PenKnot = free
        ? { x: p.x, y: p.y, inH: press.held, outH: handle, mode: corner }
        : handle === null
        ? { x: p.x, y: p.y, inH: null, outH: null, mode: corner }
        : { x: p.x, y: p.y, inH: press.held, outH: handle, mode: symmetric }
      this.state = { ...base, knots: [...base.knots, knot] }
    } else if (press.kind === "last") {
      const i = base.knots.length - 1
      const knot = base.knots[i]!
      const endOfBase = base.fixed.length > 0 && i === base.fixed.length
      if (endOfBase && handle === null) {
        this.state = base
        this.revision++
        return
      }
      const outH = handle
      const mode = outH === null ? (endOfBase ? knot.mode : corner) : endOfBase && knot.inH !== null ? modeFor(knot.mode, knot, knot.inH, outH) : corner
      this.state = {
        ...base,
        autoOut: endOfBase ? false : base.autoOut,
        knots: [...base.knots.slice(0, i), { ...knot, outH, mode }]
      }
    } else {
      const first = base.knots[0]!
      if (handle === null) {
        this.state = { ...base, closed: true }
      } else {
        const inH = mirror(first, handle)
        let outH = first.outH
        let mode = first.mode
        if (free) mode = corner
        else if (first.mode === symmetric) outH = handle
        else if (first.mode !== corner && outH !== null) {
          const length = Math.hypot(outH.x - first.x, outH.y - first.y)
          const reach = Math.hypot(handle.x - first.x, handle.y - first.y)
          outH = { x: first.x + (handle.x - first.x) / reach * length, y: first.y + (handle.y - first.y) / reach * length }
        }
        this.state = { ...base, closed: true, knots: [{ ...first, inH, outH, mode }, ...base.knots.slice(1)] }
      }
    }
    this.revision++
  }
}

const ownSnap = (knots: ReadonlyArray<PenKnot>, at: Point, reach: number): { readonly x: number | null; readonly y: number | null } => {
  let x: number | null = null
  let y: number | null = null
  for (const knot of knots) {
    if (Math.abs(knot.x - at.x) <= reach && (x === null || Math.abs(knot.x - at.x) < Math.abs(x - at.x))) x = knot.x
    if (Math.abs(knot.y - at.y) <= reach && (y === null || Math.abs(knot.y - at.y) < Math.abs(y - at.y))) y = knot.y
  }
  return { x, y }
}

const lineGuide = (axis: "x" | "y", point: Point): Guide =>
  ({ axis, at: axis === "x" ? point.x : point.y, from: -Infinity, to: Infinity })

const guideFor = (axis: "x" | "y", point: Point, knots: ReadonlyArray<PenKnot>): Guide => {
  const along = axis === "x" ? point.y : point.x
  let from = along
  let to = along
  for (const knot of knots) {
    if ((axis === "x" ? knot.x : knot.y) !== (axis === "x" ? point.x : point.y)) continue
    const value = axis === "x" ? knot.y : knot.x
    from = Math.min(from, value)
    to = Math.max(to, value)
  }
  return { axis, at: axis === "x" ? point.x : point.y, from, to }
}
