import { Command } from "@effect/ui"
import { Context, Effect, Layer, Schema } from "effect"
import { gridCells, normalizeGrid } from "../../domain/grid.ts"
import { guessHeader, guessKeyColumn, importStats, incomingGrid, mergeGrid, previewRows } from "../../domain/gridImport.ts"
import type { NameGrid } from "../../domain/model.ts"
import type { EngineCore } from "../../engine/engine.ts"
import { EngineInstance } from "../../engine/service.ts"
import { replaceGrid } from "../../engine/gridEdits.ts"
import { type IngestOutcome, ingestText, type IngestTable, isIngestName } from "../../transfer/ingest/ingest.ts"
import { ingestFile } from "../../transfer/ingest/port.ts"

export interface StagedImport {
  id: number
  table: IngestTable | null
}

export class ImportStage extends Context.Service<ImportStage, StagedImport>()("names/ImportStage") {
  static readonly layer = Layer.sync(ImportStage, (): StagedImport => ({ id: 0, table: null }))
}

export const ImportMode = Schema.Literals(["replace", "merge"])

export const importLabel = (mode: typeof ImportMode.Type): string => mode === "replace" ? "Import names" : "Merge names"

export const ImportFailure = Schema.Literals(["too-big", "type", "unreadable", "empty"])

export const ImportRead = Schema.Union([
  Schema.TaggedStruct("Read", {
    id: Schema.Number,
    name: Schema.String,
    sheets: Schema.Array(Schema.Struct({ name: Schema.String, rows: Schema.Number })),
    encoding: Schema.NullOr(Schema.String),
    fallback: Schema.Boolean
  }),
  Schema.TaggedStruct("Failed", { reason: ImportFailure })
])
export type ImportRead = typeof ImportRead.Type

export const ImportStats = Schema.Struct({
  rows: Schema.Number,
  matched: Schema.Number,
  duplicates: Schema.Number,
  blank: Schema.Number,
  keyErrors: Schema.Number,
  cut: Schema.Number,
  dropped: Schema.Number,
  updated: Schema.Number,
  added: Schema.Number,
  newColumns: Schema.Number
})
export type ImportStats = typeof ImportStats.Type

export const ImportPreview = Schema.Struct({
  id: Schema.Number,
  sheet: Schema.Number,
  header: Schema.Boolean,
  keyCol: Schema.Number,
  mode: ImportMode,
  columns: Schema.Array(Schema.String),
  headers: Schema.Array(Schema.String),
  rows: Schema.Array(Schema.Array(Schema.String)),
  stats: ImportStats
})
export type ImportPreview = typeof ImportPreview.Type

export const ImportApplied = Schema.Union([
  Schema.TaggedStruct("Applied", { rows: Schema.Number, mode: ImportMode }),
  Schema.TaggedStruct("Stale", {})
])
export type ImportApplied = typeof ImportApplied.Type

const readOf = (stage: StagedImport, outcome: IngestOutcome): ImportRead => {
  if (outcome.kind === "failed") {
    stage.table = null
    return { _tag: "Failed", reason: outcome.reason }
  }
  stage.id++
  stage.table = outcome.table
  return {
    _tag: "Read",
    id: stage.id,
    name: outcome.table.name,
    sheets: outcome.table.sheets.map((sheet) => ({ name: sheet.name, rows: sheet.rows.length })),
    encoding: outcome.table.encoding,
    fallback: outcome.table.fallback
  }
}

export class ReadImport extends Command.Service<ReadImport>()("names/ReadImport", {
  args: { file: Schema.NullOr(Schema.instanceOf(File)), text: Schema.String },
  success: ImportRead,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const stage = yield* ImportStage
    return ({ file, text }) =>
      file === null
        ? Effect.sync(() => readOf(stage, ingestText("Pasted rows", text)))
        : !isIngestName(file.name)
        ? Effect.sync(() => readOf(stage, { kind: "failed", reason: "type" }))
        : ingestFile(file).pipe(Effect.map((outcome) => readOf(stage, outcome)))
  }))
}

const PlanArgs = {
  id: Schema.Number,
  sheet: Schema.Number,
  header: Schema.NullOr(Schema.Boolean),
  keyCol: Schema.NullOr(Schema.Number),
  mode: ImportMode
}

interface Plan {
  readonly header: boolean
  readonly keyCol: number
  readonly columns: ReadonlyArray<string>
  readonly incoming: NameGrid
  readonly result: NameGrid
  readonly cut: number
  readonly updated: number
  readonly added: number
  readonly newColumns: number
}

const columnLabel = (rows: ReadonlyArray<ReadonlyArray<string>>, header: boolean, col: number): string => {
  const head = header ? (rows[0]?.[col] ?? "").trim() : ""
  return head === "" ? `Column ${col + 1}` : `${head} (column ${col + 1})`
}

const plan = (
  table: IngestTable,
  current: NameGrid,
  isName: (key: string) => boolean,
  args: { readonly sheet: number; readonly header: boolean | null; readonly keyCol: number | null; readonly mode: "replace" | "merge" }
): Plan | null => {
  const sheet = table.sheets[args.sheet]
  if (sheet === undefined) return null
  const rows = sheet.rows
  const width = rows[0]?.length ?? 1
  const header = args.header ?? guessHeader(rows)
  const guessed = guessKeyColumn(rows, header, isName)
  const keyCol = args.keyCol !== null && args.keyCol >= 0 && args.keyCol < width ? args.keyCol : guessed
  const incoming = incomingGrid(rows, header, keyCol)
  const columns = Array.from({ length: width }, (_, col) => columnLabel(rows, header, col))
  if (args.mode === "replace") {
    return { header, keyCol, columns, incoming, result: incoming, cut: sheet.cut, updated: 0, added: incoming.rows.length, newColumns: 0 }
  }
  const merged = mergeGrid(current, incoming)
  return { header, keyCol, columns, incoming, result: merged.grid, cut: sheet.cut, updated: merged.updated, added: merged.added, newColumns: merged.newColumns }
}

const droppedOf = (grid: NameGrid): number => {
  let dropped = 0
  for (const notice of normalizeGrid(grid).notices) {
    if (notice.kind === "rows-cut") dropped += notice.count * Math.max(1, grid.headers.length)
    else if (notice.kind === "columns-cut") dropped += notice.count * grid.rows.length
  }
  return Math.min(dropped, gridCells(grid))
}

const isNameIn = (core: EngineCore) => {
  const bound = core.indexes.core.bindCount
  return (key: string): boolean => (bound.get(key) ?? 0) > 0
}

export class PreviewImport extends Command.Service<PreviewImport>()("names/PreviewImport", {
  args: PlanArgs,
  success: Schema.NullOr(ImportPreview),
  mode: "switch"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const stage = yield* ImportStage
    const core = yield* EngineInstance
    return (args) =>
      Effect.sync(() => {
        if (stage.id !== args.id || stage.table === null) return null
        const found = plan(stage.table, core.document.grid, isNameIn(core), args)
        if (found === null) return null
        const stats = importStats(found.incoming, isNameIn(core))
        return {
          id: args.id,
          sheet: args.sheet,
          header: found.header,
          keyCol: found.keyCol,
          mode: args.mode,
          columns: found.columns,
          headers: found.incoming.headers,
          rows: found.incoming.rows.slice(0, previewRows),
          stats: {
            ...stats,
            cut: found.cut,
            dropped: droppedOf(found.result),
            updated: found.updated,
            added: found.added,
            newColumns: found.newColumns
          }
        }
      })
  }))
}

export class ApplyImport extends Command.Service<ApplyImport>()("names/ApplyImport", {
  args: { ...PlanArgs, header: Schema.Boolean, keyCol: Schema.Number },
  success: ImportApplied,
  mode: "queue"
}) {
  static readonly layer = this.toLayer(Effect.gen(function*() {
    const stage = yield* ImportStage
    const core = yield* EngineInstance
    return (args) =>
      Effect.sync((): ImportApplied => {
        if (stage.id !== args.id || stage.table === null) return { _tag: "Stale" }
        const found = plan(stage.table, core.document.grid, isNameIn(core), args)
        if (found === null) return { _tag: "Stale" }
        core.settle()
        core.runGrid(replaceGrid(found.result, importLabel(args.mode)))
        stage.table = null
        return { _tag: "Applied", rows: found.incoming.rows.length, mode: args.mode }
      })
  }))
}

export const importLayer = Layer.mergeAll(ReadImport.layer, PreviewImport.layer, ApplyImport.layer).pipe(Layer.provideMerge(ImportStage.layer))
