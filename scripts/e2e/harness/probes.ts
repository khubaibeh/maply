import { Effect, Schema, type Scope } from "effect"
import type { BrowserContextOptions } from "playwright-core"
import { Browser, type Session } from "../browser.ts"
import { check, note } from "../report.ts"
import { AppServer } from "../server.ts"
import type { DriverError, Point, Tab } from "../tab.ts"
import { pause } from "../time.ts"

export const PointSchema = Schema.Struct({ x: Schema.Number, y: Schema.Number })

export const Grab = Schema.NullOr(Schema.Struct({ count: Schema.Number, x: Schema.Number, y: Schema.Number }))

export const TurnZone = Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number, cx: Schema.Number, cy: Schema.Number }))

export type Zone = NonNullable<typeof TurnZone.Type>

export const DragFrames = Schema.Array(Schema.Struct({ moving: Schema.Boolean, shown: Schema.String }))

const Release = Schema.Struct({
  releaseToShown: Schema.Number,
  exactAfter: Schema.Number,
  plan: Schema.String,
  lags: Schema.Array(Schema.Number),
  frameGaps: Schema.Array(Schema.Number),
  maxCompose: Schema.Number,
  longTasks: Schema.Array(Schema.Number),
  revision: Schema.Number
})

const TurnFrames = Schema.Array(Schema.Struct({
  moving: Schema.Boolean,
  shown: Schema.String,
  outline: Schema.Boolean,
  turned: Schema.Boolean
}))

export type TurnFrame = (typeof TurnFrames.Type)[number]

export interface Corners {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export const percentile = (values: ReadonlyArray<number>, p: number) => {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
}

const harness = (
  options: BrowserContextOptions,
  open: (session: Session, url: string) => Effect.Effect<Tab, DriverError, Scope.Scope>
) =>
  Effect.gen(function*() {
    const browser = yield* Browser
    const server = yield* AppServer
    const session = yield* browser.session(options)
    const tab = yield* open(session, server.url("/harness.html"))
    yield* harnessReady(tab)
    return tab
  })

export const openHarness = (options: BrowserContextOptions) => harness(options, (session, url) => session.open(url, "page"))

export const openLoudHarness = (options: BrowserContextOptions) =>
  harness(options, (session, url) => session.openLoud(url, "page"))

export const harnessReady = (tab: Tab) => tab.use("wait for the harness", (page) => page.waitForFunction("window.harnessReady === true"))

export const frame = (tab: Tab) => tab.call("new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))")

export const screenOf = (tab: Tab, x: number, y: number) => tab.callAs(PointSchema, `harness.screenOf(${x}, ${y})`)

export const plainCompose = (tab: Tab) =>
  tab.call("harness.stage().compose = Object.getPrototypeOf(harness.stage()).compose.bind(harness.stage())")

export const inkOf = (tab: Tab, box: Corners, color: string) =>
  tab.callAs(
    Schema.Number,
    `(() => {
    const s = harness.stage(); const c = s.canvas; const r = c.getBoundingClientRect(); const d = c.width / r.width
    const x0 = Math.max(0, Math.round((${box.x0} - r.left) * d)), y0 = Math.max(0, Math.round((${box.y0} - r.top) * d))
    const x1 = Math.min(c.width, Math.round((${box.x1} - r.left) * d)), y1 = Math.min(c.height, Math.round((${box.y1} - r.top) * d))
    if (x1 <= x0 || y1 <= y0) return 0
    const data = c.getContext("2d").getImageData(x0, y0, x1 - x0, y1 - y0).data
    const want = [${parseInt(color.slice(1, 3), 16)}, ${parseInt(color.slice(3, 5), 16)}, ${parseInt(color.slice(5, 7), 16)}]
    let hit = 0
    for (let i = 0; i < data.length; i += 4) if (Math.abs(data[i] - want[0]) < 8 && Math.abs(data[i + 1] - want[1]) < 8 && Math.abs(data[i + 2] - want[2]) < 8) hit++
    return hit / ((x1 - x0) * (y1 - y0))
  })()`
  )

const pressed = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.call("harness.layersReady(20000)")
    yield* tab.call("harness.resetProbes()")
    return yield* tab.callAs(Schema.Number, "harness.revision()")
  })

const released = (tab: Tab) => tab.callAs(Release, "harness.afterRelease(10000)")

export const drag = (tab: Tab, label: string, at: Point) =>
  Effect.gen(function*() {
    const before = yield* pressed(tab)
    yield* tab.move(at)
    yield* tab.down
    for (let i = 1; i <= 60; i++) {
      yield* tab.move({ x: at.x + i * 4, y: at.y + i * 2 })
      yield* pause(16)
    }
    yield* tab.up
    const release = yield* released(tab)
    const p95 = percentile(release.lags, 0.95)
    const bigGaps = release.frameGaps.filter((gap) => gap > 50).length
    yield* note(`  ${label}: plan ${release.plan}, compose max ${release.maxCompose.toFixed(1)} ms, frames ${release.frameGaps.length}, long tasks ${release.longTasks.length}`)
    yield* check(`${label} committed`, `revision ${before} to ${release.revision}`, release.revision > before)
    yield* check(`${label} release shown`, release.releaseToShown, release.releaseToShown >= 0 && release.releaseToShown <= 100)
    yield* check(`${label} exact after release`, release.exactAfter, release.exactAfter >= 0 && release.exactAfter <= 1000)
    yield* check(`${label} input lag p95`, p95, p95 <= 34)
    yield* check(`${label} frame gaps over 50 ms`, String(bigGaps), bigGaps <= 2)
  })

export const turnDrag = (tab: Tab, label: string, zone: Zone, outcome: "committed" | "refused") =>
  Effect.gen(function*() {
    const before = yield* pressed(tab)
    yield* tab.call(`(() => {
    const s = harness.stage()
    window.turnFrames = []
    const compose = s.compose.bind(s)
    s.compose = () => {
      compose()
      const box = document.querySelector(".ov-gesture")
      const turned = /rotate\\(/.test(box?.parentElement?.getAttribute("transform") ?? "")
      const preview = s.transformPreview()
      turnFrames.push({ moving: preview !== null, turned: preview !== null && !preview.moves, shown: s.stats.shown, outline: box !== null && box.getAttribute("visibility") === "visible" && turned })
    }
  })()`)
    const r = Math.hypot(zone.x - zone.cx, zone.y - zone.cy)
    const start = Math.atan2(zone.y - zone.cy, zone.x - zone.cx)
    yield* tab.move(zone)
    yield* tab.down
    for (let i = 1; i <= 60; i++) {
      const a = start + (i * 0.6 * Math.PI) / 180
      yield* tab.move({ x: zone.cx + r * Math.cos(a), y: zone.cy + r * Math.sin(a) })
      yield* pause(16)
    }
    yield* tab.up
    const release = yield* released(tab)
    const frames = yield* tab.callAs(TurnFrames, "turnFrames")
    yield* plainCompose(tab)
    const p95 = percentile(release.lags, 0.95)
    yield* note(`  ${label}: plan ${release.plan}, compose max ${release.maxCompose.toFixed(1)} ms, frames ${release.frameGaps.length}, long tasks ${release.longTasks.length}`)
    yield* check(
      `${label} ${outcome}`,
      `revision ${before} to ${release.revision}`,
      outcome === "committed" ? release.revision > before : release.revision === before
    )
    yield* check(`${label} release shown`, release.releaseToShown, release.releaseToShown >= 0 && release.releaseToShown <= 100)
    yield* check(`${label} exact after release`, release.exactAfter, release.exactAfter >= 0 && release.exactAfter <= 1000)
    yield* check(`${label} input lag p95`, p95, p95 <= 34)
    return frames.filter((frame) => frame.moving)
  })

export const marqueeDrag = (tab: Tab, label: string, from: Point, to: Point) =>
  Effect.gen(function*() {
    yield* tab.call("harness.clearSelection()")
    yield* pause(200)
    yield* tab.call("harness.resetProbes()")
    yield* tab.move(from)
    yield* tab.down
    for (let i = 1; i <= 40; i++) {
      yield* tab.move({ x: from.x + (to.x - from.x) * i / 40, y: from.y + (to.y - from.y) * i / 40 })
      yield* pause(16)
    }
    yield* tab.up
    const release = yield* released(tab)
    yield* pause(300)
    const selected = yield* tab.callAs(Schema.Number, "harness.selected()")
    const p95 = percentile(release.lags, 0.95)
    yield* note(`  ${label}: ${selected} selected, compose max ${release.maxCompose.toFixed(1)} ms, long tasks ${release.longTasks.length}`)
    yield* check(`${label} input lag p95`, p95, p95 <= 34 && selected > 0)
  })
