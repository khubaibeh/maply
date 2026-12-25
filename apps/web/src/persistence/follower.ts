import { Effect } from "effect"
import { baseFrom, type FollowBase, planChanges, type Planned, readChanges, settlePlan } from "./follow.ts"
import { nextTask, prepareLoad } from "./install.ts"
import { readSnapshot, StorageError } from "./reads.ts"
import { idle, markRemoved, type OpenProject, type Shared, type SyncTrigger } from "./state.ts"

const followLimits = { inline: 2000, retryMs: 200 } as const

export const makeFollower = (shared: Shared, visible: () => boolean) => {
  const { db, core, state, lock, touch } = shared

  const reload = (project: OpenProject) =>
    Effect.gen(function*() {
      const snapshot = yield* readSnapshot(db, project.head.project, Effect.sleep(300))
      if (state.current !== project || project.role !== "follower") return "skipped" as const
      if (snapshot.kind === "removed") {
        markRemoved(shared, project)
        return "skipped" as const
      }
      if (snapshot.kind === "corrupt") return yield* Effect.fail(new StorageError({ reason: "corrupt", detail: snapshot.reason }))
      const outcome = yield* prepareLoad(shared, snapshot.project, "session")
      if (outcome !== "installed") return outcome
      project.head = snapshot.at
      project.locator = snapshot.locator
      project.base = baseFrom(snapshot.at, snapshot.locator, snapshot.stored)
      state.synced = "reload"
      return "installed" as const
    })

  const applyPlan = (project: OpenProject, base: FollowBase, plan: Extract<Planned, { kind: "patch" }>) =>
    Effect.gen(function*() {
      if (plan.work <= followLimits.inline) {
        const outcome = core.applyRemote(core.document.generation, plan.patch)
        if (outcome.kind === "rejected") return outcome.error.kind === "busy" ? "busy" as const : "stale" as const
      } else {
        const prepared = core.prepare(
          { kind: "patch", expectedGeneration: core.document.generation, patch: plan.patch },
          "session"
        )
        while (!prepared.step(shared.sliceMs)) yield* nextTask
        if (state.current !== project || project.role !== "follower") return "stale" as const
        const outcome = core.install(prepared)
        if (outcome === null) return "stale" as const
        if (typeof outcome !== "number") return outcome.error.kind === "busy" ? "busy" as const : "stale" as const
      }
      settlePlan(base, plan)
      project.head = plan.at
      state.synced = "patch"
      return "installed" as const
    })

  const catchUp = (project: OpenProject) =>
    Effect.gen(function*() {
      const base = project.base
      if (base === null) {
        const outcome = yield* reload(project)
        return outcome === "busy" ? "busy" as const : "done" as const
      }
      const changes = yield* readChanges(db, base.head)
      if (state.current !== project || project.role !== "follower") return "done" as const
      if (changes.kind === "removed") {
        markRemoved(shared, project)
        return "done" as const
      }
      if (changes.kind === "current") {
        base.head = changes.at
        project.head = changes.at
        return "done" as const
      }
      if (changes.kind === "gap") {
        const outcome = yield* reload(project)
        return outcome === "busy" ? "busy" as const : "done" as const
      }
      const plan = planChanges(base, changes)
      if (plan.kind === "gap") {
        const outcome = yield* reload(project)
        return outcome === "busy" ? "busy" as const : "done" as const
      }
      const outcome = yield* applyPlan(project, base, plan)
      if (outcome === "stale") {
        const reloaded = yield* reload(project)
        return reloaded === "busy" ? "busy" as const : "done" as const
      }
      return outcome === "busy" ? "busy" as const : "done" as const
    })

  const follow = (trigger: SyncTrigger): Effect.Effect<void> =>
    Effect.suspend(() => {
      const project = state.current
      if (project === null || project.role !== "follower") return Effect.void
      if (!visible()) return Effect.void
      if (state.run.kind === "running") {
        state.run.again = true
        return Effect.void
      }
      const run = { kind: "running" as const, again: false }
      state.run = run
      touch()
      const returning = trigger === "visible" || trigger === "pageshow" || trigger === "resume"
      if (returning) core.setMode("loading")
      return Effect.gen(function*() {
        let deferred = false
        do {
          run.again = false
          const outcome = yield* catchUp(project).pipe(
            Effect.tap(() => Effect.sync(() => (project.behind = null))),
            Effect.catch((error) => Effect.sync(() => {
              project.behind = error.reason
              return "done" as const
            }))
          )
          if (outcome === "busy") deferred = true
        } while (run.again && !deferred && state.current === project && project.role === "follower")
        return deferred
      }).pipe(
        lock.withPermits(1),
        Effect.ensuring(Effect.sync(() => {
          state.run = idle
          if (returning && core.mode() === "loading") core.setMode("read-only")
        })),
        Effect.flatMap((deferred) =>
          deferred
            ? Effect.sleep(followLimits.retryMs).pipe(Effect.andThen(follow("manual")))
            : run.again
            ? follow("manual")
            : Effect.void
        )
      )
    })

  return { follow }
}
