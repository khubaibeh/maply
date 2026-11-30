import { Cause, Data, Effect } from "effect"

export interface LoadedAsset {
  readonly bytes: ArrayBuffer
  readonly type: string
}

export class AssetUnreadable extends Data.TaggedError("AssetUnreadable")<{}> {}

export interface AssetSource {
  readonly load: (id: string) => Effect.Effect<LoadedAsset | null, AssetUnreadable>
  readonly fork: (effect: Effect.Effect<void>) => void
}

export type AssetProblem = "missing" | "unreadable"

export interface AssetFeedOptions {
  readonly source: AssetSource
  readonly deliver: (id: string, asset: LoadedAsset) => void
  readonly report: (id: string, problem: AssetProblem) => void
  readonly now: () => number
}

export const assetRetryMs = 5000

export class AssetFeed {
  private readonly sent = new Set<string>()
  private readonly loading = new Set<string>()
  private readonly failedAt = new Map<string, number>()
  private readonly options: AssetFeedOptions
  private closed = false

  constructor(options: AssetFeedOptions) {
    this.options = options
  }

  sync(ids: Iterable<string>): void {
    if (this.closed) return
    const at = this.options.now()
    for (const id of ids) {
      if (this.sent.has(id) || this.loading.has(id)) continue
      const failed = this.failedAt.get(id)
      if (failed !== undefined && at - failed < assetRetryMs) continue
      this.loading.add(id)
      const { source } = this.options
      source.fork(source.load(id).pipe(Effect.matchCause({
        onSuccess: (asset) => this.settle(id, asset === null ? "missing" : asset),
        onFailure: (cause) => {
          if (!Cause.hasInterruptsOnly(cause)) this.settle(id, "unreadable")
        }
      })))
    }
  }

  forget(): void {
    this.sent.clear()
  }

  close(): void {
    this.closed = true
  }

  private settle(id: string, outcome: LoadedAsset | AssetProblem): void {
    this.loading.delete(id)
    if (this.closed) return
    if (typeof outcome !== "string") {
      this.failedAt.delete(id)
      this.sent.add(id)
      this.options.deliver(id, outcome)
      return
    }
    const first = !this.failedAt.has(id)
    this.failedAt.set(id, this.options.now())
    if (first) this.options.report(id, outcome)
  }
}
