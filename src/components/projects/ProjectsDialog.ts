import { Command, Component, Mount, Query, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { EngineInstance } from "../../engine/service.ts"
import { Persistence } from "../../persistence/service.ts"
import { forgetCamera } from "../../stage/camera/cameraStore.ts"
import { EngineAction, EngineActions } from "../engineAction.ts"
import { Icon } from "../Icon.ts"
import { FocusInput } from "../mounts.ts"
import { ago, matchProjects, projectCount, type ProjectRow, shapeCount, withLiveName } from "./projects.ts"
import { btn, dialog, dialogFoot, dialogHead, listEmpty, projectInput, search, type Parts } from "../../ui/styles.ts"

const projectOpen: Parts = {
  mark: "project-open",
  flex: "flex-1",
  minw: "min-w-0",
  h: "h-auto",
  px: "px-2.5 py-2",
  dir: "flex-col",
  items: "items-start",
  gap: "gap-px",
  align: "text-left",
  hov: "hover:not-disabled:not-aria-disabled:bg-transparent",
  act: "active:not-disabled:bg-transparent",
  dOp: "disabled:opacity-100 aria-disabled:opacity-40",
  dColor: "disabled:text-text",
}

const rowTool: Parts = {
  dOp: "opacity-0 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100",
}

const ProjectRowSchema = Schema.Struct({
  project: Schema.String,
  name: Schema.String,
  savedAt: Schema.Number,
  count: Schema.NullOr(Schema.Number),
  current: Schema.Boolean
})

export class AllProjects extends Query.StreamService<AllProjects>()("views/AllProjects", {
  args: { version: Schema.Number },
  success: Schema.Array(ProjectRowSchema),
  idleTimeToLive: "5 seconds"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    return () =>
      Stream.fromEffect(
        persistence.list.pipe(
          Effect.map((list): Array<ProjectRow> => {
            const current = persistence.status().project
            return [...list]
              .sort((a, b) => b.savedAt - a.savedAt)
              .map((entry) => ({ ...entry, current: entry.project === current }))
          }),
          Effect.orElseSucceed(() => [])
        )
      )
  }))
}

const Target = Schema.Struct({ project: Schema.String, name: Schema.String, count: Schema.NullOr(Schema.Number) })

export const ProjectsDialogMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { value: Schema.String },
  ClickedOpen: { project: Schema.String },
  ClickedRename: { project: Schema.String, name: Schema.String },
  UpdatedDraft: { value: Schema.String },
  PressedDraftKey: { key: Schema.String },
  BlurredDraft: {},
  ClickedDelete: { project: Schema.String, name: Schema.String, count: Schema.NullOr(Schema.Number) },
  ClickedCancelDelete: {},
  ClickedConfirmDelete: {},
  Closed: {},
  ClickedNew: {},
  ClickedOpenFile: {},
  FinishedRename: { ok: Schema.Boolean },
  FinishedDelete: { name: Schema.String, current: Schema.Boolean, ok: Schema.Boolean }
})

export const ProjectsDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedOpen: { project: Schema.String },
  RequestedNew: {},
  RequestedOpenFile: {},
  DeletedOpenProject: { name: Schema.String },
  Noticed: { text: Schema.String, tone: Schema.Literals(["ok", "bad"]) }
})

export const ProjectsDialogProps = Schema.Struct({
  open: Schema.NullOr(Schema.Literals(["all", "delete"])),
  current: Schema.NullOr(Target),
  readOnly: Schema.Boolean
})

const ProjectOp = UiSchema.TaggedEnum({
  Rename: { project: Schema.String, name: Schema.String },
  Delete: { project: Schema.String, name: Schema.String }
})

export class RunProjectOp extends Command.Service<RunProjectOp>()("app/RunProjectOp", {
  args: { op: ProjectOp },
  success: ProjectsDialogMessage
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const persistence = yield* Persistence
    const core = yield* EngineInstance
    const actions = yield* EngineActions
    return ({ op }) => {
      const current = persistence.status().project === op.project
      if (op._tag === "Rename") {
        if (current) {
          return actions.run(EngineAction.RenameProject({ name: op.name })).pipe(
            Effect.map(() => ProjectsDialogMessage.FinishedRename({ ok: core.document.name === op.name }))
          )
        }
        return persistence.rename(op.project, op.name).pipe(
          Effect.map((ok) => ProjectsDialogMessage.FinishedRename({ ok })),
          Effect.orElseSucceed(() => ProjectsDialogMessage.FinishedRename({ ok: false }))
        )
      }
      return persistence.remove(op.project).pipe(
        Effect.tap(() => Effect.sync(() => forgetCamera(op.project))),
        Effect.as(ProjectsDialogMessage.FinishedDelete({ name: op.name, current, ok: true })),
        Effect.orElseSucceed(() => ProjectsDialogMessage.FinishedDelete({ name: op.name, current, ok: false }))
      )
    }
  }))
}

const ProjectsDialogDef = Html.component({
  name: "ProjectsDialog",
  props: ProjectsDialogProps,
  model: Schema.Struct({
    search: Schema.String,
    renaming: Schema.NullOr(Schema.String),
    draft: Schema.String,
    confirm: Schema.NullOr(Target),
    version: Schema.Number,
    busy: Schema.Boolean
  }),
  message: ProjectsDialogMessage,
  events: ProjectsDialogEvents,
  queries: {
    projects: { query: AllProjects, args: ({ model, props }) => props.open === "all" ? { version: model.version } : undefined }
  }
})

const run = (op: typeof ProjectOp.Type) => RunProjectOp.make({ op })

const commitRename = ProjectsDialogDef.update(($) => {
  const project = $.model.renaming
  const name = $.model.draft.trim()
  const step = $.evolve({ renaming: null })
  if (project === null || name === "") return step
  const rows = $.queries.projects
  const before = rows._tag === "Success" ? withLiveName(rows.value, $.props.current).find((row) => row.project === project)?.name : undefined
  if (before === name) return step
  return step.run(run(ProjectOp.Rename({ project, name })))
})

const reset = { search: "", renaming: null, draft: "", confirm: null, busy: false } as const

export const ProjectsDialogNoDeps = ProjectsDialogDef.make({
  init: () => ({ ...reset, version: 0 }),
  update: {
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    ClickedOpen: ($, { project }) => $.evolve(reset).emit(ProjectsDialogEvents.RequestedOpen({ project })),
    ClickedRename: ($, { project, name }) => $.evolve({ renaming: project, draft: name }),
    UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
    PressedDraftKey: ($, { key }) => key === "Enter" ? $.combine(commitRename) : $.evolve({ renaming: null }),
    BlurredDraft: ($) => $.model.renaming === null ? $.model : $.combine(commitRename),
    ClickedDelete: ($, { project, name, count }) => $.evolve({ confirm: { project, name, count }, renaming: null }),
    ClickedCancelDelete: ($) =>
      $.props.open === "delete" ? $.evolve(reset).emit(ProjectsDialogEvents.RequestedClose()) : $.evolve({ confirm: null }),
    ClickedConfirmDelete: ($) => {
      const target = $.model.confirm ?? ($.props.open === "delete" ? $.props.current : null)
      if (target === null || $.model.busy) return $.model
      return $.evolve({ busy: true }).run(run(ProjectOp.Delete(target)))
    },
    Closed: ($) => $.evolve(reset).emit(ProjectsDialogEvents.RequestedClose()),
    ClickedNew: ($) => $.evolve(reset).emit(ProjectsDialogEvents.RequestedNew()),
    ClickedOpenFile: ($) => $.evolve(reset).emit(ProjectsDialogEvents.RequestedOpenFile()),
    FinishedRename: ($, { ok }) => {
      const step = $.evolve({ version: (n) => n + 1 })
      return ok ? step : step.emit(ProjectsDialogEvents.Noticed({ text: "The project could not be renamed.", tone: "bad" }))
    },
    FinishedDelete: ($, { name, current, ok }) => {
      if (!ok) {
        return $.evolve({ busy: false }).emit(ProjectsDialogEvents.Noticed({ text: "The project could not be deleted.", tone: "bad" }))
      }
      const step = $.evolve({ confirm: null, busy: false, version: (n) => n + 1 })
      if (current) return step.evolve(reset).emit(ProjectsDialogEvents.DeletedOpenProject({ name }))
      const notice = step.emit(ProjectsDialogEvents.Noticed({ text: `Deleted “${name}”.`, tone: "ok" }))
      return $.props.open === "delete" ? notice.evolve(reset).emit(ProjectsDialogEvents.RequestedClose()) : notice
    }
  },
  view: (h, model) => {
    const props = h.props
    const target = model.confirm ?? (props.open === "delete" ? props.current : null)
    const rows = h.queries.projects
    const all = rows._tag === "Success" ? withLiveName(rows.value, props.current) : []
    const shown = matchProjects(all, model.search)
    return h.dialog
      .class(dialog({ mark: "projects-dialog", w: "w-[min(440px,calc(100%-48px))]" }))
      .attr("aria-labelledby", "projects-title")
      .attr("closedby", "any")
      .modal(props.open !== null)
      .on("cancel", ProjectsDialogMessage.Closed())
      .on("close", ProjectsDialogMessage.Closed())
      .children(
        target !== null
          ? h.div.class("flex flex-col").attr("role", "alertdialog").attr("aria-describedby", "projects-warning").children(
            h.div.class(dialogHead()).children(
              h.h2.attr("id", "projects-title").children(`Delete “${target.name}”?`)
            ),
            h.div.class("flex flex-col gap-3.5 min-h-0 pt-1 px-[18px] pb-4").children(
              h.p.class("confirm-text m-0 text-text-2 leading-[1.5]").attr("id", "projects-warning").children(
                `This removes the project${
                  target.count === null ? " and all its shapes" : target.count === 0 ? "" : ` and its ${shapeCount(target.count)}`
                } from this browser. You cannot undo it.`
              )
            ),
            h.div.class(dialogFoot({ confirm: true })).children(
              h.button.class(btn({ look: "outline" })).attrs({ type: "button", autofocus: "" })
                .on("click", ProjectsDialogMessage.ClickedCancelDelete())
                .children("Cancel"),
              h.button.class(btn({ look: "danger" })).attr("type", "button")
                .disabled(model.busy)
                .on("click", ProjectsDialogMessage.ClickedConfirmDelete())
                .children("Delete")
            )
          )
          : h.div.class("flex flex-col min-h-0").children(
            h.div.class(dialogHead()).children(
              h.h2.attr("id", "projects-title").children("All projects"),
              h.button
                .class(btn({ icon: true }))
                .attrs({ type: "button", "aria-label": "Close" })
                .on("click", ProjectsDialogMessage.Closed())
                .children(Icon(h, "close"))
            ),
            h.div.class("flex flex-col gap-2 min-h-0 pt-1 px-[18px] pb-4").children(
              h.div.class(search({ mark: "projects-search", m: "m-0", h: "h-[30px]", fs: "text-base" })).attr("role", "search").children(
                Icon(h, "search"),
                h.input
                  .attrs({ type: "search", placeholder: "Search projects", "aria-label": "Search projects", spellcheck: "false", autofocus: "" })
                  .value(model.search)
                  .on("input", ({ value }) => ProjectsDialogMessage.UpdatedSearch({ value })),
                model.search !== "" &&
                  h.button
                    .class(btn({ size: "small", icon: true }, { mark: "clear", ml: "ml-auto" }))
                    .attrs({ type: "button", "aria-label": "Clear search" })
                    .on("click", ProjectsDialogMessage.UpdatedSearch({ value: "" }))
                    .children(Icon(h, "close"))
              ),
              h.p.class("projects-count m-0 text-muted text-sm [font-feature-settings:'tnum','zero','cv11']").attr("aria-live", "polite").children(
                projectCount(shown.length, all.length)
              ),
              h.ul.class("flex flex-col gap-0.5 min-h-0 max-h-[360px] overflow-auto m-[0_-8px] p-0 list-none").attr("aria-label", "Projects").children(
                shown.map((row) =>
                  h.li.key(row.project).class("project-row group/row flex items-center gap-0.5 pl-2.5 pr-2 rounded-lg hover:bg-hover", row.current && "current").children(
                    h.span.class("flex flex-none items-center justify-center size-[30px] rounded-[7px] bg-hover text-text-2 group-hover/row:bg-active").attr("aria-hidden", "true").children(Icon(h, row.current ? "file" : "map")),
                    model.renaming === row.project
                      ? h.input
                        .class(projectInput({ flex: "flex-1", ml: "ml-2" }))
                        .attrs({ type: "text", "aria-label": `New name for ${row.name}`, spellcheck: "false", maxlength: "120" })
                        .value(model.draft)
                        .on("input", ({ value }) => ProjectsDialogMessage.UpdatedDraft({ value }))
                        .on("keydown", ({ key }) =>
                          key === "Enter" || key === "Escape" ? ProjectsDialogMessage.PressedDraftKey({ key }) : undefined, {
                          preventDefault: true
                        })
                        .on("blur", ProjectsDialogMessage.BlurredDraft())
                        .onMount(FocusInput().pipe(Mount.map(() => Component.noop)))
                      : h.button
                        .class(btn({}, projectOpen))
                        .attrs({ type: "button", "aria-label": `Open ${row.name}` })
                        .disabled(row.current)
                        .on("click", ProjectsDialogMessage.ClickedOpen({ project: row.project }))
                        .children(
                          h.span.class("project-title max-w-full truncate font-medium").children(row.name),
                          row.current
                            ? h.span.class("project-meta inline-flex items-center gap-1 text-muted text-sm font-normal [font-feature-settings:'tnum','zero','cv11']").children(h.span.class("inline-flex items-center gap-1.5 text-ok before:content-[''] before:size-1.5 before:rounded-full before:bg-ok").children("Open now"), ` · ${shapeCount(row.count)}`)
                            : h.span.class("project-meta inline-flex items-center gap-1 text-muted text-sm font-normal [font-feature-settings:'tnum','zero','cv11']").children(`${shapeCount(row.count)} · ${ago(row.savedAt)}`)
                        ),
                    h.button
                      .class(btn({ size: "small", icon: true, look: "quiet" }, rowTool))
                      .attrs({ type: "button", "aria-label": `Rename ${row.name}`, "data-tip": "Rename" })
                      .disabled(row.current && props.readOnly)
                      .on("click", ProjectsDialogMessage.ClickedRename({ project: row.project, name: row.name }))
                      .children(Icon(h, "pencil")),
                    h.button
                      .class(btn({ size: "small", icon: true }, { ...rowTool, color: "text-bad" }))
                      .attrs({ type: "button", "aria-label": `Delete ${row.name}`, "data-tip": "Delete" })
                      .on("click", ProjectsDialogMessage.ClickedDelete({ project: row.project, name: row.name, count: row.count }))
                      .children(Icon(h, "trash"))
                  )
                )
              ),
              shown.length === 0 &&
                h.div.class(listEmpty({ pad: "p-[18px]" })).children(
                  all.length === 0
                    ? h.strong("No projects yet")
                    : h.strong(`No project matches “${model.search}”`),
                  all.length > 0 &&
                    h.button.class(btn({ size: "small", look: "outline" })).attr("type", "button")
                      .on("click", ProjectsDialogMessage.UpdatedSearch({ value: "" })).children("Clear search")
                )
            ),
            h.div.class(dialogFoot()).children(
              h.button.class(btn({ size: "small" }, { first: "first:-ml-2" })).attr("type", "button")
                .on("click", ProjectsDialogMessage.ClickedOpenFile()).children(Icon(h, "upload"), "Open a file"),
              h.span.class("grow"),
              h.button.class(btn({ size: "small", look: "solid" })).attr("type", "button")
                .on("click", ProjectsDialogMessage.ClickedNew()).children(Icon(h, "plus"), "New project")
            )
          )
      )
  }
})

export const ProjectsDialog = Component.provide(ProjectsDialogNoDeps, [RunProjectOp.layer, AllProjects.layer])
