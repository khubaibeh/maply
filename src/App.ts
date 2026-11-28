import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { applyAction, EngineAction } from "./components/actions.ts"
import { BottomStrip } from "./components/BottomStrip.ts"
import { Icon, type IconName } from "./components/Icon.ts"
import { LeftPanel } from "./components/LeftPanel.ts"
import { RightPanel } from "./components/RightPanel.ts"
import { TopStrip } from "./components/TopStrip.ts"
import { defaultCanvas, emptyGrid } from "./engine/document.ts"
import { EngineInstance } from "./engine/service.ts"
import { makeElements } from "./engine/testing.ts"
import { Database, Persistence } from "./persistence/service.ts"
import { DocView, ProjectView, SelectionView, viewLayers } from "./queries/views.ts"
import { DrawStage, ReplaceRequest, StageTool, ViewRequest } from "./stage/DrawStage.ts"

const projectKey = "mappd:project"
const themeKey = "mappd:theme"

const Theme = Schema.Literals(["light", "dark"])
type Theme = typeof Theme.Type

const ViewKind = Schema.Literals(["fit", "in", "out", "actual", "selection"])

export const AppMessage = UiSchema.TaggedEnum({
  SucceededOpenWorkspace: { name: Schema.String, total: Schema.Number },
  FailedOpenWorkspace: { reason: Schema.String },
  StartedStage: { mode: Schema.String },
  FinishedTool: {},
  FailedImage: { reason: Schema.String },
  PickedTool: { tool: StageTool },
  RequestedNewProject: { kind: Schema.Literals(["blank", "demo"]) },
  RequestedOpenProject: { project: Schema.String },
  RequestedTheme: { theme: Theme },
  RequestedHelp: {},
  RequestedView: { kind: ViewKind },
  RequestedFocusSelection: {},
  ClickedReplaceImage: { element: Schema.String },
  ClickedDismissToast: {},
  CompletedWaitBeforeDismissal: { id: Schema.Number },
  PressedShortcut: { action: EngineAction },
  PressedEscape: {},
  RequestedTakeOver: {},
  RequestedCancelTakeover: {},
  RequestedSaveCopy: {},
  RequestedReload: {},
  CompletedTakeOver: { kind: Schema.String, reason: Schema.String }
})

const Fresh = Schema.NullOr(Schema.Literals(["blank", "demo", "copy"]))
type Fresh = typeof Fresh.Type

const services = Persistence.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(Database.layer, EngineInstance.layer))
)

const rememberProject = (id: string) =>
  Effect.sync(() => {
    try {
      localStorage.setItem(projectKey, id)
    } catch {
      return
    }
  })

const lastProject = Effect.sync(() => {
  try {
    return localStorage.getItem(projectKey)
  } catch {
    return null
  }
})

export class OpenWorkspace extends Command.Service<OpenWorkspace>()("app/OpenWorkspace", {
  args: { fresh: Fresh, project: Schema.NullOr(Schema.String) },
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const copy = Effect.gen(function*() {
        const document = core.document
        const id = yield* persistence.create({
          name: `${document.name} copy`,
          canvas: document.canvas,
          grid: document.grid,
          elements: document.order.map((key) => document.byId.get(key)!)
        })
        yield* rememberProject(id)
      })
      const create = (count: number) =>
        Effect.gen(function*() {
          const id = yield* persistence.create({
            name: count === 0 ? "Untitled" : `Demo ${count.toLocaleString("en")}`,
            canvas: count === 0 ? defaultCanvas : { ...defaultCanvas, width: 10_000, height: 10_000 },
            grid: emptyGrid,
            elements: count === 0 ? [] : makeElements(count, Date.now() % 1000)
          })
          yield* rememberProject(id)
        })
      const reopen = Effect.gen(function*() {
        const list = yield* persistence.list
        const newest = list.slice().sort((a, b) => b.savedAt - a.savedAt)[0]
        const reopened = newest === undefined ? null : yield* persistence.open(newest.project)
        if (reopened !== null && reopened.kind === "opened") yield* rememberProject(newest!.project)
        else yield* create(0)
      })
      return ({ fresh, project }) =>
        Effect.gen(function*() {
          if (fresh === "blank") yield* create(0)
          else if (fresh === "demo") yield* create(50_000)
          else if (fresh === "copy") yield* copy
          else {
            const target = project ?? (yield* lastProject)
            const opened = target === null ? null : yield* persistence.open(target)
            if (opened !== null && opened.kind === "opened") yield* rememberProject(target!)
            else yield* reopen
          }
          return AppMessage.SucceededOpenWorkspace({ name: core.document.name, total: core.document.byId.size })
        }).pipe(Effect.catch((error) => Effect.succeed(AppMessage.FailedOpenWorkspace({ reason: error.reason }))))
    })
  )
}

export class RunAppAction extends Command.Service<RunAppAction>()("app/RunAppAction", {
  args: { action: EngineAction },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return ({ action }) => Effect.sync(() => applyAction(core, action))
  }))
}

export class ApplyTheme extends Command.Service<ApplyTheme>()("app/ApplyTheme", {
  args: { theme: Theme }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ theme }: { readonly theme: Theme }) =>
    Effect.sync(() => {
      document.documentElement.dataset["theme"] = theme
      try {
        localStorage.setItem(themeKey, theme)
      } catch {
        return
      }
    })
  ))
}

export class WaitBeforeDismissal extends Command.Service<WaitBeforeDismissal>()("app/WaitBeforeDismissal", {
  args: { id: Schema.Number },
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ id }: { readonly id: number }) =>
    Effect.sleep("4 seconds").pipe(Effect.as(AppMessage.CompletedWaitBeforeDismissal({ id })))
  ))
}

export class TakeOver extends Command.Service<TakeOver>()("app/TakeOver", {
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      persistence.takeOver.pipe(
        Effect.map((result) =>
          AppMessage.CompletedTakeOver({ kind: result.kind, reason: result.kind === "failed" ? result.reason : "" })
        )
      )
  }))
}

export class CancelTakeover extends Command.Service<CancelTakeover>()("app/CancelTakeover", {}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () => persistence.cancelTakeover
  }))
}

export class ReloadPage extends Command.Service<ReloadPage>()("app/ReloadPage", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.sync(() => location.reload())))
}

const takeoverText = (kind: string, reason: string): string | null => {
  if (kind === "granted") return "You can edit here now."
  if (kind !== "failed" || reason === "removed") return null
  if (reason === "handoff-failed") return "The other tab could not save, so it kept editing."
  return "Take over did not finish. Try again."
}

export const initialTheme = (): Theme => {
  const set = document.documentElement.dataset["theme"]
  if (set === "light" || set === "dark") return set
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

const tools: ReadonlyArray<{ readonly tool: typeof StageTool.Type; readonly icon: IconName; readonly label: string; readonly key: string }> = [
  { tool: "select", icon: "select", label: "Select", key: "V" },
  { tool: "hand", icon: "hand", label: "Hand", key: "H" },
  { tool: "rect", icon: "rect", label: "Rectangle", key: "R" },
  { tool: "circle", icon: "circle", label: "Circle", key: "O" },
  { tool: "path", icon: "path", label: "Path", key: "P" },
  { tool: "text", icon: "text", label: "Text", key: "T" },
  { tool: "image", icon: "image", label: "Image", key: "I" }
]

const toolKeys: Record<string, typeof StageTool.Type> = {
  v: "select",
  h: "hand",
  r: "rect",
  o: "circle",
  e: "circle",
  p: "path",
  t: "text",
  i: "image"
}

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ initialTheme: Theme }),
  model: Schema.Struct({
    phase: Schema.Literals(["opening", "ready", "failed"]),
    project: Schema.NullOr(Schema.String),
    tool: StageTool,
    theme: Theme,
    help: Schema.Boolean,
    view: Schema.NullOr(ViewRequest),
    replace: Schema.NullOr(ReplaceRequest),
    seq: Schema.Number,
    toast: Schema.NullOr(Schema.Struct({ id: Schema.Number, text: Schema.String })),
    error: Schema.NullOr(Schema.String),
    mode: Schema.String
  }),
  message: AppMessage,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) },
    project: { query: ProjectView, args: () => ({}) }
  }
})

const run = (action: EngineAction) => RunAppAction.make({ action })

const requestView = AppDef.update("RequestedView", ($, { kind }) =>
  $.evolve({ view: { kind, id: $.model.seq + 1 }, seq: (n) => n + 1 }))

const showToast = (text: string) =>
  AppDef.update(($) =>
    $.evolve({ toast: { id: $.model.seq + 1, text }, seq: (n) => n + 1 }).run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
  )

const open = (fresh: Fresh, project: string | null) =>
  AppDef.update(($) =>
    $.evolve({ phase: "opening", tool: "select", error: null }).run(OpenWorkspace.make({ fresh, project }))
  )

export const AppNoDeps = AppDef.make({
  init: ($) =>
    $.set({
      phase: "opening",
      project: null,
      tool: "select",
      theme: $.props.initialTheme,
      help: false,
      view: null,
      replace: null,
      seq: 0,
      toast: null,
      error: null,
      mode: ""
    }).run(OpenWorkspace.make({ fresh: null, project: null })),
  update: {
    SucceededOpenWorkspace: ($) =>
      $.evolve({ phase: "ready", error: null, view: { kind: "fit", id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    FailedOpenWorkspace: ($, { reason }) => $.evolve({ phase: "failed", error: reason }),
    StartedStage: ($, { mode }) => $.evolve({ mode }),
    FinishedTool: ($) => $.evolve({ tool: "select" }),
    FailedImage: ($, { reason }) => $.combine(showToast(reason)),
    PickedTool: ($, { tool }) => $.evolve({ tool }),
    RequestedNewProject: ($, { kind }) => $.combine(open(kind, null)),
    RequestedOpenProject: ($, { project }) => $.combine(open(null, project)),
    RequestedTheme: ($, { theme }) => $.evolve({ theme }).run(ApplyTheme.make({ theme })),
    RequestedHelp: ($) => $.evolve({ help: true }),
    RequestedView: requestView,
    RequestedFocusSelection: ($) =>
      $.evolve({ view: { kind: "selection", id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ClickedReplaceImage: ($, { element }) =>
      $.evolve({ replace: { element, id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ClickedDismissToast: ($) => $.evolve({ toast: null }),
    CompletedWaitBeforeDismissal: ($, { id }) => $.model.toast?.id === id ? $.evolve({ toast: null }) : $.model,
    PressedShortcut: ($, { action }) => $.evolve({}).run(run(action)),
    RequestedTakeOver: ($) => $.evolve({ tool: "select" }).run(TakeOver.make()),
    RequestedCancelTakeover: ($) => $.evolve({}).run(CancelTakeover.make()),
    RequestedSaveCopy: ($) => $.combine(open("copy", null)),
    RequestedReload: ($) => $.evolve({}).run(ReloadPage.make()),
    CompletedTakeOver: ($, { kind, reason }) => {
      const text = takeoverText(kind, reason)
      return text === null ? $.model : $.combine(showToast(text))
    },
    PressedEscape: ($) =>
      $.model.help
        ? $.evolve({ help: false })
        : $.model.tool !== "select"
        ? $.evolve({ tool: "select" })
        : $.evolve({}).run(run(EngineAction.SelectNone()))
  },
  subscriptions: ($) => [
    $.model.phase === "ready" &&
    HtmlSubscription.onDocument("keydown", (key) => {
      if (key.defaultPrevented || key.composing) return undefined
      if (key.key === "Escape") return key.editable ? undefined : AppMessage.PressedEscape()
      if (key.editable || key.modal) return undefined
      const mod = key.ctrl || key.meta
      const lower = key.key.toLowerCase()
      if (mod && !key.alt) {
        if (lower === "z") return AppMessage.PressedShortcut({ action: key.shift ? EngineAction.Redo() : EngineAction.Undo() })
        if (lower === "y") return AppMessage.PressedShortcut({ action: EngineAction.Redo() })
        if (lower === "a") return AppMessage.PressedShortcut({ action: EngineAction.SelectAll() })
        if (lower === "d") return AppMessage.PressedShortcut({ action: EngineAction.Duplicate() })
        return undefined
      }
      if (key.alt) return undefined
      if (key.key === "Delete" || key.key === "Backspace") return AppMessage.PressedShortcut({ action: EngineAction.Remove() })
      if (key.key.startsWith("Arrow")) {
        const step = key.shift ? 10 : 1
        const dx = key.key === "ArrowLeft" ? -step : key.key === "ArrowRight" ? step : 0
        const dy = key.key === "ArrowUp" ? -step : key.key === "ArrowDown" ? step : 0
        return AppMessage.PressedShortcut({ action: EngineAction.MoveBy({ dx, dy, coalesce: "nudge" }) })
      }
      const tool = key.shift ? undefined : toolKeys[lower]
      if (tool !== undefined) return AppMessage.PickedTool({ tool })
      return undefined
    }, { preventDefault: true })
  ],
  view: (h, model) => {
    const doc = h.queries.doc
    const selection = h.queries.selection
    const info = doc._tag === "Success" ? doc.value : null
    const selected = selection._tag === "Success" ? selection.value : null
    const project = h.queries.project
    const status = project._tag === "Success" ? project.value : null
    const lock = model.phase === "ready" ? status?.lock ?? "none" : "none"
    const readOnly = info === null || info.mode !== "ready"
    const tool = readOnly && model.tool !== "hand" ? "select" : model.tool
    const imageSelected = selected !== null && selected.size === 1 && selected.types[0] === "image" && selected.primary !== null
    return h.div.class("root").children(
      h.div.class("shell").children(
        TopStrip(h, {
          props: { theme: model.theme, opening: model.phase === "opening", project: model.project, lock },
          onEmit: {
            RequestedNewProject: ({ kind }) => AppMessage.RequestedNewProject({ kind }),
            RequestedOpenProject: ({ project }) => AppMessage.RequestedOpenProject({ project }),
            RequestedTheme: ({ theme }) => AppMessage.RequestedTheme({ theme }),
            RequestedHelp: () => AppMessage.RequestedHelp(),
            RequestedTakeOver: () => AppMessage.RequestedTakeOver(),
            RequestedCancelTakeover: () => AppMessage.RequestedCancelTakeover(),
            RequestedSaveCopy: () => AppMessage.RequestedSaveCopy(),
            RequestedReload: () => AppMessage.RequestedReload()
          }
        }),
        LeftPanel(h, {
          props: { readOnly },
          onEmit: { RequestedFocusSelection: () => AppMessage.RequestedFocusSelection() }
        }),
        h.main.class("stage-wrap").attr("aria-label", "Canvas").children(
          h.div
            .class("stage")
            .attrs({ role: "application", "aria-label": "Drawing canvas", "aria-roledescription": "canvas" })
            .onMount(
              DrawStage({ tool, view: model.view, replace: model.replace }).pipe(
                Mount.map((report) =>
                  report.kind === "mode"
                    ? AppMessage.StartedStage({ mode: report.mode })
                    : report.kind === "tool-done"
                    ? AppMessage.FinishedTool()
                    : AppMessage.FailedImage({ reason: report.reason })
                )
              )
            ),
          imageSelected && !readOnly &&
            h.div.class("float image-bar").attrs({ role: "toolbar", "aria-label": "Image" }).children(
              h.span.class("label").children("Image"),
              h.button
                .class("btn small")
                .attr("type", "button")
                .on("click", AppMessage.ClickedReplaceImage({ element: selected!.primary! }))
                .children(Icon(h, "replace"), "Replace"),
              h.button
                .class("btn small")
                .attr("type", "button")
                .on("click", AppMessage.RequestedFocusSelection())
                .children(Icon(h, "fit"), "Zoom to")
            ),
          status !== null && status.updating &&
            h.div.class("updating").attr("role", "status").children(
              h.span.class("pulse").attr("aria-hidden", "true"),
              "Updating from the other tab"
            ),
          model.phase === "ready" && info !== null && info.total === 0 && tool === "select" && !readOnly && model.toast === null &&
            h.div.class("stage-hint").children(
              "Press ",
              h.span.class("kbd").children("R"),
              " for a rectangle, ",
              h.span.class("kbd").children("T"),
              " for text, or drop an image here"
            ),
          tool === "path" &&
            h.div.class("stage-hint").children(
              "Click to add points. ",
              h.span.class("kbd").children("↵"),
              " to finish, click the first point to close, ",
              h.span.class("kbd").children("Esc"),
              " to stop"
            ),
          model.phase === "opening" &&
            h.div.class("loading").attr("role", "status").children(
              h.div.class("loading-card").children(
                h.div.class("bar-track").children(h.span),
                h.span("Opening project…")
              )
            ),
          model.phase === "failed" &&
            h.div.class("fatal").attr("role", "alert").children(
              h.div.class("fatal-card").children(
                h.h2("This project could not open"),
                h.p(model.error ?? "Storage is not available."),
                h.div.class("row-line").children(
                  h.button.class("btn solid").attr("type", "button")
                    .on("click", AppMessage.RequestedNewProject({ kind: "blank" })).children("Start a new project")
                )
              )
            ),
          model.toast !== null &&
            h.div.class("toast").attr("role", "alert").children(
              model.toast.text,
              h.button.class("btn small icon-only").attrs({ type: "button", "aria-label": "Dismiss" })
                .on("click", AppMessage.ClickedDismissToast()).children(Icon(h, "close"))
            )
        ),
        h.nav.class("rail").attrs({ "aria-label": "Tools", role: "toolbar", "aria-orientation": "vertical" }).children(
          tools.flatMap((entry, index) => [
            ...(index === 2 ? [h.span.key("sep").class("rail-sep").attr("aria-hidden", "true")] : []),
            h.button
              .key(entry.tool)
              .class("btn")
              .attrs({
                type: "button",
                "aria-pressed": tool === entry.tool ? "true" : "false",
                "aria-label": `${entry.label} (${entry.key})`,
                "data-tip": `${entry.label}  ${entry.key}`,
                "data-tip-side": "left"
              })
              .disabled(entry.tool !== "select" && entry.tool !== "hand" && readOnly)
              .on("click", AppMessage.PickedTool({ tool: entry.tool }))
              .children(Icon(h, entry.icon))
          ])
        ),
        RightPanel(h, { props: { readOnly } }),
        BottomStrip(h, {
          onEmit: { RequestedView: ({ kind }) => AppMessage.RequestedView({ kind }) }
        })
      ),
      h.div.class("too-small").attr("role", "alert").children(
        h.div.class("too-small-card").children(
          Icon(h, "fit"),
          h.h1("Your window is too small"),
          h.p("mappd needs room for its panels and canvas. Make the window bigger or zoom the page out."),
          h.p.children("It needs at least ", h.span.class("mono").children("1100 × 660"), " pixels.")
        )
      )
    )
  }
})

const appLayer = Layer.mergeAll(
  OpenWorkspace.layer,
  RunAppAction.layer,
  ApplyTheme.layer,
  WaitBeforeDismissal.layer,
  TakeOver.layer,
  CancelTakeover.layer,
  ReloadPage.layer,
  ...viewLayers
).pipe(Layer.provideMerge(services))

export const App = Component.provide(AppNoDeps, [appLayer], {
  onFailure: () => AppMessage.FailedOpenWorkspace({ reason: "Storage is not available in this browser." })
})
