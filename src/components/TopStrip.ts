import { Command, Component, Mount, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Menu } from "@effect/ui-kit"
import { Effect, Schedule, Schema, Stream } from "effect"
import { Persistence } from "../persistence/service.ts"
import { DocView, LockState } from "../queries/views.ts"
import { EngineAction, EngineActions } from "./engineAction.ts"
import { Icon, type IconName } from "./Icon.ts"
import { ShowTab, Sticker, tabIcon } from "./brand.ts"
import { combo, modKey, shiftKey } from "../ui/keys.ts"
import { btn, btnNotice, menuCheck, menuItem, menuPopup, menuPositioner, notice, projectInput, pulse, screenTab, seg, sep, type Parts } from "../ui/styles.ts"
import { FocusInput } from "./mounts.ts"
import { ago } from "./projects/projects.ts"

const ProjectEntry = Schema.Struct({ project: Schema.String, name: Schema.String, savedAt: Schema.Number })

const recentLimit = 8

const projectName: Parts = {
  mark: "project-name",
  justify: "justify-start",
  minw: "min-w-[48px]",
  maxw: "max-w-[320px]",
  h: "h-6",
  px: "px-1.5",
  ov: "overflow-hidden text-ellipsis",
  fw: "font-medium",
  cur: "cursor-text",
  dOp: "disabled:opacity-100 aria-disabled:opacity-40",
  dCur: "disabled:cursor-default",
}

const projectTrigger: Parts = {
  mark: "project-trigger",
  ml: "-ml-0.5",
  icon: "[&_.icon]:text-muted",
}

export class ProjectList extends Query.StreamService<ProjectList>()("views/ProjectList", {
  success: Schema.Array(ProjectEntry),
  idleTimeToLive: "5 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      Stream.fromEffectSchedule(
        persistence.list.pipe(
          Effect.map((list) => [...list].sort((a, b) => b.savedAt - a.savedAt).slice(0, recentLimit + 1)),
          Effect.orElseSucceed(() => [])
        ),
        Schedule.spaced("2 seconds")
      )
  }))
}

export class RunTopStripAction extends Command.Service<RunTopStripAction>()("app/RunTopStripAction", {
  args: { action: EngineAction }
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const actions = yield* EngineActions
    return ({ action }) => actions.run(action)
  }))
}

export const Screen = Schema.Literals(["canvas", "names"])
export type Screen = typeof Screen.Type

const screens: ReadonlyArray<{ readonly screen: Screen; readonly label: string; readonly icon: IconName }> = [
  { screen: "canvas", label: "Canvas", icon: "rect" },
  { screen: "names", label: "Names", icon: "grid" }
]

export const ColorScheme = Schema.Literals(["system", "light", "dark"])
export type ColorScheme = typeof ColorScheme.Type

const schemes: ReadonlyArray<{ readonly scheme: ColorScheme; readonly label: string; readonly icon: IconName }> = [
  { scheme: "system", label: "System", icon: "monitor" },
  { scheme: "light", label: "Light", icon: "sun" },
  { scheme: "dark", label: "Dark", icon: "moon" }
]

export const TopStripProps = Schema.Struct({
  theme: ColorScheme,
  opening: Schema.Boolean,
  project: Schema.NullOr(Schema.String),
  lock: LockState,
  screen: Screen,
  panel: Schema.Boolean
})

export const TopStripMessage = UiSchema.TaggedEnum({
  RequestedOpenProjectMenu: {},
  RequestedCloseProjectMenu: {},
  PickedProjectMenuItem: { value: Schema.String },
  ClickedProjectName: {},
  UpdatedNameDraft: { value: Schema.String },
  PressedNameKey: { key: Schema.String },
  BlurredNameInput: {},
  ClickedUndo: {},
  ClickedRedo: {},
  RequestedOpenSchemeMenu: {},
  RequestedCloseSchemeMenu: {},
  PickedScheme: { value: Schema.String },
  ClickedHelp: {},
  ClickedTakeOver: {},
  ClickedCancelTakeover: {},
  ClickedSaveCopy: {},
  ClickedReload: {},
  ClickedScreenTab: { screen: Screen },
  PressedScreenTabArrow: {},
  ClickedPanelToggle: {}
})

export const TopStripEvents = UiSchema.TaggedEnum({
  RequestedScreen: { screen: Screen },
  RequestedNewProject: { kind: Schema.Literals(["blank", "demo", "starry-night"]) },
  RequestedOpenProject: { project: Schema.String },
  RequestedAllProjects: {},
  RequestedDeleteProject: {},
  RequestedOpenFile: {},
  RequestedImportSvg: {},
  RequestedDownloadProject: {},
  RequestedExportSvg: {},
  RequestedTheme: { theme: ColorScheme },
  RequestedHelp: {},
  RequestedPanel: { open: Schema.Boolean },
  RequestedTakeOver: {},
  RequestedCancelTakeover: {},
  RequestedSaveCopy: {},
  RequestedReload: {}
})

const run = (action: EngineAction) => RunTopStripAction.make({ action })

const TopStripDef = Html.component({
  name: "TopStrip",
  props: TopStripProps,
  model: Schema.Struct({ menu: Schema.Boolean, schemeMenu: Schema.Boolean, editing: Schema.Boolean, draft: Schema.String }),
  message: TopStripMessage,
  events: TopStripEvents,
  queries: {
    doc: { query: DocView, args: () => ({}) },
    projects: { query: ProjectList, args: ({ model }) => model.menu ? {} : undefined }
  }
})

const commitName = TopStripDef.update(($) => {
  const doc = $.queries.doc
  const name = $.model.draft.trim()
  const step = $.evolve({ editing: false })
  if (doc._tag !== "Success" || name === "" || name === doc.value.name) return step
  return step.run(run(EngineAction.RenameProject({ name })))
})

const startEditing = TopStripDef.update(($) => {
  const doc = $.queries.doc
  if (doc._tag !== "Success" || doc.value.mode !== "ready") return $.model
  return $.evolve({ editing: true, menu: false, draft: doc.value.name })
})

export const TopStripNoDeps = TopStripDef.make({
  init: () => ({ menu: false, schemeMenu: false, editing: false, draft: "" }),
  update: {
    RequestedOpenProjectMenu: ($) => $.evolve({ menu: true }),
    RequestedCloseProjectMenu: ($) => $.evolve({ menu: false }),
    PickedProjectMenuItem: ($, { value }) => {
      const closed = $.evolve({ menu: false })
      if (value === "new") return closed.emit(TopStripEvents.RequestedNewProject({ kind: "blank" }))
      if (value === "demo") return closed.emit(TopStripEvents.RequestedNewProject({ kind: "demo" }))
      if (value === "starry-night") return closed.emit(TopStripEvents.RequestedNewProject({ kind: "starry-night" }))
      if (value === "rename") return $.combine(startEditing)
      if (value === "all") return closed.emit(TopStripEvents.RequestedAllProjects())
      if (value === "delete") return closed.emit(TopStripEvents.RequestedDeleteProject())
      if (value === "open-file") return closed.emit(TopStripEvents.RequestedOpenFile())
      if (value === "import-svg") return closed.emit(TopStripEvents.RequestedImportSvg())
      if (value === "download") return closed.emit(TopStripEvents.RequestedDownloadProject())
      if (value === "export-svg") return closed.emit(TopStripEvents.RequestedExportSvg())
      if (value.startsWith("open:")) {
        return closed.emit(TopStripEvents.RequestedOpenProject({ project: value.slice(5) }))
      }
      return closed
    },
    ClickedProjectName: ($) => $.combine(startEditing),
    UpdatedNameDraft: ($, { value }) => $.evolve({ draft: value }),
    PressedNameKey: ($, { key }) => key === "Enter" ? $.combine(commitName) : $.evolve({ editing: false }),
    BlurredNameInput: ($) => $.model.editing ? $.combine(commitName) : $.model,
    ClickedUndo: ($) => $.evolve({}).run(run(EngineAction.Undo())),
    ClickedRedo: ($) => $.evolve({}).run(run(EngineAction.Redo())),
    RequestedOpenSchemeMenu: ($) => $.evolve({ schemeMenu: true }),
    RequestedCloseSchemeMenu: ($) => $.evolve({ schemeMenu: false }),
    PickedScheme: ($, { value }) => {
      const closed = $.evolve({ schemeMenu: false })
      const scheme = schemes.find((entry) => entry.scheme === value)
      return scheme === undefined || scheme.scheme === $.props.theme ? closed : closed.emit(TopStripEvents.RequestedTheme({ theme: scheme.scheme }))
    },
    ClickedHelp: ($) => $.evolve({}).emit(TopStripEvents.RequestedHelp()),
    ClickedPanelToggle: ($) => $.evolve({}).emit(TopStripEvents.RequestedPanel({ open: !$.props.panel })),
    ClickedTakeOver: ($) => $.evolve({}).emit(TopStripEvents.RequestedTakeOver()),
    ClickedCancelTakeover: ($) => $.evolve({}).emit(TopStripEvents.RequestedCancelTakeover()),
    ClickedSaveCopy: ($) => $.evolve({}).emit(TopStripEvents.RequestedSaveCopy()),
    ClickedReload: ($) => $.evolve({}).emit(TopStripEvents.RequestedReload()),
    ClickedScreenTab: ($, { screen }) => $.evolve({}).emit(TopStripEvents.RequestedScreen({ screen })),
    PressedScreenTabArrow: ($) =>
      $.evolve({}).emit(TopStripEvents.RequestedScreen({ screen: $.props.screen === "canvas" ? "names" : "canvas" }))
  },
  view: (h, model) => {
    const props = h.props
    const doc = h.queries.doc
    const info = doc._tag === "Success" ? doc.value : null
    const name = props.opening || info === null ? "Opening…" : info.name
    const editable = info !== null && info.mode === "ready"
    const readOnly = props.lock !== "owner" && props.lock !== "none"
    const access = readOnly ? "read" : "edit"
    const tabTitle = props.opening || info === null ? "mappd" : `${info.name} · mappd`
    const projects = h.queries.projects
    const recent = projects._tag === "Success" ? projects.value.filter((entry) => entry.project !== props.project).slice(0, recentLimit) : []
    const items = [
      { value: "rename", label: "Rename", disabled: !editable },
      { value: "new", label: "New project" },
      { value: "all", label: "All projects" },
      { value: "demo", label: "New 50k demo" },
      { value: "starry-night", label: "Starry Night demo" },
      { value: "open-file", label: "Open file", disabled: props.opening },
      { value: "import-svg", label: "Import SVG", disabled: !editable || readOnly },
      { value: "download", label: "Download project", disabled: info === null },
      { value: "export-svg", label: "Export SVG", disabled: info === null },
      { value: "delete", label: "Delete project", disabled: info === null || props.project === null },
      ...recent.map((entry) => ({ value: `open:${entry.project}`, label: entry.name }))
    ]
    const undoLabel = info?.undo ?? null
    const redoLabel = info?.redo ?? null
    return h.header.class("top [grid-area:top] flex items-center gap-2.5 min-w-0 p-[0_10px_0_12px] bg-chrome").attr("aria-label", "Project").children(
      h.div.class("flex items-center -mr-1").onMount(ShowTab({ title: tabTitle, icon: tabIcon(props.project, access) })).children(
        Sticker(h, props.project, access)
      ),
      h.div.class("project flex items-center min-w-0 gap-0").children(
        model.editing
          ? h.input
            .class(projectInput())
            .attrs({ type: "text", "aria-label": "Project name", spellcheck: "false", maxlength: "120" })
            .value(model.draft)
            .on("input", ({ value }) => TopStripMessage.UpdatedNameDraft({ value }))
            .on("keydown", ({ key }) =>
              key === "Enter" || key === "Escape" ? TopStripMessage.PressedNameKey({ key }) : undefined, {
              preventDefault: true
            })
            .on("blur", TopStripMessage.BlurredNameInput())
            .onMount(FocusInput().pipe(Mount.map(() => Component.noop)))
          : h.button
            .class(btn({}, projectName))
            .attrs({ type: "button", "data-tip": editable ? "Rename project" : name })
            .disabled(!editable && info === null)
            .on("click", TopStripMessage.ClickedProjectName())
            .children(name),
        Menu(h, {
          key: "project",
          props: { open: model.menu, items, side: "bottom", align: "start", sideOffset: 6 },
          onEmit: {
            RequestedOpen: () => TopStripMessage.RequestedOpenProjectMenu(),
            RequestedClose: () => TopStripMessage.RequestedCloseProjectMenu(),
            Picked: ({ value }) => TopStripMessage.PickedProjectMenuItem({ value }),
            Highlighted: () => undefined,
            RequestedQuery: () => undefined,
            Settled: () => undefined
          },
          view: (projectMenu) =>
            h.div.children(
              projectMenu.trigger({ element: h.button })
                .class(btn({ size: "small", icon: true }, projectTrigger))
                .attrs({ type: "button", "aria-label": "Project menu", "data-tip": "Project menu" })
                .children(Icon(h, "chevron")),
              projectMenu.positioner(h.div).class(menuPositioner()).children(
                projectMenu.popup(h.div).class(menuPopup()).children(
                  h.div.class("p-[6px_8px_4px] text-muted text-xs font-medium").attr("role", "presentation").children(name),
                  projectMenu.item({ element: h.div, value: "rename" }).class(menuItem()).children(
                    Icon(h, "pencil"),
                    "Rename"
                  ),
                  projectMenu.item({ element: h.div, value: "new" }).class(menuItem()).children(
                    Icon(h, "filePlus"),
                    "New project"
                  ),
                  projectMenu.item({ element: h.div, value: "all" }).class(menuItem()).children(
                    Icon(h, "folder"),
                    "All projects"
                  ),
                  projectMenu.separator(h.div).class("h-px my-1 -mx-1 bg-border"),
                  projectMenu.item({ element: h.div, value: "demo" }).class(menuItem()).children(
                    Icon(h, "shapes"),
                    "New 50k demo",
                    h.span.class("hint").children("50,000")
                  ),
                  projectMenu.item({ element: h.div, value: "starry-night" }).class(menuItem()).children(
                    Icon(h, "star"),
                    "Starry Night demo",
                    h.span.class("hint").children("200,000")
                  ),
                  projectMenu.separator(h.div).class("h-px my-1 -mx-1 bg-border"),
                  projectMenu.item({ element: h.div, value: "open-file" }).class(menuItem()).children(
                    Icon(h, "upload"),
                    "Open file",
                    h.span.class("hint").children(".mappd, .svg")
                  ),
                  projectMenu.item({ element: h.div, value: "import-svg" }).class(menuItem()).children(
                    Icon(h, "image"),
                    "Import SVG"
                  ),
                  projectMenu.item({ element: h.div, value: "download" }).class(menuItem()).children(
                    Icon(h, "download"),
                    "Download project"
                  ),
                  projectMenu.item({ element: h.div, value: "export-svg" }).class(menuItem()).children(
                    Icon(h, "download"),
                    "Export SVG"
                  ),
                  projectMenu.separator(h.div).class("h-px my-1 -mx-1 bg-border"),
                  projectMenu.item({ element: h.div, value: "delete" }).class(menuItem({ danger: true })).children(
                    Icon(h, "trash"),
                    "Delete project"
                  ),
                  recent.length > 0 && projectMenu.separator(h.div).class("h-px my-1 -mx-1 bg-border"),
                  recent.length > 0 && h.div.class("p-[6px_8px_4px] text-muted text-xs font-medium").attr("role", "presentation").children("Recent"),
                  ...recent.map((entry) =>
                    projectMenu.item({ element: h.div.key(entry.project), value: `open:${entry.project}` })
                      .class(menuItem())
                      .children(
                        Icon(h, "map"),
                        entry.name,
                        h.span.class("hint").children(ago(entry.savedAt))
                      )
                  )
                )
              )
            )
        })
      ),
      h.span.class(sep()).attr("aria-hidden", "true"),
      h.div.class(seg({ marker: "screen-tabs" })).attrs({ role: "tablist", "aria-label": "Screen" }).children(
        screens.map((entry) =>
          h.button
            .key(entry.screen)
            .class(screenTab())
            .attrs({
              type: "button",
              role: "tab",
              id: `tab-${entry.screen}`,
              "aria-selected": props.screen === entry.screen ? "true" : "false",
              "aria-controls": entry.screen === "names" ? "names-panel" : "canvas-panel",
              tabindex: props.screen === entry.screen ? "0" : "-1",
              "data-tip": `${entry.label}  N`
            })
            .on("click", TopStripMessage.ClickedScreenTab({ screen: entry.screen }))
            .on("keydown", ({ key }) => key === "ArrowLeft" || key === "ArrowRight" ? TopStripMessage.PressedScreenTabArrow() : undefined, {
              preventDefault: true
            })
            .children(Icon(h, entry.icon), entry.label)
        )
      ),
      h.div.class("flex-1"),
      h.div.class("top-center flex items-center gap-2 min-w-0").attr("aria-live", "polite").children(
        props.lock === "reader" &&
          h.div.class(notice()).attr("role", "status").children(
            Icon(h, "lock"),
            "Open in another tab. You can look but not edit.",
            h.button.class(btn({ look: "solid" }, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedTakeOver())
              .children("Take over")
          ),
        props.lock === "waiting" &&
          h.div.class(notice()).attr("role", "status").children(
            h.span.class(pulse()).attr("aria-hidden", "true"),
            "Asking the other tab to let go…",
            h.button.class(btn({}, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedCancelTakeover())
              .children("Cancel")
          ),
        props.lock === "moved" &&
          h.div.class(notice()).attr("role", "status").children(
            Icon(h, "tab"),
            "Editing moved to another tab.",
            h.button.class(btn({ look: "solid" }, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedTakeOver())
              .children("Take back")
          ),
        props.lock === "removed" &&
          h.div.class(notice({ mark: "warn" })).attr("role", "alert").children(
            Icon(h, "trash"),
            "Another tab deleted this project.",
            h.button.class(btn({ look: "solid" }, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedSaveCopy())
              .children("Save as new")
          ),
        props.lock === "behind" &&
          h.div.class(notice({ mark: "warn" })).attr("role", "alert").children(
            Icon(h, "tab"),
            "Could not read the other tab's changes.",
            h.button.class(btn({ look: "solid" }, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedReload())
              .children("Reload")
          ),
        props.lock === "closed" &&
          h.div.class(notice({ mark: "warn" })).attr("role", "alert").children(
            Icon(h, "tab"),
            "A newer mappd opened in another tab.",
            h.button.class(btn({ look: "solid" }, btnNotice)).attr("type", "button").on("click", TopStripMessage.ClickedReload())
              .children("Reload")
          )
      ),
      h.div.class("flex-1"),
      h.div.class("top-tools flex items-center gap-0.5").children(
        h.button
          .class(btn({ icon: true }))
          .attrs({
            type: "button",
            "aria-label": undoLabel === null ? "Undo" : `Undo ${undoLabel}`,
            "data-tip": undoLabel === null ? `Undo  ${combo(modKey, "Z")}` : `Undo ${undoLabel}  ${combo(modKey, "Z")}`
          })
          .disabled(undoLabel === null || readOnly)
          .on("click", TopStripMessage.ClickedUndo())
          .children(Icon(h, "undo")),
        h.button
          .class(btn({ icon: true }))
          .attrs({
            type: "button",
            "aria-label": redoLabel === null ? "Redo" : `Redo ${redoLabel}`,
            "data-tip": redoLabel === null ? `Redo  ${combo(shiftKey, modKey, "Z")}` : `Redo ${redoLabel}  ${combo(shiftKey, modKey, "Z")}`
          })
          .disabled(redoLabel === null || readOnly)
          .on("click", TopStripMessage.ClickedRedo())
          .children(Icon(h, "redo")),
        h.span.class(sep({ mx: "mx-1.5" })).attr("aria-hidden", "true"),
        h.button
          .class(btn({ icon: true }))
          .attrs({ type: "button", "aria-label": "Keyboard shortcuts", "data-tip": "Shortcuts  ?", "data-tip-side": "down-end" })
          .on("click", TopStripMessage.ClickedHelp())
          .children(Icon(h, "keyboard")),
        Menu(h, {
          key: "scheme",
          props: {
            open: model.schemeMenu,
            items: schemes.map((entry) => ({ value: entry.scheme, label: entry.label, checked: props.theme === entry.scheme })),
            side: "bottom",
            align: "end",
            sideOffset: 6
          },
          onEmit: {
            RequestedOpen: () => TopStripMessage.RequestedOpenSchemeMenu(),
            RequestedClose: () => TopStripMessage.RequestedCloseSchemeMenu(),
            Picked: ({ value }) => TopStripMessage.PickedScheme({ value }),
            Highlighted: () => undefined,
            RequestedQuery: () => undefined,
            Settled: () => undefined
          },
          view: (schemeMenu) =>
            h.div.children(
              schemeMenu.trigger({ element: h.button })
                .class(btn({ icon: true }))
                .attrs({ type: "button", "aria-label": "Color scheme", "data-tip": "Color scheme", "data-tip-side": "down-end" })
                .children(Icon(h, schemes.find((entry) => entry.scheme === props.theme)?.icon ?? "moon")),
              schemeMenu.positioner(h.div).class(menuPositioner()).children(
                schemeMenu.popup(h.div).class(menuPopup({ mark: "scheme-menu" })).children(
                  h.div.class("p-[6px_8px_4px] text-muted text-xs font-medium").attr("role", "presentation").children("Color scheme"),
                  ...schemes.map((entry) =>
                    schemeMenu.radioItem({ element: h.div.key(entry.scheme), value: entry.scheme })
                      .class(menuItem())
                      .children(
                        h.span.class(menuCheck()).attr("aria-hidden", "true").children(props.theme === entry.scheme && Icon(h, "check")),
                        entry.label
                      )
                  )
                )
              )
            )
        }),
        h.button
          .class(btn({ icon: true }))
          .attrs({
            type: "button",
            "aria-label": "Properties panel",
            "aria-expanded": props.panel ? "true" : "false",
            "aria-controls": "properties-panel",
            "data-tip": props.panel ? "Hide panel" : "Show panel",
            "data-tip-side": "down-end"
          })
          .on("click", TopStripMessage.ClickedPanelToggle())
          .children(Icon(h, "panelRight"))
      )
    )
  }
})

export const TopStrip = Component.provide(TopStripNoDeps, [RunTopStripAction.layer, ProjectList.layer])
