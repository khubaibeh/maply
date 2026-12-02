import { Effect } from "effect"
import { Window } from "happy-dom"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { makeElements } from "../domain/demo.ts"
import { DemoError } from "../demos/starryNight.ts"
import { defaultCanvas, emptyGrid, type LoadedProject } from "../engine/document.ts"
import { demoNotice } from "../ui/text.ts"
import { tab, world } from "./testing.ts"
import { makeWorkspace, untitledName } from "./workspace.ts"

describe("new project names", () => {
  it("numbers each new Untitled project", () => {
    expect(untitledName([])).toBe("Untitled")
    expect(untitledName(["Untitled"])).toBe("Untitled 2")
    expect(untitledName(["Untitled", "Untitled 2", "Untitled 4"])).toBe("Untitled 3")
    expect(untitledName(["Demo 50,000"])).toBe("Untitled")
  })
})

describe("starry night link", () => {
  let win: Window
  const saved = new Map<string, PropertyDescriptor | undefined>()

  beforeAll(() => {
    win = new Window({ url: "https://mappd.test/" })
    for (const key of ["localStorage", "history", "location"]) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { value: Reflect.get(win, key), configurable: true, writable: true })
    }
  })

  afterAll(() => {
    for (const [key, descriptor] of saved) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key)
      else Object.defineProperty(globalThis, key, descriptor)
    }
    void win.happyDOM.close()
  })

  beforeEach(() => {
    localStorage.clear()
    history.replaceState(null, "", "/")
  })

  const demo: LoadedProject = { name: "starry-night", canvas: defaultCanvas, grid: emptyGrid, elements: makeElements(3) }

  const setup = async (load: Effect.Effect<LoadedProject, DemoError>) => {
    const t = await tab(world())
    const open = makeWorkspace(t.persistence, t.core, load)
    const projects = async () => (await t.run(t.persistence.list)).length
    return { t, open: (...args: Parameters<typeof open>) => t.run(open(...args)), projects }
  }

  it("builds the demo once, then reopens it from the link", async () => {
    let loads = 0
    const { t, open, projects } = await setup(Effect.sync(() => ++loads).pipe(Effect.as(demo)))
    await open("starry-night", null)
    const id = localStorage.getItem("mappd:project")
    expect([loads, await projects(), t.core.document.name, location.search]).toEqual([1, 1, "starry-night", "?starry-night-demo=true"])
    await open("blank", null)
    expect([await projects(), location.search]).toEqual([2, ""])
    await open(null, id)
    expect([t.core.document.name, location.search]).toEqual(["starry-night", "?starry-night-demo=true"])
    await open("blank", null)
    await open("starry-night", null)
    expect([loads, await projects(), t.core.document.name, location.search]).toEqual([1, 3, "starry-night", "?starry-night-demo=true"])
  })

  it("builds the demo again after a delete", async () => {
    let loads = 0
    const { t, open } = await setup(Effect.sync(() => ++loads).pipe(Effect.as(demo)))
    await open("starry-night", null)
    const id = localStorage.getItem("mappd:project")
    await open("blank", null)
    await t.run(t.persistence.remove(id!))
    await open("starry-night", null)
    expect([loads, t.core.document.name, location.search]).toEqual([2, "starry-night", "?starry-night-demo=true"])
  })

  it("opens the last project with a note when the demo fails to load", async () => {
    const { t, open, projects } = await setup(Effect.fail(new DemoError({ reason: "download", detail: "offline" })))
    await open("blank", null)
    const opened = await open("starry-night", null)
    expect([opened.notes, await projects(), t.core.document.name, location.search]).toEqual([[demoNotice], 1, "Untitled", ""])
  })
})
