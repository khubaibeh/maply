import { Effect } from "effect"
import type { ProjectId } from "./records.ts"

export type OwnerState = "owner" | "follower"

export interface Held {
  readonly state: OwnerState
  release(): void
}

const lockName = (project: ProjectId) => `mappd:project:${project}`

export const acquireOwner = (project: ProjectId): Effect.Effect<Held> =>
  Effect.callback<Held>((resume) => {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks
    if (locks === undefined) {
      resume(Effect.succeed({ state: "owner", release: () => {} }))
      return
    }
    let release = () => {}
    locks
      .request(lockName(project), { ifAvailable: true }, (lock) => {
        if (lock === null) {
          resume(Effect.succeed({ state: "follower", release: () => {} }))
          return undefined
        }
        return new Promise<void>((done) => {
          release = done
          resume(Effect.succeed({ state: "owner", release: () => release() }))
        })
      })
      .catch(() => resume(Effect.succeed({ state: "owner", release: () => {} })))
  })
