import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { EngineInstance } from "../engine/service.ts"
import { ClipboardStore, systemClip } from "../stage/clipboard.ts"
import { CameraView, DocView, SaveView, type SaveState, SelectionView } from "../queries/views.ts"
import { zoomLabel } from "../stage/camera.ts"
import { ShowCursor } from "../stage/pointer.ts"
import { applyAction } from "../engine/actions.ts"
import { EngineAction } from "./engineAction.ts"
import { Icon } from "./Icon.ts"

export class RunStripAction extends Command.Service<RunStripAction>()("app/RunStripAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    const clip = systemClip(core, yield* ClipboardStore)
    return ({ action }) => Effect.sync(() => applyAction(core, action, clip))
  }))
}

const ViewKind = Schema.Literals(["fit", "in", "out", "actual"])

export const BottomStripMessage = UiSchema.TaggedEnum({
  ClickedZoom: { kind: ViewKind },
  ClickedSnap: {}
})

export const BottomStripEvents = UiSchema.TaggedEnum({
  RequestedView: { kind: ViewKind }
})

const saveText: Record<SaveState, string> = {
  none: "Not saved",
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Unsaved changes",
  "read-only": "Read only",
  failed: "Save failed"
}

const BottomStripDef = Html.component({
  name: "BottomStrip",
  model: Schema.Struct({ ready: Schema.Boolean }),
  message: BottomStripMessage,
  events: BottomStripEvents,
  queries: {
    camera: { query: CameraView, args: () => ({}) },
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) },
    save: { query: SaveView, args: () => ({}) }
  }
})

export const BottomStripNoDeps = BottomStripDef.make({
  init: () => ({ ready: true }),
  update: {
    ClickedZoom: ($, { kind }) => $.evolve({}).emit(BottomStripEvents.RequestedView({ kind })),
    ClickedSnap: ($) => {
      const doc = $.queries.doc
      if (doc._tag !== "Success") return $.model
      return $.evolve({}).run(RunStripAction.make({ action: EngineAction.Snap({ on: !doc.value.snap }) }))
    }
  },
  view: (h) => {
    const camera = h.queries.camera
    const doc = h.queries.doc
    const selection = h.queries.selection
    const save = h.queries.save
    const zoom = camera._tag === "Success" ? camera.value.zoom : 1
    const info = doc._tag === "Success" ? doc.value : null
    const selected = selection._tag === "Success" ? selection.value.size : 0
    const state: SaveState = save._tag === "Success" ? save.value : "none"
    const snap = info?.snap ?? true
    const percent = zoomLabel(zoom)
    return h.footer.class("bottom").attr("aria-label", "Status").children(
      h.button
        .class("btn icon-only")
        .attrs({ type: "button", "aria-label": "Zoom out", "data-tip": "Zoom out  −", "data-tip-side": "up-start" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "out" }))
        .children(Icon(h, "minus")),
      h.button
        .class("btn zoom-value")
        .attrs({ type: "button", "aria-label": `Zoom ${percent}, reset to 100%`, "data-tip": "Actual size  ⇧0", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "actual" }))
        .children(percent),
      h.button
        .class("btn icon-only")
        .attrs({ type: "button", "aria-label": "Zoom in", "data-tip": "Zoom in  +", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "in" }))
        .children(Icon(h, "plus")),
      h.button
        .class("btn icon-only")
        .attrs({ type: "button", "aria-label": "Zoom to fit", "data-tip": "Fit canvas  ⇧1", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "fit" }))
        .children(Icon(h, "fit")),
      h.span.class("sep").attr("aria-hidden", "true"),
      h.span
        .class("cursor mono")
        .attrs({ "aria-hidden": "true", "data-idle": "true" })
        .onMount(ShowCursor())
        .children(h.span.children("x ", h.b.attr("data-axis", "x").children("–")), h.span.children("y ", h.b.attr("data-axis", "y").children("–"))),
      h.span.class("grow"),
      h.span.class("counts").attr("aria-live", "polite").children(
        h.b.class("mono").children((info?.total ?? 0).toLocaleString("en")),
        info?.total === 1 ? " element" : " elements",
        selected > 0 && " · ",
        selected > 0 && h.b.class("mono").children(selected.toLocaleString("en")),
        selected > 0 && " selected"
      ),
      h.span.class("sep").attr("aria-hidden", "true"),
      h.button
        .class("btn")
        .attrs({ type: "button", "aria-pressed": snap ? "true" : "false", "data-tip": snap ? "Snapping on" : "Snapping off", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedSnap())
        .children(Icon(h, "magnet"), "Snap"),
      h.span.class("sep").attr("aria-hidden", "true"),
      h.span.class("save").attrs({ "data-state": state, role: "status" }).children(saveText[state])
    )
  }
})

export const BottomStrip = Component.provide(BottomStripNoDeps, [RunStripAction.layer])
