import "fake-indexeddb/auto"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import type { PathElement } from "../domain/model.ts"
import { modeName, PathBuilder } from "../domain/path/path.ts"
import { moveBy, removeElements, rename, setProjectName, shiftFloor } from "../engine/edits.ts"
import { project } from "../engine/testing.ts"
import { makeElements } from "../domain/demo.ts"
import { stores } from "./format/records.ts"
import { FakeLocks, type Fault, pair, positions, storedHead, tab, until, world } from "./testing.ts"

describe("project tabs", () => {
  it("opens a second tab read-only and follows the owner's saves", async () => {
    const { owner, reader, opened } = await pair()
    expect(opened).toEqual({ kind: "opened", state: "follower", repaired: 0, gridNotices: [] })
    expect(reader.core.mode()).toBe("read-only")
    expect(reader.persistence.status().tab.kind).toBe("follower")

    reader.core.select({ kind: "set", ids: ["e5", "e7"] })
    owner.core.select({ kind: "set", ids: ["e6"] })
    owner.core.run(moveBy(40, -20))
    owner.core.run(removeElements(["e5"]))
    owner.core.run(rename("e9", "renamed"))
    owner.core.run(setProjectName("Shared"))
    await owner.run(owner.persistence.save)

    await until(() => !reader.core.document.byId.has("e5"))
    expect([...reader.core.session.selection.ids].includes("e5")).toBe(false)
    expect([...reader.core.session.selection.ids].includes("e7")).toBe(true)
    expect(reader.core.document.byId.get("e9")?.name).toBe("renamed")
    expect(reader.core.document.name).toBe("Shared")
    expect(positions(reader.core)).toEqual(positions(owner.core))
    expect(reader.core.history.undo.length).toBe(0)
    expect(reader.persistence.status().synced).toBe("patch")
    expect(reader.persistence.status().seq).toBe(owner.persistence.status().seq)
  })

  it("saves and reopens a large group move, its nudges and its undo", async () => {
    const { w, owner, reader, id } = await pair(makeElements(shiftFloor + 200, 8))
    owner.core.select({ kind: "all" })
    owner.core.run(moveBy(0.1, -0.3, "nudge"))
    owner.core.run(moveBy(-2, 0.5, "nudge"))
    await owner.run(owner.persistence.save)
    await until(() => reader.persistence.status().seq === owner.persistence.status().seq)
    expect(positions(reader.core)).toEqual(positions(owner.core))
    const fresh = await tab(w)
    await fresh.run(fresh.persistence.open(id))
    expect(positions(fresh.core)).toEqual(positions(owner.core))
    owner.core.undo()
    await owner.run(owner.persistence.save)
    await until(() => reader.persistence.status().seq === owner.persistence.status().seq)
    expect(positions(reader.core)).toEqual(positions(owner.core))
  })

  it("hands the lock over on take over, and the old owner follows", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e2"] })
    owner.core.run(moveBy(5, 5))
    const epoch = owner.persistence.status().epoch

    const result = await reader.run(reader.persistence.takeOver)
    expect(result).toEqual({ kind: "granted" })
    expect(reader.core.mode()).toBe("ready")
    expect(reader.persistence.status().tab.kind).toBe("owner")
    expect(reader.persistence.status().epoch).toBe(epoch + 1)
    expect(positions(reader.core)).toEqual(positions(owner.core))

    expect(owner.core.mode()).toBe("read-only")
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "follower", moved: true }, dirty: false })
    expect(owner.core.history.undo.length).toBe(0)

    reader.core.run(removeElements(["e11"]))
    await reader.run(reader.persistence.save)
    await until(() => !owner.core.document.byId.has("e11"))
    expect(positions(owner.core)).toEqual(positions(reader.core))
    expect(owner.persistence.status().synced).toBe("patch")

    const back = await owner.run(owner.persistence.takeOver)
    expect(back).toEqual({ kind: "granted" })
    expect(reader.persistence.status().tab.kind).toBe("follower")
    expect(owner.core.document.byId.has("e11")).toBe(false)
  })

  it("keeps the lock, history and unsaved work when the handoff flush fails", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e4"] })
    owner.core.run(moveBy(9, 9))
    owner.db.close()
    const result = await reader.run(reader.persistence.takeOver)
    expect(result).toEqual({ kind: "failed", reason: "handoff-failed" })
    expect(reader.persistence.status().tab.kind).toBe("follower")
    expect(reader.core.mode()).toBe("read-only")
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "owner" }, dirty: true })
    expect(owner.core.mode()).toBe("ready")
    expect(owner.core.history.undo.length).toBe(1)
  })

  it("saves and lets go of the lock when the owner freezes", async () => {
    const { owner, reader } = await pair()
    owner.core.select({ kind: "set", ids: ["e8"] })
    owner.core.run(moveBy(-3, 4))
    await owner.run(owner.persistence.page("freeze"))
    expect(owner.persistence.status()).toMatchObject({ tab: { kind: "follower", moved: true }, dirty: false })
    expect(owner.core.mode()).toBe("read-only")
    expect(await reader.run(reader.persistence.takeOver)).toEqual({ kind: "granted" })
    expect(positions(reader.core)).toEqual(positions(owner.core))
    await owner.run(owner.persistence.page("resume"))
    expect(owner.core.mode()).toBe("read-only")
  })

  it("repairs a contradictory mode once and saves it with the next real save", async () => {
    const bent: PathElement = {
      id: "bent",
      name: "bent",
      orderKey: "Zz",
      locked: false,
      visible: true,
      type: "path",
      x: 10,
      y: 10,
      path: new PathBuilder().moveTo(0, 0).cubicTo(0, 0, 10, 0, 20, 0, "symmetric").cubicTo(25, 0, 30, 10, 40, 0).build(),
      closed: false,
      fill: "none",
      stroke: "#000000",
      strokeWidth: 1,
      bindable: true
    }
    const w = world()
    const first = await tab(w)
    const id = await first.run(first.persistence.create(project([...makeElements(20, 4), bent])))
    await first.run(first.persistence.close)
    await first.dispose()

    const second = await tab(w)
    const seq = await second.run(Effect.gen(function*() {
      const opened = yield* second.persistence.open(id)
      expect(opened).toMatchObject({ kind: "opened", state: "owner", repaired: 1 })
      return second.persistence.status().seq
    }))
    const loaded = second.core.document.byId.get("bent")
    if (loaded?.type !== "path") throw new Error("not a path")
    expect(modeName(loaded.path.metaAt(1))).toBe("smooth")
    expect(loaded.path.chunks[0]!.version).not.toBe(bent.path.chunks[0]!.version)
    expect(second.persistence.status().dirty).toBe(false)
    await second.run(second.persistence.save)
    expect(second.persistence.status().seq).toBe(seq)

    second.core.select({ kind: "set", ids: ["e2"] })
    second.core.run(moveBy(5, 5))
    await second.run(second.persistence.save)
    expect(second.persistence.status().seq).toBeGreaterThan(seq)
    await second.run(second.persistence.close)
    await second.dispose()

    const third = await tab(w)
    expect(await third.run(third.persistence.open(id))).toMatchObject({ kind: "opened", repaired: 0 })
    const saved = third.core.document.byId.get("bent")
    if (saved?.type !== "path") throw new Error("not a path")
    expect(modeName(saved.path.metaAt(1))).toBe("smooth")
  })
})

describe("storage failures", () => {
  it("fails a save when one put fails and keeps the old head", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(400, 3))))
    const before = positions(owner.core)
    const seq = owner.persistence.status().seq
    owner.core.select({ kind: "set", ids: ["e1", "e300"] })
    owner.core.run(moveBy(7, 7))
    let puts = 0
    fault.on = (store) => store === stores.pages && puts++ === 0
    const result = await owner.run(owner.persistence.save)
    fault.on = null
    expect(result?.kind).toBe("failed")
    expect(owner.persistence.status()).toMatchObject({ seq, dirty: true })
    expect((await storedHead(owner.db, id))?.seq).toBe(seq)
    const reader = await tab(w)
    await reader.run(reader.persistence.open(id))
    expect(positions(reader.core)).toEqual(before)
  })

  it("fails create when the first save fails and leaves no project behind", async () => {
    const w = world({ on: (store) => store === stores.pages })
    const owner = await tab(w)
    const created = await owner.run(Effect.result(owner.persistence.create(project(makeElements(50, 2)))))
    expect(created._tag).toBe("Failure")
    expect(owner.persistence.status().project).toBeNull()
    expect(owner.core.mode()).toBe("read-only")
    expect(await owner.run(owner.persistence.list)).toEqual([])
  })

  it("reopens the previous project when the first save of a new one fails", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    fault.on = (store) => store === stores.pages
    const created = await owner.run(Effect.result(owner.persistence.create(project(makeElements(20, 9)))))
    fault.on = null
    expect(created._tag === "Failure" && created.failure.reason).toBe("not-created")
    expect(owner.persistence.status()).toMatchObject({ project: id, tab: { kind: "owner" } })
    expect(owner.core.mode()).toBe("ready")
    expect(owner.core.document.byId.size).toBe(50)
    expect((await owner.run(owner.persistence.list)).map((entry) => entry.project)).toEqual([id])
  })

  it("lets go of the lock when open fails after taking it", async () => {
    const w = world()
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    await owner.run(owner.persistence.close)
    const broken = await tab(w)
    broken.core.close()
    const failed = await broken.run(Effect.result(broken.persistence.open(id)))
    expect(failed._tag).toBe("Failure")
    const next = await tab(w)
    expect(await next.run(next.persistence.open(id))).toMatchObject({ kind: "opened", state: "owner" })
  })

  it("keeps the project and its unsaved work when the save on close fails", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(3, 3))
    fault.on = (store) => store === stores.pages
    const closed = await owner.run(Effect.result(owner.persistence.close))
    expect(closed._tag === "Failure" && closed.failure.reason).toBe("unsaved")
    expect(owner.persistence.status()).toMatchObject({ project: id, dirty: true, tab: { kind: "owner" } })
    fault.on = null
    await owner.run(owner.persistence.close)
    expect(owner.persistence.status().project).toBeNull()
  })

  it("saves an edit made during the save on close", async () => {
    const fault: { on: Fault | null } = { on: null }
    const w = world(fault)
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50, 2))))
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(3, 3))
    let expected: ReturnType<typeof positions> = []
    fault.on = (store) => {
      if (store !== stores.pages) return false
      fault.on = null
      owner.core.run(moveBy(5, 5))
      expected = positions(owner.core)
      return false
    }
    await owner.run(owner.persistence.close)
    expect(owner.persistence.status().project).toBeNull()
    const reader = await tab(w)
    await reader.run(reader.persistence.open(id))
    expect(positions(reader.core)).toEqual(expected)
  })

  it("reloads from disk when another owner fences its save", async () => {
    const w = world()
    const first = await tab(w)
    const id = await first.run(first.persistence.create(project(makeElements(400, 3))))
    const second = await tab(w, { locks: new FakeLocks() })
    await second.run(second.persistence.open(id))
    second.core.select({ kind: "set", ids: ["e4"] })
    second.core.run(moveBy(30, 30))
    await second.run(second.persistence.save)
    first.core.select({ kind: "set", ids: ["e390"] })
    first.core.run(moveBy(-15, 15))
    const fenced = await first.run(first.persistence.save)
    expect(fenced?.kind).toBe("fenced")
    expect(first.persistence.status().tab.kind).toBe("follower")
    await first.run(first.persistence.follow("manual"))
    expect(positions(first.core)).toEqual(positions(second.core))
  })
})
