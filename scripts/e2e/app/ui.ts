import { Effect, Schema } from "effect"
import type { Box, DriverError, Point, Tab } from "../tab.ts"
import { pause } from "../time.ts"

export const ready = "document.querySelector('.bottom .counts') !== null && document.querySelector('.loading') === null"

export const countsText = "document.querySelector('.bottom .counts')?.textContent ?? ''"

export const empty = `(${countsText}) === "Empty"`

export const toastText = "document.querySelector('.toast')?.textContent ?? ''"

export const Strings = Schema.Array(Schema.String)

export interface Stage {
  readonly box: Box
  readonly at: (x: number, y: number) => Point
}

export const stageOf = (tab: Tab): Effect.Effect<Stage, DriverError> =>
  tab.box(".stage").pipe(Effect.map((box) => ({ box, at: (x, y) => ({ x: box.x + x, y: box.y + y }) })))

export const clickStageCorner = (tab: Tab) =>
  tab.use("click the stage corner", (page) => page.locator(".stage").click({ position: { x: 20, y: 20 } }))

export const counts = (tab: Tab) =>
  tab.text(countsText).pipe(Effect.map((raw) => {
    const text = raw.replace(/,/g, "")
    const total = text === "Empty" ? 0 : Number(/^(\d+)/.exec(text)?.[1] ?? -1)
    return { total, selected: Number(/(\d+) selected/.exec(text)?.[1] ?? 0) }
  }))

const axis = (part: string | undefined) => Number((part ?? "NaN").replace("\u2212", "-"))

export const cursorAt = (tab: Tab) =>
  tab.textContent(".bottom .cursor").pipe(Effect.map((raw) => {
    const found = /^\((\S+), (\S+)\)$/.exec(raw ?? "")
    return { x: axis(found?.[1]), y: axis(found?.[2]) }
  }))

export const pressedTool = (tab: Tab, label: string) =>
  tab.attribute(`[aria-label='${label}']`, "aria-pressed").pipe(Effect.map((pressed) => pressed === "true"))

export const pointsNote = (tab: Tab) => tab.text("document.querySelector(\"[aria-label='Points'] .section-note\")?.textContent ?? ''")

export const chipText = (tab: Tab) => tab.text("document.querySelector('.stage-points-label')?.textContent ?? ''")

export const stagePill = (tab: Tab) =>
  tab.text("(() => { const p = document.querySelector('.stage-pill'); return p && !p.hidden ? p.textContent : '' })()")

export const openMenu = (tab: Tab, item: string | RegExp) =>
  Effect.gen(function*() {
    yield* tab.clickOn("[aria-label='Project menu']")
    yield* tab.use(`click the ${String(item)} menu item`, (page) => page.getByRole("menuitem", { name: item }).click())
  })

export const dragTo = (tab: Tab, from: Point, to: Point, steps = 8) =>
  Effect.gen(function*() {
    yield* tab.move(from)
    yield* tab.down
    yield* tab.move(to, steps)
    yield* tab.up
    yield* pause(60)
  })

export const clearAll = (tab: Tab, afterDelete: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    yield* tab.press("Escape")
    if ((yield* counts(tab)).total > 0) {
      yield* tab.press("Control+a")
      yield* tab.press("Delete")
      yield* afterDelete
    }
  })

export const clearStage = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.bringToFront
    yield* clickStageCorner(tab)
    yield* tab.press("Escape")
    yield* tab.use("unlock every layer", async (page) => {
      const unlocks = page.locator(".panel-left [aria-label^='Unlock ']")
      for (let left = await unlocks.count(); left > 0; left--) {
        await unlocks.first().hover()
        await unlocks.first().click()
      }
    })
    yield* clickStageCorner(tab)
    if ((yield* counts(tab)).total > 0) {
      yield* tab.press("Control+a")
      yield* tab.press("Delete")
      yield* pause(150)
    }
  })

export const listNames = (tab: Tab) =>
  tab.decode(
    Strings,
    "Array.from(document.querySelectorAll('.panel-left li.row')).sort((a, b) => Number(a.dataset.index) - Number(b.dataset.index)).map((row) => row.querySelector('.row-name')?.textContent ?? '')"
  )

export const rowBox = (tab: Tab, index: number) => tab.box(`.panel-left li.row[data-index='${index}']`)

const dimRows = (tab: Tab) =>
  tab.text(
    "Array.from(document.querySelectorAll('.panel-left li.row')).filter((row) => Number(getComputedStyle(row).opacity) < 0.6).map((row) => row.dataset.index).sort().join(',')"
  )

export const dragRow = (tab: Tab, from: number, to: Point, beforeUp: Effect.Effect<void, DriverError> = Effect.void) =>
  Effect.gen(function*() {
    const box = yield* rowBox(tab, from)
    yield* tab.move({ x: box.x + 60, y: box.y + box.height / 2 })
    yield* tab.down
    yield* tab.move({ x: box.x + 60, y: box.y + box.height / 2 + 6 }, 2)
    yield* tab.move(to, 6)
    const line = yield* tab.flag("document.querySelector('.drop-line:not([hidden])') !== null")
    const dim = yield* dimRows(tab)
    yield* beforeUp
    yield* tab.up
    return { line, dim, after: yield* dimRows(tab) }
  })

const Tip = Schema.NullOr(Schema.Struct({
  text: Schema.String,
  open: Schema.Boolean,
  inside: Schema.Boolean,
  side: Schema.String,
  opacity: Schema.String
}))

export const tipBox = (tab: Tab) =>
  tab.decode(
    Tip,
    `(() => {
    const tip = document.querySelector(".tip")
    if (tip === null || getComputedStyle(tip).visibility !== "visible") return null
    const r = tip.getBoundingClientRect()
    return {
      text: tip.textContent ?? "",
      open: tip.matches(":popover-open"),
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      side: tip.dataset.side ?? "",
      opacity: getComputedStyle(tip).opacity
    }
  })()`
  )

export const rowCount = (tab: Tab) =>
  tab.number("Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) - 1")
