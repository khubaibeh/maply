import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import type { Cdp, Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clickStageCorner, ready, Strings } from "./ui.ts"

const Audit = Schema.Struct({
  unnamed: Strings,
  duplicates: Strings,
  svgs: Schema.Number,
  landmarks: Strings,
  controls: Schema.Number
})

const Metrics = Schema.Struct({ metrics: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.Number })) })

const theme = "document.documentElement.dataset.theme ?? ''"

const backing = "(() => { const c = document.querySelector('.stage canvas'); return c.width / c.getBoundingClientRect().width })()"

const resize = (tab: Tab, width: number, height: number) =>
  tab.use(`resize to ${width} × ${height}`, (page) => page.setViewportSize({ width, height }))

const sizeCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* resize(tab, 1000, 600)
    const small = yield* tab.flag("getComputedStyle(document.querySelector('.too-small')).display !== 'none'")
    yield* resize(tab, 1280, 800)
    const large = yield* tab.flag("getComputedStyle(document.querySelector('.too-small')).display === 'none'")
    yield* check("size notice below 1100 × 660", small && large ? "shown below, hidden above" : `small ${small}, large ${large}`, small && large)
  })

const themeCheck = (tab: Tab) =>
  Effect.gen(function*() {
    const before = yield* tab.text(theme)
    yield* tab.clickOn("[aria-label='Color scheme']")
    yield* tab.use("pick a color scheme", (page) => page.getByRole("menuitemradio", { name: before === "dark" ? "Light" : "Dark" }).click())
    yield* tab.waitFor(`(${theme}) !== ${JSON.stringify(before)}`, 2000).pipe(Effect.ignore)
    const flipped = yield* tab.text(theme)
    yield* tab.reload
    yield* tab.waitFor(ready, 30_000)
    const kept = yield* tab.text(theme)
    yield* check("theme switch and keep", `${before || "system"} to ${flipped}, after reload ${kept}`, flipped !== before && kept === flipped)
  })

const keymapCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    yield* tab.press("r")
    const rect = yield* tab.attribute("[aria-label='Rectangle (R)']", "aria-pressed")
    yield* tab.press("Escape")
    const back = yield* tab.attribute("[aria-label='Select (V)']", "aria-pressed")
    yield* tab.press("Shift+?")
    const helpOpen = yield* tab.flag("document.querySelector('dialog.help-dialog')?.open === true")
    yield* tab.press("Escape")
    yield* pause(100)
    const helpClosed = yield* tab.flag("document.querySelector('dialog.help-dialog')?.open === false")
    yield* check(
      "keymap tools and help",
      `rect ${rect}, select ${back}, help ${helpOpen}/${helpClosed}`,
      rect === "true" && back === "true" && helpOpen && helpClosed
    )
  })

const a11yChecks = (tab: Tab) =>
  Effect.gen(function*() {
    const audit = yield* tab.decode(
      Audit,
      `(() => {
    const named = (element) => {
      const label = element.getAttribute("aria-label") ?? ""
      const by = element.getAttribute("aria-labelledby")
      const text = (element.textContent ?? "").trim()
      const wrapped = element.closest("label") !== null && (element.closest("label").getAttribute("title") ?? "") !== ""
      return label.trim() !== "" || (by !== null && document.getElementById(by) !== null) || text !== "" || wrapped
    }
    const controls = Array.from(document.querySelectorAll("button, input, textarea, select, [role='button']"))
    const unnamed = controls.filter((element) => !named(element)).map((element) => element.outerHTML.slice(0, 80))
    const ids = Array.from(document.querySelectorAll("[id]")).map((element) => element.id)
    const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index)
    const svgs = Array.from(document.querySelectorAll("svg")).filter((svg) =>
      svg.getAttribute("aria-hidden") !== "true" && svg.closest("[aria-hidden='true']") === null && svg.getAttribute("role") !== "img" &&
      svg.closest(".stage") === null
    ).length
    const landmarks = ["header", "nav", "main", "footer", "aside"].filter((tag) => document.querySelector(tag) === null)
    return { unnamed, duplicates, svgs, landmarks, controls: controls.length }
  })()`
    )
    yield* check("a11y named controls", `${audit.unnamed.length} of ${audit.controls} unnamed ${audit.unnamed.join(" ")}`, audit.unnamed.length === 0)
    yield* check("a11y unique ids", `${audit.duplicates.length} duplicates`, audit.duplicates.length === 0)
    yield* check("a11y decorative icons hidden", `${audit.svgs} exposed`, audit.svgs === 0)
    yield* check(
      "a11y landmarks",
      audit.landmarks.length === 0 ? "all present" : `missing ${audit.landmarks.join(", ")}`,
      audit.landmarks.length === 0
    )
  })

const taskTime = (cdp: Cdp) =>
  cdp.send("Performance.getMetrics").pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Metrics)),
    Effect.map(({ metrics }) => (metrics.find((metric) => metric.name === "TaskDuration")?.value ?? 0) * 1000)
  )

const idleCheck = (tab: Tab, cdp: Cdp) =>
  Effect.gen(function*() {
    yield* tab.move({ x: 1, y: 1 })
    yield* pause(1000)
    yield* cdp.send("Performance.enable")
    const busyFrom = yield* taskTime(cdp)
    yield* pause(2000)
    const busy = (yield* taskTime(cdp)) - busyFrom
    yield* check("idle app main thread over 2 s", busy, busy <= 100)
  })

const dprCheck = (tab: Tab, cdp: Cdp) =>
  Effect.gen(function*() {
    yield* cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false })
    yield* tab.move({ x: 640, y: 400 })
    yield* tab.move({ x: 650, y: 410 })
    yield* pause(200)
    const sharp = yield* tab.number(backing)
    yield* cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })
    yield* tab.move({ x: 640, y: 400 })
    yield* pause(200)
    const plain = yield* tab.number(backing)
    yield* cdp.send("Emulation.clearDeviceMetricsOverride")
    yield* pause(100)
    yield* check(
      "canvas follows a DPR change",
      `${sharp.toFixed(2)}× then ${plain.toFixed(2)}×`,
      Math.abs(sharp - 2) < 0.01 && Math.abs(plain - 1) < 0.01
    )
  })

export const shellChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* sizeCheck(tab)
    yield* themeCheck(tab)
    yield* keymapCheck(tab)
    yield* a11yChecks(tab)
    yield* Effect.scoped(Effect.gen(function*() {
      const cdp = yield* tab.cdp
      yield* idleCheck(tab, cdp)
      yield* dprCheck(tab, cdp)
    }))
  })
