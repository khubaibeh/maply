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
import { kindNames } from "./components/panels/kinds.ts"
import { AwaitExit, TrackMenuAnchor } from "./components/mounts.ts"
import { LeftPanel } from "./components/panels/LeftPanel.ts"
import { NamesView } from "./components/names/NamesView.ts"
import { TipLayer } from "./components/Tips.ts"
import { RightPanel } from "./components/panels/RightPanel.ts"
import { ColorScheme, TopStrip } from "./components/TopStrip.ts"
import { assignLabel } from "./engine/engine.ts"
import { EngineInstance } from "./engine/service.ts"
import { loadNotes, loadNotice, saveText, storageText, takeoverText, transferText } from "./ui/text.ts"
import { saveProblems } from "./persistence/scheduler.ts"
import { Persistence } from "./persistence/service.ts"
import { takeoverProblems } from "./persistence/takeover.ts"
import { adoptProject, makeWorkspace } from "./persistence/workspace.ts"
import { loadStarryNight } from "./demos/starryNight.ts"
import { readProjectFile } from "./transfer/openFile.ts"
import { snapshotProject } from "./transfer/projectFile.ts"
import { idProblemNames } from "./transfer/svgExport.ts"
import { ExportArea, FileRequest } from "./stage/fileActions.ts"
import { DocView, PointsView, ProjectView, SelectionView } from "./queries/views.ts"
import { ContinueRequest, DrawStage, DropRequest, PasteRequest, ReplaceRequest, StageTool, ViewRequest } from "./stage/DrawStage.ts"
import { barFill, barTrack, btn, btnSegment, cls, dialog, dialogFoot, dialogHead, emptyIcon, hintText, kbd, num, pulse, search, seg, sep, spinner, suggest, suggestChip, switchKnob } from "./ui/styles.ts"

const themeKey = "mappd:theme"
const panelKey = "mappd:panel"

const Theme = ColorScheme
type Theme = ColorScheme

const IdNames = Schema.Array(Schema.Struct({ name: Schema.String, count: Schema.Number }))

const ToastTone = Schema.Literals(["ok", "info", "bad"])
type ToastTone = typeof ToastTone.Type

export const AppMessage = UiSchema.TaggedEnum({
  SucceededOpenWorkspace: { name: Schema.String, total: Schema.Number, repaired: Schema.Number, notes: Schema.Array(Schema.String) },
  FailedOpenWorkspace: { reason: Schema.String },
  HeldBoot: {},
  ClickedRetryOpen: {},
  KeptOpenProject: { reason: Schema.String },
  FinishedTool: {},
  Noticed: { text: Schema.String, tone: ToastTone, undo: Schema.NullOr(Schema.String) },
  RequestedAssignKeys: {},
  ClosedAssignKeys: { text: Schema.NullOr(Schema.String) },
  ExitedAssignKeys: {},
  PickedTool: { tool: StageTool },
  RequestedImageFile: {},
  RequestedContinue: {},
  RequestedNewProject: { kind: Schema.Literals(["blank", "demo", "starry-night"]) },
  RequestedOpenProject: { project: Schema.String },
  RequestedTheme: { theme: Theme },
  RequestedPanel: { open: Schema.Boolean },
  RequestedHelp: {},
  PressedSearchKey: {},
  RequestedView: { kind: ViewKind },
  RequestedFocusSelection: {},
  RevealedListRow: {},
  OpenedListMenu: {},
  ClickedReplaceImage: { element: Schema.String },
  ClickedCropImage: { element: Schema.String },
  ClickedDismissToast: {},
  ClickedToastUndo: {},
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
  UpdatedHelpQuery: { value: Schema.String },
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
  ClickedDuplicateSelection: {},
  ClickedPointEdit: { name: Schema.Literals(["smooth", "corner", "delete"]) },
  ClickedRotateSelection: {},
  ClickedSelectionMore: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number },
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
  CheckedExportNames: { names: IdNames },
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
          Effect.flatMap((parsed) => {
            const repaired = parsed.repaired
            const notes = loadNotes(parsed.named, parsed.gridNotices)
            return Effect.uninterruptible(adopt(parsed)).pipe(
              Effect.map((opened) => AppMessage.SucceededOpenFile({ token, ...opened, repaired, notes })),
              Effect.catch((error) =>
                Effect.succeed(
                  error.reason === "unsaved" || error.reason === "not-created"
                    ? AppMessage.FailedOpenFile({ token, reason: storageText[error.reason] })
                    : AppMessage.LostOpenProject({ token, reason: storageText[error.reason] })
                )
              )
            )
          }),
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
      if (theme === "system") delete document.documentElement.dataset["theme"]
      else document.documentElement.dataset["theme"] = theme
    }).pipe(Effect.andThen(Effect.ignore(Effect.try(() =>
      theme === "system" ? localStorage.removeItem(themeKey) : localStorage.setItem(themeKey, theme)
    ))))
  ))
}

export class SavePanel extends Command.Service<SavePanel>()("app/SavePanel", {
  args: { open: Schema.Boolean }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ open }: { readonly open: boolean }) =>
    Effect.ignore(Effect.try(() => open ? localStorage.removeItem(panelKey) : localStorage.setItem(panelKey, "closed")))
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

export class HoldBoot extends Command.Service<HoldBoot>()("app/HoldBoot", {
  success: AppMessage
}) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.sleep("500 millis").pipe(Effect.as(AppMessage.HeldBoot()))))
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
        return AppMessage.CheckedExportNames({ names: idProblemNames(snapshotProject(core.document, null).shapes) })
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

export class FocusSearch extends Command.Service<FocusSearch>()("app/FocusSearch", {
  args: { screen: Schema.Literals(["canvas", "names"]) }
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ screen }: { readonly screen: "canvas" | "names" }) =>
    Effect.sync(() => {
      const input = document.querySelector<HTMLInputElement>(screen === "names" ? ".names-search input" : ".panel-left .search input")
      input?.focus()
      input?.select()
    })
  ))
}

export class ReloadPage extends Command.Service<ReloadPage>()("app/ReloadPage", {}) {
  static readonly layer = this.toLayer(Effect.succeed(() => Effect.sync(() => location.reload())))
}

export const initialPanel = (): boolean => {
  try {
    return localStorage.getItem(panelKey) !== "closed"
  } catch {
    return true
  }
}

export const initialTheme = (): Theme => {
  const set = document.documentElement.dataset["theme"]
  return set === "light" || set === "dark" ? set : "system"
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
    case "search":
      return AppMessage.PressedSearchKey()
  }
}

const namesShortcut = (found: Shortcut): boolean =>
  found.kind === "screen" || found.kind === "help" || found.kind === "search" ||
  (found.kind === "edit" && (found.action._tag === "Undo" || found.action._tag === "Redo"))

const exportAreas: ReadonlyArray<{ readonly area: ExportArea; readonly label: string }> = [
  { area: "canvas", label: "Canvas frame" },
  { area: "selection", label: "Selection" },
  { area: "content", label: "All content" }
]

const warnChips = 8

const toastIcons: Record<ToastTone, IconName> = { ok: "circleCheck", info: "info", bad: "alert" }

export const toastClass = (opts: { boot?: boolean } = {}): string =>
  cls({
    marker: "toast",
    pos: opts.boot ? "fixed z-40" : "absolute z-20",
    place: "left-1/2 bottom-4 [transform:translateX(-50%)]",
    pad: opts.boot ? "pt-2 pr-3 pb-2 pl-3" : "pt-2 pr-2 pb-2 pl-3",
    box: "flex items-center gap-2.5 min-w-[320px] max-w-[min(520px,calc(100%_-_32px))] border border-transparent rounded-xl [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop) text-text animate-[float-in_160ms_var(--ease)] motion-reduce:[animation-name:fade-in] [.stage-wrap:has(.names-banner)_&]:bottom-[62px] [&>.icon]:flex-none [&>.icon]:text-muted [&.ok>.icon]:text-ok [&.bad>.icon]:text-bad"
  })


const railButton = btn({ icon: true }, {
  w: "w-[30px]",
  minw: "min-w-[30px]",
  h: "h-[30px]",
  border: "[border:var(--seg-bw)_solid_transparent]",
  rad: "rounded-lg",
  dOp: "disabled:opacity-100",
  hov: "hover:not-disabled:not-aria-disabled:not-aria-pressed:bg-hover",
  act: "active:not-disabled:not-aria-disabled:not-aria-pressed:bg-active",
  pressed: "aria-pressed:[background:var(--seg-on)] aria-pressed:border-(--seg-on-border) aria-pressed:not-focus-visible:shadow-(--seg-on-shadow) aria-pressed:text-text"
})

const mutedChip = suggestChip({
  box: "inline-flex items-center h-[22px] px-[7px] border border-border-strong rounded-sm bg-transparent text-muted text-sm font-medium",
  hov: "hover:not-disabled:bg-hover hover:not-disabled:text-muted"
})

const italicChip = suggestChip({
  box: "inline-flex items-center h-[22px] px-[7px] border border-border-strong rounded-sm bg-transparent text-muted text-sm font-medium italic",
  hov: "hover:not-disabled:bg-hover hover:not-disabled:text-muted"
})

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ initialTheme: Theme, initialPanel: Schema.Boolean, demo: Schema.NullOr(Schema.Literal("starry-night")) }),
  model: Schema.Struct({
    phase: Schema.Literals(["opening", "ready", "failed"]),
    booting: Schema.Boolean,
    project: Schema.NullOr(Schema.String),
    tool: StageTool,
    theme: Theme,
    help: Schema.Boolean,
    helpQuery: Schema.String,
    projects: Schema.NullOr(Schema.Literals(["all", "delete"])),
    view: Schema.NullOr(ViewRequest),
    replace: Schema.NullOr(ReplaceRequest),
    paste: Schema.NullOr(PasteRequest),
    pen: Schema.NullOr(ContinueRequest),
    drop: Schema.NullOr(DropRequest),
    pick: Schema.NullOr(DropRequest),
    file: Schema.NullOr(FileRequest),
    importing: Schema.NullOr(Schema.Struct({ token: Schema.Number, name: Schema.String })),
    exporting: Schema.NullOr(Schema.Struct({ area: ExportArea, transparent: Schema.Boolean, warn: Schema.NullOr(IdNames) })),
    issues: Schema.NullOr(Schema.Number),
    assign: Schema.NullOr(Schema.Struct({ run: Schema.Number, open: Schema.Boolean })),
    panel: Schema.Boolean,
    reveal: Schema.NullOr(Schema.Number),
    seq: Schema.Number,
    toast: Schema.NullOr(Schema.Struct({ id: Schema.Number, text: Schema.String, tone: ToastTone, undo: Schema.NullOr(Schema.String) })),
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

const toastOf = (id: number, text: string, tone: ToastTone, undo: string | null = null) => ({ id, text, tone, undo })

const showToast = (text: string, tone: ToastTone, undo: string | null) =>
  AppDef.update(($) =>
    $.evolve({ toast: toastOf($.model.seq + 1, text, tone, undo), seq: (n) => n + 1 }).run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
  )

const reopenAfterDelete = (name: string) =>
  AppDef.update(($) =>
    $.evolve({
      projects: null,
      phase: "opening",
      tool: "select",
      error: null,
      toast: toastOf($.model.seq + 1, `Deleted “${name}”.`, "ok"),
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
      booting: true,
      project: null,
      tool: "select",
      theme: $.props.initialTheme,
      help: false,
      helpQuery: "",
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
      assign: null,
      panel: $.props.initialPanel,
      reveal: null,
      seq: 0,
      toast: null,
      error: null,
      menu: null,
      screen: "canvas",
      locate: null
    }).run(OpenWorkspace.make({ fresh: $.props.demo, project: null })),
  update: {
    SucceededOpenWorkspace: ($, { repaired, notes }) => {
      const next = loadNotice(repaired, notes) === null
        ? $.evolve({ phase: "ready", error: null, view: { kind: "open", id: $.model.seq + 1 }, seq: (n) => n + 1 })
        : $.evolve({
          phase: "ready",
          error: null,
          view: { kind: "open", id: $.model.seq + 1 },
          toast: toastOf($.model.seq + 2, loadNotice(repaired, notes) ?? "", "info"),
          seq: (n) => n + 2
        }).run(WaitBeforeDismissal.make({ id: $.model.seq + 2 }))
      return $.model.booting ? next.run(HoldBoot.make()) : next
    },
    HeldBoot: ($) => $.evolve({ booting: false }),
    FailedOpenWorkspace: ($, { reason }) => $.evolve({ phase: "failed", booting: false, error: reason }),
    ClickedRetryOpen: ($) => $.combine(open(null, null)),
    KeptOpenProject: ($, { reason }) => {
      const next = $.evolve({ phase: "ready", error: null, toast: toastOf($.model.seq + 1, reason, "bad"), seq: (n) => n + 1 })
        .run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
      return $.model.booting ? next.run(HoldBoot.make()) : next
    },
    FinishedTool: ($) => $.evolve({ tool: "select" }),
    Noticed: ($, { text, tone, undo }) => $.combine(showToast(text, tone, undo)),
    RequestedAssignKeys: ($) =>
      $.evolve({
        assign: (assign) => assign === null ? { run: 0, open: true } : assign.open ? assign : { run: assign.run + 1, open: true },
        screen: "canvas",
        menu: null
      }).run(run(EngineAction.PreviewKeys({ order: "view", start: 1 }))),
    ClosedAssignKeys: ($, { text }) => {
      const closed = $.evolve({ assign: (assign) => assign === null ? null : { run: assign.run, open: false } })
      return text === null
        ? closed
        : closed.evolve({ toast: toastOf($.model.seq + 1, text, "ok", assignLabel), seq: (n) => n + 1 })
          .run(WaitBeforeDismissal.make({ id: $.model.seq + 1 }))
    },
    ExitedAssignKeys: ($) => $.model.assign !== null && !$.model.assign.open ? $.evolve({ assign: null }) : $.model,
    PickedTool: ($, { tool }) => $.evolve({ tool, screen: "canvas" }).run(run(EngineAction.ExitPoints())),
    RequestedScreen: ($, { screen }) => $.model.screen === screen ? $.model : $.evolve({ screen, menu: null }),
    ToggledScreen: ($) => $.evolve({ screen: $.model.screen === "canvas" ? "names" : "canvas", menu: null }),
    RequestedRow: ($, { index }) =>
      $.evolve({ screen: "names", menu: null, locate: { index, id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    ShowedElements: ($) =>
      $.evolve({ screen: "canvas", view: { kind: "selection", id: $.model.seq + 1 }, reveal: $.model.seq + 2, seq: (n) => n + 2 }),
    RequestedImageFile: ($) => $.evolve({ tool: "image", pick: { id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    RequestedContinue: ($) => $.evolve({ tool: "path", pen: { id: $.model.seq + 1 }, seq: (n) => n + 1 }),
    RequestedNewProject: ($, { kind }) => $.combine(open(kind, null)),
    RequestedOpenProject: ($, { project }) => $.combine(open(null, project)),
    RequestedTheme: ($, { theme }) => $.evolve({ theme }).run(ApplyTheme.make({ theme })),
    RequestedPanel: ($, { open }) => $.evolve({ panel: open }).run(SavePanel.make({ open })),
    RequestedHelp: ($) => $.evolve({ help: true, helpQuery: "" }),
    UpdatedHelpQuery: ($, { value }) => $.evolve({ helpQuery: value }),
    PressedSearchKey: ($) => $.evolve({}).run(FocusSearch.make({ screen: $.model.screen })),
    ClosedHelp: ($) => $.evolve({ help: false }),
    RequestedAllProjects: ($) => $.evolve({ projects: "all", help: false, menu: null }),
    RequestedDeleteProject: ($) => $.evolve({ projects: "delete", help: false, menu: null }),
    ClosedProjects: ($) => $.evolve({ projects: null }),
    DeletedOpenProject: ($, { name }) => $.combine(reopenAfterDelete(name)),
    PressedSave: ($) => $.evolve({}).run(SaveNow.make()),
    CompletedSave: ($, { problem }) => $.combine(showToast(saveText(problem), problem === null ? "ok" : "bad", null)),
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
    ClickedToastUndo: ($) => $.evolve({ toast: null }).run(run(EngineAction.Undo())),
    CompletedWaitBeforeDismissal: ($, { id }) => $.model.toast?.id === id ? $.evolve({ toast: null }) : $.model,
    PressedShortcut: ($, { action }) => $.evolve({}).run(run(action)),
    RequestedTakeOver: ($) => $.evolve({ tool: "select" }).run(TakeOver.make()),
    RequestedCancelTakeover: ($) => $.evolve({}).run(CancelTakeover.make()),
    RequestedSaveCopy: ($) => $.combine(open("copy", null)),
    RequestedReload: ($) => $.evolve({}).run(ReloadPage.make()),
    CompletedTakeOver: ($, { kind, reason }) => {
      const text = takeoverText(kind, reason)
      return text === null ? $.model : $.combine(showToast(text, kind === "granted" ? "ok" : "bad", null))
    },
    OpenedStageMenu: ($, { x, y, width, height }) => $.evolve({ menu: { x, y, width, height } }),
    OpenedListMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    PressedOutsideStageMenu: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
    ClickedPointEdit: ($, { name }) => $.evolve({ menu: null }).run(run(EngineAction.PointEdit({ name }))),
    ClickedDuplicateSelection: ($) => $.evolve({ menu: null }).run(run(EngineAction.Duplicate())),
    ClickedRotateSelection: ($) => $.evolve({ menu: null }).run(run(EngineAction.Rotate({ by: 90, to: null, coalesce: null }))),
    ClickedSelectionMore: ($, { x, y, width, height }) =>
      $.evolve({ menu: $.model.menu === null ? { x, y, width, height } : null }),
    ClickedStageMenuItem: ($, { item }) => {
      const closed = $.evolve({ menu: null })
      const action = menuActions[item]
      if (action !== undefined) return closed.run(run(action))
      if (item === "paste") {
        const menu = $.model.menu
        if (menu === null) return closed
        return closed.evolve({ paste: { x: menu.x, y: menu.y, id: $.model.seq + 1 }, seq: (n) => n + 1 })
      }
      if (item === "pt-continue") return closed.evolve({ tool: "path", pen: { id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "zoom") return closed.evolve({ view: { kind: "selection", id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "reveal") return closed.evolve({ reveal: $.model.seq + 1, seq: (n) => n + 1 })
      if (item === "fit") return closed.evolve({ view: { kind: "fit", id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "lock" || item === "hide") {
        return closed.run(run(EngineAction.Toggle({ field: item === "lock" ? "locked" : "visible" })))
      }
      return closed
    },
    RequestedOpenFile: ($) =>
      $.evolve({ projects: null }).run(HtmlFiles.pick((picked) => AppMessage.PickedOpenFile({ files: picked.files }), { accept: [".mappd", ".svg", "image/svg+xml"] })),
    PickedOpenFile: ($, { files }) => files[0] === undefined ? $.model : $.combine(startOpenFile(files[0])),
    DroppedProjectFile: ($, { file }) => $.combine(startOpenFile(file)),
    SucceededOpenFile: ($, { token, repaired, notes }) => {
      if ($.model.importing?.token !== token) return $.model
      const fields = {
        importing: null,
        phase: "ready",
        tool: "select",
        error: null,
        view: { kind: "open", id: $.model.seq + 1 },
        drop: { id: $.model.seq + 1 }
      } as const
      const notice = loadNotice(repaired, notes)
      return notice === null
        ? $.evolve({ ...fields, seq: (n) => n + 1 })
        : $.evolve({ ...fields, toast: toastOf($.model.seq + 2, notice, "info"), seq: (n) => n + 2 })
          .run(WaitBeforeDismissal.make({ id: $.model.seq + 2 }))
    },
    FailedOpenFile: ($, { token, reason }) =>
      $.model.importing?.token !== token
        ? $.model
        : $.evolve({ importing: null, toast: toastOf($.model.seq + 1, reason, "bad"), seq: (n) => n + 1 })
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
    CheckedExportNames: ($, { names }) => {
      const exporting = $.model.exporting
      if (exporting === null) return $.model
      return names.length === 0
        ? $.combine(fileRequest("export-svg", exporting.area, exporting.transparent))
        : $.evolve({ exporting: { ...exporting, warn: names } })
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
        ? $.evolve({ tool: "select" })
        : $.evolve({}).run(run(EngineAction.SelectNone()))
  },
  subscriptions: ($) => [
    $.model.phase === "ready" && !$.model.booting &&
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
    const emptyHint = model.phase === "ready" && info !== null && info.total === 0 && tool === "select" && !readOnly && model.toast === null
    const exportWarn = model.exporting?.warn ?? null
    const onCanvas = model.screen === "canvas"
    const imageSelected = selected !== null && selected.size === 1 && selected.types[0] === "image" && selected.primary !== null
    const imageBar = imageSelected && !readOnly && onCanvas
    const selectionBar = onCanvas && selected !== null && selected.size > 0 && !imageSelected && points === null && !readOnly &&
      tool === "select" && model.toast === null && model.assign === null && model.phase === "ready"
    const helpNeedle = model.helpQuery.trim().toLowerCase()
    const helpGroups = shortcutGroups
      .map((group) => ({
        ...group,
        rows: helpNeedle === ""
          ? group.rows
          : group.rows.filter((row) => `${row.label} ${comboLabel(row)}`.toLowerCase().includes(helpNeedle))
      }))
      .filter((group) => group.rows.length > 0)
    const pointBar = onCanvas && points !== null && points.anchors > 0 && !points.fit.open && !readOnly && model.toast === null &&
      model.phase === "ready"
    const pointEdit = (name: "smooth" | "corner", icon: IconName, label: string) =>
      h.button
        .class(btn({ size: "small" }), points?.mode === name && "on")
        .attrs({
          type: "button",
          "aria-pressed": points?.mode === name ? "true" : "false",
          ...(points?.disabled[name] ? { "data-tip": points.disabled[name] } : {})
        })
        .disabled(points?.disabled[name] !== null)
        .on("click", AppMessage.ClickedPointEdit({ name }))
        .children(Icon(h, icon), label)
    const selectionName = selected === null
      ? ""
      : selected.size === 1 && selected.types[0] !== undefined
      ? kindNames[selected.types[0]]
      : `${selected.size} elements`
    return h.div.class("h-full").children(
      h.div.class("shell", !model.panel && "no-right", "grid h-full [grid-template-rows:var(--top)_minmax(0,1fr)_var(--bottom)] [grid-template-columns:calc(var(--left)_+_6px)_minmax(0,1fr)_calc(var(--right)_+_6px)] [grid-template-areas:'top_top_top'_'left_stage_right'_'bottom_bottom_bottom'] bg-chrome select-none transition-[grid-template-columns] duration-0 ease-linear delay-(--dur-drawer) transition-discrete [&.no-right]:[grid-template-columns:calc(var(--left)_+_6px)_minmax(0,1fr)_6px] [&.no-right]:transition-none key-input:transition-none! [&_input]:select-text [&_textarea]:select-text [&_[contenteditable=true]]:select-text").children(
        TopStrip(h, {
          props: { theme: model.theme, opening: model.phase === "opening", project: status?.id ?? null, lock, screen: model.screen, panel: model.panel },
          onEmit: {
            RequestedScreen: ({ screen }) => AppMessage.RequestedScreen({ screen }),
            RequestedNewProject: ({ kind }) => AppMessage.RequestedNewProject({ kind }),
            RequestedOpenProject: ({ project }) => AppMessage.RequestedOpenProject({ project }),
            RequestedAllProjects: () => AppMessage.RequestedAllProjects(),
            RequestedDeleteProject: () => AppMessage.RequestedDeleteProject(),
            RequestedTheme: ({ theme }) => AppMessage.RequestedTheme({ theme }),
            RequestedHelp: () => AppMessage.RequestedHelp(),
            RequestedPanel: ({ open }) => AppMessage.RequestedPanel({ open }),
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
        h.main.class("stage-wrap [grid-area:stage] relative isolate min-w-0 min-h-0 mx-1.5 border border-border rounded-xl bg-stage overflow-hidden").attr("aria-label", model.screen === "names" ? "Names" : "Canvas").children(
          h.div
            .class("stage absolute inset-0 outline-none cursor-[var(--cursor-default,default)] before:content-[''] before:absolute before:inset-0 before:z-4 before:rounded-[9px] before:pointer-events-none [&:focus-visible:not(.dropping)]:before:[box-shadow:inset_0_0_0_2px_var(--accent)] [&[data-tool=hand]]:cursor-[var(--cursor-hand,grab)] [&:is([data-tool=rect],[data-tool=circle],[data-tool=image]):not(.space)]:cursor-[var(--cursor-plus,crosshair)] [&[data-tool=path]:not(.space):not([data-pen=close]):not([data-pen=continue]):not([data-pen=last])]:cursor-[var(--cursor-pen,crosshair)] [&[data-tool=path][data-pen=close]]:cursor-[var(--cursor-pen-close,pointer)] [&[data-tool=path][data-pen=continue]]:cursor-[var(--cursor-pen-continue,pointer)] [&[data-tool=path][data-pen=last]]:cursor-[var(--cursor-pen-last,move)] [&[data-tool=text]:not(.space)]:cursor-[var(--cursor-text,text)] [&.space]:cursor-[var(--cursor-hand,grab)] [&.space_*]:cursor-[var(--cursor-hand,grab)] [&.panning]:cursor-[var(--cursor-grabbing,grabbing)]! [&.panning_*]:cursor-[var(--cursor-grabbing,grabbing)]! [&.grabbing]:cursor-[var(--cursor-grabbing,grabbing)]! [&.grabbing_*]:cursor-[var(--cursor-grabbing,grabbing)]! [&.dropping]:after:content-['Drop_to_import'] [&.dropping]:after:absolute [&.dropping]:after:inset-2.5 [&.dropping]:after:z-5 [&.dropping]:after:flex [&.dropping]:after:items-center [&.dropping]:after:justify-center [&.dropping]:after:pt-1 [&.dropping]:after:border-[1.5px] [&.dropping]:after:border-dashed [&.dropping]:after:border-accent [&.dropping]:after:rounded-xl [&.dropping]:after:[background:var(--drop-icon)_center_calc(50%_-_22px)/20px_20px_no-repeat,var(--accent-soft)] [&.dropping]:after:text-accent [&.dropping]:after:font-medium [&.dropping]:after:pointer-events-none [&.dropping]:before:content-['SVG,_PNG,_JPG_or_a_names_sheet'] [&.dropping]:before:inset-[calc(50%_+_15px)_10px_auto] [&.dropping]:before:z-6 [&.dropping]:before:[box-shadow:none] [&.dropping]:before:text-muted [&.dropping]:before:text-sm [&.dropping]:before:leading-[1.45] [&.dropping]:before:text-center")
            .attrs({
              id: "canvas-panel",
              role: "application",
              "aria-label": "Drawing canvas",
              "aria-roledescription": "canvas",
              "aria-describedby": "stage-help",
              ...(model.screen === "names" ? { inert: "", "aria-hidden": "true" } : {})
            })
            .onMount(
              DrawStage({ tool, hint: emptyHint, view: model.view, replace: model.replace, paste: model.paste, pen: model.pen, drop: model.drop, pick: model.pick, file: model.file }).pipe(
                Mount.map((report) =>
                  report.kind === "tool-done"
                    ? AppMessage.FinishedTool()
                    : report.kind === "menu"
                    ? AppMessage.OpenedStageMenu({ x: report.x, y: report.y, width: report.width, height: report.height })
                    : report.kind === "open-file"
                    ? AppMessage.DroppedProjectFile({ file: report.file })
                    : AppMessage.Noticed({ text: report.text, tone: report.tone ?? "info", undo: null })
                )
              )
            ),
          h.p.class("sr-only").attr("id", "stage-help").children(
            "Pick shapes from the element list. Arrow keys move the selection. Press question mark to see every shortcut."
          ),
          imageBar &&
            h.div.class("image-bar absolute z-10 top-3 left-1/2 [transform:translateX(-50%)] flex items-center gap-0.5 p-1 border border-transparent rounded-xl [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop) whitespace-nowrap animate-[float-in_160ms_var(--ease)] motion-reduce:[animation-name:fade-in] [.stage-wrap:has(.stage-crop-bar:not([hidden]))_&]:hidden").attrs({ role: "toolbar", "aria-label": "Image" }).children(
              h.span.class("p-[0_8px] text-muted text-sm").children("Image"),
              h.span.class(sep()).attr("aria-hidden", "true"),
              h.button
                .class(btn({ size: "small" }))
                .attr("type", "button")
                .on("click", AppMessage.ClickedReplaceImage({ element: selected!.primary! }))
                .children(Icon(h, "replace"), "Replace"),
              h.button
                .class(btn({ size: "small" }))
                .attr("type", "button")
                .on("click", AppMessage.ClickedCropImage({ element: selected!.primary! }))
                .children(Icon(h, "crop"), "Crop"),
              h.button
                .class(btn({ size: "small" }))
                .attr("type", "button")
                .on("click", AppMessage.RequestedFocusSelection())
                .children(Icon(h, "fit"), "Zoom to")
            ),
          selectionBar &&
            h.div.class("selection-bar absolute z-10 bottom-3.5 left-1/2 [transform:translateX(-50%)] flex items-center gap-0.5 p-1 border border-transparent rounded-xl [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop) whitespace-nowrap animate-[float-up_160ms_var(--ease)] motion-reduce:[animation-name:fade-in]").attrs({ role: "toolbar", "aria-label": "Selection" }).children(
              h.span.class("p-[0_8px] text-muted text-sm").children(selectionName),
              h.span.class(sep()).attr("aria-hidden", "true"),
              h.button
                .class(btn({ size: "small" }))
                .attr("type", "button")
                .on("click", AppMessage.ClickedDuplicateSelection())
                .children(Icon(h, "copy"), "Duplicate"),
              selected!.types.some((type) => type !== "circle") &&
                h.button
                  .class(btn({ size: "small" }))
                  .attrs({ type: "button", "data-tip": "Rotate 90° right" })
                  .on("click", AppMessage.ClickedRotateSelection())
                  .children(Icon(h, "rotate"), "Rotate"),
              h.button
                .class(btn({ size: "small", icon: true }))
                .attrs({
                  type: "button",
                  "aria-label": "More actions",
                  "aria-haspopup": "menu",
                  "aria-expanded": model.menu === null ? "false" : "true",
                  "data-menu-anchor": "",
                  ...(model.menu === null ? { "data-tip": "More actions" } : {})
                })
                .onMount(TrackMenuAnchor().pipe(Mount.map((at) => AppMessage.ClickedSelectionMore(at))))
                .children(Icon(h, "more"))
            ),
          pointBar &&
            h.div.class("selection-bar absolute z-10 bottom-3.5 left-1/2 [transform:translateX(-50%)] flex items-center gap-0.5 p-1 border border-transparent rounded-xl [background:linear-gradient(var(--raised),var(--raised))_padding-box,linear-gradient(180deg,var(--pop-top),var(--pop-bot))_border-box] shadow-(--sh-pop) whitespace-nowrap animate-[float-up_160ms_var(--ease)] motion-reduce:[animation-name:fade-in]").attrs({ role: "toolbar", "aria-label": "Point" }).children(
              h.span.class("p-[0_8px] text-muted text-sm").children(points!.anchors === 1 ? "Point" : `${points!.anchors} points`),
              h.span.class(sep()).attr("aria-hidden", "true"),
              pointEdit("smooth", "path", "Smooth"),
              pointEdit("corner", "cornerDownRight", "Corner"),
              h.button
                .class(btn({ size: "small", icon: true, danger: true }))
                .attrs({ type: "button", "aria-label": "Delete", "data-tip": "Delete" })
                .disabled(points!.disabled["delete"] !== null)
                .on("click", AppMessage.ClickedPointEdit({ name: "delete" }))
                .children(Icon(h, "trash"))
            ),
          status !== null && status.updating &&
            h.div.class("updating absolute top-3 left-1/2 z-3 [transform:translateX(-50%)] inline-flex items-center gap-1.5 h-6 px-2.5 border border-border rounded-[999px] bg-surface text-text-2 text-sm pointer-events-none opacity-0 animate-[updating-in_120ms_ease-out_250ms_forwards]").attr("role", "status").children(
              h.span.class(pulse({ small: true })).attr("aria-hidden", "true"),
              "Other tab is updating"
            ),
          model.phase === "opening" && !model.booting &&
            h.div.class("loading absolute inset-0 z-5 flex flex-col items-center justify-center gap-2 p-6 bg-stage text-muted text-center [&.boot-cover]:fixed [&.boot-cover]:z-90 [&.boot-cover]:bg-chrome [&.fatal]:z-6").attr("role", "status").children(
              h.span.class(spinner).attr("aria-hidden", "true"),
              h.strong.class("text-text text-lg font-semibold text-balance").children("Opening project…")
            ),
          model.importing !== null &&
            h.div.class("loading absolute inset-0 z-5 flex flex-col items-center justify-center gap-2 p-6 bg-stage text-muted text-center [&.boot-cover]:fixed [&.boot-cover]:z-90 [&.boot-cover]:bg-chrome [&.fatal]:z-6").attr("role", "status").children(
              h.span.class(spinner).attr("aria-hidden", "true"),
              h.strong.class("text-text text-lg font-semibold text-balance").children(`${/\.svg$/i.test(model.importing.name) ? "Importing" : "Opening"} ${model.importing.name}…`),
              h.div.class(barTrack).children(
                h.span.class(barFill)
              ),
              h.button.class(btn({ size: "small", look: "outline" }, { mt: "mt-1" })).attr("type", "button").on("click", AppMessage.ClickedCancelOpenFile()).children("Cancel")
            ),
          model.phase === "failed" &&
            h.div.class("loading fatal absolute inset-0 z-5 flex flex-col items-center justify-center gap-2 p-6 bg-stage text-muted text-center [&.boot-cover]:fixed [&.boot-cover]:z-90 [&.boot-cover]:bg-chrome [&.fatal]:z-6").attr("role", "alert").children(
              h.span.class(emptyIcon(), "bad").attr("aria-hidden", "true").children(Icon(h, "fileX")),
              h.strong.class("text-text text-lg font-semibold text-balance").children("This project failed to open"),
              h.span.class("max-w-[300px] text-balance").children(model.error ?? "Storage is not available."),
              h.div.class("flex gap-2 mt-1.5").children(
                h.button.class(btn({ size: "small", look: "outline" }, { mt: "mt-1" })).attr("type", "button")
                  .on("click", AppMessage.RequestedAllProjects()).children(Icon(h, "folder"), "All projects"),
                h.button.class(btn({ size: "small", look: "solid" }, { mt: "mt-1" })).attr("type", "button")
                  .on("click", AppMessage.ClickedRetryOpen()).children(Icon(h, "refresh"), "Try again")
              )
            ),
          model.screen === "canvas" &&
            h.nav.class("rail absolute top-1/2 right-2.5 z-6 [transform:translateY(-50%)] flex flex-col items-center gap-0.5 p-1 rounded-2xl [background:color-mix(in_srgb,var(--raised)_72%,transparent)] [-webkit-backdrop-filter:blur(12px)_saturate(1.4)] [backdrop-filter:blur(12px)_saturate(1.4)] shadow-(--sh-pop) opacity-60 transition-[opacity] duration-150 ease-(--ease) hover:opacity-100 has-[:focus-visible]:opacity-100 before:content-[''] before:absolute before:inset-0 before:p-px before:rounded-[inherit] before:[background:linear-gradient(180deg,var(--pop-top),var(--pop-bot))] before:[-webkit-mask:linear-gradient(#000_0_0)_content-box,linear-gradient(#000_0_0)] before:[-webkit-mask-composite:xor] before:[mask-composite:exclude] before:pointer-events-none").attrs({ "aria-label": "Tools" }).children(
              tools.flatMap((entry, index) => [
                ...(index === 2 ? [h.span.key("sep").class("w-4 h-px my-[3px] bg-border").attr("aria-hidden", "true")] : []),
                h.button
                  .key(entry.tool)
                  .class(railButton)
                  .attrs({
                    type: "button",
                    "aria-pressed": tool === entry.tool ? "true" : "false",
                    "aria-label": `${entry.label} (${entry.key})`,
                    "data-tip": `${entry.label}  ${entry.key}`,
                    "data-tip-side": "left"
                  })
                  .disabled(entry.tool !== "select" && entry.tool !== "hand" && readOnly)
                  .on("click", AppMessage.PickedTool({ tool: entry.tool }))
                  .on("dblclick", () => entry.tool === "image" ? AppMessage.RequestedImageFile() : undefined)
                  .children(Icon(h, entry.icon))
              ])
            ),
          model.assign !== null && model.screen === "canvas" && model.phase === "ready" &&
            h.div
              .key(`assign-${model.assign.run}`)
              .class("assign-keys-slot contents", !model.assign.open && "is-closed")
              .attrs(model.assign.open ? {} : { inert: "" })
              .onMount(AwaitExit({ open: model.assign.open }).pipe(Mount.map(() => AppMessage.ExitedAssignKeys())))
              .children(
                AssignKeys(h, {
                  key: `assign-keys-${model.assign.run}`,
                  props: { readOnly },
                  onEmit: { Closed: ({ text }) => AppMessage.ClosedAssignKeys({ text }) }
                })
              ),
          model.screen === "names" && model.phase === "ready" &&
            h.div.class("names-panel absolute inset-0 z-7 flex bg-bg").attrs({ id: "names-panel", role: "tabpanel", "aria-labelledby": "tab-names" }).children(
              NamesView(h, {
                props: { readOnly, locate: model.locate },
                onEmit: { ShowedElements: () => AppMessage.ShowedElements(), Noticed: ({ text, undo }) => AppMessage.Noticed({ text, tone: "ok", undo }) }
              })
            ),
          model.menu !== null && StageMenu(h, model.menu, selected, points, readOnly, (item) => AppMessage.ClickedStageMenuItem({ item }), AppMessage.PressedOutsideStageMenu()),
          model.toast !== null &&
            h.div.class(toastClass(), model.toast.tone).attr("role", model.toast.tone === "bad" ? "alert" : "status").children(
              Icon(h, toastIcons[model.toast.tone]),
              h.span.class("msg flex-1 min-w-0").children(model.toast.text),
              model.toast.undo !== null && !readOnly && info?.undo === model.toast.undo &&
                h.button.class(btn({ size: "small" })).attr("type", "button").on("click", AppMessage.ClickedToastUndo()).children("Undo"),
              h.button.class(btn({ size: "small", icon: true })).attrs({ type: "button", "aria-label": "Dismiss" })
                .on("click", AppMessage.ClickedDismissToast()).children(Icon(h, "close"))
            )
        ),
        RightPanel(h, {
          props: { readOnly },
          onEmit: {
            RequestedContinue: () => AppMessage.RequestedContinue(),
            RequestedRow: ({ index }) => AppMessage.RequestedRow({ index }),
            RequestedAssignKeys: () => AppMessage.RequestedAssignKeys(),
            RequestedReplaceImage: ({ element }) => AppMessage.ClickedReplaceImage({ element }),
            RequestedCropImage: ({ element }) => AppMessage.ClickedCropImage({ element })
          }
        }),
        BottomStrip(h, {
          onEmit: { RequestedView: ({ kind }) => AppMessage.RequestedView({ kind }) }
        })
      ),
      ProjectsDialog(h, {
        props: {
          open: model.projects,
          current: status?.id != null && info !== null ? { project: status.id, name: info.name, count: info.total } : null,
          readOnly
        },
        onEmit: {
          RequestedClose: () => AppMessage.ClosedProjects(),
          RequestedOpen: ({ project }) => AppMessage.RequestedOpenProject({ project }),
          RequestedNew: () => AppMessage.RequestedNewProject({ kind: "blank" }),
          RequestedOpenFile: () => AppMessage.RequestedOpenFile(),
          DeletedOpenProject: ({ name }) => AppMessage.DeletedOpenProject({ name }),
          Noticed: ({ text, tone }) => AppMessage.Noticed({ text, tone, undo: null })
        }
      }),
      h.dialog
        .class(dialog({ w: "w-[min(440px,calc(100%_-_48px))]" }), "export-dialog")
        .attr("aria-labelledby", "export-title")
        .attr("closedby", "any")
        .modal(model.exporting !== null)
        .on("cancel", AppMessage.ClosedExportDialog())
        .on("close", AppMessage.ClosedExportDialog())
        .children(
          h.div.class(dialogHead()).children(
            h.h2.attr("id", "export-title").children("Export SVG"),
            h.button
              .class(btn({ icon: true }))
              .attrs({ type: "button", "aria-label": "Close" })
              .on("click", AppMessage.ClosedExportDialog())
              .children(Icon(h, "close"))
          ),
          h.div.class("flex flex-col gap-3.5 min-h-0 pt-1 px-[18px] pb-4 export-body").children(
            h.span.class("-mb-2 text-muted text-sm").attr("id", "export-area").children("Area"),
            h.div.class(seg()).attrs({ role: "group", "aria-labelledby": "export-area" }).children(
              exportAreas.map((entry) =>
                h.button
                  .key(entry.area)
                  .class(btn({ size: "small" }, { ...btnSegment, h: "h-7", fs: "text-base" }))
                  .attrs({ type: "button", "aria-pressed": model.exporting?.area === entry.area ? "true" : "false" })
                  .disabled(entry.area === "selection" && (selected === null || selected.size === 0))
                  .on("click", AppMessage.ClickedExportArea({ area: entry.area }))
                  .children(entry.label)
              )
            ),
            exportWarn === null &&
              h.button
                .class("pt-toggle export-option flex items-center justify-between gap-6 min-h-7 px-4 py-3 border border-border bg-surface text-text text-sm text-left focus-visible:outline-none")
                .attrs({ type: "button", "aria-pressed": model.exporting?.transparent === true ? "true" : "false" })
                .on("click", AppMessage.ClickedExportBackground())
                .children(
                  h.span.class("grid gap-0.5").children(h.strong.class("text-base font-medium").children("Transparent background"), h.span.class("text-muted text-sm").children("Leave the canvas color out.")),
                  h.span.class(switchKnob()).attr("aria-hidden", "true")
                ),
            exportWarn === null && h.p.class(hintText({ box: "m-0 text-muted text-sm leading-[1.45] text-pretty" })).children("Hidden shapes stay out, except bindable ones. mappd can read this SVG back."),
            exportWarn !== null &&
              h.div.class("export-warn flex items-start gap-2.5 p-[10px_12px] rounded-lg bg-warn-soft leading-[1.45] [&>.icon]:flex-none [&>.icon]:mt-0.5 [&>.icon]:text-warn").attr("role", "alert").children(
                Icon(h, "warn"),
                h.div.class("flex flex-col gap-1.5 min-w-0").children(
                  h.p.class("m-0 text-text").children(
                    `${exportWarn.length.toLocaleString("en")} ${exportWarn.length === 1 ? "name has a problem" : "names have problems"}. They go out as they are.`
                  ),
                  h.div.class(suggest()).children(
                    exportWarn.slice(0, warnChips).map((entry) =>
                      h.span
                        .key(entry.name)
                        .class(entry.name === "" ? italicChip : suggestChip())
                        .children(entry.name === "" ? "no name" : entry.name, entry.count > 1 && ` ×${entry.count}`)
                    ),
                    exportWarn.length > warnChips &&
                      h.span.key("more").class(mutedChip).children(`+${(exportWarn.length - warnChips).toLocaleString("en")} more`)
                  )
                )
              )
          ),
          exportWarn === null
            ? h.div.class(dialogFoot({ confirm: true })).children(
              h.button.class(btn({ look: "outline" })).attr("type", "button").on("click", AppMessage.ClosedExportDialog()).children("Cancel"),
              h.button.class(btn({ look: "solid" })).attrs({ type: "button", autofocus: "" }).on("click", AppMessage.ClickedExportSvg()).children(Icon(h, "download"), "Export")
            )
            : h.div.class(dialogFoot({ confirm: true })).children(
              h.button.class(btn({ size: "small" }, { lead: "-ml-2" })).attr("type", "button").on("click", AppMessage.ClickedShowNameIssues()).children("Fix names"),
              h.span.class("flex-1"),
              h.button.class(btn({ look: "outline" })).attr("type", "button").on("click", AppMessage.ClosedExportDialog()).children("Cancel"),
              h.button.class(btn({ look: "solid" })).attrs({ type: "button", autofocus: "" }).on("click", AppMessage.ClickedExportAnyway()).children(Icon(h, "download"), "Export anyway")
            )
        ),
      h.dialog
        .class(dialog({ w: "w-[min(600px,calc(100%_-_48px))]" }), "help-dialog")
        .attr("aria-labelledby", "help-title")
        .attr("closedby", "any")
        .modal(model.help)
        .on("cancel", AppMessage.ClosedHelp())
        .on("close", AppMessage.ClosedHelp())
        .children(
          h.div.class(dialogHead()).children(
            h.h2.attr("id", "help-title").children("Keyboard shortcuts"),
            h.div.class(search({ m: "m-0 mr-1", w: "w-[180px]" })).attr("role", "search").children(
              Icon(h, "search"),
              h.input
                .attrs({ type: "search", placeholder: "Find a key", "aria-label": "Find a key", spellcheck: "false", autofocus: "" })
                .value(model.helpQuery)
                .on("input", ({ value }) => AppMessage.UpdatedHelpQuery({ value }))
                .on("keydown", ({ key }) => key === "Escape" && model.helpQuery !== "" ? AppMessage.UpdatedHelpQuery({ value: "" }) : undefined, {
                  preventDefault: true
                })
            ),
            h.button
              .class(btn({ icon: true }))
              .attrs({ type: "button", "aria-label": "Close" })
              .on("click", AppMessage.ClosedHelp())
              .children(Icon(h, "close"))
          ),
          h.div.class("grid grid-cols-[1fr_1fr] auto-rows-max gap-x-7 gap-y-0 min-h-0 overflow-auto pt-1 px-[18px] pb-4").children(
            helpGroups.length === 0 && h.p.class("col-span-full m-[8px_0_4px] text-muted").children(`No shortcut matches “${model.helpQuery.trim()}”.`),
            helpGroups.flatMap((group) => [
              h.h3.key(group.title).class("col-span-full m-0 p-[14px_0_4px] first:pt-0 text-muted text-xs font-medium tracking-[0.05em] uppercase").children(group.title),
              ...group.rows.map((row) =>
                h.div.key(`${group.title}:${row.label}`).class("flex items-center justify-between gap-3 min-h-[30px] p-[4px_0] border-b border-b-border text-text-2 leading-[1.3]").children(
                  h.span(row.label),
                  h.span.class("inline-flex flex-none items-center gap-[3px]").attr("aria-label", comboLabel(row)).children(
                    comboParts(row).map((part, index) =>
                      part === null
                        ? h.span.key(String(index)).class("m-[0_2px] text-muted text-xs").children("or")
                        : h.span.key(String(index)).class(kbd()).children(part)
                    )
                  )
                )
              )
            ])
          )
        ),
      h.div.class("too-small").attr("role", "alert").children(
        h.div.class("flex flex-col items-center gap-2 max-w-[320px] text-center").children(
          h.span.class(emptyIcon()).attr("aria-hidden", "true").children(Icon(h, "maximize")),
          h.h1.class("m-0 text-lg font-semibold text-balance").children("Your window is too small"),
          h.p.class("m-0 text-muted text-balance").children("mappd needs room for its panels and canvas. Make the window bigger or zoom the page out."),
          h.p.class("m-0 text-muted text-balance").children("It needs at least ", h.span.class(num({ color: "text-text" })).children("1100 × 660"), " pixels.")
        )
      ),
      model.booting &&
        h.div.class("loading boot-cover absolute inset-0 z-5 flex flex-col items-center justify-center gap-2 p-6 bg-stage text-muted text-center [&.boot-cover]:fixed [&.boot-cover]:z-90 [&.boot-cover]:bg-chrome [&.fatal]:z-6").attrs({ role: "status", "aria-label": "Opening mappd" }).children(
          h.span.class(spinner).attr("aria-hidden", "true"),
          h.strong.class("text-text text-lg font-semibold text-balance").children("Opening mappd…")
        ),
      TipLayer(h, {})
    )
  }
})
