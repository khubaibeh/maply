import type { Affine, Id } from "../../domain/model.ts"
import type { BuiltIndex, IndexInput, SnapIndex } from "../../engine/indexes/indexes.ts"
import type { PlainElement } from "./draw.ts"
import type { TileSpec } from "./scene.ts"

export type ToWorker =
  | { readonly kind: "reset"; readonly generation: number; readonly revision: number }
  | {
    readonly kind: "apply"
    readonly generation: number
    readonly base: number
    readonly target: number
    readonly put: ReadonlyArray<PlainElement>
    readonly removed: ReadonlyArray<Id>
    readonly transform: { readonly ids: ReadonlyArray<Id>; readonly matrix: Affine } | null
    readonly final: boolean
  }
  | { readonly kind: "tiles"; readonly job: number; readonly variant: number; readonly tiles: ReadonlyArray<TileSpec> }
  | { readonly kind: "lift"; readonly variant: number; readonly ids: ReadonlyArray<Id> | null }
  | { readonly kind: "split"; readonly variant: number; readonly key: string; readonly id: Id }
  | {
    readonly kind: "layer"
    readonly job: number
    readonly variant: number
    readonly x: number
    readonly y: number
    readonly scale: number
    readonly width: number
    readonly height: number
  }
  | { readonly kind: "overview"; readonly job: number; readonly px: number }
  | { readonly kind: "index"; readonly job: number; readonly input: IndexInput }
  | { readonly kind: "snap"; readonly job: number; readonly selectionRevision: number; readonly have: number }
  | { readonly kind: "asset"; readonly id: string; readonly bytes: ArrayBuffer; readonly type: string }

export interface TileResult {
  readonly spec: TileSpec
  readonly bitmap: ImageBitmap
}

export type FromWorker =
  | {
    readonly kind: "tiles"
    readonly job: number
    readonly generation: number
    readonly revision: number
    readonly variant: number
    readonly tiles: ReadonlyArray<TileResult>
  }
  | {
    readonly kind: "layer"
    readonly job: number
    readonly generation: number
    readonly revision: number
    readonly variant: number
    readonly x: number
    readonly y: number
    readonly scale: number
    readonly bitmap: ImageBitmap
  }
  | {
    readonly kind: "overview"
    readonly job: number
    readonly generation: number
    readonly revision: number
    readonly x: number
    readonly y: number
    readonly scale: number
    readonly bitmap: ImageBitmap | null
  }
  | { readonly kind: "index"; readonly job: number; readonly built: BuiltIndex }
  | {
    readonly kind: "snap"
    readonly job: number
    readonly build: number
    readonly revision: number
    readonly selectionRevision: number
    readonly snap: SnapIndex | null
  }
  | { readonly kind: "resync"; readonly generation: number }
  | { readonly kind: "asset"; readonly id: string }
  | { readonly kind: "failed"; readonly reason: string }
