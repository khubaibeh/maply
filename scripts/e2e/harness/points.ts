import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { frame, openHarness, turnDrag, TurnZone } from "./probes.ts"

const BigPath = Schema.Struct({ zoom: Schema.Number, active: Schema.Boolean })

const Puts = Schema.Struct({
  seen: Schema.Array(Schema.Struct({ chunks: Schema.Number, last: Schema.String })),
  chunks: Schema.Number,
  last: Schema.String
})

const glyphs = (tab: Tab) => tab.callAs(Schema.Number, "document.querySelectorAll('.ov-pt-anchors > *').length")

const pointNote = (tab: Tab) => tab.callAs(Schema.String, "harness.pointNote()")

const selectBig = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.call("harness.core().exitPoints()")
    yield* tab.call("harness.core().select({ kind: 'set', ids: ['big'] })")
    return yield* tab.callAs(TurnZone, "harness.turnZone()")
  })

export const points = Effect.scoped(Effect.gen(function*() {
  const tab = yield* openHarness({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
  const big = yield* tab.callAs(BigPath, "harness.bigPath(2400)")
  yield* pause(2500)
  const crowdNote = yield* pointNote(tab)
  const crowdGlyphs = yield* glyphs(tab)
  yield* check(
    "big path at fit zoom shows no point block",
    `${crowdGlyphs} glyphs, "${crowdNote}"`,
    big.active && crowdGlyphs === 0 && crowdNote.includes("Zoom in to see points")
  )
  yield* tab.call("harness.composes()")
  for (let i = 0; i < 40; i++) {
    yield* tab.move({ x: 100 + i * 25, y: 400 + (i % 2) * 30 })
    yield* frame(tab)
  }
  const hover = (yield* tab.callAs(Schema.Array(Schema.Number), "harness.composes()")).slice().sort((a, b) => a - b)
  const p50 = hover[Math.floor(hover.length * 0.5)] ?? Infinity
  const p95 = hover[Math.floor(hover.length * 0.95)] ?? Infinity
  yield* check("hover compose on a 2,400-knot path: p50, p95", `${p50.toFixed(2)}, ${p95.toFixed(2)} ms`, p50 <= 2 && p95 <= 4)
  yield* tab.call("harness.zoomTo(1, 100, 380)")
  yield* frame(tab)
  const nearNote = yield* pointNote(tab)
  const nearGlyphs = yield* glyphs(tab)
  yield* check(
    "big path zoomed in shows its points",
    `${nearGlyphs} glyphs, "${nearNote}"`,
    nearGlyphs > 50 && !nearNote.includes("Zoom in")
  )

  const tight = yield* selectBig(tab)
  if (tight === null) yield* check("refused turn of a 2,400-knot path", "no turn zone", false)
  else yield* turnDrag(tab, "refused turn of a 2,400-knot path", tight, "refused")
  yield* tab.call("harness.bigPath(2400, 12000)")
  const zone = yield* selectBig(tab)
  if (zone === null) yield* check("turn of a 2,400-knot path", "no turn zone", false)
  else {
    yield* tab.call("window.puts = harness.watchPuts('big')")
    yield* turnDrag(tab, "turn of a 2,400-knot path", zone, "committed")
    yield* pause(300)
    const sent = yield* tab.callAs(Puts, "puts()")
    const final = sent.seen[sent.seen.length - 1]
    yield* check(
      "worker gets every chunk of the turned path",
      `${final?.chunks ?? 0} of ${sent.chunks} chunks in ${sent.seen.length} puts, end ${final?.last ?? "none"} vs ${sent.last}`,
      final !== undefined && sent.chunks > 1 && final.chunks === sent.chunks && final.last === sent.last
    )
  }
}))
