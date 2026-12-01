import { Data, type Effect } from "effect"

export interface LoadedAsset {
  readonly bytes: ArrayBuffer
  readonly type: string
}

export class AssetUnreadable extends Data.TaggedError("AssetUnreadable")<{}> {}

export interface AssetSource {
  readonly load: (id: string) => Effect.Effect<LoadedAsset | null, AssetUnreadable>
  readonly fork: (effect: Effect.Effect<void>) => void
}
