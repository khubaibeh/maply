import { Mount } from "@effect/ui"
import { Effect, Option, Queue, Stream } from "effect"
import { EngineInstance } from "../engine/service.ts"
import { Persistence } from "../persistence/service.ts"
import type { PortMode } from "./port.ts"
import { Stage } from "./stage.ts"

export const DrawStage = Mount.makeStream(
  "DrawStage",
  {},
  (node: HTMLElement) =>
    Stream.callback<PortMode, never, EngineInstance | Persistence>(Effect.fnUntraced(function*(queue) {
      const core = yield* EngineInstance
      const persistence = yield* Persistence
      const load = (id: string) =>
        Effect.runPromise(
          persistence.getBlob(id).pipe(
            Effect.map((record) => record === null ? null : { bytes: record.bytes.slice(0), type: record.type }),
            Effect.option,
            Effect.map(Option.getOrNull)
          )
        )
      const stage = yield* Effect.acquireRelease(
        Effect.sync(() => new Stage(node, core, { assets: { load } })),
        (stage) => Effect.sync(() => stage.close())
      )
      Queue.offerUnsafe(queue, stage.stats.mode)
    }))
)
