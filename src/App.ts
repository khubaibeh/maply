import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { applyAction, EngineAction } from "./engine/actions.ts"
import { BottomStrip } from "./components/BottomStrip.ts"
import { Icon, type IconName } from "./components/Icon.ts"
import { untitledName } from "./components/projects.ts"
import { ProjectsDialog } from "./components/ProjectsDialog.ts"
import { combo, comboLabel, comboParts, layoutKey, modKey, pressedCode, shiftKey, shortcutGroups } from "./components/keys.ts"
import { LeftPanel } from "./components/LeftPanel.ts"
import { MenuKeys } from "./components/mounts.ts"
import { TipLayer } from "./components/Tips.ts"
import { RightPanel } from "./components/RightPanel.ts"
import { TopStrip } from "./components/TopStrip.ts"
import { repairNotice } from "./domain/pathEdit.ts"
import { compareOrder, defaultCanvas, emptyGrid } from "./engine/document.ts"
import { EngineInstance } from "./engine/service.ts"
import { systemClip } from "./stage/clipboard.ts"
import { makeElements } from "./engine/testing.ts"
import { Database, Persistence } from "./persistence/service.ts"
import { DocView, type PointsInfo, PointsView, ProjectView, SelectionView, viewLayers } from "./queries/views.ts"
import { ContinueRequest, DrawStage, DropRequest, PasteRequest, ReplaceRequest, StageTool, ViewRequest } from "./stage/DrawStage.ts"

const projectKey = "mappd:project"
const themeKey = "mappd:theme"

const Theme = Schema.Literals(["light", "dark"])
type Theme = typeof Theme.Type

const ViewKind = Schema.Literals(["fit", "in", "out", "actual", "selection"])

export const AppMessage = UiSchema.TaggedEnum({
  SucceededOpenWorkspace: { name: Schema.String, total: Schema.Number, repaired: Schema.Number },
  FailedOpenWorkspace: { reason: Schema.String },
  StartedStage: { mode: Schema.String },
  FinishedTool: {},
  Noticed: { text: Schema.String },
  PickedTool: { tool: StageTool },
  LockedTool: { tool: StageTool },
  RequestedImageFile: {},
  RequestedContinue: {},
  RequestedNewProject: { kind: Schema.Literals(["blank", "demo"]) },
  RequestedOpenProject: { project: Schema.String },
  RequestedTheme: { theme: Theme },
  RequestedHelp: {},
  RequestedView: { kind: ViewKind },
  RequestedFocusSelection: {},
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
  CompletedTakeOver: { kind: Schema.String, reason: Schema.String },
  ClosedHelp: {},
  RequestedAllProjects: {},
  RequestedDeleteProject: {},
  ClosedProjects: {},
  DeletedOpenProject: { name: Schema.String },
  PressedSave: {},
  CompletedSave: { ok: Schema.Boolean, reason: Schema.String },
  PressedToggle: { field: Schema.Literals(["locked", "visible"]) },
  OpenedStageMenu: { x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number },
  ClickedStageMenuItem: { item: Schema.String },
  ClickedDocument: {}
})

const Fresh = Schema.NullOr(Schema.Literals(["blank", "demo", "copy"]))
type Fresh = typeof Fresh.Type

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

const services = Persistence.layer.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.suspend(() => Database.layerWith({ factory: indexedDB, name: "mappd", blocked: blockedNotice })),
      EngineInstance.layer
    )
  )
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
          elements: Array.from(document.byId.values()).sort(compareOrder)
        })
        yield* rememberProject(id)
      })
      const create = (count: number) =>
        Effect.gen(function*() {
          const names = count === 0 ? (yield* persistence.list).map((entry) => entry.name) : []
          const id = yield* persistence.create({
            name: count === 0 ? untitledName(names) : `Demo ${count.toLocaleString("en")}`,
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
        if (reopened !== null && reopened.kind === "opened") {
          yield* rememberProject(newest!.project)
          return reopened.repaired
        }
        yield* create(0)
        return 0
      })
      return ({ fresh, project }) =>
        Effect.gen(function*() {
          let repaired = 0
          if (fresh === "blank") yield* create(0)
          else if (fresh === "demo") yield* create(50_000)
          else if (fresh === "copy") yield* copy
          else {
            const target = project ?? (yield* lastProject)
            const opened = target === null ? null : yield* persistence.open(target)
            if (opened !== null && opened.kind === "opened") {
              yield* rememberProject(target!)
              repaired = opened.repaired
            } else repaired = yield* reopen
          }
          return AppMessage.SucceededOpenWorkspace({ name: core.document.name, total: core.document.byId.size, repaired })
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
    const clip = systemClip(core)
    return ({ action }) => Effect.sync(() => applyAction(core, action, clip))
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

export class SaveNow extends Command.Service<SaveNow>()("app/SaveNow", {
  success: AppMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      persistence.flush.pipe(
        Effect.map((result) =>
          AppMessage.CompletedSave({ ok: result.kind === "saved", reason: result.kind === "failed" ? result.reason : "" })
        )
      )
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

const zoomKeys: Record<string, typeof ViewKind.Type> = {
  "+": "in",
  "=": "in",
  "-": "out",
  "_": "out",
  ")": "actual",
  "!": "fit",
  "@": "selection"
}

const shiftedDigits: Record<string, typeof ViewKind.Type> = { "0": "actual", "1": "fit", "2": "selection" }

const modZoom: Record<string, typeof ViewKind.Type> = {
  Equal: "in",
  NumpadAdd: "in",
  Minus: "out",
  NumpadSubtract: "out",
  Digit0: "actual",
  Numpad0: "actual"
}

export const shortcut = (key: string, mod: boolean, shift: boolean, alt: boolean, code = pressedCode()): typeof AppMessage.Type | undefined => {
  const lower = layoutKey(key, code)
  const press = (action: EngineAction) => AppMessage.PressedShortcut({ action })
  if (alt) return undefined
  if (mod) {
    const zoom = modZoom[code] ?? (key === "=" || key === "+" ? "in" : key === "-" ? "out" : key === "0" ? "actual" : undefined)
    if (zoom !== undefined && !(shift && zoom === "actual")) return AppMessage.RequestedView({ kind: zoom })
    if (lower === "z") return press(shift ? EngineAction.Redo() : EngineAction.Undo())
    if (lower === "y" && !shift) return press(EngineAction.Redo())
    if (lower === "a" && !shift) return press(EngineAction.SelectAll())
    if (lower === "d" && !shift) return press(EngineAction.Duplicate())
    if (lower === "l" && shift) return AppMessage.PressedToggle({ field: "locked" })
    if (lower === "h" && shift) return AppMessage.PressedToggle({ field: "visible" })
    if (key === "]" || key === "}") return press(EngineAction.Reorder({ where: "front" }))
    if (key === "[" || key === "{") return press(EngineAction.Reorder({ where: "back" }))
    return undefined
  }
  if (key === "?") return AppMessage.RequestedHelp()
  if (key === "Delete" || key === "Backspace") return press(EngineAction.Remove())
  if (key === "]") return press(EngineAction.Reorder({ where: "forward" }))
  if (key === "[") return press(EngineAction.Reorder({ where: "backward" }))
  if (key.startsWith("Arrow")) {
    const step = shift ? 10 : 1
    const dx = key === "ArrowLeft" ? -step : key === "ArrowRight" ? step : 0
    const dy = key === "ArrowUp" ? -step : key === "ArrowDown" ? step : 0
    return press(EngineAction.MoveBy({ dx, dy, coalesce: "nudge" }))
  }
  const digit = code.startsWith("Digit") ? code.slice(5) : null
  const zoom = shift && digit !== null ? shiftedDigits[digit] : zoomKeys[key] ?? (shift ? shiftedDigits[key] : undefined)
  if (zoom !== undefined) return AppMessage.RequestedView({ kind: zoom })
  const tool = shift ? undefined : toolKeys[lower]
  if (tool !== undefined) return AppMessage.PickedTool({ tool })
  return undefined
}

const lockable = (tool: typeof StageTool.Type): boolean => tool !== "select" && tool !== "hand"

const menuActions: Record<string, EngineAction> = {
  cut: EngineAction.Cut(),
  copy: EngineAction.Copy(),
  duplicate: EngineAction.Duplicate(),
  delete: EngineAction.Remove(),
  front: EngineAction.Reorder({ where: "front" }),
  back: EngineAction.Reorder({ where: "back" }),
  selectAll: EngineAction.SelectAll(),
  editPoints: EngineAction.EnterPoints({ id: null }),
  done: EngineAction.ExitPoints(),
  copyPath: EngineAction.Copy(),
  cutPath: EngineAction.CutPath(),
  duplicatePath: EngineAction.DuplicatePath(),
  deleteFit: EngineAction.OpenFit(),
  "pt-corner": EngineAction.PointEdit({ name: "corner" }),
  "pt-smooth": EngineAction.PointEdit({ name: "smooth" }),
  "pt-symmetric": EngineAction.PointEdit({ name: "symmetric" }),
  "pt-add": EngineAction.PointEdit({ name: "add" }),
  "pt-curve": EngineAction.PointEdit({ name: "curve" }),
  "pt-straighten": EngineAction.PointEdit({ name: "straighten" }),
  "pt-retract": EngineAction.PointEdit({ name: "retract" }),
  "pt-pull-in": EngineAction.PointEdit({ name: "pull-in" }),
  "pt-pull-out": EngineAction.PointEdit({ name: "pull-out" }),
  "pt-open": EngineAction.PointEdit({ name: "open" }),
  "pt-join": EngineAction.PointEdit({ name: "join" }),
  "pt-close": EngineAction.PointEdit({ name: "close" }),
  "pt-delete-segments": EngineAction.PointEdit({ name: "delete-segments" }),
  "pt-delete": EngineAction.PointEdit({ name: "delete" })
}

interface MenuEntry {
  readonly item: string
  readonly label: string
  readonly keys: string
  readonly edits: boolean
  readonly reason?: string | null
  readonly checked?: boolean
}

const pointMenuShape: ReadonlyArray<ReadonlyArray<{ readonly name: keyof PointsInfo["disabled"]; readonly label: string; readonly keys: string; readonly always: boolean }>> = [
  [
    { name: "corner", label: "Make corner", keys: "", always: true },
    { name: "smooth", label: "Make smooth", keys: "", always: true },
    { name: "symmetric", label: "Make symmetric", keys: "", always: true }
  ],
  [
    { name: "add", label: "Add point", keys: "", always: false },
    { name: "curve", label: "Curve", keys: "", always: false },
    { name: "straighten", label: "Straighten", keys: "", always: false },
    { name: "retract", label: "Retract handles", keys: "", always: false },
    { name: "pull-in", label: "Pull in-handle", keys: "", always: false },
    { name: "pull-out", label: "Pull out-handle", keys: "", always: false },
    { name: "open", label: "Open path", keys: "", always: false },
    { name: "join", label: "Join", keys: "", always: false },
    { name: "close", label: "Close path", keys: "", always: false },
    { name: "continue", label: "Continue path", keys: "", always: false },
    { name: "delete-segments", label: "Delete segment", keys: "", always: false }
  ],
  [
    { name: "delete", label: "Delete", keys: "⌫", always: true },
    { name: "delete-fit", label: "Delete and fit…", keys: combo(shiftKey, "⌫"), always: true }
  ]
]

const pointMenuGroups = (points: PointsInfo): ReadonlyArray<ReadonlyArray<MenuEntry>> => [
  ...pointMenuShape
    .map((group) =>
      group
        .filter((entry) => entry.always || points.disabled[entry.name] === null)
        .map((entry) => ({
          item: entry.name === "delete-fit" ? "deleteFit" : `pt-${entry.name}`,
          label: entry.name === "open" && points.breaks ? "Break path" : entry.label,
          keys: entry.keys,
          edits: true,
          reason: points.disabled[entry.name],
          ...(entry.name === "corner" || entry.name === "smooth" || entry.name === "symmetric"
            ? { checked: points.mode === entry.name }
            : {})
        }))
    )
    .filter((group) => group.length > 0),
  [
    { item: "copyPath", label: "Copy path", keys: combo(modKey, "C"), edits: false },
    { item: "cutPath", label: "Cut path", keys: "", edits: true },
    { item: "duplicatePath", label: "Duplicate path", keys: "", edits: true }
  ],
  [{ item: "done", label: "Done", keys: "Esc", edits: false }]
]

const menuWidth = 232

const StageMenu = (
  h: Html.H<typeof AppMessage.Type>,
  at: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
  selected: {
    readonly size: number
    readonly types: ReadonlyArray<string>
    readonly fields: Readonly<Record<string, { readonly kind: string; readonly value?: unknown }>>
  } | null,
  points: PointsInfo | null,
  readOnly: boolean
) => {
  const size = selected?.size ?? 0
  const locked = selected?.fields["locked"]
  const isLocked = locked !== undefined && locked.kind === "same" && locked.value === true
  const hidden = selected?.fields["visible"]
  const isHidden = hidden !== undefined && hidden.kind === "same" && hidden.value === false
  const onePath = size === 1 && selected?.types.length === 1 && selected.types[0] === "path"
  const editPoints: ReadonlyArray<MenuEntry> = onePath
    ? [{
      item: "editPoints",
      label: "Edit points",
      keys: "Enter",
      edits: true,
      reason: isLocked ? "Unlock the path first" : isHidden ? "Show the path first" : null
    }]
    : []
  const groups: ReadonlyArray<ReadonlyArray<MenuEntry>> = points !== null
    ? pointMenuGroups(points)
    : size > 0
    ? [
      ...(editPoints.length > 0 ? [editPoints] : []),
      [
        { item: "cut", label: "Cut", keys: combo(modKey, "X"), edits: true },
        { item: "copy", label: "Copy", keys: combo(modKey, "C"), edits: false },
        { item: "paste", label: "Paste", keys: combo(modKey, "V"), edits: true },
        { item: "duplicate", label: "Duplicate", keys: combo(modKey, "D"), edits: true },
        { item: "delete", label: "Delete", keys: "⌫", edits: true }
      ],
      [
        { item: "front", label: "Bring to front", keys: combo(modKey, "]"), edits: true },
        { item: "back", label: "Send to back", keys: combo(modKey, "["), edits: true }
      ],
      [
        { item: "lock", label: isLocked ? "Unlock" : "Lock", keys: combo(shiftKey, modKey, "L"), edits: true },
        { item: "hide", label: "Hide", keys: combo(shiftKey, modKey, "H"), edits: true },
        { item: "zoom", label: "Zoom to selection", keys: combo(shiftKey, "2"), edits: false }
      ]
    ]
    : [
      [
        { item: "paste", label: "Paste", keys: combo(modKey, "V"), edits: true },
        { item: "selectAll", label: "Select all", keys: combo(modKey, "A"), edits: false },
        { item: "fit", label: "Fit canvas", keys: combo(shiftKey, "1"), edits: false }
      ]
    ]
  const items = groups.reduce((sum, group) => sum + group.length, 0)
  const tall = items * 30 + (groups.length - 1) * 9 + 8
  const left = Math.max(8, Math.min(at.x, at.width - menuWidth - 8))
  const top = at.y + tall + 8 > at.height ? Math.max(8, at.y - tall) : at.y
  return h.div
    .class("menu-popup stage-menu")
    .attrs({ role: "menu", "aria-label": "Canvas actions" })
    .onMount(MenuKeys())
    .style({ left: `${left}px`, top: `${top}px` })
    .children(
      groups.flatMap((group, index) => [
        ...(index > 0 ? [h.div.key(`sep${index}`).class("menu-sep").attr("role", "separator")] : []),
        ...group.map((entry) =>
          h.button
            .key(entry.item)
            .class("menu-item")
            .attrs({
              type: "button",
              role: entry.checked === undefined ? "menuitem" : "menuitemradio",
              ...(entry.checked === undefined ? {} : { "aria-checked": entry.checked ? "true" : "false" }),
              ...(entry.reason === undefined || entry.reason === null ? {} : { "data-tip": entry.reason, "data-tip-side": "left" })
            })
            .disabled((entry.edits && readOnly) || (entry.reason !== undefined && entry.reason !== null))
            .on("click", AppMessage.ClickedStageMenuItem({ item: entry.item }))
            .children(
              entry.checked !== undefined && h.span.class("menu-check").attr("aria-hidden", "true").children(entry.checked ? "✓" : ""),
              h.span(entry.label),
              h.span.class("menu-keys").children(entry.keys)
            )
        )
      ])
    )
}

const AppDef = Html.component({
  name: "App",
  props: Schema.Struct({ initialTheme: Theme }),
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
    seq: Schema.Number,
    toast: Schema.NullOr(Schema.Struct({ id: Schema.Number, text: Schema.String })),
    error: Schema.NullOr(Schema.String),
    mode: Schema.String,
    menu: Schema.NullOr(Schema.Struct({ x: Schema.Number, y: Schema.Number, width: Schema.Number, height: Schema.Number }))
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
      seq: 0,
      toast: null,
      error: null,
      mode: "",
      menu: null
    }).run(OpenWorkspace.make({ fresh: null, project: null })),
  update: {
    SucceededOpenWorkspace: ($, { repaired }) =>
      repaired === 0
        ? $.evolve({ phase: "ready", error: null, view: { kind: "open", id: $.model.seq + 1 }, seq: (n) => n + 1 })
        : $.evolve({
          phase: "ready",
          error: null,
          view: { kind: "open", id: $.model.seq + 1 },
          toast: { id: $.model.seq + 2, text: repairNotice(repaired) },
          seq: (n) => n + 2
        }).run(WaitBeforeDismissal.make({ id: $.model.seq + 2 })),
    FailedOpenWorkspace: ($, { reason }) => $.evolve({ phase: "failed", error: reason }),
    StartedStage: ($, { mode }) => $.evolve({ mode }),
    FinishedTool: ($) => $.model.toolLock ? $.evolve({}) : $.evolve({ tool: "select" }),
    Noticed: ($, { text }) => $.combine(showToast(text)),
    PickedTool: ($, { tool }) => $.evolve({ tool, toolLock: false }).run(run(EngineAction.ExitPoints())),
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
    CompletedSave: ($, { ok, reason }) =>
      $.combine(showToast(ok ? "Saved." : reason === "not-owner" ? "This tab cannot save. Take over first." : "Save failed. Your work is still here.")),
    PressedToggle: ($, { field }) => $.evolve({}).run(run(EngineAction.Toggle({ field }))),
    RequestedView: requestView,
    RequestedFocusSelection: ($) =>
      $.evolve({ view: { kind: "selection", id: $.model.seq + 1 }, seq: (n) => n + 1 }),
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
    ClickedDocument: ($) => $.model.menu === null ? $.model : $.evolve({ menu: null }),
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
      if (item === "fit") return closed.evolve({ view: { kind: "fit", id: $.model.seq + 1 }, seq: (n) => n + 1 })
      if (item === "lock" || item === "hide") {
        return closed.run(run(EngineAction.Toggle({ field: item === "lock" ? "locked" : "visible" })))
      }
      return closed
    },
    PressedEscape: ($) =>
      $.model.menu !== null
        ? $.evolve({ menu: null })
        : $.model.help
        ? $.evolve({ help: false })
        : $.model.tool !== "select"
        ? $.evolve({ tool: "select", toolLock: false })
        : $.evolve({}).run(run(EngineAction.SelectNone()))
  },
  subscriptions: ($) => [
    $.model.menu !== null && HtmlSubscription.onDocument("click", () => AppMessage.ClickedDocument()),
    $.model.phase === "ready" &&
    HtmlSubscription.onDocument("keydown", (key) => {
      if (key.defaultPrevented || key.composing) return undefined
      if (key.key === "Escape") return key.editable || key.modal ? undefined : AppMessage.PressedEscape()
      if ($.model.menu !== null) return undefined
      const mod = key.ctrl || key.meta
      if (mod && !key.alt && !key.shift && key.key.toLowerCase() === "s") return AppMessage.PressedSave()
      if (key.editable || key.modal) return undefined
      return shortcut(key.key, mod, key.shift, key.alt)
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
    const imageSelected = selected !== null && selected.size === 1 && selected.types[0] === "image" && selected.primary !== null
    return h.div.class("root").children(
      h.div.class("shell").children(
        TopStrip(h, {
          props: { theme: model.theme, opening: model.phase === "opening", project: status?.id ?? null, lock },
          onEmit: {
            RequestedNewProject: ({ kind }) => AppMessage.RequestedNewProject({ kind }),
            RequestedOpenProject: ({ project }) => AppMessage.RequestedOpenProject({ project }),
            RequestedAllProjects: () => AppMessage.RequestedAllProjects(),
            RequestedDeleteProject: () => AppMessage.RequestedDeleteProject(),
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
          onEmit: {
            RequestedFocusSelection: () => AppMessage.RequestedFocusSelection(),
            OpenedMenu: () => AppMessage.OpenedListMenu()
          }
        }),
        h.main.class("stage-wrap").attr("aria-label", "Canvas").children(
          h.div
            .class("stage")
            .attrs({
              role: "application",
              "aria-label": "Drawing canvas",
              "aria-roledescription": "canvas",
              "aria-describedby": "stage-help"
            })
            .onMount(
              DrawStage({ tool, view: model.view, replace: model.replace, paste: model.paste, pen: model.pen, drop: model.drop, pick: model.pick }).pipe(
                Mount.map((report) =>
                  report.kind === "mode"
                    ? AppMessage.StartedStage({ mode: report.mode })
                    : report.kind === "tool-done"
                    ? AppMessage.FinishedTool()
                    : report.kind === "menu"
                    ? AppMessage.OpenedStageMenu({ x: report.x, y: report.y, width: report.width, height: report.height })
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
          model.menu !== null && StageMenu(h, model.menu, selected, points, readOnly),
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
        RightPanel(h, { props: { readOnly }, onEmit: { RequestedContinue: () => AppMessage.RequestedContinue() } }),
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
        .class("dialog help-dialog")
        .attr("aria-labelledby", "help-title")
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
          h.p.children("It needs at least ", h.span.class("mono").children("1100 × 660"), " pixels.")
        )
      ),
      TipLayer(h, {})
    )
  }
})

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
