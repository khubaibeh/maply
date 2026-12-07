import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { LoadedAsset } from "../assets.ts"
import { AssetFeed } from "./assetFeed.ts"

const asset: LoadedAsset = { bytes: new ArrayBuffer(4), type: "image/png" }

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("asset feed", () => {
  it("drops a load that lands after forget and loads the image again", async () => {
    const waiting: Array<(value: LoadedAsset) => void> = []
    const delivered: Array<string> = []
    const feed = new AssetFeed({
      source: {
        load: () => Effect.promise(() => new Promise<LoadedAsset>((resolve) => waiting.push(resolve))),
        fork: (effect) => {
          Effect.runFork(effect)
        }
      },
      deliver: (id) => delivered.push(id),
      report: () => {},
      now: () => 0
    })
    feed.sync(["a"])
    await flush()
    feed.forget()
    feed.sync(["a"])
    await flush()
    expect(waiting).toHaveLength(2)
    waiting[0]!(asset)
    await flush()
    expect(delivered).toEqual([])
    waiting[1]!(asset)
    await flush()
    expect(delivered).toEqual(["a"])
  })
})
