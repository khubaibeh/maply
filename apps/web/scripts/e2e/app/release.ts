import { Effect } from "effect"
import { check } from "../report.ts"
import type { Point, Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearStage, clickStageCorner, counts, stageOf } from "./ui.ts"

const rounds = 5

const settle = pause(150)

const shiftClick = (tab: Tab, at: Point) =>
  Effect.gen(function*() {
    yield* tab.keyDown("Shift")
    yield* tab.click(at)
    yield* tab.keyUp("Shift")
  })

const boxText = (tab: Tab) =>
  Effect.gen(function*() {
    const missing = (yield* tab.use("count the X fields", (page) => page.locator("[aria-label='X position']").count())) === 0
    if (missing) return "none"
    return [
      yield* tab.field("X position"),
      yield* tab.field("Y position"),
      yield* tab.field("Width"),
      yield* tab.field("Height")
    ].join(",")
  })

const rect = (tab: Tab, from: Point, to: Point) =>
  Effect.gen(function*() {
    yield* tab.press("r")
    yield* tab.move(from)
    yield* tab.down
    yield* tab.move(to, 4)
    yield* tab.up
    yield* settle
    yield* tab.press("v")
    yield* tab.press("Escape")
    yield* settle
  })

export const releaseChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const { at, box: stage } = yield* stageOf(tab)
    yield* clearStage(tab)
    yield* tab.clickOn("[aria-label='Zoom to fit']")
    yield* clickStageCorner(tab)
    yield* tab.press("Control+0")
    yield* settle
    const zoom = yield* tab.text("document.querySelector('.bottom')?.textContent ?? ''")
    yield* rect(tab, at(100, 100), at(260, 220))
    const centre = at(180, 160)
    const far = at(420, 380)
    yield* tab.click(centre)
    yield* settle
    const start = yield* boxText(tab)

    let still = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.press("Escape")
      yield* tab.move(at(40, 300))
      yield* settle
      yield* tab.click(centre)
      yield* tab.move(far)
      yield* settle
      if ((yield* boxText(tab)) === start) still++
    }
    yield* check("click then move leaves a shape in place", `${still}/${rounds}`, still === rounds)

    let sized = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.click(centre)
      yield* settle
      yield* tab.click(at(260, 220))
      yield* tab.move(far)
      yield* settle
      if ((yield* boxText(tab)) === start) sized++
    }
    yield* check("click on a handle then move keeps the size", `${sized}/${rounds}`, sized === rounds)

    let empty = 0
    for (let i = 0; i < rounds; i++) {
      yield* tab.press("Escape")
      const blank = at(40, 300)
      yield* tab.move(blank)
      yield* settle
      yield* tab.click(blank)
      yield* tab.move(at(320, 60))
      yield* settle
      if ((yield* counts(tab)).selected === 0) empty++
    }
    yield* check("click on the canvas then move selects nothing", `${empty}/${rounds}`, empty === rounds)

    yield* rect(tab, at(320, 100), at(420, 200))
    const other = at(370, 150)
    yield* tab.click(centre)
    yield* shiftClick(tab, other)
    yield* settle
    const pair = (yield* counts(tab)).selected
    const groupX = yield* tab.field("X position")
    const groupY = yield* tab.field("Y position")
    yield* tab.keyDown("Shift")
    yield* tab.move(centre)
    yield* tab.down
    yield* tab.move({ x: centre.x + 120, y: centre.y + 9 }, 8)
    yield* tab.up
    yield* tab.keyUp("Shift")
    yield* settle
    const kept = (yield* counts(tab)).selected
    const dx = (yield* tab.field("X position")) - groupX
    const dy = (yield* tab.field("Y position")) - groupY
    yield* check(
      "Shift drag moves the whole selection on one axis",
      `selected ${pair} then ${kept}, moved ${dx},${dy}${zoom.includes("100%") ? "" : " not at 100%"}`,
      pair === 2 && kept === 2 && Math.abs(dx - 120) <= 1 && dy === 0
    )
    const moved = at(180 + dx, 160)
    yield* shiftClick(tab, moved)
    yield* settle
    const dropped = (yield* counts(tab)).selected
    yield* shiftClick(tab, moved)
    yield* settle
    const added = (yield* counts(tab)).selected
    yield* check("Shift click without a drag toggles a shape", `${dropped} then ${added}`, dropped === 1 && added === 2)

    const rail = yield* tab.box(".rail")
    yield* tab.move({ x: rail.x + rail.width / 2, y: rail.y + rail.height - 20 })
    yield* tab.down
    yield* tab.move({ x: stage.x + 40, y: stage.y + 40 }, 10)
    yield* tab.up
    const text = yield* tab.text("document.getSelection()?.toString() ?? ''")
    yield* tab.evaluate("document.getSelection()?.selectAllChildren(document.querySelector('.bottom'))")
    yield* tab.click(at(40, 300))
    const cleared = yield* tab.text("document.getSelection()?.toString() ?? ''")
    yield* check(
      "a drag across the shell selects no text",
      `"${text.slice(0, 40)}", after a stage press "${cleared.slice(0, 40)}"`,
      text === "" && cleared === ""
    )
  })
