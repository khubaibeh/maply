import { Effect } from "effect"
import { check } from "../report.ts"
import { openHarness } from "./client.ts"

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1)} MB`

export const transfer = (count: number) =>
  Effect.scoped(Effect.gen(function*() {
    const { harness } = yield* openHarness({ viewport: { width: 1280, height: 800 } })
    const match = yield* harness.svgMatch()
    yield* check("svg match sample has shapes (pixels inked)", `${(match.ink * 100).toFixed(1)}%`, match.ink > 0.05)
    yield* check("svg export matches the canvas (pixels off)", `${(match.off * 100).toFixed(2)}%`, match.off < 0.01)
    const run = yield* harness.transfer({ count, seed: 3 })
    yield* check(`${count} shapes: .mappd size`, mb(run.projectBytes), true)
    yield* check(`${count} shapes: .mappd write`, run.projectWrite, run.projectWrite < 3000)
    yield* check(`${count} shapes: .mappd read`, run.projectRead, run.projectRead < 3000)
    yield* check(`${count} shapes: svg size`, mb(run.svgBytes), true)
    yield* check(`${count} shapes: svg write`, run.svgWrite, run.svgWrite < 3000)
    yield* check(`${count} shapes: svg read`, run.svgRead, run.svgRead < 3000)
    yield* check(`${count} shapes: both read back every shape`, run.same ? "yes" : "no", run.same)
  }))
