import { Component } from "@effect/ui"
import { Layer } from "effect"
import {
  AppMessage,
  AppNoDeps,
  ApplyTheme,
  CancelTakeover,
  OpenWorkspace,
  ReloadPage,
  RunAppAction,
  SaveNow,
  TakeOver,
  WaitBeforeDismissal
} from "./App.ts"
import { EngineActions } from "./components/engineAction.ts"
import { EngineInstance } from "./engine/service.ts"
import { Database, Persistence } from "./persistence/service.ts"
import { viewLayers } from "./queries/views.ts"
import { ClipboardStore } from "./stage/clipboard.ts"
import { PointerFeed } from "./stage/pointer.ts"

const blockedNotice = (waiting: boolean): void => {
  document.getElementById("blocked-notice")?.remove()
  if (!waiting) return
  const notice = document.createElement("div")
  notice.id = "blocked-notice"
  notice.className = "toast boot"
  notice.setAttribute("role", "status")
  notice.textContent = "An older tab of this app holds the storage. Close or reload it to continue."
  document.body.append(notice)
}

const services = Layer.mergeAll(Persistence.layer, EngineActions.layer).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.suspend(() => Database.layerWith({ factory: indexedDB, name: "mappd", blocked: blockedNotice })),
      EngineInstance.layer,
      PointerFeed.layer,
      ClipboardStore.layer
    )
  )
)

const appLayer = Layer.mergeAll(
  OpenWorkspace.layer,
  RunAppAction.layer,
  ApplyTheme.layer,
  WaitBeforeDismissal.layer,
  SaveNow.layer,
  TakeOver.layer,
  CancelTakeover.layer,
  ReloadPage.layer,
  ...viewLayers
).pipe(Layer.provideMerge(services))

export const App = Component.provide(AppNoDeps, [appLayer], {
  onFailure: () => AppMessage.FailedOpenWorkspace({ reason: "Storage is not available in this browser." })
})
