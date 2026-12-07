import { Command, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Select } from "@effect/ui-kit"
import { Schema, Stream } from "effect"
import { hasNameError, nameIssues } from "../../domain/names.ts"
import { ingestTypes } from "../../transfer/ingest/ingest.ts"
import { Icon } from "../Icon.ts"
import { MenuSelect } from "../MenuSelect.ts"
import { ApplyImport, ImportApplied, importLabel, ImportMode, ImportPreview, ImportRead, type ImportStats, PreviewImport, ReadImport } from "./importCommands.ts"

export const ImportMessage = UiSchema.TaggedEnum({
  PickedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  DroppedFiles: { files: Schema.Array(Schema.instanceOf(File)) },
  PastedText: { text: Schema.String },
  ReadFile: { read: ImportRead },
  ReceivedRead: { read: ImportRead },
  RequestedOpenSheetSelect: {},
  RequestedCloseSheetSelect: {},
  PickedSheet: { sheet: Schema.Number },
  ToggledHeader: {},
  RequestedOpenKeySelect: {},
  RequestedCloseKeySelect: {},
  PickedKey: { col: Schema.Number },
  ChoseMode: { mode: ImportMode },
  Previewed: { preview: Schema.NullOr(ImportPreview) },
  ClickedApply: {},
  Applied: { result: ImportApplied },
  ClickedStartOver: {},
  ClickedClose: {}
})
export type ImportMessage = typeof ImportMessage.Type

export const ImportEvents = UiSchema.TaggedEnum({
  Closed: {},
  Imported: { text: Schema.String, undo: Schema.String }
})

const ReadInfo = Schema.Struct({
  id: Schema.Number,
  name: Schema.String,
  sheets: Schema.Array(Schema.Struct({ name: Schema.String, rows: Schema.Number })),
  encoding: Schema.NullOr(Schema.String),
  fallback: Schema.Boolean
})

const ImportModel = Schema.Struct({
  phase: Schema.Literals(["choose", "reading", "preview", "applying"]),
  error: Schema.NullOr(Schema.String),
  read: Schema.NullOr(ReadInfo),
  sheet: Schema.Number,
  header: Schema.NullOr(Schema.Boolean),
  keyCol: Schema.NullOr(Schema.Number),
  mode: ImportMode,
  preview: Schema.NullOr(ImportPreview),
  openSelect: Schema.NullOr(Schema.Literals(["sheet", "key"]))
})
type Model = typeof ImportModel.Type

export const failureText: Record<string, string> = {
  "too-big": "That file is over 20 MB.",
  type: "Pick a .csv, .tsv, .txt, .xlsx or .xls file.",
  unreadable: "That file could not be read.",
  empty: "That file has no rows."
}

const ImportDef = Html.component({
  name: "ImportDialog",
  props: Schema.Struct({
    id: Schema.Number,
    reading: Schema.NullOr(Schema.String),
    read: Schema.NullOr(ImportRead),
    hasRows: Schema.Boolean
  }),
  model: ImportModel,
  message: ImportMessage,
  events: ImportEvents
})

const readFile = (file: File) => ReadImport.make({ file, text: "" }).pipe(Command.map((read) => ImportMessage.ReadFile({ read })))

const previewOf = (model: Model) =>
  model.read === null
    ? null
    : PreviewImport.make({ id: model.read.id, sheet: model.sheet, header: model.header, keyCol: model.keyCol, mode: model.mode })
      .pipe(Command.map((preview) => ImportMessage.Previewed({ preview })))

const accept = ingestTypes.join(",")

const appliedText = (result: ImportApplied): string =>
  result._tag === "Stale"
    ? "The import is out of date. Pick the file again."
    : `${result.mode === "replace" ? "Imported" : "Merged"} ${result.rows.toLocaleString("en")} ${result.rows === 1 ? "row" : "rows"}.`

const statLines = (stats: ImportStats, mode: "replace" | "merge"): ReadonlyArray<{ readonly label: string; readonly value: number; readonly bad: boolean }> => [
  { label: "Rows", value: stats.rows, bad: false },
  { label: "Keys that match elements", value: stats.matched, bad: false },
  { label: "Duplicate keys", value: stats.duplicates, bad: stats.duplicates > 0 },
  { label: "Blank keys", value: stats.blank, bad: stats.blank > 0 },
  { label: "Keys with errors", value: stats.keyErrors, bad: stats.keyErrors > 0 },
  { label: "Cells cut by the limits", value: stats.cut + stats.dropped, bad: stats.cut + stats.dropped > 0 },
  ...(mode === "merge"
    ? [
      { label: "Rows updated", value: stats.updated, bad: false },
      { label: "Rows added", value: stats.added, bad: false },
      { label: "Columns added", value: stats.newColumns, bad: false }
    ]
    : [])
]

const fresh = { phase: "choose", error: null, read: null, sheet: 0, header: null, keyCol: null, preview: null, openSelect: null } as const

const selectPlacement = { modal: false, alignItemWithTrigger: false, side: "bottom", align: "end", sideOffset: 4 } as const

const takeRead = (model: Model, read: ImportRead): Model =>
  read._tag === "Failed"
    ? { ...model, ...fresh, error: failureText[read.reason] ?? failureText.unreadable! }
    : { ...model, phase: "preview", error: null, read, sheet: 0, header: null, keyCol: null, preview: null }

export const ImportNoDeps = ImportDef.make({
  init: ($) => ({ ...fresh, phase: $.props.reading === null ? "choose" : "reading", mode: $.props.hasRows ? "merge" : "replace" }),
  update: {
    PickedFiles: ($, { files }) => files[0] === undefined ? $.model : $.evolve({ phase: "reading", error: null }).run(readFile(files[0])),
    DroppedFiles: ($, { files }) =>
      files[0] === undefined || $.model.phase === "applying" ? $.model : $.evolve({ phase: "reading", error: null }).run(readFile(files[0])),
    PastedText: ($, { text }) =>
      text.trim() === "" || $.model.phase === "applying"
        ? $.model
        : $.evolve({ phase: "reading", error: null })
          .run(ReadImport.make({ file: null, text }).pipe(Command.map((read) => ImportMessage.ReadFile({ read })))),
    ReadFile: ($, { read }) => {
      const next = takeRead($.model, read)
      const preview = previewOf(next)
      return preview === null ? $.set(next) : $.set(next).run(preview)
    },
    ReceivedRead: ($, { read }) => {
      const next = takeRead($.model, read)
      const preview = previewOf(next)
      return preview === null ? $.set(next) : $.set(next).run(preview)
    },
    RequestedOpenSheetSelect: ($) => $.evolve({ openSelect: "sheet" }),
    RequestedCloseSheetSelect: ($) => $.evolve({ openSelect: (open) => open === "sheet" ? null : open }),
    PickedSheet: ($, { sheet }) => {
      const next = { ...$.model, sheet, header: null, keyCol: null }
      return $.set(next).run(previewOf(next)!)
    },
    ToggledHeader: ($) => {
      if ($.model.preview === null) return $.model
      const next = { ...$.model, header: !$.model.preview.header, keyCol: null }
      return $.set(next).run(previewOf(next)!)
    },
    RequestedOpenKeySelect: ($) => $.evolve({ openSelect: "key" }),
    RequestedCloseKeySelect: ($) => $.evolve({ openSelect: (open) => open === "key" ? null : open }),
    PickedKey: ($, { col }) => {
      if ($.model.read === null) return $.model
      const next = { ...$.model, keyCol: col, header: $.model.preview?.header ?? $.model.header }
      return $.set(next).run(previewOf(next)!)
    },
    ChoseMode: ($, { mode }) => {
      if ($.model.read === null) return $.evolve({ mode })
      const next = { ...$.model, mode, header: $.model.preview?.header ?? $.model.header, keyCol: $.model.preview?.keyCol ?? $.model.keyCol }
      return $.set(next).run(previewOf(next)!)
    },
    Previewed: ($, { preview }) => {
      if (preview === null) return $.evolve({ ...fresh, error: failureText.unreadable! })
      const read = $.model.read
      if (read === null || preview.id !== read.id || preview.sheet !== $.model.sheet || preview.mode !== $.model.mode) return $.model
      return $.evolve({ preview })
    },
    ClickedApply: ($) => {
      const preview = $.model.preview
      if (preview === null || $.model.phase !== "preview") return $.model
      return $.evolve({ phase: "applying" }).run(
        ApplyImport.make({ id: preview.id, sheet: preview.sheet, header: preview.header, keyCol: preview.keyCol, mode: preview.mode })
          .pipe(Command.map((result) => ImportMessage.Applied({ result })))
      )
    },
    Applied: ($, { result }) =>
      result._tag === "Stale"
        ? $.evolve({ ...fresh, error: appliedText(result) })
        : $.evolve({}).emit(ImportEvents.Imported({ text: appliedText(result), undo: importLabel(result.mode) })),
    ClickedStartOver: ($) => $.evolve({ ...fresh }),
    ClickedClose: ($) => $.model.phase === "applying" ? $.model : $.evolve({}).emit(ImportEvents.Closed())
  },
  subscriptions: ($) => {
    const read = $.props.read
    return [
      read !== null &&
      Subscription.make("read", read._tag === "Read" ? read.id : -1, () => Stream.make(ImportMessage.ReceivedRead({ read })))
    ]
  },
  view: (h, model) => {
    const preview = model.preview
    const read = model.read
    const busy = model.phase === "reading" || model.phase === "applying"
    const applying = model.phase === "applying"
    const chooser = h.div.class("import-drop").dropTarget({ accepts: ["Files"], dropEffect: "copy" })
      .on("drop", ({ files }) => ImportMessage.DroppedFiles({ files }))
      .children(
        Icon(h, "upload"),
        h.strong("Drop a file here"),
        h.span.class("m-0 text-muted text-sm").children(".csv, .tsv, .txt, .xlsx or .xls · up to 20 MB"),
        h.label.class("btn small solid import-file").children(
          Icon(h, "file"),
          "Choose file",
          h.input.class("sr-only").attrs({ type: "file", accept }).value("").on("change", ({ files }) => ImportMessage.PickedFiles({ files }))
        )
      )
    const paste = h.textarea
      .class("import-paste")
      .attrs({ "aria-label": "Paste rows", placeholder: "Or paste rows from a sheet here", rows: "3", spellcheck: "false" })
      .value("")
      .on("paste", ({ text }) => ImportMessage.PastedText({ text }), { preventDefault: true })
    const sheetItems = read === null ? [] : read.sheets.map((sheet, index) => ({ value: String(index), label: `${sheet.name} (${sheet.rows.toLocaleString("en")} rows)` }))
    const sheetPick = sheetItems.length > 1 &&
      h.div.class("import-item").children(
        h.span.class("import-item-text").children(h.strong("Sheet")),
        Select(h, {
          key: "sheet",
          props: { ...selectPlacement, open: model.openSelect === "sheet", value: String(model.sheet), items: sheetItems },
          onEmit: {
            RequestedOpen: () => ImportMessage.RequestedOpenSheetSelect(),
            RequestedClose: () => ImportMessage.RequestedCloseSheetSelect(),
            Picked: ({ value }) => typeof value === "string" ? ImportMessage.PickedSheet({ sheet: Number(value) }) : undefined,
            Settled: () => undefined
          },
          view: (sheetSelect) => MenuSelect(h, sheetSelect, { label: "Sheet", items: sheetItems })
        })
      )
    const keyItems = preview === null ? [] : preview.columns.map((label, col) => ({ value: String(col), label }))
    const options = preview !== null &&
      h.div.class("flex-none [border:1px_solid_var(--border)] rounded-2xl bg-surface").children(
        sheetPick,
        h.button
          .class("pt-toggle import-item")
          .attrs({ type: "button", "aria-pressed": preview.header ? "true" : "false" })
          .disabled(busy)
          .on("click", ImportMessage.ToggledHeader())
          .children(h.span.class("import-item-text").children(h.strong("First row is a header")), h.span.class("switch").attr("aria-hidden", "true")),
        h.div.class("import-item").children(
          h.span.class("import-item-text").children(h.strong("Key column"), h.span("Rows match elements by this column.")),
          Select(h, {
            key: "key",
            props: { ...selectPlacement, open: model.openSelect === "key", value: String(preview.keyCol), items: keyItems, disabled: busy },
            onEmit: {
              RequestedOpen: () => ImportMessage.RequestedOpenKeySelect(),
              RequestedClose: () => ImportMessage.RequestedCloseKeySelect(),
              Picked: ({ value }) => typeof value === "string" ? ImportMessage.PickedKey({ col: Number(value) }) : undefined,
              Settled: () => undefined
            },
            view: (keySelect) => MenuSelect(h, keySelect, { label: "Key column", items: keyItems })
          })
        ),
        h.div.class("import-item").children(
          h.span.class("import-item-text").children(
            h.strong.attr("id", "import-mode").children("Mode"),
            h.span(model.mode === "replace" ? "Drop every row, then add these." : "Update rows with the same key, add the rest.")
          ),
          h.div.class("seg").attrs({ role: "group", "aria-labelledby": "import-mode" }).children(
            h.button.key("replace").class("btn small").attrs({ type: "button", "aria-pressed": model.mode === "replace" ? "true" : "false", "data-tip": "Drop the current rows" })
              .disabled(busy).on("click", ImportMessage.ChoseMode({ mode: "replace" })).children("Replace"),
            h.button.key("merge").class("btn small").attrs({ type: "button", "aria-pressed": model.mode === "merge" ? "true" : "false", "data-tip": "Update rows with the same key and add new keys" })
              .disabled(busy).on("click", ImportMessage.ChoseMode({ mode: "merge" })).children("Merge by key")
          )
        )
      )
    const stats = preview !== null &&
      h.dl.class("import-stats").children(
        statLines(preview.stats, preview.mode).flatMap((line) => [
          h.dt.key(`t-${line.label}`).children(line.label),
          h.dd.key(`d-${line.label}`).class("num", line.bad && "bad").children(line.value.toLocaleString("en"))
        ])
      )
    const table = preview !== null &&
      h.div.class("flex-none max-h-60 overflow-auto [border:1px_solid_var(--border)] rounded-lg").children(
        h.table.class("import-table").attrs({ "aria-label": "First rows" }).children(
          h.thead.children(h.tr.children(preview.headers.map((name, col) => h.th.key(`h${col}`).class(col === 0 && "key").attr("scope", "col").children(name)))),
          h.tbody.children(preview.rows.map((row, r) =>
            h.tr.key(`r${r}`).children(row.map((value, col) =>
              h.td.key(`c${col}`).class(col === 0 && "key").children(
                value,
                col === 0 && value !== "" && hasNameError(nameIssues(value)) && h.span.class("inline-flex ml-1.5 align-[-2px]").attrs({ role: "img", "aria-label": "Key has an error" }).children(Icon(h, "warn"))
              )
            ))
          ))
        )
      )
    return h.dialog
      .class("dialog import-dialog")
      .attr("aria-labelledby", "import-title")
      .modal(true)
      .on("cancel", ImportMessage.ClickedClose())
      .children(
        h.div.class("dialog-head").children(
          h.h2.attr("id", "import-title").children(read === null ? "Import names" : ["Import ", h.span.class("text-muted font-normal").children(read.name)]),
          !applying &&
            h.button.class("btn icon-only").attrs({ type: "button", "aria-label": "Close" }).on("click", ImportMessage.ClickedClose()).children(Icon(h, "close"))
        ),
        h.div.class("flex flex-col gap-3.5 min-h-0 pt-1 px-[18px] pb-4 overflow-auto").children(
          model.error !== null && h.p.class("import-error").attr("role", "alert").children(Icon(h, "alert"), model.error),
          read !== null && read.fallback &&
            h.p.class("import-note").attr("role", "status").children(Icon(h, "info"), "This file is not UTF-8. It was read as Windows-1252, so check accented letters."),
          model.phase === "choose" && chooser,
          model.phase === "choose" && paste,
          model.phase === "reading" &&
            h.div.class("import-busy").attr("role", "status").children(
              h.span.class("spinner").attr("aria-hidden", "true"),
              h.strong(`Reading ${h.props.reading ?? "the file"}…`),
              h.div.class("bar-track").children(h.span)
            ),
          model.phase !== "choose" && model.phase !== "reading" && preview === null &&
            h.div.class("import-busy").attr("role", "status").children(
              h.span.class("spinner").attr("aria-hidden", "true"),
              h.strong("Building the preview…"),
              h.div.class("bar-track").children(h.span)
            ),
          applying && preview !== null &&
            h.div.class("import-busy").attr("role", "status").children(
              h.span.class("spinner").attr("aria-hidden", "true"),
              h.strong(`${model.mode === "replace" ? "Replacing" : "Merging"} ${preview.stats.rows.toLocaleString("en")} ${preview.stats.rows === 1 ? "row" : "rows"}…`),
              h.div.class("bar-track").children(h.span),
              h.span.class("import-keep").children("Keep this tab open.")
            ),
          !applying && options,
          !applying && stats,
          !applying && table,
          !applying && preview !== null && preview.stats.rows > preview.rows.length &&
            h.p.class("m-0 text-muted text-sm").children(`Showing the first ${preview.rows.length} of ${preview.stats.rows.toLocaleString("en")} rows.`)
        ),
        h.div.class("confirm-actions").children(
          read !== null && !applying && h.button.class("btn small lead").attr("type", "button").disabled(busy).on("click", ImportMessage.ClickedStartOver()).children(Icon(h, "file"), "Pick another"),
          h.span.class("grow"),
          h.button.class("btn outline").attr("type", "button").disabled(applying).on("click", ImportMessage.ClickedClose()).children("Cancel"),
          h.button.class("btn solid").attr("type", "button")
            .disabled(preview === null || busy)
            .on("click", ImportMessage.ClickedApply())
            .children(model.mode === "replace" ? "Replace rows" : "Merge rows")
        )
      )
  }
})

