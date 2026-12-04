import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import { openHarness } from "./probes.ts"

const Match = Schema.Struct({ off: Schema.Number, ink: Schema.Number })

const Run = Schema.Struct({
  projectBytes: Schema.Number,
  projectWrite: Schema.Number,
  projectRead: Schema.Number,
  svgBytes: Schema.Number,
  svgWrite: Schema.Number,
  svgRead: Schema.Number,
  same: Schema.Boolean
})

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`

export const transfer = (count: number) =>
  Effect.scoped(Effect.gen(function*() {
    const tab = yield* openHarness({ viewport: { width: 1280, height: 800 } })
    const match = yield* tab.callAs(Match, "harness.svgMatch()")
    yield* check("svg match sample has shapes (pixels inked)", `${(match.ink * 100).toFixed(1)}%`, match.ink > 0.05)
    yield* check("svg export matches the canvas (pixels off)", `${(match.off * 100).toFixed(2)}%`, match.off < 0.01)
    const run = yield* tab.callAs(Run, `harness.transfer(${count}, 3)`)
    yield* check(`${count} shapes: .mappd size`, mb(run.projectBytes), true)
    yield* check(`${count} shapes: .mappd write`, run.projectWrite, run.projectWrite < 3000)
    yield* check(`${count} shapes: .mappd read`, run.projectRead, run.projectRead < 3000)
    yield* check(`${count} shapes: svg size`, mb(run.svgBytes), true)
    yield* check(`${count} shapes: svg write`, run.svgWrite, run.svgWrite < 3000)
    yield* check(`${count} shapes: svg read`, run.svgRead, run.svgRead < 3000)
    yield* check(`${count} shapes: both read back every shape`, run.same ? "yes" : "no", run.same)
  }))
