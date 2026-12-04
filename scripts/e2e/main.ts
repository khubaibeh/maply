import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { Console, Data, Effect, Layer, Runtime } from "effect"
import { Command, Flag } from "effect/cli"
import { fileMenuChecks } from "./app/file-menu.ts"
import { app } from "./app/suite.ts"
import { Browser } from "./browser.ts"
import { perf } from "./harness/perf.ts"
import { points } from "./harness/points.ts"
import { render } from "./harness/render.ts"
import { transfer } from "./harness/transfer.ts"
import { Report } from "./report.ts"
import { AppServer } from "./server.ts"

const suites = ["perf", "points", "render", "app", "transfer"] as const

type Suite = (typeof suites)[number]

class ChecksFailed extends Data.TaggedError("ChecksFailed")<{
  readonly failed: number
}> {
  readonly [Runtime.errorReported] = false
}

const run = (suite: Suite, count: number) => {
  switch (suite) {
    case "perf":
      return perf(count)
    case "points":
      return points
    case "render":
      return render
    case "app":
      return app(count)
    case "transfer":
      return transfer(count).pipe(Effect.andThen(fileMenuChecks))
  }
}

const command = Command.make(
  "e2e",
  {
    suite: Flag.Literals("suite", suites).pipe(
      Flag.atLeast(0),
      Flag.withDescription("Run only this suite. Repeat it to run more than one. With none, all suites run.")
    ),
    count: Flag.Int("count").pipe(Flag.withDefault(50_000), Flag.withDescription("Shapes for the perf, app and transfer suites.")),
    chrome: Flag.String("chrome").pipe(Flag.optional, Flag.withDescription("Path to the chrome binary. By default, the newest Playwright headless shell."))
  },
  ({ suite, count, chrome }) =>
    Effect.gen(function*() {
      const chosen = suite.length === 0 ? suites : suites.filter((name) => suite.includes(name))
      yield* Effect.gen(function*() {
        for (const name of chosen) yield* run(name, count)
      }).pipe(Effect.provide(Browser.layer(chrome).pipe(Layer.provideMerge(AppServer.layer))))
      const { passed, total } = yield* Report.use((report) => report.tally)
      yield* Console.log(`${passed}/${total} checks pass`)
      if (passed < total) return yield* new ChecksFailed({ failed: total - passed })
    }).pipe(Effect.provide(Report.layer))
)

NodeRuntime.runMain(Command.run(command, { version: "0.0.0" }).pipe(Effect.provide(NodeServices.layer)))
