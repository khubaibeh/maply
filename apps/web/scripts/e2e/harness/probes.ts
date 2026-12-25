import { Effect } from "effect"
import type { Point, TurnZone } from "../../../src/harness/contract.ts"
import { check, note } from "../report.ts"
import { pause } from "../time.ts"
import type { HarnessPage } from "./client.ts"

export const percentile = (values: ReadonlyArray<number>, p: number) => {
  if (values.length === 0) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
}

const pressed = ({ harness }: HarnessPage) =>
  Effect.gen(function*() {
    yield* harness.layersReady({ timeoutMs: 20_000 })
    yield* harness.resetProbes()
    return yield* harness.revision()
  })

export const drag = (page: HarnessPage, label: string, at: Point) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    const before = yield* pressed(page)
    yield* tab.move(at)
    yield* tab.down
    for (let i = 1; i <= 60; i++) {
      yield* tab.move({ x: at.x + i * 4, y: at.y + i * 2 })
      yield* pause(16)
    }
    yield* tab.up
    const release = yield* harness.afterRelease({ timeoutMs: 10_000 })
    const p95 = percentile(release.lags, 0.95)
    const bigGaps = release.frameGaps.filter((gap) => gap > 50).length
    yield* note(`  ${label}: plan ${release.plan}, compose max ${release.maxCompose.toFixed(1)} ms, frames ${release.frameGaps.length}, long tasks ${release.longTasks.length}`)
    yield* check(`${label} committed`, `revision ${before} to ${release.revision}`, release.revision > before)
    yield* check(`${label} release shown`, release.releaseToShown, release.releaseToShown >= 0 && release.releaseToShown <= 100)
    yield* check(`${label} exact after release`, release.exactAfter, release.exactAfter >= 0 && release.exactAfter <= 1000)
    yield* check(`${label} input lag p95`, p95, p95 <= 34)
    yield* check(`${label} frame gaps over 50 ms`, String(bigGaps), bigGaps <= 2)
  })

export const turnDrag = (page: HarnessPage, label: string, zone: TurnZone, outcome: "committed" | "refused") =>
  Effect.gen(function*() {
    const { tab, harness } = page
    const before = yield* pressed(page)
    yield* harness.recordTurn()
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
    const release = yield* harness.afterRelease({ timeoutMs: 10_000 })
    const frames = yield* harness.turnFrames()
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

export const marqueeDrag = (page: HarnessPage, label: string, from: Point, to: Point) =>
  Effect.gen(function*() {
    const { tab, harness } = page
    yield* harness.clearSelection()
    yield* pause(200)
    yield* harness.resetProbes()
    yield* tab.move(from)
    yield* tab.down
    for (let i = 1; i <= 40; i++) {
      yield* tab.move({ x: from.x + (to.x - from.x) * i / 40, y: from.y + (to.y - from.y) * i / 40 })
      yield* pause(16)
    }
    yield* tab.up
    const release = yield* harness.afterRelease({ timeoutMs: 10_000 })
    yield* pause(300)
    const selected = yield* harness.selected()
    const p95 = percentile(release.lags, 0.95)
    yield* note(`  ${label}: ${selected} selected, compose max ${release.maxCompose.toFixed(1)} ms, long tasks ${release.longTasks.length}`)
    yield* check(`${label} input lag p95`, p95, p95 <= 34 && selected > 0)
  })
