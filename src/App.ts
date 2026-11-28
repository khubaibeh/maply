import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema, Stream } from "effect"
import { defaultCanvas, emptyGrid } from "./engine/document.ts"
import { addElements, removeElements } from "./engine/edits.ts"
import { EngineInstance } from "./engine/service.ts"
import { makeElements } from "./engine/testing.ts"
import { Database, Persistence } from "./persistence/service.ts"
import { DrawStage } from "./stage/DrawStage.ts"

const projectKey = "mappd:project"

const SaveState = Schema.Literals(["saved", "saving", "unsaved", "read-only", "none"])

export const AppMessage = UiSchema.TaggedEnum({
  SucceededOpenWorkspace: { name: Schema.String, total: Schema.Number },
  FailedOpenWorkspace: { reason: Schema.String },
  ClickedAddRect: {},
  ClickedAddText: {},
  ClickedDelete: {},
  ClickedUndo: {},
  ClickedRedo: {},
  ClickedDemo: {},
  ClickedBlank: {},
  ChangedSaveState: { state: SaveState, total: Schema.Number },
  StartedStage: { mode: Schema.String }
})

const Edit = Schema.Literals(["rect", "text", "delete", "undo", "redo"])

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
  args: { fresh: Schema.NullOr(Schema.Literals(["blank", "demo"])) },
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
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
      return ({ fresh }) =>
        Effect.gen(function*() {
          if (fresh === "blank") yield* create(0)
          else if (fresh === "demo") yield* create(50_000)
          else {
            const last = yield* lastProject
            const opened = last === null ? null : yield* persistence.open(last)
            if (opened === null || opened.kind !== "opened") {
              const list = yield* persistence.list
              const newest = list.slice().sort((a, b) => b.savedAt - a.savedAt)[0]
              const reopened = newest === undefined ? null : yield* persistence.open(newest.project)
              if (reopened !== null && reopened.kind === "opened") yield* rememberProject(newest!.project)
              else yield* create(0)
            }
          }
          return AppMessage.SucceededOpenWorkspace({ name: core.document.name, total: core.document.byId.size })
        }).pipe(Effect.catch((error) => Effect.succeed(AppMessage.FailedOpenWorkspace({ reason: error.reason }))))
    })
  )
}

export class RunEdit extends Command.Service<RunEdit>()("app/RunEdit", {
  args: { edit: Edit }
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const core = yield* EngineInstance
      return ({ edit }) =>
        Effect.sync(() => {
          const view = core.camera
          const x = view.x + 80 / view.zoom
          const y = view.y + 80 / view.zoom
          const base = { locked: false, visible: true }
          switch (edit) {
            case "rect":
              core.run(addElements([{
                ...base,
                type: "rect",
                name: "rect",
                x,
                y,
                width: 160,
                height: 100,
                fill: "#7aa2ff",
                stroke: "#1f3b8a",
                strokeWidth: 2,
                bindable: true
              }]))
              return
            case "text":
              core.run(addElements([{
                ...base,
                type: "text",
                name: "text",
                x,
                y,
                width: 220,
                height: 40,
                text: "Text",
                fontSize: 24,
                fill: "#1d2230",
                bindable: false
              }]))
              return
            case "delete":
              core.run(removeElements())
              return
            case "undo":
              core.undo()
              return
            case "redo":
              core.redo()
              return
          }
        })
    })
  )
}

const saveStates = Stream.tick("500 millis").pipe(
  Stream.mapEffect(() =>
    Effect.gen(function*() {
      const persistence = yield* Persistence
      const core = yield* EngineInstance
      const status = persistence.status()
      const state = status.project === null
        ? "none" as const
        : status.state !== "owner"
        ? "read-only" as const
        : status.saving
        ? "saving" as const
        : status.dirty
        ? "unsaved" as const
        : "saved" as const
      return AppMessage.ChangedSaveState({ state, total: core.document.byId.size })
    })
  ),
  Stream.changes
)

const AppDef = Html.component({
  name: "App",
  model: Schema.Struct({
    phase: Schema.Literals(["opening", "ready", "failed"]),
    name: Schema.String,
    total: Schema.Number,
    save: SaveState,
    mode: Schema.String,
    error: Schema.NullOr(Schema.String)
  }),
  message: AppMessage
})

const edit = (kind: typeof Edit.Type) => RunEdit.make({ edit: kind })

export const AppNoDeps = AppDef.make({
  init: ($) =>
    $.set({ phase: "opening", name: "", total: 0, save: "none", mode: "", error: null })
      .run(OpenWorkspace.make({ fresh: null })),
  update: {
    SucceededOpenWorkspace: ($, { name, total }) => $.evolve({ phase: "ready", name, total, error: null }),
    FailedOpenWorkspace: ($, { reason }) => $.evolve({ phase: "failed", error: reason }),
    ClickedAddRect: ($) => $.model.phase === "ready" ? $.evolve({}).run(edit("rect")) : $.model,
    ClickedAddText: ($) => $.model.phase === "ready" ? $.evolve({}).run(edit("text")) : $.model,
    ClickedDelete: ($) => $.evolve({}).run(edit("delete")),
    ClickedUndo: ($) => $.evolve({}).run(edit("undo")),
    ClickedRedo: ($) => $.evolve({}).run(edit("redo")),
    ClickedDemo: ($) => $.evolve({ phase: "opening" }).run(OpenWorkspace.make({ fresh: "demo" })),
    ClickedBlank: ($) => $.evolve({ phase: "opening" }).run(OpenWorkspace.make({ fresh: "blank" })),
    ChangedSaveState: ($, { state, total }) => $.evolve({ save: state, total }),
    StartedStage: ($, { mode }) => $.evolve({ mode })
  },
  subscriptions: () => [Subscription.make("save-state", null, () => saveStates)],
  view: (h, model) =>
    h.div.class("app").children(
      h.header.class("bar").children(
        h.strong.class("brand").children("mappd"),
        h.span.class("name").children(model.phase === "opening" ? "Opening…" : model.name),
        h.span.class("count").children(`${model.total.toLocaleString("en")} elements`),
        h.span.class(`save save-${model.save}`).children(
          model.save === "none" ? "" : model.save === "unsaved" ? "Unsaved" : model.save === "saving" ? "Saving…" :
          model.save === "read-only" ? "Read only" : "Saved"
        ),
        h.span.class("spacer"),
        h.button.on("click", AppMessage.ClickedAddRect()).children("Rectangle"),
        h.button.on("click", AppMessage.ClickedAddText()).children("Text"),
        h.button.on("click", AppMessage.ClickedDelete()).children("Delete"),
        h.button.on("click", AppMessage.ClickedUndo()).children("Undo"),
        h.button.on("click", AppMessage.ClickedRedo()).children("Redo"),
        h.button.on("click", AppMessage.ClickedBlank()).children("New"),
        h.button.on("click", AppMessage.ClickedDemo()).children("50k demo")
      ),
      model.error !== null && h.p.class("error").attr("role", "alert").children(model.error),
      h.main.class("stage").onMount(DrawStage().pipe(Mount.map((mode) => AppMessage.StartedStage({ mode }))))
    )
})

export const App = Component.provide(
  AppNoDeps,
  [
    OpenWorkspace.layer.pipe(Layer.provide(services)),
    RunEdit.layer.pipe(Layer.provide(services)),
    services
  ],
  {
    onFailure: () => AppMessage.FailedOpenWorkspace({ reason: "Storage is not available in this browser." })
  }
)
