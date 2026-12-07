import type { View } from "../domain/model.ts"
import { Effect } from "effect"
import type { Locator } from "./format/locator.ts"
import type { ProjectId } from "./format/records.ts"
import { storeLimits } from "./format/records.ts"
import {
  type MetaSource,
  planCompaction,
  type SaveResult,
  settleCompaction,
  settleSave,
  writeCompaction,
  writeTarget
} from "./saves.ts"
import { becomeFollower, headHint, type OpenProject, type ProjectSink, type Shared, type SyncTrigger } from "./state.ts"

export const saveProblems = ["closed", "not-owner", "fenced", "io"] as const

export type SaveProblem = typeof saveProblems[number]

export type Flushed =
  | { readonly kind: "saved"; readonly seq: number }
  | { readonly kind: "failed"; readonly reason: SaveProblem }

export interface SchedulerTiming {
  readonly quietMs: number
  readonly pollMs: number
}

export const sameView = (a: View | null, b: View): boolean => a !== null && a.x === b.x && a.y === b.y && a.zoom === b.zoom

const metaOf = (core: ProjectSink, project: ProjectId, wall: () => number): MetaSource => ({
  meta: (document) => ({
    project,
    name: document.name,
    canvas: document.canvas,
    headers: document.grid.headers,
    blocks: Math.ceil(document.grid.rows.length / storeLimits.gridRows),
    view: { x: core.camera.x, y: core.camera.y, zoom: core.camera.zoom },
    assets: core.documentAssets(),
    savedAt: wall(),
    count: document.byId.size
  })
})

export const makeScheduler = (
  shared: Shared,
  follow: (trigger: SyncTrigger) => Effect.Effect<void>,
  timing: SchedulerTiming
) => {
  const { db, core, state, lock, now, wall, post, touch } = shared
  let idle: { readonly locator: Locator; readonly seq: number } | null = null

  const writeOnce = (project: OpenProject) =>
    Effect.gen(function*() {
      const target = project.dirty.freeze(core.document, project.locator, metaOf(core, project.head.project, wall))
      state.saving = true
      touch()
      const result = yield* Effect.callback<SaveResult>((resume) => {
        const abort = writeTarget(
          { db, head: project.head, row: project.row, locator: project.locator, now },
          target,
          (outcome) => resume(Effect.succeed(outcome))
        )
        return Effect.sync(abort)
      }).pipe(Effect.ensuring(Effect.sync(() => (state.saving = false))))
      project.last = result
      if (result.kind === "saved") {
        project.row = "present"
        project.dirty.ack(target)
        settleSave(project.locator, target, result)
        project.head = result.at
        if (target.meta !== null) project.savedView = target.meta.view
        post({ kind: "saved", ...headHint(result.at) })
      } else if (result.kind === "fenced") {
        yield* becomeFollower(shared, project, null)
      }
      return result
    })

  const saveNow = Effect.suspend(() => {
    const project = state.current
    if (project === null || !project.owner || !project.dirty.any) return Effect.succeed(null)
    return writeOnce(project)
  })

  const save = lock.withPermits(1)(saveNow)

  const flushNow = (project: OpenProject | null, holding: boolean): Effect.Effect<Flushed> =>
    Effect.gen(function*() {
      if (project === null) return { kind: "failed", reason: "closed" } as const
      if (project.lease === null || !(project.role === "owner" || (holding && project.role === "handing-off"))) {
        return { kind: "failed", reason: "not-owner" } as const
      }
      if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
      if (!project.dirty.any) return { kind: "saved", seq: project.head.seq } as const
      const result = yield* writeOnce(project)
      if (result.kind === "saved") return { kind: "saved", seq: result.at.seq } as const
      return { kind: "failed", reason: result.kind === "fenced" ? "fenced" : "io" } as const
    })

  const flush: Effect.Effect<Flushed> = lock.withPermits(1)(Effect.suspend(() => flushNow(state.current, false)))

  const maintainNow = Effect.suspend(() => {
    const project = state.current
    if (project === null || !project.owner || project.dirty.any) return Effect.succeed(null)
    const plan = planCompaction(project.locator)
    if (plan === null) {
      idle = { locator: project.locator, seq: project.head.seq }
      return Effect.succeed(null)
    }
    return Effect.callback<SaveResult>((resume) => {
      const abort = writeCompaction(
        { db, head: project.head, row: project.row, locator: project.locator, now },
        plan,
        (outcome) => resume(Effect.succeed(outcome))
      )
      return Effect.sync(abort)
    }).pipe(Effect.tap((result) =>
      Effect.sync(() => {
        if (result.kind !== "saved") return
        settleCompaction(project.locator, plan, result)
        project.head = result.at
        post({ kind: "saved", ...headHint(result.at) })
      })
    ))
  })

  const maintain = lock.withPermits(1)(maintainNow)

  const tick = Effect.suspend(() => {
    const project = state.current
    if (project === null) return Effect.void
    const at = now()
    if (project.role === "follower") {
      if (at - state.polledAt < timing.pollMs) return Effect.void
      state.polledAt = at
      return follow("timer")
    }
    if (!project.owner || state.saving) return Effect.void
    if (project.dirty.due(at) && !core.gestureActive()) return Effect.asVoid(save)
    if (project.dirty.any || at - project.dirty.lastAt < timing.quietMs) return Effect.void
    if (idle !== null && idle.locator === project.locator && idle.seq === project.head.seq) return Effect.void
    return Effect.asVoid(maintain)
  })

  return { writeOnce, saveNow, save, flushNow, flush, maintain, tick }
}
