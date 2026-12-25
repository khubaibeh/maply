import { Effect } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearAll, counts, stageOf } from "./ui.ts"

const rounds = 10

const settle = pause(120)

export const raceChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const { at } = yield* stageOf(tab)
    const centre = at(160, 150)
    const draw = Effect.gen(function*() {
      yield* tab.press("r")
      yield* tab.move(at(100, 100))
      yield* tab.down
      yield* tab.move(at(220, 200), 4)
      yield* tab.up
      yield* settle
      yield* tab.press("v")
      yield* tab.press("Escape")
      yield* settle
    })
    yield* tab.bringToFront
    yield* clearAll(tab, settle)

    let deleted = 0
    for (let i = 0; i < rounds; i++) {
      yield* draw
      const before = (yield* counts(tab)).total
      yield* tab.click(centre)
      yield* tab.press("Delete")
      yield* settle
      if ((yield* counts(tab)).total === before - 1) deleted++
    }
    yield* check("Delete in the same tick as a click", `${deleted}/${rounds}`, deleted === rounds)

    yield* draw
    yield* tab.click(centre)
    yield* settle
    const y0 = yield* tab.field("Y position")
    let nudged = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.press("Escape")
      yield* settle
      yield* tab.click(centre)
      yield* tab.press("ArrowDown")
      yield* settle
      if ((yield* tab.field("Y position")) === y0 + i + 1) nudged++
    }
    yield* check("Arrow in the same tick as a click", `${nudged}/${rounds}`, nudged === rounds)

    let locked = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.press("Escape")
      yield* settle
      yield* tab.click(centre)
      yield* tab.press("Control+Shift+l")
      yield* settle
      if (yield* tab.flag("document.querySelector(\".panel-left [aria-label^='Unlock ']\") !== null")) locked++
      yield* tab.use("unlock the first locked layer", async (page) => {
        const unlock = page.locator("[aria-label^='Unlock ']").first()
        if (await unlock.count() > 0) await unlock.click()
      })
      yield* settle
    }
    yield* check("lock in the same tick as a click", `${locked}/${rounds}`, locked === rounds)

    yield* tab.click(centre)
    yield* settle
    const x0 = yield* tab.field("X position")
    let undone = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.move(centre)
      yield* tab.down
      yield* tab.move({ x: centre.x + 40, y: centre.y }, 4)
      yield* tab.up
      yield* tab.press("Control+z")
      yield* settle
      if ((yield* tab.field("X position")) === x0) undone++
    }
    yield* check("undo in the same tick as a drag", `${undone}/${rounds}`, undone === rounds)

    let copies = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.press("Escape")
      yield* settle
      const before = (yield* counts(tab)).total
      yield* tab.click(centre)
      yield* tab.press("Control+d")
      yield* settle
      if ((yield* counts(tab)).total === before + 1) copies++
    }
    yield* check("duplicate in the same tick as a click", `${copies}/${rounds}`, copies === rounds)
    yield* tab.press("Escape")
    yield* tab.move({ x: centre.x + 1, y: centre.y + 1 })
    yield* tab.move(centre)
    yield* settle
    const hoverShown = "document.querySelector('.stage .ov-hover')?.getAttribute('visibility') === 'visible'"
    const before = yield* tab.flag(hoverShown)
    yield* tab.wheel(0, 600)
    yield* pause(250)
    const after = yield* tab.flag(hoverShown)
    yield* check("hover clears when a wheel pan moves the shape away", `before ${before}, after ${after}`, before && !after)
    yield* tab.wheel(0, -600)
    yield* settle
    yield* tab.press("Control+a")
    yield* tab.press("Delete")
    yield* settle
  })
