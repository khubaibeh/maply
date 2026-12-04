import { Effect, Ref } from "effect"
import type { Session } from "../browser.ts"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { measure, pause } from "../time.ts"
import { clickStageCorner, countsText, dragRow, listNames, rowCount, Strings } from "./ui.ts"

const takeOver = "(document.querySelector('.top-center')?.textContent ?? '').includes('Take over')"

const listChecks = (tab: Tab, count: number) =>
  Effect.gen(function*() {
    yield* tab.clickOn("[aria-label='Project menu']")
    const demoMs = yield* measure(Effect.gen(function*() {
      yield* tab.use("click New 50k demo", (page) => page.getByRole("menuitem", { name: /New 50k demo/ }).click())
      yield* tab.waitFor(`(${countsText}).startsWith("50,000")`, 60_000)
    }))
    yield* check(`${count >= 50_000 ? "50k" : count} demo create, save and panels`, demoMs, demoMs <= 4000)
    const rows = yield* tab.waitFor("document.querySelectorAll('.panel-left .row .row-name').length > 5")
    yield* check("element list rows at 50k", rows, rows <= 500)

    const view = yield* tab.box(".panel-left .list-viewport")
    const name = JSON.stringify((yield* listNames(tab))[0])
    const scrolled = yield* Ref.make(0)
    yield* dragRow(
      tab,
      0,
      { x: view.x + 60, y: view.y + view.height - 4 },
      Effect.gen(function*() {
        yield* pause(800)
        yield* Ref.set(scrolled, yield* tab.number("document.querySelector('.panel-left .list-viewport').scrollTop"))
        yield* tab.move({ x: view.x + 60, y: view.y + view.height / 2 }, 3)
      })
    )
    const dropMs = yield* tab.waitFor(
      `Array.from(document.querySelectorAll(".panel-left li.row")).some((row) => Number(row.dataset.index) > 0 && row.querySelector(".row-name")?.textContent === ${name})`
    )
    const scrolledPx = yield* Ref.get(scrolled)
    yield* check("list drag scrolls by itself and drops at 50k", `${scrolledPx}px, ${dropMs.toFixed(0)} ms`, scrolledPx > 200 && dropMs <= 1000)
    yield* tab.press("Control+z")
    yield* tab.waitFor(
      `(() => { const view = document.querySelector(".panel-left .list-viewport"); view.scrollTop = 0; return view.querySelector("li.row[data-index='0'] .row-name")?.textContent === ${name} })()`
    )

    const searchMs = yield* measure(Effect.gen(function*() {
      yield* tab.fill("[aria-label='Search element names']", "rect_4999")
      yield* tab.waitFor(
        "(() => { const names = Array.from(document.querySelectorAll('.panel-left .row .row-name')).map((n) => n.textContent ?? ''); return names.length > 0 && names.every((n) => n.includes('rect_4999')) })()"
      )
    }))
    yield* check("list search at 50k", searchMs, searchMs <= 500)
    yield* tab.fill("[aria-label='Search element names']", "")
  })

const selectChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    const selectMs = yield* measure(Effect.gen(function*() {
      yield* tab.press("Control+a")
      yield* tab.waitFor(
        `(${countsText}).includes("50,000 selected") && (document.querySelector('.panel-right')?.textContent ?? '').includes("50,000 selected")`
      )
    }))
    yield* check("select all reaches every panel at 50k", selectMs, selectMs <= 500)
    const layout = yield* tab.decode(
      Strings,
      "['X position', 'Y position', 'Width', 'Height'].map((label) => document.querySelector(`.panel-right input[aria-label='${label}']`)?.value ?? '')"
    )
    yield* check("right panel layout at 50k", layout.join(", "), layout.every((value) => value !== ""))
    yield* tab.press("Escape")
  })

const nameRowChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const namesMs = yield* measure(Effect.gen(function*() {
      yield* tab.press("n")
      yield* tab.waitFor(
        "document.querySelector('.names-grid') !== null && /[1-9]/.test(document.querySelector('.names-tools .chip.unbound .n')?.textContent ?? '')"
      )
    }))
    yield* check("Names opens at 50k", namesMs, namesMs <= 500)
    yield* tab.clickOn(".names-tools .chip.unbound")
    yield* tab.waitFor("document.querySelector('.names-side') !== null")
    const addMs = yield* measure(Effect.gen(function*() {
      yield* tab.use("click Add as rows", (page) => page.getByRole("button", { name: "Add as rows" }).click())
      yield* tab.waitFor(
        "Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) > 1000 && document.querySelector('.names-row .names-cell') !== null",
        30_000
      )
    }))
    const added = yield* rowCount(tab)
    yield* check("add 50k elements as rows", `${added} rows, ${addMs.toFixed(0)} ms`, addMs <= 1500)
    const sortMs = yield* measure(Effect.gen(function*() {
      yield* tab.use("click the first sort button", (page) => page.locator(".names-header .names-sort").first().click())
      yield* tab.waitFor(
        "document.querySelector('.names-head-cell.key')?.getAttribute('aria-sort') === 'ascending' && document.querySelector('.names-row:not(.skeleton) .names-cell') !== null"
      )
    }))
    yield* check("sort the name grid at 50k", sortMs, sortMs <= 500)
    yield* tab.use("focus the name grid", (page) => page.locator(".names-grid").focus())
    yield* tab.press("Control+z")
    yield* tab.waitFor("Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) < 1000", 10_000)
    yield* tab.use("click the Canvas tab", (page) => page.getByRole("tab", { name: "Canvas" }).click())
    yield* tab.waitFor("document.querySelector('.names-panel') === null")
  })

const readerChecks = (session: Session, tab: Tab, url: string) =>
  Effect.gen(function*() {
    const reader = yield* session.open(url, "reader page")
    const readerOpen = yield* reader.waitFor(takeOver, 30_000)
    yield* check("second tab opens read-only", readerOpen, true)

    yield* tab.bringToFront
    yield* clickStageCorner(tab)
    yield* tab.press("Control+a")
    yield* tab.waitFor(`(${countsText}).includes("50,000 selected")`)
    const followMs = yield* measure(Effect.gen(function*() {
      yield* tab.press("Delete")
      yield* reader.waitFor(`(${countsText}).startsWith("0 ")`, 30_000)
    }))
    yield* check("reader follows a 50k delete", followMs, followMs <= 3000)

    yield* reader.bringToFront
    const takeMs = yield* measure(Effect.gen(function*() {
      yield* reader.use("click Take over", (page) => page.getByRole("button", { name: "Take over" }).click())
      yield* tab.waitFor("(document.querySelector('.top-center')?.textContent ?? '').includes('Editing moved')", 10_000)
      yield* reader.waitFor("document.querySelector(\"[aria-label='Rectangle (R)']\")?.disabled === false", 10_000)
    }))
    yield* check("take over hands editing to the reader", takeMs, takeMs <= 3000)
  })

export const scaleChecks = (session: Session, tab: Tab, url: string, count: number) =>
  Effect.gen(function*() {
    yield* listChecks(tab, count)
    yield* selectChecks(tab)
    yield* nameRowChecks(tab)
    yield* readerChecks(session, tab, url)
  })
