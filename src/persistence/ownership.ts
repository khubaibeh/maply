import { Data, Effect } from "effect"
import type { ProjectId } from "./format/records.ts"

export type OwnerState = "owner" | "follower"

export interface Held {
  readonly state: OwnerState
  release(): void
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

const lockName = (project: ProjectId) => `mappd:project:${project}`

const follower: Held = { state: "follower", release: () => {} }

export const acquireOwner = (locks: Locks, project: ProjectId): Effect.Effect<Held> =>
  Effect.callback<Held>((resume) => {
    locks
      .request(lockName(project), { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resume(Effect.succeed(follower))
          return undefined
        }
        return new Promise<void>((done) => {
          resume(Effect.succeed({ state: "owner", release: () => done() }))
        })
      })
      .catch(() => resume(Effect.succeed(follower)))
  })

export const waitForOwner = (locks: Locks, project: ProjectId, signal: AbortSignal): Effect.Effect<Held | null> =>
  Effect.callback<Held | null>((resume) => {
    if (signal.aborted) {
      resume(Effect.succeed(null))
      return
    }
    locks
      .request(lockName(project), { signal }, () => {
        if (signal.aborted) {
          resume(Effect.succeed(null))
          return undefined
        }
        return new Promise<void>((done) => {
          resume(Effect.succeed({ state: "owner", release: () => done() }))
        })
      })
      .catch(() => resume(Effect.succeed(null)))
  })
