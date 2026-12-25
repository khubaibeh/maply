import { Cause, Effect } from "effect"
import type { AssetSource, LoadedAsset } from "../assets.ts"

export type AssetProblem = "missing" | "unreadable"

export interface AssetFeedOptions {
  readonly source: AssetSource
  readonly deliver: (id: string, asset: LoadedAsset) => void
  readonly report: (id: string, problem: AssetProblem) => void
  readonly now: () => number
}

const assetRetryMs = 5000

export class AssetFeed {
  private readonly sent = new Set<string>()
  private readonly loading = new Set<string>()
  private readonly failedAt = new Map<string, number>()
  private readonly options: AssetFeedOptions
  private closed = false
  private epoch = 0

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
      const epoch = this.epoch
      source.fork(source.load(id).pipe(Effect.matchCause({
        onSuccess: (asset) => this.settle(id, epoch, asset === null ? "missing" : asset),
        onFailure: (cause) => {
          if (!Cause.hasInterruptsOnly(cause)) this.settle(id, epoch, "unreadable")
        }
      })))
    }
  }

  forget(): void {
    this.epoch++
    this.sent.clear()
    this.loading.clear()
  }

  close(): void {
    this.closed = true
  }

  private settle(id: string, epoch: number, outcome: LoadedAsset | AssetProblem): void {
    if (this.closed || epoch !== this.epoch) return
    this.loading.delete(id)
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
