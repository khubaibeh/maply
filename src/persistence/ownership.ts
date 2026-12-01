import { Data, Effect, Exit, Scope } from "effect"
import type { ProjectId } from "./format/records.ts"

export type OwnerState = "owner" | "follower"

export interface Lease {
  readonly state: OwnerState
  readonly scope: Scope.Closeable
}

export interface LockOptions {
  readonly ifAvailable?: boolean
  readonly signal?: AbortSignal
}

export interface Locks {
  request(name: string, options: LockOptions, callback: (lock: unknown) => Promise<void> | undefined): Promise<unknown>
}

export class LocksUnavailable extends Data.TaggedError("LocksUnavailable")<{}> {}

export const browserLocks: Effect.Effect<Locks, LocksUnavailable> = Effect.suspend(() =>
  typeof navigator === "undefined" || navigator.locks === undefined
    ? Effect.fail(new LocksUnavailable())
    : Effect.succeed(navigator.locks)
)

interface Held {
  readonly state: OwnerState
  release(): void
}

const lockName = (project: ProjectId) => `mappd:project:${project}`

const follower: Held = { state: "follower", release: () => {} }

const keep = (resume: (effect: Effect.Effect<Held>) => void) =>
  new Promise<void>((done) => {
    resume(Effect.succeed({ state: "owner", release: () => done() }))
  })

const requestOwner = (locks: Locks, project: ProjectId): Effect.Effect<Held> =>
  Effect.callback<Held>((resume, signal) => {
    locks
      .request(lockName(project), { ifAvailable: true }, (lock) => {
        if (lock === null || signal.aborted) {
          resume(Effect.succeed(follower))
          return undefined
        }
        return keep(resume)
      })
      .catch(() => resume(Effect.succeed(follower)))
  })

const requestWait = (locks: Locks, project: ProjectId, cancel: AbortSignal): Effect.Effect<Held | null> =>
  Effect.callback<Held | null>((resume, signal) => {
    const stop = AbortSignal.any([cancel, signal])
    if (stop.aborted) {
      resume(Effect.succeed(null))
      return
    }
    locks
      .request(lockName(project), { signal: stop }, () => {
        if (stop.aborted) {
          resume(Effect.succeed(null))
          return undefined
        }
        return keep(resume)
      })
      .catch(() => resume(Effect.succeed(null)))
  })

const leased = <A extends Held | null>(parent: Scope.Scope, take: Effect.Effect<A>) =>
  Effect.gen(function*() {
    const scope = yield* Scope.fork(parent)
    const held = yield* Effect.acquireRelease(take, (held) => Effect.sync(() => held?.release()), { interruptible: true }).pipe(
      Scope.provide(scope),
      Effect.onInterrupt(() => Scope.close(scope, Exit.void))
    )
    return { held, scope }
  })

export const acquireOwner = (locks: Locks, project: ProjectId, parent: Scope.Scope): Effect.Effect<Lease> =>
  Effect.map(leased(parent, requestOwner(locks, project)), ({ held, scope }) => ({ state: held.state, scope }))

export const waitForOwner = (
  locks: Locks,
  project: ProjectId,
  cancel: AbortSignal,
  parent: Scope.Scope
): Effect.Effect<Lease | null> =>
  Effect.flatMap(leased(parent, requestWait(locks, project, cancel)), ({ held, scope }) =>
    held === null ? Effect.as(Scope.close(scope, Exit.void), null) : Effect.succeed({ state: held.state, scope }))

export const endLease = (lease: Lease | null): Effect.Effect<void> =>
  lease === null ? Effect.void : Scope.close(lease.scope, Exit.void)
