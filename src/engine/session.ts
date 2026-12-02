import { clampShift, limitsFor, scaleInto } from "../domain/bounds.ts"
import { normalizeRect, translation } from "../domain/geometry.ts"
import type { Affine, ChangeSet, Id, Point, Rect, View } from "../domain/model.ts"
import type { Direction, DocumentRead } from "./document.ts"
import type { EditResult } from "../domain/path/pathEdit.ts"
import type { SnapIndex } from "./indexes/indexes.ts"
import { type PointBaseline, PointEditor, type PointIntent, type PointMarks, type PointsRead, type Readout } from "./points.ts"
import type { RowFilter, TurnFrame } from "./projections.ts"
import { centreOf, cosSin, normalizeAngle, outerBox, turnAbout, turnPoint } from "../domain/rotation.ts"
import { Topic, type TopicMask } from "./topics.ts"

export interface SelectionRef {
  readonly revision: number
  readonly size: number
  readonly ids: ReadonlyArray<Id>
  readonly membership: ReadonlySet<Id>
  readonly slots: Int32Array
  readonly primary: Id | null
}

export type SelectIntent =
  | { readonly kind: "set" | "add"; readonly ids: ReadonlyArray<Id> }
  | { readonly kind: "toggle"; readonly id: Id }
  | { readonly kind: "range"; readonly to: Id; readonly filter: RowFilter }
  | { readonly kind: "listed"; readonly filter: RowFilter }
  | { readonly kind: "rect"; readonly rect: Rect; readonly inside: boolean; readonly add: boolean }
  | { readonly kind: "same"; readonly by: "type" | "fill" }
  | { readonly kind: "all" | "none" }

export type Handle = "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw"

export type GestureId = number

export type GestureIntent =
  | { readonly kind: "move" | "marquee"; readonly at: Point }
  | { readonly kind: "resize"; readonly at: Point; readonly handle: Handle }
  | { readonly kind: "rotate"; readonly at: Point }
  | { readonly kind: "style"; readonly field: "fill" | "stroke" | "strokeWidth" }
  | { readonly kind: "point-marquee"; readonly at: Point; readonly add?: boolean; readonly leave?: boolean }
  | PointIntent

export interface GestureSample {
  readonly x: number
  readonly y: number
  readonly shift: boolean
  readonly alt: boolean
  readonly mod: boolean
  readonly value?: string | number
}

export interface TurnStart {
  readonly pivot: Point
  readonly base: number
  readonly frame: TurnFrame
}

export interface OwnStart {
  readonly box: Rect
  readonly angle: number
  readonly quarter: boolean
  readonly limits: Rect | null
}

export interface TurnPreview {
  readonly by: number
  readonly to: number
  readonly frame: TurnFrame
}

export type Preview =
  | {
    readonly kind: "transform"
    readonly matrix: Affine
    readonly copy: boolean
    readonly turn?: TurnPreview
    readonly own?: TurnFrame
  }
  | { readonly kind: "style"; readonly field: string; readonly value: string | number | null }
  | { readonly kind: "marquee"; readonly rect: Rect; readonly inside: boolean; readonly add: boolean }
  | {
    readonly kind: "points"
    readonly result: EditResult
    readonly reach: ReadonlyArray<number>
    readonly readout: Readout | null
    readonly marks: PointMarks
    readonly seq: number
  }
  | { readonly kind: "point-marquee"; readonly rect: Rect; readonly add: boolean; readonly leave: boolean }

export interface Guide {
  readonly axis: "x" | "y"
  readonly at: number
  readonly from: number
  readonly to: number
}

export interface GestureState {
  readonly id: GestureId
  readonly intent: GestureIntent
  readonly baseRevision: number
  readonly selection: SelectionRef
  readonly baseBounds: Rect | null
  readonly preview: Preview
  readonly guides: ReadonlyArray<Guide>
  readonly snap: SnapIndex | null
  readonly moved: boolean
  readonly uniform: boolean
  readonly snapping: boolean
  readonly points: PointBaseline | null
  readonly turn: TurnStart | null
  readonly own: OwnStart | null
}

export interface SessionKeep {
  readonly selection: SelectionRef
  readonly anchor: Id | null
}


export interface GestureStart {
  readonly document: DocumentRead
  readonly bounds: Rect | null
  readonly snap: SnapIndex | null
  readonly zoom: number
  readonly uniform?: boolean
  readonly snapping?: boolean
  readonly points?: PointBaseline | null
  readonly turn?: TurnStart | null
  readonly own?: OwnStart | null
}

const fitSlack = 1e-6

const fits = (box: Rect, limits: Rect): boolean =>
  box.x >= limits.x - fitSlack && box.y >= limits.y - fitSlack && box.x + box.width <= limits.x + limits.width + fitSlack &&
  box.y + box.height <= limits.y + limits.height + fitSlack

export const ownMatrix = (own: OwnStart, frame: TurnFrame): Affine => {
  const sx = own.box.width > 0 ? frame.box.width / own.box.width : 1
  const sy = own.box.height > 0 ? frame.box.height / own.box.height : 1
  const [c, s] = cosSin(own.angle)
  const a = c * c * sx + s * s * sy
  const skew = c * s * (sx - sy)
  const d = s * s * sx + c * c * sy
  const from = centreOf(own.box)
  const to = centreOf(frame.box)
  return { a, b: skew, c: skew, d, e: to.x - (a * from.x + skew * from.y), f: to.y - (skew * from.x + d * from.y) }
}

export const quarterFrame = (own: OwnStart, m: Affine): TurnFrame => {
  const from = centreOf(own.box)
  const x = m.a * from.x + m.c * from.y + m.e
  const y = m.b * from.x + m.d * from.y + m.f
  const swap = Math.abs(cosSin(own.angle)[1]) === 1
  const width = own.box.width * Math.abs(swap ? m.d : m.a)
  const height = own.box.height * Math.abs(swap ? m.a : m.d)
  return { box: { x: x - width / 2, y: y - height / 2, width, height }, angle: own.angle }
}

export const ownResize = (own: OwnStart, handle: Handle, at: Point, sample: GestureSample, uniform: boolean): TurnFrame => {
  const centre = centreOf(own.box)
  const from = turnPoint(-own.angle, centre.x, centre.y, at.x, at.y)
  const fit = (x: number, y: number): TurnFrame | null => {
    const local = turnPoint(-own.angle, centre.x, centre.y, x, y)
    const box = resizeBox(own.box, handle, from, { ...sample, x: local.x, y: local.y }, uniform, null, true, null).box
    const middle = centreOf(box)
    const world = turnPoint(own.angle, centre.x, centre.y, middle.x, middle.y)
    const frame = { box: { x: world.x - box.width / 2, y: world.y - box.height / 2, width: box.width, height: box.height }, angle: own.angle }
    return own.limits === null || fits(outerBox(frame.box, own.angle), own.limits) ? frame : null
  }
  const whole = fit(sample.x, sample.y)
  if (whole !== null) return whole
  let lo = 0
  let hi = 1
  let best: TurnFrame = { box: own.box, angle: own.angle }
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2
    const frame = fit(at.x + (sample.x - at.x) * t, at.y + (sample.y - at.y) * t)
    if (frame === null) hi = t
    else {
      lo = t
      best = frame
    }
  }
  return best
}

export const turnStep = 15
export const turnPull = 3

export const turnTotal = (base: number, delta: number, step: boolean, pull: boolean): number => {
  let total = base + delta
  if (step) total = Math.round(total / turnStep) * turnStep
  else if (pull) {
    const quarter = Math.round(total / 90) * 90
    if (Math.abs(total - quarter) <= turnPull) total = quarter
  }
  return Math.round(total * 100) / 100
}

export const turnFrame = (frame: TurnFrame, by: number, pivot: Point): TurnFrame => {
  if (by === 0) return frame
  const c = centreOf(frame.box)
  const n = turnPoint(by, pivot.x, pivot.y, c.x, c.y)
  return { box: { ...frame.box, x: frame.box.x + n.x - c.x, y: frame.box.y + n.y - c.y }, angle: frame.angle + by }
}

let nextSelection = 1
let nextGesture = 1
let nextPreview = 1

export const emptySelection: SelectionRef = {
  revision: 0,
  size: 0,
  ids: [],
  membership: new Set(),
  slots: new Int32Array(0),
  primary: null
}

class SlotMembership implements ReadonlySet<Id> {
  readonly size: number
  private readonly ids: ReadonlyArray<Id>
  private readonly slotOf: ReadonlyMap<Id, number>
  private readonly bits: Uint8Array

  constructor(ids: ReadonlyArray<Id>, slotOf: ReadonlyMap<Id, number>, bits: Uint8Array) {
    this.size = ids.length
    this.ids = ids
    this.slotOf = slotOf
    this.bits = bits
  }

  has(id: Id): boolean {
    const slot = this.slotOf.get(id)
    return slot !== undefined && this.bits[slot] === 1
  }

  forEach(each: (value: Id, key: Id, set: ReadonlySet<Id>) => void, self?: unknown): void {
    for (const id of this.ids) each.call(self, id, id, this)
  }

  entries(): SetIterator<[Id, Id]> {
    return this.ids.map((id): [Id, Id] => [id, id]).values()
  }

  keys(): SetIterator<Id> {
    return this.ids.values()
  }

  values(): SetIterator<Id> {
    return this.ids.values()
  }

  [Symbol.iterator](): SetIterator<Id> {
    return this.ids.values()
  }
}

export const selectionOfSlots = (ids: ReadonlyArray<Id>, slots: Int32Array, slotOf: ReadonlyMap<Id, number>): SelectionRef => {
  if (ids.length < denseFloor || ids.length * 16 < slotOf.size) return makeSelection(ids, slotOf)
  const bits = new Uint8Array(slotOf.size)
  for (let i = 0; i < slots.length; i++) bits[slots[i]!] = 1
  return {
    revision: nextSelection++,
    size: ids.length,
    ids,
    membership: new SlotMembership(ids, slotOf, bits),
    slots,
    primary: ids[ids.length - 1]!
  }
}

const denseSlots = (ids: ReadonlyArray<Id>, slotOf: ReadonlyMap<Id, number>): SelectionParts | null => {
  const bits = new Uint8Array(slotOf.size)
  const slots = new Int32Array(ids.length)
  let unique: Array<Id> | null = null
  let n = 0
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i]!
    const slot = slotOf.get(id)
    if (slot === undefined) return null
    if (bits[slot] === 1) {
      unique ??= ids.slice(0, i)
      continue
    }
    bits[slot] = 1
    slots[n++] = slot
    unique?.push(id)
  }
  const kept = unique ?? ids
  return { ids: kept, membership: new SlotMembership(kept, slotOf, bits), slots: n === ids.length ? slots : slots.slice(0, n) }
}

interface SelectionParts {
  readonly ids: ReadonlyArray<Id>
  readonly membership: ReadonlySet<Id>
  readonly slots: Int32Array
}

const sparseSlots = (ids: ReadonlyArray<Id>, slotOf: ReadonlyMap<Id, number>): SelectionParts => {
  const membership = new Set(ids)
  const unique = membership.size === ids.length ? ids : Array.from(membership)
  const slots = new Int32Array(unique.length)
  for (let i = 0; i < unique.length; i++) slots[i] = slotOf.get(unique[i]!) ?? -1
  return { ids: unique, membership, slots }
}

const denseFloor = 4096

export const makeSelection = (
  ids: ReadonlyArray<Id>,
  slotOf: ReadonlyMap<Id, number>,
  primary: Id | null = ids[ids.length - 1] ?? null
): SelectionRef => {
  if (ids.length === 0) return emptySelection
  const dense = ids.length >= denseFloor && ids.length * 16 >= slotOf.size ? denseSlots(ids, slotOf) : null
  const parts = dense ?? sparseSlots(ids, slotOf)
  const unique = parts.ids
  return {
    revision: nextSelection++,
    size: unique.length,
    ids: unique,
    membership: parts.membership,
    slots: parts.slots,
    primary: primary !== null && parts.membership.has(primary) ? primary : unique[unique.length - 1]!
  }
}

const snapReach = 6

export const dragThreshold = 3

const nearest = (sorted: Float64Array, value: number): number => {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (sorted[mid]! < value) lo = mid + 1
    else hi = mid
  }
  let best = NaN
  let gap = Infinity
  for (const i of [lo - 1, lo]) {
    if (i < 0 || i >= sorted.length) continue
    const d = Math.abs(sorted[i]! - value)
    if (d < gap) {
      gap = d
      best = sorted[i]!
    }
  }
  return best
}

interface Snapped {
  readonly delta: number
  readonly at: number
}

const snapAxis = (
  targets: Float64Array | null,
  frame: ReadonlyArray<number>,
  edges: ReadonlyArray<number>,
  reach: number
): Snapped | null => {
  let best: Snapped | null = null
  let gap = reach
  for (const edge of edges) {
    if (targets !== null && targets.length > 0) {
      const hit = nearest(targets, edge)
      const d = Math.abs(hit - edge)
      if (d <= gap) {
        gap = d
        best = { delta: hit - edge, at: hit }
      }
    }
    for (const target of frame) {
      const d = Math.abs(target - edge)
      if (d <= gap) {
        gap = d
        best = { delta: target - edge, at: target }
      }
    }
  }
  return best
}

export interface PointSnap {
  readonly x: number
  readonly y: number
  readonly snappedX: boolean
  readonly snappedY: boolean
}

const frameTargets = (canvas: Rect | undefined, axis: "x" | "y"): ReadonlyArray<number> => {
  if (canvas === undefined) return []
  return axis === "x"
    ? [canvas.x, canvas.x + canvas.width / 2, canvas.x + canvas.width]
    : [canvas.y, canvas.y + canvas.height / 2, canvas.y + canvas.height]
}

export const snapPoint = (snap: SnapIndex | null, canvas: Rect | undefined, at: Point, zoom: number): PointSnap => {
  const reach = snapReach / zoom
  const sx = snapAxis(snap?.xs ?? null, frameTargets(canvas, "x"), [at.x], reach)
  const sy = snapAxis(snap?.ys ?? null, frameTargets(canvas, "y"), [at.y], reach)
  return {
    x: sx === null ? at.x : sx.at,
    y: sy === null ? at.y : sy.at,
    snappedX: sx !== null,
    snappedY: sy !== null
  }
}

export interface SessionRead {
  readonly selection: SelectionRef
  readonly anchor: Id | null
  readonly hovered: Id | null
  readonly gesture: GestureState | null
  readonly points: PointsRead
}

export class Session implements SessionRead {
  selection: SelectionRef = emptySelection
  anchor: Id | null = null
  hovered: Id | null = null
  private live: Mutable<GestureState> | null = null
  readonly points = new PointEditor()
  private document: DocumentRead | null = null
  private zoom = 1

  get gesture(): GestureState | null {
    return this.live
  }

  keepAnchor(anchor: Id): void {
    this.anchor = anchor
  }

  setGuides(guides: ReadonlyArray<Guide>): void {
    if (this.live !== null) this.live.guides = guides
  }

  replace(selection: SelectionRef): TopicMask {
    if (selection === this.selection) return 0
    if (selection.size === 0 && this.selection.size === 0) return 0
    this.selection = selection
    if (selection.primary !== null) this.anchor = selection.primary
    return Topic.selection | Topic.summary | Topic.rows
  }

  reconcile(changeSet: ChangeSet, direction: Direction, slotOf: ReadonlyMap<Id, number>): TopicMask {
    const forward = direction === "forward"
    if (forward && this.selection.size > 0 && this.clearsSelection(changeSet)) {
      let cleared = 0
      if (this.hovered !== null && this.selection.membership.has(this.hovered)) {
        this.hovered = null
        cleared |= Topic.hover
      }
      if (this.anchor !== null && this.selection.membership.has(this.anchor)) this.anchor = null
      return cleared | this.replace(makeSelection([], slotOf, this.selection.primary))
    }
    let gone: Set<Id> | null = null
    for (const change of changeSet.elements) {
      const id = forward
        ? change.kind === "remove" ? change.before.id : null
        : change.kind === "add" ? change.after.id : null
      if (id === null) continue
      if (gone === null) gone = new Set()
      gone.add(id)
    }
    if (gone === null) return 0
    let mask = 0
    if (this.hovered !== null && gone.has(this.hovered)) {
      this.hovered = null
      mask |= Topic.hover
    }
    if (this.anchor !== null && gone.has(this.anchor)) this.anchor = null
    let hit = false
    for (const id of gone) {
      if (this.selection.membership.has(id)) {
        hit = true
        break
      }
    }
    if (hit) {
      const kept = this.selection.ids.filter((id) => !gone.has(id))
      mask |= this.replace(makeSelection(kept, slotOf, this.selection.primary))
    }
    return mask
  }

  private clearsSelection(changeSet: ChangeSet): boolean {
    const changes = changeSet.elements
    const ids = this.selection.ids
    if (changes.length !== ids.length) return false
    for (let i = 0; i < changes.length; i++) {
      const change = changes[i]!
      if (change.kind !== "remove" || change.before.id !== ids[i]) return false
    }
    return true
  }

  hover(id: Id | null): TopicMask {
    if (this.hovered === id) return 0
    this.hovered = id
    return Topic.hover
  }

  start(intent: GestureIntent, revision: number, start: GestureStart): GestureState {
    this.document = start.document
    this.zoom = start.zoom
    const gesture: Mutable<GestureState> = {
      id: nextGesture++,
      intent,
      baseRevision: revision,
      selection: this.selection,
      baseBounds: start.bounds,
      preview: initialPreview(intent, start),
      guides: [],
      snap: start.snap,
      moved: false,
      uniform: start.uniform ?? false,
      snapping: start.snapping ?? true,
      points: start.points ?? null,
      turn: start.turn ?? null,
      own: start.own ?? null
    }
    this.live = gesture
    return gesture
  }

  preview(sample: GestureSample): void {
    const gesture = this.live
    if (gesture === null) return
    const intent = gesture.intent
    if (!gesture.moved && intent.kind !== "style") {
      if (Math.hypot(sample.x - intent.at.x, sample.y - intent.at.y) * this.zoom < dragThreshold) return
    }
    gesture.moved = true
    if (gesture.points !== null) {
      const out = gesture.points.evaluate(sample)
      gesture.guides = out.guides
      gesture.preview = {
        kind: "points",
        result: out.result,
        reach: out.reach,
        readout: out.readout,
        marks: out.marks,
        seq: nextPreview++
      }
      return
    }
    switch (intent.kind) {
      case "move": {
        let dx = sample.x - intent.at.x
        let dy = sample.y - intent.at.y
        if (sample.shift) {
          if (Math.abs(dx) > Math.abs(dy)) dy = 0
          else dx = 0
        }
        const guides: Array<Guide> = []
        const b = gesture.baseBounds
        if (b !== null && !sample.mod && gesture.snapping) {
          const reach = snapReach / this.zoom
          const canvas = this.document?.canvas
          const frameX = canvas === undefined ? [] : [canvas.x, canvas.x + canvas.width / 2, canvas.x + canvas.width]
          const frameY = canvas === undefined ? [] : [canvas.y, canvas.y + canvas.height / 2, canvas.y + canvas.height]
          const left = b.x + dx
          const top = b.y + dy
          const sx = sample.shift && dx === 0
            ? null
            : snapAxis(gesture.snap?.xs ?? null, frameX, [left, left + b.width / 2, left + b.width], reach)
          const sy = sample.shift && dy === 0
            ? null
            : snapAxis(gesture.snap?.ys ?? null, frameY, [top, top + b.height / 2, top + b.height], reach)
          if (sx !== null) dx += sx.delta
          if (sy !== null) dy += sy.delta
          if (sx === null && dx !== 0) dx = Math.round(b.x + dx) - b.x
          if (sy === null && dy !== 0) dy = Math.round(b.y + dy) - b.y
          if (sx !== null) guides.push({ axis: "x", at: sx.at, from: b.y + dy, to: b.y + dy + b.height })
          if (sy !== null) guides.push({ axis: "y", at: sy.at, from: b.x + dx, to: b.x + dx + b.width })
        } else if (b !== null) {
          if (dx !== 0) dx = Math.round(b.x + dx) - b.x
          if (dy !== 0) dy = Math.round(b.y + dy) - b.y
        }
        const frame = this.document?.canvas
        if (b !== null && frame !== undefined) {
          const kept = clampShift(b, limitsFor(frame, b), dx, dy)
          if (kept.dx !== dx) {
            dx = kept.dx
            guides.splice(0, guides.length, ...guides.filter((guide) => guide.axis !== "x"))
          }
          if (kept.dy !== dy) {
            dy = kept.dy
            guides.splice(0, guides.length, ...guides.filter((guide) => guide.axis !== "y"))
          }
        }
        gesture.guides = guides
        gesture.preview = { kind: "transform", matrix: translation(dx, dy), copy: sample.alt }
        return
      }
      case "resize": {
        const own = gesture.own
        if (own !== null && !own.quarter) {
          const frame = ownResize(own, intent.handle, intent.at, sample, gesture.uniform)
          gesture.guides = []
          gesture.preview = { kind: "transform", matrix: ownMatrix(own, frame), copy: false, own: frame }
          return
        }
        const b = gesture.baseBounds
        if (b === null) return
        const canvas = this.document?.canvas
        const snap = gesture.snap
        const reach = snapReach / this.zoom
        const snapper: EdgeSnap | null = sample.mod || !gesture.snapping
          ? null
          : (axis, value) =>
            snapAxis(
              (axis === "x" ? snap?.xs : snap?.ys) ?? null,
              canvas === undefined
                ? []
                : axis === "x"
                ? [canvas.x, canvas.x + canvas.width / 2, canvas.x + canvas.width]
                : [canvas.y, canvas.y + canvas.height / 2, canvas.y + canvas.height],
              [value],
              reach
            )
        const result = resizeBox(b, intent.handle, intent.at, sample, gesture.uniform, snapper, true, canvas === undefined ? null : limitsFor(canvas, b))
        gesture.guides = result.guides
        gesture.preview = own === null
          ? { kind: "transform", matrix: result.matrix, copy: false }
          : { kind: "transform", matrix: result.matrix, copy: false, own: quarterFrame(own, result.matrix) }
        return
      }
      case "rotate": {
        const turn = gesture.turn
        if (turn === null) return
        const p = turn.pivot
        const from = Math.atan2(intent.at.y - p.y, intent.at.x - p.x)
        const to = Math.atan2(sample.y - p.y, sample.x - p.x)
        const total = turnTotal(turn.base, ((to - from) * 180) / Math.PI, sample.shift, !sample.mod && gesture.snapping)
        const by = Math.round((total - turn.base) * 100) / 100
        gesture.guides = []
        gesture.preview = {
          kind: "transform",
          matrix: turnAbout(by, p.x, p.y),
          copy: false,
          turn: { by, to: normalizeAngle(total), frame: turnFrame(turn.frame, by, p) }
        }
        return
      }
      case "marquee":
        gesture.preview = {
          kind: "marquee",
          rect: normalizeRect(intent.at.x, intent.at.y, sample.x, sample.y),
          inside: !sample.alt,
          add: sample.shift
        }
        return
      case "style":
        gesture.preview = { kind: "style", field: intent.field, value: sample.value ?? null }
        return
      case "point-marquee":
        gesture.preview = { kind: "point-marquee", rect: normalizeRect(intent.at.x, intent.at.y, sample.x, sample.y), add: sample.shift, leave: intent.leave === true }
        return
      default:
        return
    }
  }

  end(): GestureState | null {
    const gesture = this.live
    this.live = null
    return gesture
  }

  reset(): void {
    this.selection = emptySelection
    this.anchor = null
    this.hovered = null
    this.live = null
    this.points.end()
  }

  keep(): SessionKeep {
    return { selection: this.selection, anchor: this.anchor }
  }

  restore(kept: SessionKeep, document: DocumentRead, slotOf: ReadonlyMap<Id, number>): TopicMask {
    const ids = kept.selection.ids.filter((id) => document.byId.has(id))
    const mask = this.replace(makeSelection(ids, slotOf, kept.selection.primary))
    this.anchor = kept.anchor !== null && document.byId.has(kept.anchor) ? kept.anchor : null
    return mask
  }
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

const initialPreview = (intent: GestureIntent, start: GestureStart): Preview => {
  switch (intent.kind) {
    case "move":
    case "resize":
      return { kind: "transform", matrix: translation(0, 0), copy: false }
    case "rotate": {
      const turn = start.turn
      const identity = translation(0, 0)
      return turn === undefined || turn === null
        ? { kind: "transform", matrix: identity, copy: false }
        : { kind: "transform", matrix: identity, copy: false, turn: { by: 0, to: normalizeAngle(turn.base), frame: turn.frame } }
    }
    case "marquee":
      return { kind: "marquee", rect: { x: intent.at.x, y: intent.at.y, width: 0, height: 0 }, inside: true, add: false }
    case "style":
      return { kind: "style", field: intent.field, value: null }
    case "point-marquee":
      return { kind: "point-marquee", rect: { x: intent.at.x, y: intent.at.y, width: 0, height: 0 }, add: intent.add === true, leave: intent.leave === true }
    default:
      return {
        kind: "points",
        result: { kind: "unchanged" },
        reach: [],
        readout: null,
        marks: start.points?.marks ?? { anchors: [], segments: [], focus: null },
        seq: nextPreview++
      }
  }
}

export type EdgeSnap = (axis: "x" | "y", value: number) => Snapped | null

export interface ResizeResult {
  readonly matrix: Affine
  readonly box: Rect
  readonly guides: ReadonlyArray<Guide>
}

const roundEdge = (value: number, base: number): number => value === base ? value : Math.round(value)

export const resizeBox = (
  b: Rect,
  handle: Handle,
  at: Point,
  sample: GestureSample,
  keepRatio: boolean,
  snap: EdgeSnap | null,
  round = true,
  limits: Rect | null = null
): ResizeResult => {
  const west = handle === "w" || handle === "nw" || handle === "sw"
  const east = handle === "e" || handle === "ne" || handle === "se"
  const north = handle === "n" || handle === "nw" || handle === "ne"
  const south = handle === "s" || handle === "sw" || handle === "se"
  const horizontal = west || east
  const vertical = north || south
  const fromCenter = sample.alt
  const uniform = sample.shift || keepRatio
  const cx = b.x + b.width / 2
  const cy = b.y + b.height / 2
  const guides: Array<Guide> = []
  let x0 = b.x
  let x1 = b.x + b.width
  let y0 = b.y
  let y1 = b.y + b.height
  let snappedX = false
  let snappedY = false
  if (horizontal && b.width > 0) {
    let edge = (east ? x1 : x0) + sample.x - at.x
    const hit = snap?.("x", edge) ?? null
    if (hit !== null) {
      edge += hit.delta
      snappedX = true
      guides.push({ axis: "x", at: hit.at, from: b.y, to: b.y + b.height })
    }
    if (fromCenter) {
      const half = east ? edge - cx : cx - edge
      x0 = cx - half
      x1 = cx + half
    } else if (east) x1 = edge
    else x0 = edge
  }
  if (vertical && b.height > 0) {
    let edge = (south ? y1 : y0) + sample.y - at.y
    const hit = snap?.("y", edge) ?? null
    if (hit !== null) {
      edge += hit.delta
      snappedY = true
      guides.push({ axis: "y", at: hit.at, from: b.x, to: b.x + b.width })
    }
    if (fromCenter) {
      const half = south ? edge - cy : cy - edge
      y0 = cy - half
      y1 = cy + half
    } else if (south) y1 = edge
    else y0 = edge
  }
  if (uniform && b.width > 0 && b.height > 0) {
    const sx = (x1 - x0) / b.width
    const sy = (y1 - y0) / b.height
    const corner = horizontal && vertical
    const s = corner ? Math.max(Math.abs(sx), Math.abs(sy)) : horizontal ? Math.abs(sx) : Math.abs(sy)
    const signX = corner || horizontal ? Math.sign(sx) || 1 : 1
    const signY = corner || vertical ? Math.sign(sy) || 1 : 1
    const width = b.width * s * signX
    const height = b.height * s * signY
    if (!horizontal || fromCenter) {
      x0 = cx - width / 2
      x1 = cx + width / 2
    } else if (east) x1 = x0 + width
    else x0 = x1 - width
    if (!vertical || fromCenter) {
      y0 = cy - height / 2
      y1 = cy + height / 2
    } else if (south) y1 = y0 + height
    else y0 = y1 - height
    if (corner && Math.abs(sx) < Math.abs(sy) && snappedX) guides.splice(0, 1)
    if (corner && Math.abs(sy) < Math.abs(sx) && snappedY) guides.splice(guides.length - 1, 1)
  }
  if (limits !== null) {
    const ax = !horizontal || fromCenter ? cx : east ? b.x : b.x + b.width
    const ay = !vertical || fromCenter ? cy : south ? b.y : b.y + b.height
    const inside = scaleInto({ x0, x1, y0, y1 }, limits, ax, ay, uniform && b.width > 0 && b.height > 0)
    if (inside.x0 !== x0 || inside.x1 !== x1) guides.splice(0, guides.length, ...guides.filter((guide) => guide.axis !== "x"))
    if (inside.y0 !== y0 || inside.y1 !== y1) guides.splice(0, guides.length, ...guides.filter((guide) => guide.axis !== "y"))
    x0 = inside.x0
    x1 = inside.x1
    y0 = inside.y0
    y1 = inside.y1
  }
  if (round) {
    x0 = roundEdge(x0, b.x)
    x1 = roundEdge(x1, b.x + b.width)
    y0 = roundEdge(y0, b.y)
    y1 = roundEdge(y1, b.y + b.height)
    if (b.width > 0 && Math.abs(x1 - x0) < 1) x1 = x0 + (x1 >= x0 ? 1 : -1)
    if (b.height > 0 && Math.abs(y1 - y0) < 1) y1 = y0 + (y1 >= y0 ? 1 : -1)
    if (uniform && b.width > 0 && b.height > 0) {
      const rx = (x1 - x0) / b.width
      const ry = (y1 - y0) / b.height
      if (Math.abs(rx) !== Math.abs(ry)) {
        if (horizontal && (!vertical || Math.abs(rx) >= Math.abs(ry))) {
          const height = b.height * Math.abs(rx) * (Math.sign(ry) || 1)
          if (!vertical || fromCenter) {
            y0 = cy - height / 2
            y1 = cy + height / 2
          } else if (south) y1 = y0 + height
          else y0 = y1 - height
        } else {
          const width = b.width * Math.abs(ry) * (Math.sign(rx) || 1)
          if (!horizontal || fromCenter) {
            x0 = cx - width / 2
            x1 = cx + width / 2
          } else if (east) x1 = x0 + width
          else x0 = x1 - width
        }
      }
    }
  } else {
    if (b.width > 0 && x1 === x0) return { matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, box: b, guides: [] }
    if (b.height > 0 && y1 === y0) return { matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, box: b, guides: [] }
  }
  const sx = b.width > 0 ? (x1 - x0) / b.width : 1
  const sy = b.height > 0 ? (y1 - y0) / b.height : 1
  const matrix: Affine = {
    a: sx,
    b: 0,
    c: 0,
    d: sy,
    e: b.width > 0 ? x0 - sx * b.x : 0,
    f: b.height > 0 ? y0 - sy * b.y : 0
  }
  return {
    matrix,
    box: normalizeRect(x0, y0, x1, y1),
    guides
  }
}

export class Camera implements View {
  x = 0
  y = 0
  zoom = 1

  set(view: View): TopicMask {
    if (view.x === this.x && view.y === this.y && view.zoom === this.zoom) return 0
    this.x = view.x
    this.y = view.y
    this.zoom = view.zoom
    return Topic.camera
  }
}
