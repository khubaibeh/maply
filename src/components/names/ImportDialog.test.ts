import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { ImportEvents, ImportMessage, ImportNoDeps } from "./ImportDialog.ts"
import { ApplyImport, type ImportPreview, PreviewImport, ReadImport } from "./importCommands.ts"

const props = { id: 1, reading: null, read: null, hasRows: false }

const read = { _tag: "Read", id: 7, name: "rooms.csv", sheets: [{ name: "rooms.csv", rows: 3 }], encoding: "utf-8", fallback: false } as const

const preview = (header: boolean, mode: "replace" | "merge" = "replace"): ImportPreview => ({
  id: 7,
  sheet: 0,
  header,
  keyCol: 1,
  mode,
  columns: ["floor (column 1)", "code (column 2)"],
  headers: ["code", "floor"],
  rows: [["door_1", "1"], ["wall", "2"]],
  stats: { rows: 2, matched: 1, duplicates: 0, blank: 0, keyErrors: 0, cut: 0, dropped: 0, updated: 0, added: 2, newColumns: 0 }
})

describe("ImportDialog story", () => {
  it.effect("a paste reads rows, the preview guesses, and Apply sends the chosen options", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ImportNoDeps, props)
      assert.strictEqual(s.model.phase, "choose")
      s.send(ImportMessage.PastedText({ text: "floor,code\n1,door_1\n2,wall" })).expectExact(ReadImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { file: null, text: "floor,code\n1,door_1\n2,wall" })
      assert.strictEqual(s.model.phase, "reading")
      s.resolve(ReadImport, read).expectExact(PreviewImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { id: 7, sheet: 0, header: null, keyCol: null, mode: "replace" })
      s.resolve(PreviewImport, preview(true))
      assert.strictEqual(s.model.preview?.keyCol, 1)
      s.send(ImportMessage.ToggledHeader()).expectExact(PreviewImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { id: 7, sheet: 0, header: false, keyCol: null, mode: "replace" })
      s.resolve(PreviewImport, preview(false))
      s.send(ImportMessage.PickedKey({ col: 0 })).expectExact(PreviewImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { id: 7, sheet: 0, header: false, keyCol: 0, mode: "replace" })
      s.resolve(PreviewImport, { ...preview(false), keyCol: 0 })
      s.send(ImportMessage.ClickedApply()).expectExact(ApplyImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { id: 7, sheet: 0, header: false, keyCol: 0, mode: "replace" })
      s.resolve(ApplyImport, { _tag: "Applied", rows: 2, mode: "replace" }).emitted(ImportEvents.Imported({ text: "Imported 2 rows.", undo: "Import names" }))
    }))

  it.effect("starts in Merge when the grid has rows and drops a stale preview", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ImportNoDeps, { ...props, hasRows: true })
      assert.strictEqual(s.model.mode, "merge")
      s.send(ImportMessage.ReadFile({ read })).expectExact(PreviewImport)
      s.send(ImportMessage.ChoseMode({ mode: "replace" })).expectExact(PreviewImport)
      s.resolve(PreviewImport, preview(true, "merge"))
      assert.isNull(s.model.preview)
      s.send(ImportMessage.Previewed({ preview: preview(true, "replace") }))
      assert.strictEqual((s.model as typeof s.model).preview?.mode, "replace")
    }))

  it.effect("a failed read shows why and goes back to the chooser", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ImportNoDeps, props)
      s.send(ImportMessage.ReadFile({ read: { _tag: "Failed", reason: "too-big" } })).expectNone()
      assert.strictEqual(s.model.phase, "choose")
      assert.strictEqual(s.model.error, "That file is over 20 MB.")
      s.send(ImportMessage.ClickedClose()).emitted(ImportEvents.Closed())
    }))

  it.effect("a sheet pick previews that sheet with a fresh key, and Start over closes an open list", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(ImportNoDeps, props)
      const sheets = [{ name: "Doors", rows: 3 }, { name: "Walls", rows: 2 }]
      s.send(ImportMessage.ReadFile({ read: { ...read, name: "plan.xlsx", sheets } })).expectExact(PreviewImport)
      s.resolve(PreviewImport, preview(true))
      s.send(ImportMessage.RequestedOpenSheetSelect())
      assert.strictEqual(s.model.openSelect, "sheet")
      s.send(ImportMessage.RequestedCloseKeySelect())
      assert.strictEqual(s.model.openSelect, "sheet")
      s.send(ImportMessage.PickedSheet({ sheet: 1 })).expectExact(PreviewImport)
      assert.deepStrictEqual(s.pending[0]!.command.args, { id: 7, sheet: 1, header: null, keyCol: null, mode: "replace" })
      s.resolve(PreviewImport, { ...preview(true), sheet: 1 })
      s.send(ImportMessage.RequestedCloseSheetSelect())
      assert.isNull(s.model.openSelect)
      s.send(ImportMessage.RequestedOpenKeySelect()).send(ImportMessage.ClickedStartOver())
      assert.isNull(s.model.openSelect)
    }))
})
