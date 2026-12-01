import { UiSchema } from "@effect/ui"
import { Context, Effect, Layer } from "effect"
import { applyAction, engineActionCases } from "../engine/actions.ts"
import { EngineInstance } from "../engine/service.ts"
import { ClipboardStore, systemClip } from "../stage/input/clipboard.ts"

export const EngineAction = UiSchema.TaggedEnum(engineActionCases)
export type EngineAction = typeof EngineAction.Type

export interface ActionRunner {
  readonly run: (action: EngineAction) => Effect.Effect<void>
}

export class EngineActions extends Context.Service<EngineActions, ActionRunner>()("mappd/EngineActions") {
  static readonly layer = Layer.effect(
    EngineActions,
    Effect.gen(function*() {
      const core = yield* EngineInstance
      const clip = systemClip(core, yield* ClipboardStore)
      return { run: (action) => Effect.sync(() => applyAction(core, action, clip)) }
    })
  )
}
