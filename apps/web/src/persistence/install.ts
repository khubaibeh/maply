import type { View } from "../domain/model.ts"
import { Effect } from "effect"
import type { LoadedProject } from "../engine/document.ts"
import { StorageError } from "./reads.ts"
import type { Shared } from "./state.ts"

interface TaskScheduler {
  readonly yield: () => Promise<void>
}

export const nextTask: Effect.Effect<void> = Effect.suspend(() => {
  const scheduler = (globalThis as { scheduler?: TaskScheduler }).scheduler
  if (scheduler !== undefined && typeof scheduler.yield === "function") return Effect.ignore(Effect.tryPromise(() => scheduler.yield()))
  return Effect.callback<void>((resume) => {
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      channel.port1.close()
      resume(Effect.void)
    }
    channel.port2.postMessage(null)
    return Effect.sync(() => channel.port1.close())
  })
})

export const prepareLoad = (shared: Shared, loaded: LoadedProject, keep: "session" | "fresh") =>
  Effect.gen(function*() {
    for (let tries = 0; tries < 4; tries++) {
      const prepared = shared.core.prepare({ kind: "load", project: loaded }, keep)
      while (!prepared.step(shared.sliceMs)) yield* nextTask
      const installed = shared.core.install(prepared)
      if (installed === null) return "closed" as const
      if (typeof installed === "number") return "installed" as const
      if (installed.error.kind === "busy") return "busy" as const
    }
    return "busy" as const
  })

export const install = (shared: Shared, loaded: LoadedProject, view: View | null) =>
  Effect.gen(function*() {
    const outcome = yield* prepareLoad(shared, loaded, "fresh")
    if (outcome !== "installed") return yield* Effect.fail(new StorageError({ reason: "install-rejected", detail: outcome }))
    if (view !== null) shared.core.moveCamera(view)
  })
