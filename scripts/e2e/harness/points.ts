import { Effect } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { type HarnessPage, openHarness } from "./client.ts"
import { turnDrag } from "./probes.ts"

const glyphs = (tab: Tab) => tab.number("document.querySelectorAll('.ov-pt-anchors > *').length")

const pointNote = (tab: Tab) => tab.text("document.querySelector('#host .stage-points-label')?.textContent ?? ''")

const selectBig = ({ harness }: HarnessPage) =>
  Effect.gen(function*() {
    yield* harness.exitPoints()
    yield* harness.select({ ids: ["big"] })
    return yield* harness.turnZone()
  })

export const points = Effect.scoped(Effect.gen(function*() {
  const page = yield* openHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  const { tab, harness } = page
  const big = yield* harness.bigPath({ knots: 2400, tall: 2000 })
  yield* pause(2500)
  const crowdNote = yield* pointNote(tab)
  const crowdGlyphs = yield* glyphs(tab)
  yield* check(
    "big path at fit zoom shows no point block",
    `${crowdGlyphs} glyphs, "${crowdNote}"`,
    big.active && crowdGlyphs === 0 && crowdNote.includes("Zoom in to see points")
  )
  yield* harness.composes()
  for (let i = 0; i < 40; i++) {
    yield* tab.move({ x: 100 + i * 25, y: 400 + (i % 2) * 30 })
    yield* harness.frame()
  }
  const hover = (yield* harness.composes()).slice().sort((a, b) => a - b)
  const p50 = hover[Math.floor(hover.length * 0.5)] ?? Infinity
  const p95 = hover[Math.floor(hover.length * 0.95)] ?? Infinity
  yield* check("hover compose on a 2,400-knot path: p50, p95", `${p50.toFixed(2)}, ${p95.toFixed(2)} ms`, p50 <= 2 && p95 <= 4)
  yield* harness.zoomTo({ zoom: 1, x: 100, y: 380 })
  yield* harness.frame()
  const nearNote = yield* pointNote(tab)
  const nearGlyphs = yield* glyphs(tab)
  yield* check(
    "big path zoomed in shows its points",
    `${nearGlyphs} glyphs, "${nearNote}"`,
    nearGlyphs > 50 && !nearNote.includes("Zoom in")
  )

  const tight = yield* selectBig(page)
  if (tight === null) yield* check("refused turn of a 2,400-knot path", "no turn zone", false)
  else yield* turnDrag(page, "refused turn of a 2,400-knot path", tight, "refused")
  yield* harness.bigPath({ knots: 2400, tall: 12_000 })
  const zone = yield* selectBig(page)
  if (zone === null) yield* check("turn of a 2,400-knot path", "no turn zone", false)
  else {
    yield* harness.recordPuts({ id: "big" })
    yield* turnDrag(page, "turn of a 2,400-knot path", zone, "committed")
    yield* pause(300)
    const sent = yield* harness.puts()
    const final = sent.seen.at(-1)
    yield* check(
      "worker gets every chunk of the turned path",
      `${final?.chunks ?? 0} of ${sent.chunks} chunks in ${sent.seen.length} puts, end ${final?.last ?? "none"} vs ${sent.last}`,
      final !== undefined && sent.chunks > 1 && final.chunks === sent.chunks && final.last === sent.last
    )
  }
}))
