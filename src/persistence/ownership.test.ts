import { Effect, Exit, Fiber, Scope } from "effect"
import { describe, expect, it } from "vitest"
import { acquireOwner, endLease, type LockOptions, type Locks, waitForOwner } from "./ownership.ts"

class LateLocks implements Locks {
  readonly pending: Array<() => void> = []
  readonly held = new Set<string>()

  request(name: string, _options: LockOptions, callback: (lock: unknown) => Promise<void> | undefined) {
    return new Promise<unknown>((resolve) => {
      this.pending.push(() => {
        const out = callback({ name })
        if (out === undefined) return resolve(undefined)
        this.held.add(name)
        out.then(() => {
          this.held.delete(name)
          resolve(undefined)
        })
      })
    })
  }

  grant() {
    for (const next of this.pending.splice(0)) next()
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("project lock lease", () => {
  it("gives back a lock granted after the request was interrupted", async () => {
    const locks = new LateLocks()
    const scope = Effect.runSync(Scope.make())
    const fiber = Effect.runFork(acquireOwner(locks, "p_1", scope))
    await settle()
    expect(locks.pending).toHaveLength(1)
    const exit = await Effect.runPromise(Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber))))
    expect(Exit.hasInterrupts(exit)).toBe(true)
    locks.grant()
    await settle()
    expect(locks.held.size).toBe(0)
  })

  it("keeps the lock until the lease ends", async () => {
    const locks = new LateLocks()
    const scope = Effect.runSync(Scope.make())
    const fiber = Effect.runFork(acquireOwner(locks, "p_1", scope))
    await settle()
    locks.grant()
    const lease = await Effect.runPromise(Fiber.join(fiber))
    expect(lease.state).toBe("owner")
    expect(locks.held.has("mappd:project:p_1")).toBe(true)
    await Effect.runPromise(endLease(lease))
    await settle()
    expect(locks.held.size).toBe(0)
  })

  it("gives back a waited lock when the wait was interrupted", async () => {
    const locks = new LateLocks()
    const scope = Effect.runSync(Scope.make())
    const fiber = Effect.runFork(waitForOwner(locks, "p_1", new AbortController().signal, scope))
    await settle()
    await Effect.runPromise(Fiber.interrupt(fiber))
    locks.grant()
    await settle()
    expect(locks.held.size).toBe(0)
  })

  it("ends every open lease with the parent scope", async () => {
    const locks = new LateLocks()
    const scope = Effect.runSync(Scope.make())
    const fiber = Effect.runFork(acquireOwner(locks, "p_1", scope))
    await settle()
    locks.grant()
    await Effect.runPromise(Fiber.join(fiber))
    await Effect.runPromise(Scope.close(scope, Exit.void))
    await settle()
    expect(locks.held.size).toBe(0)
  })
})
