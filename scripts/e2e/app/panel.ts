import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import type { Box, Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearStage, counts, listNames, stageOf, tipBox } from "./ui.ts"

const settle = pause(200)

const RowMenu = Schema.NullOr(Schema.Struct({ open: Schema.Boolean, inside: Schema.Boolean, focus: Schema.String }))

const firstFont = (list: string) => (list.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "")

const rowBox = (tab: Tab, index: "last" | number) =>
  tab.use(`measure layer row ${index}`, async (page) => {
    const rows = page.locator(".panel-left li.row")
    const box = await rows.nth(index === "last" ? (await rows.count()) - 1 : index).boundingBox()
    if (box === null) throw new Error("no box")
    return box
  })

const rightClickBox = (tab: Tab, row: Box) => tab.rightClick({ x: row.x + 60, y: row.y + row.height / 2 })

const fontCheck = (tab: Tab) =>
  Effect.gen(function*() {
    const font = yield* tab.text("getComputedStyle(document.querySelector('.panel-left .row-name')).fontFamily")
    const sans = yield* tab.text("getComputedStyle(document.querySelector('.panel-left')).getPropertyValue('--sans')")
    yield* check("layer names use the sans font", font, sans !== "" && firstFont(font) === firstFont(sans))
  })

const tooltipCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.move({ x: 640, y: 400 })
    yield* tab.use("hover the Rectangle chip", (page) => page.locator(".filters .chip[aria-label^='Rectangle']").hover({ force: true }))
    yield* pause(700)
    const chip = yield* tipBox(tab)
    yield* tab.use("hover the last rail button", (page) => page.locator(".rail button").last().hover())
    yield* pause(700)
    const rail = yield* tipBox(tab)
    yield* tab.move({ x: 640, y: 400 })
    yield* settle
    const gone = yield* tipBox(tab)
    yield* check(
      "tooltips sit in the top layer, inside the window, at full strength",
      `chip "${chip?.text}" ${chip?.open} ${chip?.inside} ${chip?.opacity}, rail ${rail?.side} ${rail?.inside}, after leave ${
        gone === null ? "hidden" : "shown"
      }`,
      chip !== null && chip.open && chip.inside && chip.opacity === "1" && rail !== null && rail.open && rail.inside && gone === null
    )
  })

const rowMenuChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.use("click the first layer row", (page) => page.locator(".panel-left .row-main").first().click())
    yield* settle
    const last = yield* rowBox(tab, "last")
    const total = (yield* counts(tab)).total
    yield* rightClickBox(tab, last)
    yield* settle
    const shown = yield* tab.decode(
      RowMenu,
      `(() => {
    const m = document.querySelector(".row-menu")
    if (m === null) return null
    const r = m.getBoundingClientRect()
    return {
      open: m.matches(":popover-open"),
      inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight,
      focus: document.activeElement?.textContent ?? ""
    }
  })()`
    )
    const menu = shown === null ? null : { ...shown, selected: (yield* counts(tab)).selected }
    yield* tab.press("Escape")
    yield* settle
    const closed = yield* tab.flag("document.querySelector('.row-menu') === null")
    const back = yield* tab.text("document.activeElement?.className ?? ''")
    yield* check(
      "a right-click opens the layer menu inside the window and selects only that row",
      menu === null
        ? "no menu"
        : `open ${menu.open}, inside ${menu.inside}, focus "${menu.focus}", ${menu.selected} selected, Esc closed ${closed}, focus ${back}`,
      menu !== null && menu.open && menu.inside && menu.focus.startsWith("Focus on canvas") && menu.selected === 1 && closed &&
        back.includes("row-main")
    )

    yield* tab.press("Shift+F10")
    yield* settle
    const keyed = yield* tab.flag("document.querySelector('.row-menu') !== null")
    yield* tab.use("click Delete", (page) => page.getByRole("menuitem", { name: /^Delete/ }).click())
    yield* settle
    const left = (yield* counts(tab)).total
    yield* check("Shift+F10 opens the menu and Delete removes the row", `menu ${keyed}, ${total} to ${left}`, keyed && left === total - 1)
    yield* tab.press("Control+z")
    yield* settle
  })

const renameCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.use("double-click the first layer row", (page) => page.locator(".panel-left .row-main").first().dblclick())
    yield* settle
    yield* tab.type("bad name")
    yield* pause(600)
    const warn = yield* tipBox(tab)
    yield* tab.press("Control+a")
    yield* tab.type("check_1")
    yield* tab.press("Enter")
    yield* settle
    const named = (yield* listNames(tab)).includes("check_1")
    yield* tab.press("Control+z")
    yield* settle
    const undone = !(yield* listNames(tab)).includes("check_1")
    yield* check(
      "double-click renames a layer with a live name check, and undo restores it",
      `tip "${warn?.text}", renamed ${named}, undo ${undone}`,
      warn !== null && warn.text.includes("spaces") && named && undone
    )
  })

const focusRingCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* rightClickBox(tab, yield* rowBox(tab, 1))
    yield* settle
    yield* tab.press("Escape")
    yield* settle
    const ring = yield* tab.flag("document.querySelector('.panel-left .row-main:focus-visible') !== null")
    const focused = yield* tab.text("document.activeElement?.className ?? ''")
    yield* check("Escape on a mouse-opened layer menu shows no focus ring", `focus ${focused}, ring ${ring}`, focused.includes("row-main") && !ring)
  })

const staleTipCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clearStage(tab)
    const { at } = yield* stageOf(tab)
    yield* tab.press("r")
    yield* tab.move(at(200, 200))
    yield* tab.down
    yield* tab.move(at(260, 260), 3)
    yield* tab.up
    yield* settle
    yield* tab.use("hover the first Hide button", async (page) => {
      const row = page.locator(".panel-left li.row").first()
      await row.hover()
      await row.locator(".row-tool[aria-label^='Hide ']").hover()
    })
    yield* pause(700)
    const shownTip = yield* tipBox(tab)
    yield* tab.press("Delete")
    yield* settle
    const stuck = yield* tipBox(tab)
    yield* check(
      "a tooltip hides when its control goes away",
      `before "${shownTip?.text}", after delete ${stuck === null ? "hidden" : `"${stuck.text}"`}`,
      shownTip !== null && stuck === null
    )
  })

export const panelChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* fontCheck(tab)
    yield* tooltipCheck(tab)
    yield* rowMenuChecks(tab)
    yield* renameCheck(tab)
    yield* focusRingCheck(tab)
    yield* staleTipCheck(tab)
  })
