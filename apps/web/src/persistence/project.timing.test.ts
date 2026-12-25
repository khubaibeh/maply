import { describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { moveBy } from "../engine/edits.ts"
import { project } from "../engine/testing.ts"
import { pause, positions, tab, type Tab, until, world } from "./testing.ts"

describe("project tabs under load", () => {
  it("keeps owner saves fast while three readers follow a 50k project", async () => {
    const w = world()
    const owner = await tab(w)
    const id = await owner.run(owner.persistence.create(project(makeElements(50_000, 7, 9_000))))
    const readers: Array<Tab> = []
    for (let i = 0; i < 3; i++) {
      const reader = await tab(w)
      await reader.run(reader.persistence.open(id))
      readers.push(reader)
    }
    owner.core.select({ kind: "all" })
    const rounds = async (visible: boolean) => {
      for (const reader of readers) reader.show(visible)
      const times: Array<number> = []
      for (let round = 0; round < 4; round++) {
        owner.core.run(moveBy(3, 1))
        const start = performance.now()
        await owner.run(owner.persistence.save)
        times.push(performance.now() - start)
        await pause(round % 2 === 0 ? 30 : 0)
      }
      return Math.max(...times)
    }
    const alone = await rounds(false)
    const followed = await rounds(true)
    const seq = owner.persistence.status().seq
    await until(() => readers.every((reader) => reader.persistence.status().seq === seq), 60_000)
    console.log(`owner 50k save, worst of 4: ${alone.toFixed(0)} ms alone, ${followed.toFixed(0)} ms with 3 readers`)
    for (const reader of readers) expect(positions(reader.core)).toEqual(positions(owner.core))
    expect(followed).toBeLessThan(alone + 50 + alone * 0.5)
  }, 180_000)
})
