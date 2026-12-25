import type { GridNotice } from "../domain/grid.ts"
import { Cause, Clock, Context, Effect, FiberSet, Layer, Schedule, Scope, Semaphore } from "effect"
import type { LoadedProject } from "../engine/document.ts"
import { EngineInstance } from "../engine/service.ts"
import { collectBlobs, getBlob, putBlob } from "./blobs.ts"
import { deleteProject, listProjects, type ProjectSummary, renameProject } from "./catalog.ts"
import { baseFrom } from "./follow.ts"
import type { Corrupt } from "./format/codec.ts"
import { Locator } from "./format/locator.ts"
import { type BlobRecord, type HeadRecord, openDatabase, type ProjectId } from "./format/records.ts"
import { makeFollower } from "./follower.ts"
import { install } from "./install.ts"
import { acquireOwner, browserLocks, endLease, type Locks, type OwnerState } from "./ownership.ts"
import { type PageEvent, watchPage } from "./page.ts"
import { readSnapshot, StorageError } from "./reads.ts"
import type { SaveResult } from "./saves.ts"
import { type Flushed, makeScheduler, sameView } from "./scheduler.ts"
import {
  becomeFollower,
  dropLease,
  type Hint,
  OpenProject,
  type PersistenceStatus,
  type ProjectSink,
  sameStatus,
  savedBase,
  type Shared,
  statusOf,
  stopWaiting,
  type SyncTrigger,
  TabState
} from "./state.ts"
import { claim, makeTakeover, randomId, type TakeoverResult } from "./takeover.ts"

export interface StorageOptions {
  readonly factory: IDBFactory
  readonly name: string
  readonly blocked?: (waiting: boolean) => void
}

export interface Channel {
  postMessage(message: unknown): void
  onmessage: ((event: MessageEvent) => void) | null
  close(): void
}

export interface PersistenceOptions {
  readonly now?: () => number
  readonly tickMs?: number
  readonly quietMs?: number
  readonly pollMs?: number
  readonly prepareSliceMs?: number
  readonly locks?: Locks
  readonly channel?: (() => Channel | null) | null
  readonly visible?: () => boolean
}

export type OpenOutcome =
  | { readonly kind: "opened"; readonly state: OwnerState; readonly repaired: number; readonly gridNotices: ReadonlyArray<GridNotice> }
  | { readonly kind: "removed" }
  | Corrupt

export interface PersistenceClient {
  readonly status: () => PersistenceStatus
  readonly onStatus: (watcher: (status: PersistenceStatus) => void) => () => void
  readonly create: (project: LoadedProject) => Effect.Effect<ProjectId, StorageError>
  readonly open: (project: ProjectId) => Effect.Effect<OpenOutcome, StorageError>
  readonly close: Effect.Effect<void, StorageError>
  readonly save: Effect.Effect<SaveResult | null>
  readonly flush: Effect.Effect<Flushed>
  readonly maintain: Effect.Effect<SaveResult | null>
  readonly follow: (trigger: SyncTrigger) => Effect.Effect<void>
  readonly takeOver: Effect.Effect<TakeoverResult>
  readonly cancelTakeover: Effect.Effect<void>
  readonly page: (event: PageEvent) => Effect.Effect<void>
  readonly list: Effect.Effect<ReadonlyArray<ProjectSummary>, StorageError>
  readonly remove: (project: ProjectId) => Effect.Effect<void, StorageError>
  readonly rename: (project: ProjectId, name: string) => Effect.Effect<boolean, StorageError>
  readonly putBlob: (bytes: ArrayBuffer, type: string) => Effect.Effect<string, StorageError>
  readonly getBlob: (hash: string) => Effect.Effect<BlobRecord | null, StorageError>
  readonly collect: Effect.Effect<number, StorageError>
}

export class Database extends Context.Service<Database, IDBDatabase>()("mappd/Database") {
  static readonly layerWith = (options: StorageOptions) =>
    Layer.effect(
      Database,
      Effect.acquireRelease(
        Effect.callback<IDBDatabase, StorageError>((resume) => {
          const cancel = openDatabase(options.factory, options.name, (result) =>
            resume(
              result instanceof Error ? Effect.fail(new StorageError({ reason: "io", detail: result.message })) : Effect.succeed(result)
            ), options.blocked)
          return Effect.sync(cancel)
        }),
        (db) => Effect.sync(() => db.close())
      )
    )

  static readonly layer = Layer.suspend(() => Database.layerWith({ factory: indexedDB, name: "mappd" }))
}

const closeRounds = 8

export const makePersistence = (options: PersistenceOptions = {}) =>
  Effect.gen(function*() {
    const db = yield* Database
    const scope = yield* Scope.Scope
    const core: ProjectSink = yield* EngineInstance
    const clock = yield* Clock.Clock
    const now = options.now ?? (() => Number(clock.monotonicTimeNanosUnsafe()) / 1e6)
    const wall = () => clock.currentTimeMillisUnsafe()
    const tickMs = options.tickMs ?? 100
    const locks = options.locks ?? (yield* browserLocks)
    const visible = options.visible ??
      (() => typeof document === "undefined" || document.visibilityState !== "hidden")
    const lock = yield* Semaphore.make(1)
    const channel: Channel | null = yield* Effect.acquireRelease(
      Effect.sync(() =>
        options.channel === undefined
          ? (typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("mappd"))
          : options.channel === null
          ? null
          : options.channel()
      ),
      (channel) =>
        Effect.sync(() => {
          if (channel === null) return
          channel.onmessage = null
          channel.close()
        })
    )
    const state = new TabState(now())
    const watchers = new Set<(status: PersistenceStatus) => void>()

    const status = (): PersistenceStatus => statusOf(state)

    const touch = () => {
      if (watchers.size === 0) return
      const next = status()
      if (state.shown !== null && sameStatus(state.shown, next)) return
      state.shown = next
      for (const watcher of watchers) watcher(next)
    }

    const notifying = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<A, E> => Effect.ensuring(effect, Effect.sync(touch))

    const post = (hint: Hint) => channel?.postMessage(hint)

    const shared: Shared = { db, core, state, lock, now, wall, sliceMs: options.prepareSliceMs ?? 4, post, touch }
    const { follow } = makeFollower(shared, visible)
    const { writeOnce, save, flushNow, flush, maintain, tick } = makeScheduler(shared, follow, {
      quietMs: options.quietMs ?? 5000,
      pollMs: options.pollMs ?? 5000
    })
    const { yieldTo, takeOver, cancelTakeover } = makeTakeover(shared, flushNow, locks, scope)

    const unsubscribe = core.onCommit((commit) => {
      state.current?.dirty.mark(commit.changeSet, now())
      touch()
    })
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        unsubscribe()
        stopWaiting(state, "cancelled")
      })
    )

    const receive = (hint: Hint): Effect.Effect<void> => {
      const project = state.current
      if (project === null || hint.project !== project.head.project) return Effect.void
      switch (hint.kind) {
        case "takeover":
          return yieldTo(hint)
        case "handoff":
          if (hint.result === "failed" && state.waiting !== null && state.waiting.requestId === hint.requestId) {
            stopWaiting(state, "handoff-failed")
          }
          return Effect.void
        case "saved":
          if (project.role === "follower" && hint.seq > (project.base?.head.seq ?? 0)) return follow("hint")
          return Effect.void
        case "deleted":
          return follow("hint")
      }
    }

    const fork = yield* FiberSet.makeRuntime()
    const run = (effect: Effect.Effect<void>) => {
      fork(Effect.catchCause(effect, (cause) => Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logError("persistence task failed", cause)))
    }

    if (channel !== null) {
      channel.onmessage = (event) => {
        const hint = event.data as Hint | null
        if (hint !== null && typeof hint === "object" && "kind" in hint) run(notifying(receive(hint)))
      }
    }

    const release = (project: OpenProject) =>
      Effect.suspend(() => {
        stopWaiting(state, "cancelled")
        return dropLease(project)
      }).pipe(Effect.andThen(Effect.sync(() => {
        if (state.current === project) state.current = null
      })))

    const closeNow = Effect.gen(function*() {
      const project = state.current
      if (project === null) return
      stopWaiting(state, "cancelled")
      if (project.owner) {
        if (!sameView(project.savedView, core.camera)) project.dirty.markMeta(now())
        for (let round = 0; round < closeRounds && project.owner && project.dirty.any; round++) {
          const result = yield* writeOnce(project)
          if (result.kind === "failed") return yield* Effect.fail(new StorageError({ reason: "unsaved", detail: result.reason }))
        }
        if (project.owner && project.dirty.any) return yield* Effect.fail(new StorageError({ reason: "unsaved", detail: "edits kept coming" }))
      }
      yield* release(project)
    })

    const close = lock.withPermits(1)(closeNow)

    const openNow = (projectId: ProjectId) =>
      Effect.gen(function*() {
        const lease = yield* acquireOwner(locks, projectId, scope)
        return yield* Effect.gen(function*() {
          const snapshot = yield* readSnapshot(db, projectId, Effect.sleep(300))
          if (snapshot.kind !== "snapshot") {
            yield* endLease(lease)
            return snapshot
          }
          const head = lease.state === "owner" ? yield* claim(db, snapshot.at) : snapshot.at
          yield* install(shared, snapshot.project, snapshot.view)
          const opened = new OpenProject(head, lease, snapshot.locator, snapshot.view, "present")
          if (lease.state !== "owner") opened.base = baseFrom(head, snapshot.locator, snapshot.stored)
          else opened.dirty.markRepairs(snapshot.repairs)
          state.current = opened
          core.setMode(lease.state === "owner" ? "ready" : "read-only")
          return { kind: "opened", state: lease.state, repaired: snapshot.repaired, gridNotices: snapshot.gridNotices } as const
        }).pipe(Effect.onError(() => endLease(lease)))
      })

    const open = (projectId: ProjectId) => lock.withPermits(1)(Effect.andThen(closeNow, openNow(projectId)))

    const createNow = (project: LoadedProject) =>
      Effect.gen(function*() {
        const id = `p_${randomId()}`
        const head: HeadRecord = { project: id, incarnation: randomId(), epoch: 1, seq: 0, nextPage: 1, nextPayloadPage: 1 }
        const lease = yield* acquireOwner(locks, id, scope)
        if (lease.state !== "owner") return yield* endLease(lease).pipe(Effect.andThen(Effect.fail(new StorageError({ reason: "not-owner", detail: "another tab holds the lock" }))))
        return yield* Effect.gen(function*() {
          yield* install(shared, project, null)
          const opened = new OpenProject(head, lease, new Locator(), null, "absent")
          state.current = opened
          core.setMode("ready")
          opened.dirty.markAll(core.document, now())
          const result = yield* writeOnce(opened)
          if (result.kind !== "saved") {
            return yield* Effect.fail(
              result.kind === "fenced"
                ? new StorageError({ reason: "fenced", detail: "another tab moved the head" })
                : new StorageError({ reason: "io", detail: result.reason })
            )
          }
          return id
        }).pipe(Effect.onError(() =>
          endLease(lease).pipe(Effect.andThen(Effect.sync(() => {
            if (state.current?.head.project !== id) return
            state.current = null
            core.setMode("read-only")
          })))
        ))
      })

    const reopen = (previous: ProjectId, error: StorageError) =>
      openNow(previous).pipe(
        Effect.map((outcome) => outcome.kind === "opened"),
        Effect.orElseSucceed(() => false),
        Effect.flatMap((kept) => Effect.fail(kept ? new StorageError({ reason: "not-created", detail: error.detail }) : error))
      )

    const create = (project: LoadedProject) =>
      lock.withPermits(1)(Effect.gen(function*() {
        const previous = state.current?.head.project ?? null
        yield* closeNow
        return yield* createNow(project).pipe(
          Effect.catch((error) => previous === null ? Effect.fail(error) : reopen(previous, error))
        )
      }))

    const list = listProjects(db)

    const rename = (projectId: ProjectId, name: string) => lock.withPermits(1)(renameProject(db, projectId, name))

    const remove = (projectId: ProjectId) =>
      lock.withPermits(1)(Effect.gen(function*() {
        if (state.current !== null && state.current.head.project === projectId) yield* release(state.current)
        yield* deleteProject(db, projectId)
        post({ kind: "deleted", project: projectId })
      }))

    const freeze = lock.withPermits(1)(Effect.gen(function*() {
      const project = state.current
      if (project === null || !project.owner) return
      const flushed = yield* flushNow(project, false)
      if (flushed.kind === "saved" && state.current === project && project.owner) yield* becomeFollower(shared, project, savedBase(shared, project))
    }))

    const page = (event: PageEvent): Effect.Effect<void> => {
      if (state.closed) return Effect.void
      switch (event) {
        case "hidden":
        case "pagehide":
          return Effect.asVoid(flush)
        case "freeze":
          return freeze
        case "versionchange":
          return lock.withPermits(1)(Effect.gen(function*() {
            const project = state.current
            if (project !== null && project.owner) yield* flushNow(project, false)
            state.closed = true
            if (project !== null) yield* dropLease(project)
            state.current = null
            core.setMode("read-only")
            db.close()
          }))
        case "visible":
        case "focus":
        case "pageshow":
        case "resume":
          return follow(event)
      }
    }

    yield* tick.pipe(
      Effect.catchCause((cause) => Effect.logError("persistence tick failed", cause)),
      Effect.ensuring(Effect.sync(touch)),
      Effect.repeat(Schedule.spaced(tickMs)),
      Effect.forkScoped
    )

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        db.onversionchange = () => run(notifying(page("versionchange")))
      }),
      () =>
        Effect.sync(() => {
          db.onversionchange = null
        })
    )

    yield* watchPage((event) => run(notifying(page(event))))

    const client: PersistenceClient = {
      status,
      onStatus: (watcher) => {
        watchers.add(watcher)
        return () => {
          watchers.delete(watcher)
        }
      },
      create: (loaded) => notifying(create(loaded)),
      open: (id) => notifying(open(id)),
      close: notifying(close),
      save: notifying(save),
      flush: notifying(flush),
      maintain: notifying(maintain),
      follow: (trigger) => notifying(follow(trigger)),
      takeOver: notifying(takeOver),
      cancelTakeover: notifying(cancelTakeover),
      page: (event) => notifying(page(event)),
      list,
      remove: (id) => notifying(remove(id)),
      rename: (id, name) => notifying(rename(id, name)),
      putBlob: (bytes, type) => putBlob(db, bytes, type, wall()),
      getBlob: (hash) => getBlob(db, hash),
      collect: Effect.suspend(() => collectBlobs(db, core.liveAssets(), wall()))
    }
    return client
  })

export class Persistence extends Context.Service<Persistence, PersistenceClient>()("mappd/Persistence") {
  static readonly layerWith = (options: PersistenceOptions = {}) => Layer.effect(Persistence, makePersistence(options))
  static readonly layer = Persistence.layerWith()
}
