import { Effect } from "effect"
import { Browser } from "../browser.ts"
import { AppServer } from "../server.ts"
import { clipboardChecks } from "./clipboard.ts"
import { interactionChecks } from "./interaction.ts"
import { listDragChecks } from "./list-drag.ts"
import { namesChecks } from "./names.ts"
import { panelChecks } from "./panel.ts"
import { projectChecks } from "./projects.ts"
import { raceChecks } from "./race.ts"
import { releaseChecks } from "./release.ts"
import { scaleChecks } from "./scale.ts"
import { shellChecks } from "./shell.ts"
import { textEdgeChecks } from "./text-edge.ts"
import { turnTabChecks } from "./turn-tab.ts"
import { ready } from "./ui.ts"

export const app = (count: number) =>
  Effect.scoped(Effect.gen(function*() {
    const browser = yield* Browser
    const server = yield* AppServer
    const session = yield* browser.session({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      permissions: ["clipboard-read", "clipboard-write"]
    })
    const url = server.url("/")
    const tab = yield* session.open(url, "app page")
    yield* tab.waitFor(ready, 30_000)

    yield* shellChecks(tab)
    yield* interactionChecks(tab)
    yield* turnTabChecks(session, tab, url)
    yield* clipboardChecks(session, tab, url)
    yield* raceChecks(tab)
    yield* releaseChecks(tab)
    yield* listDragChecks(tab)
    yield* namesChecks(tab)
    yield* panelChecks(tab)
    yield* textEdgeChecks(tab)
    yield* projectChecks(tab)
    yield* scaleChecks(session, tab, url, count)
  }))
