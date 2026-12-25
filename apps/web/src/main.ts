import { DevTools } from "@effect/ui-devtools"
import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import "./tailwind.css"
import "./app.css"
import { initialPanel, initialTheme } from "./App.ts"
import { parseDemoLink } from "./demos/starryNight.ts"
import { App } from "./root.ts"
import { watchInputKind } from "./ui/inputKind.ts"
import { watchKeyCodes } from "./ui/keys.ts"
import { recordVisit } from "./visit.ts"

const Main = Layer.mergeAll(
  Layer.effectDiscard(watchKeyCodes(window)),
  Layer.effectDiscard(watchInputKind(window)),
  Layer.effectDiscard(Effect.forkScoped(recordVisit)),
  BrowserHost.mount(App, { initialTheme: initialTheme(), initialPanel: initialPanel(), demo: parseDemoLink(location.search) }, document.getElementById("app")!).pipe(
    Layer.provide(
      import.meta.env.DEV && !navigator.webdriver
        ? DevTools.layer({ position: "BottomRight" })
        : Layer.empty
    )
  )
)

Layer.launch(Main).pipe(Effect.runFork)
