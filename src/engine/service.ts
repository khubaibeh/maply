import { Context, Effect, Layer } from "effect"
import { EngineCore, type EngineOptions } from "./engine.ts"

export class EngineInstance extends Context.Service<EngineInstance, EngineCore>()("mappd/EngineInstance") {
  static readonly layerWith = (options: EngineOptions) =>
    Layer.effect(
      EngineInstance,
      Effect.acquireRelease(
        Effect.sync(() => new EngineCore(options)),
        (core) => Effect.sync(() => core.close())
      )
    )

  static readonly layer = EngineInstance.layerWith({})
}
