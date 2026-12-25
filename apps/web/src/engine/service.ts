import { Clock, Context, Effect, Layer, Random } from "effect"
import { seenStamp } from "../domain/path/path.ts"
import { EngineCore, type EngineOptions } from "./engine.ts"
import { makeIds } from "./steps.ts"

export class EngineInstance extends Context.Service<EngineInstance, EngineCore>()("mappd/EngineInstance") {
  static readonly layerWith = (options: Omit<EngineOptions, "now" | "ids">) =>
    Layer.effect(
      EngineInstance,
      Effect.gen(function*() {
        const clock = yield* Clock.Clock
        const base = (yield* Random.next).toString(36).slice(2, 8)
        yield* Effect.sync(() => seenStamp(clock.currentTimeMillisUnsafe() * 1000))
        return yield* Effect.acquireRelease(
          Effect.sync(() =>
            new EngineCore({ ...options, now: () => Number(clock.monotonicTimeNanosUnsafe()) / 1e6, ids: makeIds(base) })
          ),
          (core) => Effect.sync(() => core.close())
        )
      })
    )

  static readonly layer = EngineInstance.layerWith({})
}
