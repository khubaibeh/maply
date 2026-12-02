import { Command, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlFiles, HtmlSubscription } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { EngineAction, EngineActions } from "./components/engineAction.ts"
import { BottomStrip } from "./components/BottomStrip.ts"
import { Icon, type IconName } from "./components/Icon.ts"
import { ProjectsDialog } from "./components/projects/ProjectsDialog.ts"
import { shortcut, type Shortcut, ViewKind } from "./components/shortcuts.ts"
import { menuActions, StageMenu } from "./components/StageMenu.ts"
import { comboLabel, comboParts, pressedCode, shortcutGroups } from "./ui/keys.ts"
import { AssignKeys } from "./components/panels/AssignKeys.ts"
import { LeftPanel } from "./components/panels/LeftPanel.ts"
import { NamesView } from "./components/names/NamesView.ts"
import { TipLayer } from "./components/Tips.ts"
import { RightPanel } from "./components/panels/RightPanel.ts"
import { TopStrip } from "./components/TopStrip.ts"
import { EngineInstance } from "./engine/service.ts"
import { loadNotes, loadNotice, saveText, storageText, takeoverText, transferText } from "./ui/text.ts"
import { saveProblems } from "./persistence/scheduler.ts"
import { Persistence } from "./persistence/service.ts"
import { takeoverProblems } from "./persistence/takeover.ts"
import { adoptProject, makeWorkspace } from "./persistence/workspace.ts"
import { loadStarryNight } from "./demos/starryNight.ts"
import { readProjectFile } from "./transfer/openFile.ts"
import { snapshotProject } from "./transfer/projectFile.ts"
import { idProblemOrder, idProblems } from "./transfer/svgExport.ts"
import { ExportArea, FileRequest } from "./stage/fileActions.ts"
import { DocView, PointsView, ProjectView, SelectionView } from "./queries/views.ts"
import { ContinueRequest, DrawStage, DropRequest, PasteRequest, ReplaceRequest, StageTool, ViewRequest } from "./stage/DrawStage.ts"

const themeKey = "mappd:theme"

const Theme = Schema.Literals(["light", "dark"])
type Theme = typeof Theme.Type

const IdCounts = Schema.Struct({
  empty: Schema.Number,
  spaces: Schema.Number,
  reserved: Schema.Number,
  duplicate: Schema.Number,
  invalid: Schema.Number
})

export const AppMessage = UiSchema.TaggedEnum({
  SucceededOpenWorkspace: { name: Schema.String, total: Schema.Number, repaired: Schema.Number, notes: Schema.Array(Schema.String) },
  FailedOpenWorkspace: { reason: Schema.String },
  KeptOpenProject: { reason: Schema.String },
  FinishedTool: {},
  Noticed: { text: Schema.String },
  RequestedAssignKeys: {},
  ClosedAssignKeys: { text: Schema.NullOr(Schema.String) },
  PickedTool: { tool: StageTool },
  LockedTool: { tool: StageTool },
  RequestedImageFile: {},
  RequestedContinue: {},
  RequestedNewProject: { kind: Schema.Literals(["blank", "demo", "starry-night"]) },
  RequestedOpenProject: { project: Schema.String },
  RequestedTheme: { theme: Theme },
  RequestedHelp: {},
  RequestedView: { kind: ViewKind },
  RequestedFocusSelection: {},
  RevealedListRow: {},
  OpenedListMenu: {},
  ClickedReplaceImage: { element: Schema.String },
  ClickedCropImage: { element: Schema.String },
  ClickedDismissToast: {},
  CompletedWaitBeforeDismissal: { id: Schema.Number },
  PressedShortcut: { action: EngineAction },
  PressedEscape: {},
  RequestedTakeOver: {},
  RequestedCancelTakeover: {},
  RequestedSaveCopy: {},
  RequestedReload: {},
  CompletedTakeOver: {
    kind: Schema.Literals(["granted", "cancelled", "failed", "declined"]),
    reason: Schema.NullOr(Schema.Literals(takeoverProblems))
  },
  ClosedHelp: {},
  RequestedAllProjects: {},
  RequestedDeleteProject: {},
  ClosedProjects: {},
  DeletedOpenProject: { name: Schema.String },
  PressedSave: {},
  CompletedSave: { problem: Schema.NullOr(Schema.Literals(saveProblems)) },
  PressedToggle: { field: Schema.Literals(["locked", "visible"]) },
  OpenedStageMenu: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number },
  ClickedStageMenuItem: { item: Schema.String },
  PressedOutsideStageMenu: {},
  RequestedOpenFile: {},
  PickedOpenFile: { files: Schema.Array(Schema.instanceOf(File)) },
  DroppedProjectFile: { file: Schema.instanceOf(File) },
  SucceededOpenFile: { token: Schema.Number, name: Schema.String, total: Schema.Number, repaired: Schema.Number, notes: Schema.Array(Schema.String) },
  FailedOpenFile: { token: Schema.Number, reason: Schema.String },
  LostOpenProject: { token: Schema.Number, reason: Schema.String },
  ClickedCancelOpenFile: {},
  RequestedImportSvg: {},
  RequestedDownloadProject: {},
  RequestedExportSvg: {},
  ClickedExportArea: { area: ExportArea },
  ClickedExportBackground: {},
  ClickedExportSvg: {},
  CheckedExportNames: { counts: IdCounts },
  ClickedExportAnyway: {},
  ClickedShowNameIssues: {},
  ClosedExportDialog: {},
  RequestedScreen: { screen: Schema.Literals(["canvas", "names"]) },
  ToggledScreen: {},
  RequestedRow: { index: Schema.Number },
  ShowedElements: {}
})

const Fresh = Schema.NullOr(Schema.Literals(["blank", "demo", "copy", "starry-night"]))
type Fresh = typeof Fresh.Type

export class OpenWorkspace extends Command.Service<OpenWorkspace>()("app/OpenWorkspace", {
  args: { fresh: Fresh, project: Schema.NullOr(Schema.String) },
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const open = makeWorkspace(yield* Persistence, yield* EngineInstance, loadStarryNight)
      return ({ fresh, project }) =>
        open(fresh, project).pipe(
          Effect.map((opened) => AppMessage.SucceededOpenWorkspace(opened)),
          Effect.catch((error) =>
            Effect.succeed(
              error.reason === "unsaved" || error.reason === "not-created"
                ? AppMessage.KeptOpenProject({ reason: storageText[error.reason] })
                : AppMessage.FailedOpenWorkspace({ reason: storageText[error.reason] })
            )
          )
        )
    })
  )
}

export class OpenFile extends Command.Service<OpenFile>()("app/OpenFile", {
  args: { file: Schema.instanceOf(File), token: Schema.Number },
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const persistence = yield* Persistence
      const adopt = adoptProject(persistence, yield* EngineInstance)
      const hasImage = (hash: string) => persistence.getBlob(hash).pipe(Effect.map((record) => record !== null))
      return ({ file, token }) =>
        readProjectFile(file, hasImage).pipe(
          Effect.flatMap((parsed) =>
            Effect.uninterruptible(adopt(parsed)).pipe(
              Effect.map((opened) => AppMessage.SucceededOpenFile({ token, ...opened, repaired: parsed.repaired, notes: loadNotes(parsed.named, parsed.gridNotices) })),
              Effect.catch((error) =>
                Effect.succeed(
                  error.reason === "not-created"
                    ? AppMessage.FailedOpenFile({ token, reason: storageText[error.reason] })
                    : AppMessage.LostOpenProject({ token, reason: storageText[error.reason] })
                )
              )
            )
          ),
          Effect.catch((error) => Effect.succeed(AppMessage.FailedOpenFile({ token, reason: transferText(error) })))
        )
    })
  )
}

export class RunAppAction extends Command.Service<RunAppAction>()("app/RunAppAction", {
  args: { action: EngineAction },
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

export class ApplyTheme extends Command.Service<ApplyTheme>()("app/ApplyTheme", {
  args: { theme: Theme }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ theme }: { readonly theme: Theme }) =>
    Effect.sync(() => {
      document.documentElement.dataset["theme"] = theme
    }).pipe(Effect.andThen(Effect.ignore(Effect.try(() => localStorage.setItem(themeKey, theme)))))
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
          AppMessage.CompletedTakeOver({ kind: result.kind, reason: result.kind === "failed" ? result.reason : null })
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

export class CheckExportNames extends Command.Service<CheckExportNames>()("app/CheckExportNames", {
  success: AppMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const core = yield* EngineInstance
    return () =>
      Effect.sync(() => {
        core.settle()
        return AppMessage.CheckedExportNames({ counts: idProblems(snapshotProject(core.document, null).shapes) })
      })
  }))
}

export class SaveNow extends Command.Service<SaveNow>()("app/SaveNow", {
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      persistence.flush.pipe(
        Effect.map((result) =>
          AppMessage.CompletedSave({ problem: result.kind === "failed" ? result.reason : null })
        )
      )
  }))
}

export class ReloadPage extends Command.Service<ReloadPage>()("app/ReloadPage", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.sync(() => location.reload())))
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

const shortcutMessage = (found: Shortcut): typeof AppMessage.Type => {
  switch (found.kind) {
    case "view":
      return AppMessage.RequestedView({ kind: found.view })
    case "edit":
      return AppMessage.PressedShortcut({ action: found.action })
    case "toggle":
      return AppMessage.PressedToggle({ field: found.field })
    case "help":
      return AppMessage.RequestedHelp()
    case "tool":
      return AppMessage.PickedTool({ tool: found.tool })
    case "screen":
      return AppMessage.ToggledScreen()
  }
}

const namesShortcut = (found: Shortcut): boolean =>
  found.kind === "screen" || found.kind === "help" ||
  (found.kind === "edit" && (found.action._tag === "Undo" || found.action._tag === "Redo"))

const exportAreas: ReadonlyArray<{ readonly area: ExportArea; readonly label: string }> = [
  { area: "canvas", label: "Canvas frame" },
  { area: "selection", label: "Selection" },
  { area: "content", label: "All content" }
]

const idProblemText: Record<(typeof idProblemOrder)[number], string> = {
  empty: "with no name",
  spaces: "with spaces in the name",
  reserved: "with a name that starts with mappd-",
  duplicate: "that share a name",
  invalid: "with a character SVG forbids"
}

const lockable = (tool: typeof StageTool.Type): boolean => tool !== "select" && tool !== "hand"

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ initialTheme: Theme, demo: Schema.NullOr(Schema.Literal("starry-night")) }),
  model: Schema.Struct({
    phase: Schema.Literals(["opening", "ready", "failed"]),
    project: Schema.NullOr(Schema.String),
    tool: StageTool,
    toolLock: Schema.Boolean,
    theme: Theme,
    help: Schema.Boolean,
    projects: Schema.NullOr(Schema.Literals(["all", "delete"])),
    view: Schema.NullOr(ViewRequest),
    replace: Schema.NullOr(ReplaceRequest),
    paste: Schema.NullOr(PasteRequest),
    pen: Schema.NullOr(ContinueRequest),
    drop: Schema.NullOr(DropRequest),
    pick: Schema.NullOr(DropRequest),
    file: Schema.NullOr(FileRequest),
    importing: Schema.NullOr(Schema.Struct({ token: Schema.Number, name: Schema.String })),
    exporting: Schema.NullOr(Schema.Struct({ area: ExportArea, transparent: Schema.Boolean, warn: Schema.NullOr(IdCounts) })),
    issues: Schema.NullOr(Schema.Number),
    assigning: Schema.Boolean,
    reveal: Schema.NullOr(Schema.Number),
    seq: Schema.Number,
    toast: Schema.NullOr(Schema.Struct({ id: Schema.Number, text: Schema.String })),
    error: Schema.NullOr(Schema.String),
    menu: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number })),
    screen: Schema.Literals(["canvas", "names"]),
    locate: Schema.NullOr(Schema.Struct({ index: Schema.Number, id: Schema.Number }))
  }),
  message: AppMessage,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    selection: { query: SelectionView, args: () => ({}) },
    project: { query: ProjectView, args: () => ({}) },
    points: { query: PointsView, args: () => ({}) }
  }
})

const run = (action: EngineAction) => RunAppAction.make({ action })

const requestView = AppDef.update("RequestedView", ($, { kind }) =>
  $.evolve({ view: { kind, id: $.model.seq + 1 }, seq: (n) => n + 1 }))

const showToast = (text: string) =>
  AppDef.update(($) =>
    $.evolve({ toast: { id: $.model.seq + 1, text }, seq: (n) => n + 1 }).run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
  )

const reopenAfterDelete = (name: string) =>
  AppDef.update(($) =>
    $.evolve({
      projects: null,
      phase: "opening",
      tool: "select",
      toolLock: false,
      error: null,
      toast: { id: $.model.seq + 1, text: `Deleted “${name}”.` },
      drop: { id: $.model.seq + 1 },
      seq: (n) => n + 1
    })
      .run(OpenWorkspace.make({ fresh: null, project: null }))
      .run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
  )

const open = (fresh: Fresh, project: string | null) =>
  AppDef.update(($) =>
    $.evolve({
      phase: "opening",
      tool: "select",
      toolLock: false,
      error: null,
      projects: null,
      drop: { id: $.model.seq + 1 },
      seq: (n) => n + 1
    }).run(OpenWorkspace.make({ fresh, project }))
  )

const startOpenFile = (file: File) =>
  AppDef.update(($) =>
    $.evolve({ importing: { token: $.model.seq + 1, name: file.name }, projects: null, seq: (n) => n + 1 })
      .run(OpenFile.make({ file, token: $.model.seq + 1 }))
  )

const fileRequest = (kind: FileRequest["kind"], area: ExportArea, transparent: boolean) =>
  AppDef.update(($) => $.evolve({ file: { kind, area, transparent, id: $.model.seq + 1 }, exporting: null, seq: (n) => n + 1 }))

export const AppNoDeps = AppDef.make({
  init: ($) =>
    $.set({
      phase: "opening",
      project: null,
      tool: "select",
      toolLock: false,
      theme: $.props.initialTheme,
      help: false,
      projects: null,
      view: null,
      replace: null,
      paste: null,
      pen: null,
      drop: null,
      pick: null,
      file: null,
      importing: null,
      exporting: null,
      issues: null,
      assigning: false,
      reveal: null,
      seq: 0,
      toast: null,
      error: null,
      menu: null,
      screen: "canvas",
      locate: null
    }).run(OpenWorkspace.make({ fresh: $.props.demo, project: null })),
  update: {
    SucceededOpenWorkspace: ($, { repaired, notes }) =>
      loadNotice(repaired, notes) === null
        ? $.evolve({ phase: "ready", error: null, view: { kind: "open", id: $.model.seq + 1 }, seq: (n) => n + 1 })
        : $.evolve({
          phase: "ready",
          error: null,
          view: { kind: "open", id: $.model.seq + 1 },
          toast: { id: $.model.seq + 2, text: loadNotice(repaired, notes) ?? "" },
          seq: (n) => n + 2
        }).run(WaitBeforeDismissal.make({ id: $.model.seq + 2 })),
    FailedOpenWorkspace: ($, { reason }) => $.evolve({ phase: "failed", error: reason }),
    KeptOpenProject: ($, { reason }) =>
      $.evolve({ phase: "ready", error: null, toast: { id: $.model.seq + 1, text: reason }, seq: (n) => n + 1 })
        .run(WaitBeforeDismissal.make({ id: $.model.seq + 1 })),
    FinishedTool: ($) => $.model.toolLock ? $.evolve({}) : $.evolve({ tool: "select" }),
    Noticed: ($, { text }) => $.combine(showToast(text)),
    RequestedAssignKeys: ($) =>
      $.evolve({ assigning: true, screen: "canvas", menu: null }).run(run(EngineAction.PreviewKeys({ order: "view", start: 1 }))),
    ClosedAssignKeys: ($, { text }) => text === null
        ? $.evolve({ assigning: false })
        : $.evolve({ assigning: false, toast: { id: $.model.seq + 1, text }, seq: (n) => n + 1 }).run(WaitBeforeDismissal.make({ id: $.model.seq + 1 })),
    PickedTool: ($, { tool }) => $.evolve({ tool, toolLock: false, screen: "canvas" }).run(run(EngineAction.ExitPoints())),
    RequestedScreen: ($, { screen }) => $.model.screen === screen ? $.model : $.evolve({ screen, menu: null }),
    ToggledScreen: ($) => $.evolve({ screen: $.model.screen === "canvas" ? "names" : "canvas", menu: null }),
    RequestedRow: ($, { index }) =>
      $.evolve({ screen: "names", menu: null, locate: { index, id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ShowedElements: ($) =>
      $.evolve({ screen: "canvas", view: { kind: "selection", id: $.model.seq + 1 }, reveal: $.model.seq + 2, seq: (n) => n + 2 }),
    LockedTool: ($, { tool }) => $.evolve({ tool, toolLock: lockable(tool) }),
    RequestedImageFile: ($) => $.evolve({ tool: "image", toolLock: false, pick: { id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    RequestedContinue: ($) => $.evolve({ tool: "path", toolLock: false, pen: { id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    RequestedNewProject: ($, { kind }) => $.combine(open(kind, null)),
    RequestedOpenProject: ($, { project }) => $.combine(open(null, project)),
    RequestedTheme: ($, { theme }) => $.evolve({ theme }).run(ApplyTheme.make({ theme })),
    RequestedHelp: ($) => $.evolve({ help: true }),
    ClosedHelp: ($) => $.evolve({ help: false }),
    RequestedAllProjects: ($) => $.evolve({ projects: "all", help: false, menu: null }),
    RequestedDeleteProject: ($) => $.evolve({ projects: "delete", help: false, menu: null }),
    ClosedProjects: ($) => $.evolve({ projects: null }),
    DeletedOpenProject: ($, { name }) => $.combine(reopenAfterDelete(name)),
    PressedSave: ($) => $.evolve({}).run(SaveNow.make()),
    CompletedSave: ($, { problem }) => $.combine(showToast(saveText(problem))),
    PressedToggle: ($, { field }) => $.evolve({}).run(run(EngineAction.Toggle({ field }))),
    RequestedView: requestView,
    RequestedFocusSelection: ($) =>
      $.evolve({ view: { kind: "selection", id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    RevealedListRow: ($) => $.model.reveal === null ? $.model : $.evolve({ reveal: null }),
    ClickedReplaceImage: ($, { element }) =>
      $.evolve({ replace: { kind: "replace", element, id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ClickedCropImage: ($, { element }) =>
      $.evolve({ replace: { kind: "crop", element, id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ClickedDismissToast: ($) => $.evolve({ toast: null }),
    CompletedWaitBeforeDismissal: ($, { id }) => $.model.toast?.id === id ? $.evolve({ toast: null }) : $.model,
    PressedShortcut: ($, { action }) => $.evolve({}).run(run(action)),
    RequestedTakeOver: ($) => $.evolve({ tool: "select", toolLock: false }).run(TakeOver.make()),
    RequestedCancelTakeover: ($) => $.evolve({}).run(CancelTakeover.make()),
    RequestedSaveCopy: ($) => $.combine(open("copy", null)),
    RequestedReload: ($) => $.evolve({}).run(ReloadPage.make()),
    CompletedTakeOver: ($, { kind, reason }) => {
      const text = takeoverText(kind, reason)
      return text === null ? $.model : $.combine(showToast(text))
    },
    OpenedStageMenu: ($, { x, y, width, height }) => $.evolve({ menu: { x, y, width, height } }),
    OpenedListMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    PressedOutsideStageMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    ClickedStageMenuItem: ($, { item }) => {
      const closed = $.evolve({ menu: null })
      const action = menuActions[item]
      if (action !== undefined) return closed.run(run(action))
      if (item === "paste") {
        const menu = $.model.menu
        if (menu === null) return closed
        return closed.evolve({ paste: { x: menu.x, y: menu.y, id: $.model.seq + 1 }, seq: (n) => n + 1 })
      }
      if (item === "pt-continue") return closed.evolve({ tool: "path", toolLock: false, pen: { id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "zoom") return closed.evolve({ view: { kind: "selection", id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "reveal") return closed.evolve({ reveal: $.model.seq + 1, seq: (n) => n + 1 })
      if (item === "fit") return closed.evolve({ view: { kind: "fit", id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "lock" || item === "hide") {
        return closed.run(run(EngineAction.Toggle({ field: item === "lock" ? "locked" : "visible" })))
      }
      return closed
    },
    RequestedOpenFile: ($) =>
      $.evolve({}).run(HtmlFiles.pick((picked) => AppMessage.PickedOpenFile({ files: picked.files }), { accept: [".mappd", ".svg", "image/svg+xml"] })),
    PickedOpenFile: ($, { files }) => files[0] === undefined ? $.model : $.combine(startOpenFile(files[0])),
    DroppedProjectFile: ($, { file }) => $.combine(startOpenFile(file)),
    SucceededOpenFile: ($, { token, repaired, notes }) => {
      if ($.model.importing?.token !== token) return $.model
      const fields = {
        importing: null,
        phase: "ready",
        tool: "select",
        toolLock: false,
        error: null,
        view: { kind: "open", id: $.model.seq + 1 },
        drop: { id: $.model.seq + 1 }
      } as const
      const notice = loadNotice(repaired, notes)
      return notice === null
        ? $.evolve({ ...fields, seq: (n) => n + 1 })
        : $.evolve({ ...fields, toast: { id: $.model.seq + 2, text: notice }, seq: (n) => n + 2 })
          .run(WaitBeforeDismissal.make({ id: $.model.seq + 2 }))
    },
    FailedOpenFile: ($, { token, reason }) =>
      $.model.importing?.token !== token
        ? $.model
        : $.evolve({ importing: null, toast: { id: $.model.seq + 1, text: reason }, seq: (n) => n + 1 })
          .run(WaitBeforeDismissal.make({ id: $.model.seq + 1 })),
    LostOpenProject: ($, { token, reason }) =>
      $.model.importing?.token !== token ? $.model : $.evolve({ importing: null, phase: "failed", error: reason }),
    ClickedCancelOpenFile: ($) => $.evolve({ importing: null }).run(Command.interrupt(OpenFile)),
    RequestedImportSvg: ($) => $.combine(fileRequest("import-svg", "canvas", false)),
    RequestedDownloadProject: ($) => $.combine(fileRequest("download", "canvas", false)),
    RequestedExportSvg: ($) => $.evolve({ exporting: { area: "canvas", transparent: false, warn: null }, help: false, menu: null }),
    ClickedExportArea: ($, { area }) => $.model.exporting === null ? $.model : $.evolve({ exporting: { ...$.model.exporting, area } }),
    ClickedExportBackground: ($) =>
      $.model.exporting === null ? $.model : $.evolve({ exporting: { ...$.model.exporting, transparent: !$.model.exporting.transparent } }),
    ClickedExportSvg: ($) => $.model.exporting === null ? $.model : $.evolve({}).run(CheckExportNames.make()),
    CheckedExportNames: ($, { counts }) => {
      const exporting = $.model.exporting
      if (exporting === null) return $.model
      const total = idProblemOrder.reduce((sum, issue) => sum + counts[issue], 0)
      return total === 0
        ? $.combine(fileRequest("export-svg", exporting.area, exporting.transparent))
        : $.evolve({ exporting: { ...exporting, warn: counts } })
    },
    ClickedExportAnyway: ($) =>
      $.model.exporting === null ? $.model : $.combine(fileRequest("export-svg", $.model.exporting.area, $.model.exporting.transparent)),
    ClickedShowNameIssues: ($) =>
      $.evolve({ exporting: null, screen: "canvas", issues: $.model.seq + 1, seq: (n) => n + 1 }),
    ClosedExportDialog: ($) => $.model.exporting === null ? $.model : $.evolve({ exporting: null }),
    PressedEscape: ($) =>
      $.model.menu !== null
        ? $.evolve({ menu: null })
        : $.model.help
        ? $.evolve({ help: false })
        : $.model.screen === "names"
        ? $.model
        : $.model.tool !== "select"
        ? $.evolve({ tool: "select", toolLock: false })
        : $.evolve({}).run(run(EngineAction.SelectNone()))
  },
  subscriptions: ($) => [
    $.model.phase === "ready" &&
    HtmlSubscription.onDocument("keydown", (key) => {
      if (key.defaultPrevented || key.composing) return undefined
      if (key.key === "Escape") return key.editable || key.modal ? undefined : AppMessage.PressedEscape()
      if ($.model.menu !== null) return undefined
      const mod = key.ctrl || key.meta
      if (mod && !key.alt && !key.shift && key.key.toLowerCase() === "s") return AppMessage.PressedSave()
      if (key.editable || key.modal) return undefined
      const found = shortcut({ key: key.key, code: pressedCode(), mod, shift: key.shift, alt: key.alt })
      if (found === null) return undefined
      if ($.model.screen === "names" && !namesShortcut(found)) return undefined
      return shortcutMessage(found)
    }, { preventDefault: true })
  ],
  view: (h, model) => {
    const doc = h.queries.doc
    const selection = h.queries.selection
    const info = doc._tag === "Success" ? doc.value : null
    const selected = selection._tag === "Success" ? selection.value : null
    const pointsResult = h.queries.points
    const points = pointsResult._tag === "Success" && pointsResult.value.active ? pointsResult.value : null
    const project = h.queries.project
    const status = project._tag === "Success" ? project.value : null
    const lock = model.phase === "ready" ? status?.lock ?? "none" : "none"
    const readOnly = info === null || info.mode !== "ready"
    const tool = readOnly && model.tool !== "hand" ? "select" : model.tool
    const exportWarn = model.exporting?.warn ?? null
    const imageSelected = selected !== null && selected.size === 1 && selected.types[0] === "image" && selected.primary !== null
    return h.div.class("root").children(
      h.div.class("shell").children(
        TopStrip(h, {
          props: { theme: model.theme, opening: model.phase === "opening", project: status?.id ?? null, lock, screen: model.screen },
          onEmit: {
            RequestedScreen: ({ screen }) => AppMessage.RequestedScreen({ screen }),
            RequestedNewProject: ({ kind }) => AppMessage.RequestedNewProject({ kind }),
            RequestedOpenProject: ({ project }) => AppMessage.RequestedOpenProject({ project }),
            RequestedAllProjects: () => AppMessage.RequestedAllProjects(),
            RequestedDeleteProject: () => AppMessage.RequestedDeleteProject(),
            RequestedTheme: ({ theme }) => AppMessage.RequestedTheme({ theme }),
            RequestedHelp: () => AppMessage.RequestedHelp(),
            RequestedTakeOver: () => AppMessage.RequestedTakeOver(),
            RequestedCancelTakeover: () => AppMessage.RequestedCancelTakeover(),
            RequestedSaveCopy: () => AppMessage.RequestedSaveCopy(),
            RequestedReload: () => AppMessage.RequestedReload(),
            RequestedOpenFile: () => AppMessage.RequestedOpenFile(),
            RequestedImportSvg: () => AppMessage.RequestedImportSvg(),
            RequestedDownloadProject: () => AppMessage.RequestedDownloadProject(),
            RequestedExportSvg: () => AppMessage.RequestedExportSvg()
          }
        }),
        LeftPanel(h, {
          props: { readOnly, reveal: model.reveal, issues: model.issues },
          onEmit: {
            RequestedFocusSelection: () => AppMessage.RequestedFocusSelection(),
            OpenedMenu: () => AppMessage.OpenedListMenu(),
            Revealed: () => AppMessage.RevealedListRow(),
            RequestedAssignKeys: () => AppMessage.RequestedAssignKeys()
          }
        }),
        h.main.class("stage-wrap").attr("aria-label", model.screen === "names" ? "Names" : "Canvas").children(
          h.div
            .class("stage")
            .attrs({
              id: "canvas-panel",
              role: "application",
              "aria-label": "Drawing canvas",
              "aria-roledescription": "canvas",
              "aria-describedby": "stage-help",
              ...(model.screen === "names" ? { inert: "", "aria-hidden": "true" } : {})
            })
            .onMount(
              DrawStage({ tool, view: model.view, replace: model.replace, paste: model.paste, pen: model.pen, drop: model.drop, pick: model.pick, file: model.file }).pipe(
                Mount.map((report) =>
                  report.kind === "tool-done"
                    ? AppMessage.FinishedTool()
                    : report.kind === "menu"
                    ? AppMessage.OpenedStageMenu({ x: report.x, y: report.y, width: report.width, height: report.height })
                    : report.kind === "open-file"
                    ? AppMessage.DroppedProjectFile({ file: report.file })
                    : AppMessage.Noticed({ text: report.text })
                )
              )
            ),
          h.p.class("sr-only").attr("id", "stage-help").children(
            "Pick shapes from the element list. Arrow keys move the selection. Press question mark to see every shortcut."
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
                .on("click", AppMessage.ClickedCropImage({ element: selected!.primary! }))
                .children(Icon(h, "crop"), "Crop"),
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
          model.phase === "opening" &&
            h.div.class("loading").attr("role", "status").children(
              h.div.class("loading-card").children(
                h.div.class("bar-track").children(h.span),
                h.span("Opening project…")
              )
            ),
          model.importing !== null &&
            h.div.class("loading").attr("role", "status").children(
              h.div.class("loading-card").children(
                h.div.class("bar-track").children(h.span),
                h.span(`Opening “${model.importing.name}”…`),
                h.button.class("btn small").attr("type", "button").on("click", AppMessage.ClickedCancelOpenFile()).children("Cancel")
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
          model.assigning && model.screen === "canvas" && model.phase === "ready" &&
            AssignKeys(h, { key: "assign-keys", props: { readOnly }, onEmit: { Closed: ({ text }) => AppMessage.ClosedAssignKeys({ text }) } }),
          model.screen === "names" && model.phase === "ready" &&
            h.div.class("names-panel").attrs({ id: "names-panel", role: "tabpanel", "aria-labelledby": "tab-names" }).children(
              NamesView(h, {
                props: { readOnly, locate: model.locate },
                onEmit: { ShowedElements: () => AppMessage.ShowedElements(), Noticed: ({ text }) => AppMessage.Noticed({ text }) }
              })
            ),
          model.menu !== null && StageMenu(h, model.menu, selected, points, readOnly, (item) => AppMessage.ClickedStageMenuItem({ item }), AppMessage.PressedOutsideStageMenu()),
          model.toast !== null &&
            h.div.class("toast").attr("role", "alert").children(
              model.toast.text,
              h.button.class("btn small icon-only").attrs({ type: "button", "aria-label": "Dismiss" })
                .on("click", AppMessage.ClickedDismissToast()).children(Icon(h, "close"))
            )
        ),
        h.nav.class("rail").attrs({ "aria-label": "Tools" }).children(
          tools.flatMap((entry, index) => [
            ...(index === 2 ? [h.span.key("sep").class("rail-sep").attr("aria-hidden", "true")] : []),
            h.button
              .key(entry.tool)
              .class("btn", model.toolLock && tool === entry.tool && "locked")
              .attrs({
                type: "button",
                "aria-pressed": tool === entry.tool ? "true" : "false",
                "aria-description": model.toolLock && tool === entry.tool ? "Tool lock on" : "",
                "aria-label": `${entry.label} (${entry.key})`,
                "data-tip": `${entry.label}  ${entry.key}`,
                "data-tip-side": "left"
              })
              .disabled(entry.tool !== "select" && entry.tool !== "hand" && readOnly)
              .on("click", ({ shift }) => shift ? AppMessage.LockedTool({ tool: entry.tool }) : AppMessage.PickedTool({ tool: entry.tool }))
              .on("dblclick", entry.tool === "image" ? AppMessage.RequestedImageFile() : AppMessage.LockedTool({ tool: entry.tool }))
              .children(Icon(h, entry.icon))
          ])
        ),
        RightPanel(h, {
          props: { readOnly },
          onEmit: {
            RequestedContinue: () => AppMessage.RequestedContinue(),
            RequestedRow: ({ index }) => AppMessage.RequestedRow({ index }),
            RequestedAssignKeys: () => AppMessage.RequestedAssignKeys()
          }
        }),
        BottomStrip(h, {
          onEmit: { RequestedView: ({ kind }) => AppMessage.RequestedView({ kind }) }
        })
      ),
      ProjectsDialog(h, {
        props: {
          open: model.projects,
          current: status?.id != null && info !== null ? { project: status.id, name: info.name } : null,
          readOnly
        },
        onEmit: {
          RequestedClose: () => AppMessage.ClosedProjects(),
          RequestedOpen: ({ project }) => AppMessage.RequestedOpenProject({ project }),
          DeletedOpenProject: ({ name }) => AppMessage.DeletedOpenProject({ name }),
          Noticed: ({ text }) => AppMessage.Noticed({ text })
        }
      }),
      h.dialog
        .class("dialog export-dialog")
        .attr("aria-labelledby", "export-title")
        .attr("closedby", "any")
        .modal(model.exporting !== null)
        .on("cancel", AppMessage.ClosedExportDialog())
        .on("close", AppMessage.ClosedExportDialog())
        .children(
          h.div.class("dialog-head").children(
            h.h2.attr("id", "export-title").children("Export SVG"),
            h.button
              .class("btn icon-only")
              .attrs({ type: "button", "aria-label": "Close" })
              .on("click", AppMessage.ClosedExportDialog())
              .children(Icon(h, "close"))
          ),
          h.div.class("export-body").children(
            h.span.class("label").attr("id", "export-area").children("Area"),
            h.div.class("seg").attrs({ role: "group", "aria-labelledby": "export-area" }).children(
              exportAreas.map((entry) =>
                h.button
                  .key(entry.area)
                  .class("btn small")
                  .attrs({ type: "button", "aria-pressed": model.exporting?.area === entry.area ? "true" : "false" })
                  .disabled(entry.area === "selection" && (selected === null || selected.size === 0))
                  .on("click", AppMessage.ClickedExportArea({ area: entry.area }))
                  .children(entry.label)
              )
            ),
            h.button
              .class("pt-toggle")
              .attrs({ type: "button", "aria-pressed": model.exporting?.transparent === true ? "true" : "false" })
              .on("click", AppMessage.ClickedExportBackground())
              .children(h.span.children("Transparent background"), h.span.class("switch").attr("aria-hidden", "true")),
            h.p.class("confirm-text").children("Hidden shapes stay out, except bindable ones. mappd can read this SVG back."),
            exportWarn !== null &&
              h.div.class("export-warn").attr("role", "alert").children(
                h.p.children(Icon(h, "warn"), "These bindable shapes get no id, so a tool can't find them by name:"),
                h.ul.children(
                  idProblemOrder.filter((issue) => exportWarn[issue] > 0).map((issue) =>
                    h.li.key(issue).children(`${exportWarn[issue].toLocaleString("en")} ${idProblemText[issue]}`)
                  )
                )
              )
          ),
          exportWarn === null
            ? h.div.class("confirm-actions").children(
              h.button.class("btn outline").attr("type", "button").on("click", AppMessage.ClosedExportDialog()).children("Cancel"),
              h.button.class("btn solid").attrs({ type: "button", autofocus: "" }).on("click", AppMessage.ClickedExportSvg()).children("Export")
            )
            : h.div.class("confirm-actions").children(
              h.button.class("btn outline").attr("type", "button").on("click", AppMessage.ClickedShowNameIssues()).children("Show them"),
              h.button.class("btn solid").attrs({ type: "button", autofocus: "" }).on("click", AppMessage.ClickedExportAnyway()).children("Export anyway")
            )
        ),
      h.dialog
        .class("dialog help-dialog")
        .attr("aria-labelledby", "help-title")
        .attr("closedby", "any")
        .modal(model.help)
        .on("cancel", AppMessage.ClosedHelp())
        .on("close", AppMessage.ClosedHelp())
        .children(
          h.div.class("dialog-head").children(
            h.h2.attr("id", "help-title").children("Keyboard shortcuts"),
            h.button
              .class("btn icon-only")
              .attrs({ type: "button", "aria-label": "Close", autofocus: "" })
              .on("click", AppMessage.ClosedHelp())
              .children(Icon(h, "close"))
          ),
          h.div.class("keys").children(
            shortcutGroups.flatMap((group) => [
              h.h3.key(group.title).children(group.title),
              ...group.rows.map((row) =>
                h.div.key(`${group.title}:${row.label}`).class("key-row").children(
                  h.span(row.label),
                  h.span.class("key-combo").attr("aria-label", comboLabel(row)).children(
                    comboParts(row).map((part, index) =>
                      part === null
                        ? h.span.key(String(index)).class("key-or").children("or")
                        : h.span.key(String(index)).class("kbd").children(part)
                    )
                  )
                )
              )
            ])
          )
        ),
      h.div.class("too-small").attr("role", "alert").children(
        h.div.class("too-small-card").children(
          Icon(h, "fit"),
          h.h1("Your window is too small"),
          h.p("mappd needs room for its panels and canvas. Make the window bigger or zoom the page out."),
          h.p.children("It needs at least ", h.span.class("num").children("1100 × 660"), " pixels.")
        )
      ),
      TipLayer(h, {})
    )
  }
})
