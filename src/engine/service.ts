import { Context, Effect, Layer } from "effect"
import {
  controllerClient,
  type EngineClient,
  type EngineControllerClient,
  EngineCore,
  type EngineOptions,
  engineClient
} from "./engine.ts"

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

export class Engine extends Context.Service<Engine, EngineClient>()("mappd/Engine") {
  static readonly layerFromInstance = Layer.effect(
    Engine,
    Effect.gen(function*() {
      return engineClient(yield* EngineInstance)
    })
  )
}

export class EngineController extends Context.Service<EngineController, EngineControllerClient>()(
  "mappd/EngineController"
) {
  static readonly layerFromInstance = Layer.effect(
    EngineController,
    Effect.gen(function*() {
      return controllerClient(yield* EngineInstance)
    })
  )
}

export const engineLayerWith = (options: EngineOptions) =>
  Layer.mergeAll(Engine.layerFromInstance, EngineController.layerFromInstance).pipe(
    Layer.provideMerge(EngineInstance.layerWith(options))
  )

export const engineLayer = engineLayerWith({})
