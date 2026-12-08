import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { DocView, SaveView, type SaveState, SelectionView, ZoomView } from "../queries/views.ts"
import { zoomLabel } from "../stage/camera/camera.ts"
import { ShowCursor } from "../stage/input/pointer.ts"
import { EngineAction, EngineActions } from "./engineAction.ts"
import { Icon } from "./Icon.ts"
import { combo, shiftKey } from "../ui/keys.ts"
import { btn, num, sep, type Parts } from "../ui/styles.ts"

const bottomFirst: Parts = { first: "first:-ml-1" }

const bottomZoomValue: Parts = {
  mark: "zoom-value",
  h: "h-6",
  fs: "text-sm",
  minw: "min-w-[46px]",
  px: "px-1",
  color: "text-text",
  fw: "font-normal",
  fx: "[font-feature-settings:'tnum','zero','cv11']",
}

const bottomSnap: Parts = {
  mark: "snap",
  h: "h-6",
  fs: "text-sm",
  px: "px-2",
  color: "text-text-2",
}

export class RunStripAction extends Command.Service<RunStripAction>()("app/RunStripAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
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
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) },
    save: { query: SaveView, args: () => ({}) },
    zoom: { query: ZoomView, args: () => ({}) }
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
    const zoomInfo = h.queries.zoom
    const doc = h.queries.doc
    const selection = h.queries.selection
    const save = h.queries.save
    const zoom = zoomInfo._tag === "Success" ? zoomInfo.value.zoom : 1
    const info = doc._tag === "Success" ? doc.value : null
    const selected = selection._tag === "Success" ? selection.value.size : 0
    const state: SaveState = save._tag === "Success" ? save.value : "none"
    const snap = info?.snap ?? true
    const percent = zoomLabel(zoom)
    return h.footer.class("bottom [grid-area:bottom] flex items-center gap-0.5 px-3 bg-chrome text-text-2 text-sm whitespace-nowrap").attr("aria-label", "Status").children(
      h.button
        .class(btn({ size: "small", icon: true }, bottomFirst))
        .attrs({ type: "button", "aria-label": "Zoom out", "data-tip": "Zoom out  −", "data-tip-side": "up-start" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "out" }))
        .children(Icon(h, "minus")),
      h.button
        .class(btn({}, bottomZoomValue))
        .attrs({ type: "button", "aria-label": `Zoom ${percent}, reset to 100%`, "data-tip": `Actual size  ${combo(shiftKey, "0")}`, "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "actual" }))
        .children(percent),
      h.button
        .class(btn({ size: "small", icon: true }, bottomFirst))
        .attrs({ type: "button", "aria-label": "Zoom in", "data-tip": "Zoom in  +", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "in" }))
        .children(Icon(h, "plus")),
      h.button
        .class(btn({ size: "small", icon: true }, bottomFirst))
        .attrs({ type: "button", "aria-label": "Zoom to fit", "data-tip": `Fit canvas  ${combo(shiftKey, "1")}`, "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedZoom({ kind: "fit" }))
        .children(Icon(h, "fit")),
      h.span.class(sep({ mx: "mx-1.5" })).attr("aria-hidden", "true"),
      h.span
        .class(`cursor inline-block min-w-[12ch] text-text-2 whitespace-nowrap data-[idle=true]:invisible ${num()}`)
        .attrs({ "aria-hidden": "true", "data-idle": "true" })
        .onMount(ShowCursor())
        .children("–"),
      h.span.class("grow flex-1"),
      h.span.class("counts px-1 text-text-2 [&_b]:text-text-2 [&_b]:font-normal").attr("aria-live", "polite").children(
        (info?.total ?? 0) === 0 ? "Empty" : h.b.class(num()).children((info?.total ?? 0).toLocaleString("en")),
        (info?.total ?? 0) === 0 ? "" : info?.total === 1 ? " element" : " elements",
        selected > 0 && " · ",
        selected > 0 && h.b.class(num()).children(selected.toLocaleString("en")),
        selected > 0 && " selected"
      ),
      h.span.class(sep({ mx: "mx-1.5" })).attr("aria-hidden", "true"),
      h.button
        .class(btn({}, bottomSnap))
        .attrs({ type: "button", "aria-pressed": snap ? "true" : "false", "data-tip": snap ? "Snapping on" : "Snapping off", "data-tip-side": "up" })
        .on("click", BottomStripMessage.ClickedSnap())
        .children(Icon(h, "magnet"), "Snap"),
      h.span.class(sep({ mx: "mx-1.5" })).attr("aria-hidden", "true"),
      h.span.class("save inline-flex items-center gap-1.5 min-w-16 pl-1 text-muted before:content-[''] before:flex-none before:size-1.5 before:rounded-[50%] before:bg-muted data-[state=saved]:before:bg-ok data-[state=saving]:before:bg-accent data-[state=saving]:before:animate-[pulse_0.9s_ease-in-out_infinite] data-[state=unsaved]:before:bg-warn data-[state=failed]:text-bad data-[state=failed]:before:bg-bad").attrs({ "data-state": state, role: "status" }).children(saveText[state])
    )
  }
})

export const BottomStrip = Component.provide(BottomStripNoDeps, [RunStripAction.layer])
