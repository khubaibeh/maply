import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { AssetUnreadable, type LoadedAsset } from "../assets.ts"
import { AssetFeed, type AssetProblem, assetRetryMs } from "./assetFeed.ts"

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const asset: LoadedAsset = { bytes: new ArrayBuffer(4), type: "image/png" }

const feedWith = (load: (id: string) => Promise<LoadedAsset | null>) => {
  let time = 0
  const delivered: Array<string> = []
  const reports: Array<readonly [string, AssetProblem]> = []
  const loads: Array<string> = []
  const feed = new AssetFeed({
    source: {
      load: (id) =>
        Effect.tryPromise({
          try: () => {
            loads.push(id)
            return load(id)
          },
          catch: () => new AssetUnreadable()
        }),
      fork: (effect) => {
        Effect.runFork(effect)
      }
    },
    deliver: (id) => delivered.push(id),
    report: (id, problem) => reports.push([id, problem]),
    now: () => time
  })
  return {
    feed,
    delivered,
    reports,
    loads,
    advance: (ms: number) => {
      time += ms
    }
  }
}

describe("asset feed", () => {
  it("reports a failed read once and tries again later", async () => {
    let fail = true
    const world = feedWith(() => fail ? Promise.reject(new Error("gone")) : Promise.resolve(asset))
    world.feed.sync(["a"])
    await settle()
    expect(world.reports).toEqual([["a", "unreadable"]])
    expect(world.delivered).toEqual([])
    world.feed.sync(["a"])
    await settle()
    expect(world.loads).toEqual(["a"])
    world.advance(assetRetryMs)
    world.feed.sync(["a"])
    await settle()
    expect(world.reports.length).toBe(1)
    world.advance(assetRetryMs)
    fail = false
    world.feed.sync(["a"])
    await settle()
    expect(world.delivered).toEqual(["a"])
    world.feed.sync(["a"])
    await settle()
    expect(world.loads).toEqual(["a", "a", "a"])
  })

  it("sends every image again after forget, as after a worker resync", async () => {
    const world = feedWith(() => Promise.resolve(asset))
    world.feed.sync(["a", "b"])
    await settle()
    world.feed.sync(["a", "b"])
    await settle()
    expect(world.delivered).toEqual(["a", "b"])
    world.feed.forget()
    world.feed.sync(["a", "b"])
    await settle()
    expect(world.delivered).toEqual(["a", "b", "a", "b"])
  })

  it("reports a load that dies as unreadable", async () => {
    const reports: Array<readonly [string, AssetProblem]> = []
    const feed = new AssetFeed({
      source: {
        load: () => Effect.die("boom"),
        fork: (effect) => {
          Effect.runFork(effect)
        }
      },
      deliver: () => {},
      report: (id, problem) => reports.push([id, problem]),
      now: () => 0
    })
    feed.sync(["d"])
    await settle()
    expect(reports).toEqual([["d", "unreadable"]])
  })

  it("reports a missing asset and sends nothing for it", async () => {
    const world = feedWith(() => Promise.resolve(null))
    world.feed.sync(["b"])
    await settle()
    expect(world.reports).toEqual([["b", "missing"]])
    expect(world.delivered).toEqual([])
  })

  it("drops results that land after close", async () => {
    const world = feedWith(() => Promise.resolve(asset))
    world.feed.sync(["c"])
    world.feed.close()
    await settle()
    expect(world.delivered).toEqual([])
  })
})
