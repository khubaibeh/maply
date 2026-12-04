import { Effect } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearStage, counts, dragRow, listNames, rowBox, stageOf } from "./ui.ts"

const settle = pause(150)

export const listDragChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const { at } = yield* stageOf(tab)
    yield* clearStage(tab)
    for (let i = 0; i < 6; i++) {
      yield* tab.press("r")
      yield* tab.move(at(80 + i * 30, 80))
      yield* tab.down
      yield* tab.move(at(100 + i * 30, 110), 3)
      yield* tab.up
      yield* settle
      yield* tab.press("v")
      yield* tab.press("Escape")
      yield* settle
    }
    yield* tab.waitFor("document.querySelectorAll('.panel-left li.row').length === 6")
    const start = yield* listNames(tab)

    yield* tab.use("lock row 3", async (page) => {
      const row = page.locator(".panel-left li.row[data-index='3']")
      await row.hover()
      await row.locator(".row-tool[aria-label^='Lock ']").click()
    })
    yield* tab.waitFor("document.querySelector(\".panel-left li.row[data-index='3'] [aria-label^='Unlock ']\") !== null")
    const top = yield* rowBox(tab, 0)
    const single = yield* dragRow(tab, 3, { x: top.x + 60, y: top.y + 4 })
    yield* settle
    const moved = yield* listNames(tab)
    yield* check(
      "list drag moves a locked row with a drop line",
      moved.join(" "),
      single.line && moved[0] === start[3] && moved.slice(1).join(" ") === start.filter((_, i) => i !== 3).join(" ")
    )
    yield* tab.press("Control+z")
    yield* settle
    yield* check(
      "one undo puts a dragged row back",
      (yield* listNames(tab)).join(" "),
      (yield* listNames(tab)).join(" ") === start.join(" ")
    )

    yield* tab.use("click row 1", (page) => page.locator(".panel-left li.row[data-index='1'] .row-main").click())
    yield* tab.use("add row 4", (page) => page.locator(".panel-left li.row[data-index='4'] .row-main").click({ modifiers: ["Control"] }))
    yield* settle
    const last = yield* rowBox(tab, 5)
    const pair = yield* dragRow(tab, 1, { x: last.x + 60, y: last.y + last.height - 3 })
    yield* settle
    const group = yield* listNames(tab)
    const kept = start.filter((_, i) => i !== 1 && i !== 4)
    yield* check(
      "list drag keeps the order of several rows",
      group.join(" "),
      group.join(" ") === [...kept, start[1], start[4]].join(" ") && (yield* counts(tab)).selected === 2
    )
    yield* tab.press("Control+z")
    yield* settle

    const before = yield* listNames(tab)
    const cancelled = yield* dragRow(tab, 0, { x: last.x + 60, y: last.y + last.height - 3 }, tab.press("Escape"))
    yield* settle
    yield* check(
      "Escape cancels a list drag",
      (yield* listNames(tab)).join(" "),
      (yield* listNames(tab)).join(" ") === before.join(" ")
    )
    yield* check(
      "list drag dims the moving rows until drop or Escape",
      `one ${single.dim}, two ${pair.dim}, cancel ${cancelled.dim}, after "${single.after}${pair.after}${cancelled.after}"`,
      single.dim === "3" && pair.dim === "1,4" && cancelled.dim === "0" && single.after + pair.after + cancelled.after === ""
    )
  })
