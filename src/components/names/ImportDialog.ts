import { Command, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Select } from "@effect/ui-kit"
import { Schema, Stream } from "effect"
import { hasNameError, nameIssues } from "../../domain/names.ts"
import { ingestTypes } from "../../transfer/ingest/ingest.ts"
import { Icon } from "../Icon.ts"
import { MenuSelect } from "../MenuSelect.ts"
import { ApplyImport, ImportApplied, importLabel, ImportMode, ImportPreview, ImportRead, type ImportStats, PreviewImport, ReadImport } from "./importCommands.ts"
import { barFill, barTrack, btn, btnSegment, dialog, dialogFoot, dialogHead, num, seg, spinner, switchKnob, type Parts } from "../../ui/styles.ts"

const importFile: Parts = {
  mark: "import-file",
  mt: "mt-1",
  cur: "cursor-pointer",
  focusWithin: "focus-within:shadow-[0_0_0_2px_var(--chrome),0_0_0_3.5px_var(--ff-line)]",
}

const importItem = "import-item flex items-center justify-between gap-6 w-full min-h-0 px-4 py-3 [&+.import-item]:border-t [&+.import-item]:border-border [&_.select-box]:flex-none [&_.select-box]:w-[170px] [&_.seg]:flex-none [&_.seg_.btn]:px-2.5"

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
    const chooser = h.div.class("import-drop flex flex-none flex-col items-center justify-center gap-1.5 h-[150px] border-[1.5px] border-dashed border-border-strong rounded-[10px] bg-surface text-text-2 [&>.icon]:size-5 [&>.icon]:text-muted [&_strong]:font-medium").dropTarget({ accepts: ["Files"], dropEffect: "copy" })
      .on("drop", ({ files }) => ImportMessage.DroppedFiles({ files }))
      .children(
        Icon(h, "upload"),
        h.strong("Drop a file here"),
        h.span.class("m-0 text-muted text-sm").children(".csv, .tsv, .txt, .xlsx or .xls · up to 20 MB"),
        h.label.class(btn({ size: "small", look: "solid" }, importFile)).children(
          Icon(h, "file"),
          "Choose file",
          h.input.class("sr-only").attrs({ type: "file", accept }).value("").on("change", ({ files }) => ImportMessage.PickedFiles({ files }))
        )
      )
    const paste = h.textarea
      .class("import-paste flex-none min-h-16 py-2 px-2.5 border border-transparent rounded-md [background:linear-gradient(var(--fface),var(--fface))_padding-box,linear-gradient(180deg,var(--f-top),var(--f-bot))_border-box] shadow-[inset_0_1px_1px_var(--f-in)] text-text leading-[1.45] outline-none resize-none placeholder:text-muted focus:border-(--ff-line) focus:[background:var(--fface)] focus:shadow-[0_0_0_3px_var(--ff-ring)]")
      .attrs({ "aria-label": "Paste rows", placeholder: "Or paste rows from a sheet here", rows: "3", spellcheck: "false" })
      .value("")
      .on("paste", ({ text }) => ImportMessage.PastedText({ text }), { preventDefault: true })
    const sheetItems = read === null ? [] : read.sheets.map((sheet, index) => ({ value: String(index), label: `${sheet.name} (${sheet.rows.toLocaleString("en")} rows)` }))
    const sheetPick = sheetItems.length > 1 &&
      h.div.class(importItem).children(
        h.span.class("import-item-text grid gap-0.5 min-w-0 [&_strong]:text-base [&_strong]:font-medium [&_span]:text-muted [&_span]:text-sm").children(h.strong("Sheet")),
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
          .class(`pt-toggle ${importItem} border-0 bg-transparent text-text text-sm text-left focus-visible:outline-none`)
          .attrs({ type: "button", "aria-pressed": preview.header ? "true" : "false" })
          .disabled(busy)
          .on("click", ImportMessage.ToggledHeader())
          .children(h.span.class("import-item-text grid gap-0.5 min-w-0 [&_strong]:text-base [&_strong]:font-medium [&_span]:text-muted [&_span]:text-sm").children(h.strong("First row is a header")), h.span.class(switchKnob()).attr("aria-hidden", "true")),
        h.div.class(importItem).children(
          h.span.class("import-item-text grid gap-0.5 min-w-0 [&_strong]:text-base [&_strong]:font-medium [&_span]:text-muted [&_span]:text-sm").children(h.strong("Key column"), h.span("Rows match elements by this column.")),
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
        h.div.class(importItem).children(
          h.span.class("import-item-text grid gap-0.5 min-w-0 [&_strong]:text-base [&_strong]:font-medium [&_span]:text-muted [&_span]:text-sm").children(
            h.strong.attr("id", "import-mode").children("Mode"),
            h.span(model.mode === "replace" ? "Drop every row, then add these." : "Update rows with the same key, add the rest.")
          ),
          h.div.class(seg()).attrs({ role: "group", "aria-labelledby": "import-mode" }).children(
            h.button.key("replace").class(btn({ size: "small" }, btnSegment)).attrs({ type: "button", "aria-pressed": model.mode === "replace" ? "true" : "false", "data-tip": "Drop the current rows" })
              .disabled(busy).on("click", ImportMessage.ChoseMode({ mode: "replace" })).children("Replace"),
            h.button.key("merge").class(btn({ size: "small" }, btnSegment)).attrs({ type: "button", "aria-pressed": model.mode === "merge" ? "true" : "false", "data-tip": "Update rows with the same key and add new keys" })
              .disabled(busy).on("click", ImportMessage.ChoseMode({ mode: "merge" })).children("Merge by key")
          )
        )
      )
    const stats = preview !== null &&
      h.dl.class("import-stats grid flex-none grid-cols-[1fr_auto_1fr_auto] gap-x-3.5 gap-y-1.5 m-0 text-sm [&_dt]:text-text-2 [&_dt:nth-of-type(2n)]:pl-[22px] [&_dd]:m-0 [&_dd]:font-medium [&_dd]:text-right [&_dd.bad]:text-bad").children(
        statLines(preview.stats, preview.mode).flatMap((line) => [
          h.dt.key(`t-${line.label}`).children(line.label),
          h.dd.key(`d-${line.label}`).class(num({ mark: line.bad ? "bad" : "" })).children(line.value.toLocaleString("en"))
        ])
      )
    const table = preview !== null &&
      h.div.class("flex-none max-h-60 overflow-auto [border:1px_solid_var(--border)] rounded-lg").children(
        h.table.class("import-table w-full border-separate border-spacing-0 text-sm [&_:is(th,td)]:h-7 [&_:is(th,td)]:max-w-[200px] [&_:is(th,td)]:px-2.5 [&_:is(th,td)]:py-0 [&_:is(th,td)]:overflow-hidden [&_:is(th,td)]:border-r [&_:is(th,td)]:border-b [&_:is(th,td)]:border-border [&_:is(th,td)]:text-left [&_:is(th,td)]:text-ellipsis [&_:is(th,td)]:whitespace-nowrap [&_:is(th,td):last-child]:border-r-0 [&_tr:last-child_td]:border-b-0 [&_th]:sticky [&_th]:top-0 [&_th]:bg-surface [&_th]:text-muted [&_th]:font-medium [&_td.key]:text-text").attrs({ "aria-label": "First rows" }).children(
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
      .class(dialog({ mark: "import-dialog", w: "w-[min(560px,calc(100%-48px))]" }))
      .attr("aria-labelledby", "import-title")
      .modal(true)
      .on("cancel", ImportMessage.ClickedClose())
      .children(
        h.div.class(dialogHead()).children(
          h.h2.attr("id", "import-title").children(read === null ? "Import names" : ["Import ", h.span.class("text-muted font-normal").children(read.name)]),
          !applying &&
            h.button.class(btn({ icon: true })).attrs({ type: "button", "aria-label": "Close" }).on("click", ImportMessage.ClickedClose()).children(Icon(h, "close"))
        ),
        h.div.class("flex flex-col gap-3.5 min-h-0 pt-1 px-[18px] pb-4 overflow-auto").children(
          model.error !== null && h.p.class("import-error flex flex-none items-center gap-2.5 m-0 py-[7px] px-3 rounded-lg text-text bg-bad-soft [&_.icon]:flex-none [&_.icon]:text-bad").attr("role", "alert").children(Icon(h, "alert"), model.error),
          read !== null && read.fallback &&
            h.p.class("import-note flex flex-none items-center gap-2.5 m-0 py-[7px] px-3 rounded-lg text-text-2 border border-border bg-surface [&_.icon]:flex-none [&_.icon]:text-muted").attr("role", "status").children(Icon(h, "info"), "This file is not UTF-8. It was read as Windows-1252, so check accented letters."),
          model.phase === "choose" && chooser,
          model.phase === "choose" && paste,
          model.phase === "reading" &&
            h.div.class("import-busy flex flex-col items-center gap-2.5 pt-7 pb-8 text-muted [&_strong]:text-text [&_strong]:font-medium").attr("role", "status").children(
              h.span.class(spinner).attr("aria-hidden", "true"),
              h.strong(`Reading ${h.props.reading ?? "the file"}…`),
              h.div.class(barTrack).children(h.span.class(barFill))
            ),
          model.phase !== "choose" && model.phase !== "reading" && preview === null &&
            h.div.class("import-busy flex flex-col items-center gap-2.5 pt-7 pb-8 text-muted [&_strong]:text-text [&_strong]:font-medium").attr("role", "status").children(
              h.span.class(spinner).attr("aria-hidden", "true"),
              h.strong("Building the preview…"),
              h.div.class(barTrack).children(h.span.class(barFill))
            ),
          applying && preview !== null &&
            h.div.class("import-busy flex flex-col items-center gap-2.5 pt-7 pb-8 text-muted [&_strong]:text-text [&_strong]:font-medium").attr("role", "status").children(
              h.span.class(spinner).attr("aria-hidden", "true"),
              h.strong(`${model.mode === "replace" ? "Replacing" : "Merging"} ${preview.stats.rows.toLocaleString("en")} ${preview.stats.rows === 1 ? "row" : "rows"}…`),
              h.div.class(barTrack).children(h.span.class(barFill)),
              h.span.class("import-keep text-sm").children("Keep this tab open.")
            ),
          !applying && options,
          !applying && stats,
          !applying && table,
          !applying && preview !== null && preview.stats.rows > preview.rows.length &&
            h.p.class("m-0 text-muted text-sm").children(`Showing the first ${preview.rows.length} of ${preview.stats.rows.toLocaleString("en")} rows.`)
        ),
        h.div.class(dialogFoot({ confirm: true })).children(
          read !== null && !applying && h.button.class(btn({ size: "small" }, { mark: "lead", ml: "-ml-2" })).attr("type", "button").disabled(busy).on("click", ImportMessage.ClickedStartOver()).children(Icon(h, "file"), "Pick another"),
          h.span.class("grow flex-1"),
          h.button.class(btn({ look: "outline" })).attr("type", "button").disabled(applying).on("click", ImportMessage.ClickedClose()).children("Cancel"),
          h.button.class(btn({ look: "solid" })).attr("type", "button")
            .disabled(preview === null || busy)
            .on("click", ImportMessage.ClickedApply())
            .children(model.mode === "replace" ? "Replace rows" : "Merge rows")
        )
      )
  }
})

