import { translation } from "../../domain/geometry.ts"
import type { Affine, Element, Id, Rect, View } from "../../domain/model.ts"

export type Plan = "none" | "all" | "lift"

export interface Layer {
  readonly variant: number
  readonly revision: number
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: ImageBitmap
}

export interface Hold {
  readonly dx: number
  readonly dy: number
  readonly plan: Plan
  readonly variant: number
  readonly revision: number
  readonly live: boolean
}

export interface Cover {
  readonly variant: number
  readonly elements: ReadonlyArray<Element>
}

export interface TransformPreview {
  readonly matrix: Affine
  readonly copy: boolean
  readonly moves: boolean
}

export type LayerPlan =
  | { readonly kind: "none" }
  | { readonly kind: "all"; readonly variant: number }
  | { readonly kind: "lift"; readonly variant: number; readonly ids: ReadonlySet<Id> }

export interface SelectionShape {
  readonly size: number
  readonly revision: number
  readonly membership: ReadonlySet<Id>
}

export const planLayers = (selection: SelectionShape, total: number, pointsActive: boolean): LayerPlan => {
  if (selection.size === 0 || pointsActive) return { kind: "none" }
  if (selection.size >= total) return { kind: "all", variant: selection.revision }
  return { kind: "lift", variant: selection.revision, ids: selection.membership }
}

export type Composition =
  | { readonly kind: "alone" }
  | { readonly kind: "live"; readonly live: ReadonlyArray<Element>; readonly matrix: Affine | null }
  | { readonly kind: "moved"; readonly dx: number; readonly dy: number }
  | { readonly kind: "lift-live"; readonly live: ReadonlyArray<Element>; readonly matrix: Affine | null; readonly edited: Id | null }
  | { readonly kind: "lift-layer"; readonly layer: Layer; readonly offset: Affine }
  | { readonly kind: "layer"; readonly layer: Layer; readonly offset: Affine }
  | { readonly kind: "lift-edited" }
  | { readonly kind: "lift-tiles" }
  | { readonly kind: "cover"; readonly live: ReadonlyArray<Element>; readonly from: ReadonlyArray<Element>; readonly keep: boolean; readonly matrix: Affine | null }
  | { readonly kind: "tiles-live"; readonly live: ReadonlyArray<Element>; readonly matrix: Affine }
  | { readonly kind: "tiles" }

interface ComposeInput {
  readonly plan: Plan
  readonly liftVariant: number
  readonly liftIds: ReadonlySet<Id> | null
  readonly transform: TransformPreview | null
  readonly hold: Hold | null
  readonly live: ReadonlyArray<Element> | null
  readonly edited: Id | null
  readonly layer: Layer | null
  readonly cover: Cover | null
  readonly editsAlone: () => boolean
  readonly liftReady: () => boolean
}

const liftWanted = (input: ComposeInput): boolean => {
  const { transform, hold, live, edited, liftIds } = input
  return (transform !== null && !transform.copy && (live !== null || transform.moves)) || hold?.plan === "lift" ||
    (edited !== null && liftIds?.has(edited) === true)
}

export const layerOffset = (transform: TransformPreview | null, hold: Hold | null): Affine | null =>
  transform !== null && transform.moves ? transform.matrix : hold !== null && !hold.live ? translation(hold.dx, hold.dy) : null

const chooseLift = (input: ComposeInput): Composition => {
  const { transform, hold, live, edited, layer, liftVariant } = input
  const offset = layerOffset(transform, hold)
  if (live !== null && (hold === null || hold.live)) return { kind: "lift-live", live, matrix: transform?.matrix ?? null, edited }
  if (offset !== null && layer !== null && layer.variant === liftVariant && edited === null) {
    return { kind: "lift-layer", layer, offset }
  }
  if (edited !== null && transform === null && hold === null) return { kind: "lift-edited" }
  return { kind: "lift-tiles" }
}

const chooseCover = (input: ComposeInput, live: ReadonlyArray<Element>): Composition | null => {
  const { transform, hold, cover, liftVariant } = input
  if (transform !== null && !transform.copy && hold === null) return { kind: "cover", live, from: live, keep: true, matrix: transform.matrix }
  if (transform === null && hold !== null && hold.live && hold.plan === "lift" && cover !== null && cover.variant === liftVariant) {
    return { kind: "cover", live, from: cover.elements, keep: false, matrix: null }
  }
  return null
}

export const chooseComposition = (input: ComposeInput): Composition => {
  const { plan, liftVariant, transform, hold, live, edited, layer } = input
  if (transform === null && hold === null && input.editsAlone()) return { kind: "alone" }
  if (hold !== null && hold.live && hold.plan === "all" && live !== null) return { kind: "live", live, matrix: null }
  if (plan === "all") {
    if (transform !== null && transform.moves && !transform.copy) return { kind: "moved", dx: transform.matrix.e, dy: transform.matrix.f }
    if (hold !== null && hold.plan === "all" && !hold.live) {
      return transform !== null ? { kind: "moved", dx: transform.matrix.e, dy: transform.matrix.f } : { kind: "moved", dx: hold.dx, dy: hold.dy }
    }
    if (transform !== null && !transform.copy && live !== null) return { kind: "live", live, matrix: transform.matrix }
  }
  if (plan === "lift" && liftVariant !== 0 && liftWanted(input) && input.liftReady()) return chooseLift(input)
  if (plan === "lift" && liftVariant !== 0 && edited === null && live !== null) {
    const covered = chooseCover(input, live)
    if (covered !== null) return covered
  }
  if (transform !== null && transform.copy && live !== null) return { kind: "tiles-live", live, matrix: transform.matrix }
  if (transform !== null && transform.copy && transform.moves && layer !== null && layer.variant === liftVariant) {
    return { kind: "layer", layer, offset: transform.matrix }
  }
  return { kind: "tiles" }
}

const layerReach = 1
const layerPad = 64
const layerSide = 4096

export interface LayerWindow {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
  readonly scale: number
  readonly key: string
}

export const layerWindow = (
  box: Rect,
  view: View,
  width: number,
  height: number,
  scale: number,
  drag: Affine | null
): LayerWindow | null => {
  const reachX = (width / view.zoom) * layerReach
  const reachY = (height / view.zoom) * layerReach
  const pad = layerPad / view.zoom
  const sx = drag === null ? view.x : view.x - Math.round(drag.e / (reachX / 2)) * (reachX / 2)
  const sy = drag === null ? view.y : view.y - Math.round(drag.f / (reachY / 2)) * (reachY / 2)
  const x0 = Math.max(box.x - pad, sx - reachX)
  const y0 = Math.max(box.y - pad, sy - reachY)
  const x1 = Math.min(box.x + box.width + pad, sx + width / view.zoom + reachX)
  const y1 = Math.min(box.y + box.height + pad, sy + height / view.zoom + reachY)
  if (x1 <= x0 || y1 <= y0) return null
  let s = scale
  while ((x1 - x0) * s > layerSide || (y1 - y0) * s > layerSide) s /= 2
  const key = `${s}|${Math.round(x0)}|${Math.round(y0)}|${Math.round(x1)}|${Math.round(y1)}`
  return { x0, y0, x1, y1, scale: s, key }
}

export interface LayerExtent {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly bitmap: { readonly width: number; readonly height: number }
}

export const layerCovers = (
  layer: LayerExtent,
  area: LayerWindow,
  view: View,
  width: number,
  height: number,
  offset: Affine | null
): boolean => {
  if (layer.scale !== area.scale) return false
  const left = view.x - (offset?.e ?? 0)
  const top = view.y - (offset?.f ?? 0)
  const x0 = Math.max(area.x0, left)
  const y0 = Math.max(area.y0, top)
  const x1 = Math.min(area.x1, left + width / view.zoom)
  const y1 = Math.min(area.y1, top + height / view.zoom)
  return layer.x <= x0 && layer.y <= y0 && layer.x + layer.bitmap.width / layer.scale >= x1 &&
    layer.y + layer.bitmap.height / layer.scale >= y1
}
