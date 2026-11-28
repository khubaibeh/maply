import { Effect } from "effect"
import type { ProjectId } from "./records.ts"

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

export const browserLocks = (): Locks | null =>
  typeof navigator === "undefined" || navigator.locks === undefined ? null : (navigator.locks as unknown as Locks)

const lockName = (project: ProjectId) => `mappd:project:${project}`

const follower: Held = { state: "follower", release: () => {} }
const free: Held = { state: "owner", release: () => {} }

export const acquireOwner = (locks: Locks | null, project: ProjectId): Effect.Effect<Held> =>
  Effect.callback<Held>((resume) => {
    if (locks === null) {
      resume(Effect.succeed(free))
      return
    }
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
      .catch(() => resume(Effect.succeed(free)))
  })

export const waitForOwner = (locks: Locks | null, project: ProjectId, signal: AbortSignal): Effect.Effect<Held | null> =>
  Effect.callback<Held | null>((resume) => {
    if (locks === null) {
      resume(Effect.succeed(free))
      return
    }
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
