import { Component } from "@effect/ui"
import { Cause, Layer, Option } from "effect"
import {
  AppMessage,
  AppNoDeps,
  ApplyTheme,
  CancelTakeover,
  CheckExportNames,
  OpenFile,
  OpenWorkspace,
  ReloadPage,
  FocusSearch,
  HoldBoot,
  RunAppAction,
  SaveNow,
  SavePanel,
  TakeOver,
  WaitBeforeDismissal,
  toastClass
} from "./App.ts"
import { EngineActions } from "./components/engineAction.ts"
import { EngineInstance } from "./engine/service.ts"
import { LocksUnavailable } from "./persistence/ownership.ts"
import { Database, Persistence } from "./persistence/service.ts"
import { viewLayers } from "./queries/views.ts"
import { ClipboardStore } from "./stage/input/clipboard.ts"
import { PointerFeed } from "./stage/input/pointer.ts"
import { setupText } from "./ui/text.ts"

const blockedNotice = (waiting: boolean): void => {
  document.getElementById("blocked-notice")?.remove()
  if (!waiting) return
  const notice = document.createElement("div")
  notice.id = "blocked-notice"
  notice.className = toastClass({ boot: true })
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
  OpenFile.layer,
  RunAppAction.layer,
  ApplyTheme.layer,
  SavePanel.layer,
  WaitBeforeDismissal.layer,
  SaveNow.layer,
  CheckExportNames.layer,
  TakeOver.layer,
  CancelTakeover.layer,
  ReloadPage.layer,
  FocusSearch.layer,
  HoldBoot.layer,
  ...viewLayers
).pipe(Layer.provideMerge(services))

const setupReason = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.findErrorOption(cause)
  return Option.isSome(error) && error.value instanceof LocksUnavailable ? setupText.locks : setupText.storage
}

export const App = Component.provide(AppNoDeps, [appLayer], {
  onFailure: (failure: { readonly cause: Cause.Cause<unknown> }) =>
    AppMessage.FailedOpenWorkspace({ reason: setupReason(failure.cause) })
})
