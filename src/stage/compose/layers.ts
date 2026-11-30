import { translation } from "../../domain/geometry.ts"
import type { Affine, Element, Id } from "../../domain/model.ts"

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

export interface ComposeInput {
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

const chooseLift = (input: ComposeInput): Composition => {
  const { transform, hold, live, edited, layer, liftVariant } = input
  const offset = transform !== null && transform.moves ? transform.matrix : hold !== null && !hold.live ? translation(hold.dx, hold.dy) : null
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
