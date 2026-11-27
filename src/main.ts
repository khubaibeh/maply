import { DevTools } from "@effect/ui-devtools"
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { Counter } from "./Counter.ts"
import { recordVisit } from "./visit.ts"

const Main = BrowserHost.mount(Counter, {}, document.getElementById("app")!).pipe(
  Layer.provide(
    import.meta.env.DEV
      ? DevTools.layer({ position: "BottomRight" })
      : Layer.empty
  )
)

Effect.runFork(recordVisit)

Layer.launch(Main).pipe(Effect.runFork)
