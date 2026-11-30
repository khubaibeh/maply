import { UiSchema } from "@effect/ui"
import { engineActionCases } from "../engine/actions.ts"

export const EngineAction = UiSchema.TaggedEnum(engineActionCases)
export type EngineAction = typeof EngineAction.Type
