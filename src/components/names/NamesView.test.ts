import { Component } from "@effect/ui"
import { VirtualList } from "@effect/ui-kit"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import type { GridInfo, GridPage } from "../../queries/views.ts"
import { EngineAction } from "../engineAction.ts"
import { AwaitExit, FocusEnd, FocusGrid, ResizeColumn } from "../mounts.ts"
import { NamesEvents, NamesMessage, NamesNoDeps, problemText, RunGridOp, RunNamesAction } from "./NamesView.ts"

const info: GridInfo = {
  generation: 1,
  headers: ["name", "label"],
  rowCount: 3,
  totals: { rows: { missing: 1, bound: 1, conflict: 1, issues: 0 }, elements: { bound: 1, unbound: 2, off: 0 } },
  problem: null
}

const page: GridPage = {
  generation: 1,
  total: 3,
  start: 0,
  rows: [
    { index: 0, cells: ["door_1", "Front"], status: "bound", issues: [], holders: 1, suggestion: null },
    { index: 1, cells: ["wall", "West"], status: "conflict", issues: [], holders: 2, suggestion: null },
    { index: 2, cells: ["gate", ""], status: "missing", issues: [], holders: 0, suggestion: null }
  ]
}

const query = { search: "", filter: "all", sortCol: -1, sortDir: "asc" } as const

const empty: GridPage = { generation: 1, total: 3, start: 64, rows: [] }

const ready = <S extends { loaded: (...args: Array<any>) => S }>(s: S, grid: GridInfo = info): S =>
  s.loaded("grid", grid)
    .loaded("pages", { ...query, page: 0 }, page)
    .loaded("pages", { ...query, page: 1 }, empty)

const props = { readOnly: false, locate: null }

const key = (key: string, extra: Partial<{ shift: boolean; mod: boolean; alt: boolean; value: string | null }> = {}) =>
  NamesMessage.PressedGridKey({ key, shift: false, mod: false, alt: false, rows: 3, cols: 2, value: null, ...extra })

const range = (rowFrom: number, rowTo: number, colFrom: number, colTo: number) => ({ rowFrom, rowTo, colFrom, colTo })

const op = (op: string, at: ReturnType<typeof range>, text = "") => ({ op, ...query, ...at, text })

describe("NamesView story", () => {
  it.effect("arrows move the active cell and Shift grows a range that copy sends", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(key("ArrowDown")).send(key("ArrowRight", { shift: true })).send(key("ArrowDown", { shift: true }))
      assert.deepStrictEqual(s.model.active, { row: 2, col: 1 })
      assert.deepStrictEqual(s.model.anchor, { row: 1, col: 0 })
      s.send(key("c", { mod: true })).expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("copy", range(1, 2, 0, 1)))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
      s.send(key("Escape"))
      assert.deepStrictEqual(s.model.anchor, { row: 2, col: 1 })
    }))

  it.effect("a typed key starts an edit and Enter writes it and moves down", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(key("g"))
      assert.deepStrictEqual(s.model.editing, { row: 0, col: 0, draft: "g", typed: true })
      s.send(NamesMessage.UpdatedDraft({ value: "gate_2" }))
        .send(NamesMessage.PressedDraftKey({ key: "Enter", shift: false, rows: 3, cols: 2 }))
        .expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("edit", range(0, 0, 0, 0), "gate_2"))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
      assert.isNull(s.model.editing)
      assert.deepStrictEqual(s.model.active, { row: 1, col: 0 })
    }))

  it.effect("an arrow in a typed edit writes it and moves that way", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(key("g"))
      s.send(NamesMessage.PressedDraftKey({ key: "ArrowRight", shift: false, rows: 3, cols: 2 })).expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("edit", range(0, 0, 0, 0), "g"))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
      assert.isNull(s.model.editing)
      assert.deepStrictEqual(s.model.active, { row: 0, col: 1 })
    }))

  it.effect("Escape drops a draft, and Delete and paste act on the range", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(key("Enter", { value: "door_1" }))
      assert.deepStrictEqual(s.model.editing, { row: 0, col: 0, draft: "door_1", typed: false })
      s.send(NamesMessage.PressedDraftKey({ key: "Escape", shift: false, rows: 3, cols: 2 })).expectNone()
      assert.isNull(s.model.editing)
      s.send(key("Delete")).expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("clear", range(0, 0, 0, 0)))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
      s.send(NamesMessage.PastedCells({ text: "a\tb" })).expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("paste", range(0, 0, 0, 0), "a\tb"))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
    }))

  it.effect("a read-only grid moves and copies but never edits", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, { readOnly: true, locate: null }))
      s.send(key("g")).send(key("Delete")).send(key("x", { mod: true })).send(NamesMessage.PastedCells({ text: "a" })).expectNone()
      assert.isNull(s.model.editing)
      s.send(NamesMessage.ClickedAddRow()).send(NamesMessage.ClickedDeleteRows()).send(NamesMessage.ClickedAddUnbound()).expectNone()
      s.send(key("ArrowDown")).send(key("c", { mod: true })).expectExact(RunGridOp)
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
    }))

  it.effect("a header click sorts up, then down, then off", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(NamesMessage.ClickedSort({ col: 1 })).keepPending("pages")
      assert.deepStrictEqual([s.model.sortCol, s.model.sortDir], [1, "asc"])
      s.send(NamesMessage.ClickedSort({ col: 1 })).keepPending("pages")
      assert.deepStrictEqual([s.model.sortCol, s.model.sortDir], [1, "desc"])
      s.send(NamesMessage.ClickedSort({ col: 1 })).keepPending("pages")
      assert.deepStrictEqual([s.model.sortCol, s.model.sortDir], [-1, "asc"])
    }))

  it.effect("row moves run only in a plain view and keep the range on the moved rows", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(key("ArrowDown", { shift: true })).send(NamesMessage.ClickedMoveRows({ by: 1, rows: 3 })).expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.MoveRows({ from: 0, count: 2, to: 1 }) })
      s.resolve(RunNamesAction, Component.noop)
      assert.deepStrictEqual([s.model.anchor, s.model.active], [{ row: 1, col: 0 }, { row: 2, col: 0 }])
      s.send(NamesMessage.ClickedMoveRows({ by: 1, rows: 3 })).expectNone()
      s.send(NamesMessage.ClickedFilter({ filter: "missing" })).keepPending("pages")
      s.send(NamesMessage.ClickedMoveRows({ by: -1, rows: 1 })).expectNone()
    }))

  it.effect("the Elements count shows the canvas only once the select ran", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(NamesMessage.ClickedShowHolders({ key: "wall" })).expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.SelectKey({ key: "wall" }) })
      s.resolve(RunNamesAction, Component.noop).expectNone().emitted(NamesEvents.ShowedElements())
    }))

  it.effect("the issue mark opens a fix menu that renames, edits or deletes the row", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      const mark = { row: 1, index: 1, key: "wall", issues: ["duplicate-key"], suggestion: "wall_1", x: 10, y: 20 }
      s.send(NamesMessage.ClickedIssueMark(mark)).expectNone()
      assert.deepStrictEqual(s.model.active, { row: 1, col: 0 })
      s.send(NamesMessage.ClickedApplyFix()).expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.SetCells({ writes: [{ row: 1, col: 0, value: "wall_1" }], label: "Fix name" })
      })
      assert.isNull(s.model.fix)
      s.resolve(RunNamesAction, Component.noop)
      s.send(NamesMessage.ClickedIssueMark(mark)).expectNone()
      s.send(NamesMessage.ClickedEditFromFix()).expectNone()
      assert.deepStrictEqual(s.model.editing, { row: 1, col: 0, draft: "wall", typed: false })
      s.send(NamesMessage.ClickedIssueMark(mark)).expectExact(RunGridOp)
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
      s.send(NamesMessage.ClickedDeleteFromFix()).expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.RemoveRows({ indexes: [1] }) })
      s.resolve(RunNamesAction, Component.noop)
    }))

  it.effect("a mouse drag selects a range of cells, and the row number picks whole rows", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(NamesMessage.EnteredCell({ row: 2, col: 1 })).expectNone()
      assert.deepStrictEqual(s.model.active, { row: 0, col: 0 })
      s.send(NamesMessage.PressedCell({ row: 0, col: 0, shift: false })).expectNone()
      s.send(NamesMessage.EnteredCell({ row: 2, col: 1 })).expectNone()
      assert.deepStrictEqual(s.model.anchor, { row: 0, col: 0 })
      assert.deepStrictEqual(s.model.active, { row: 2, col: 1 })
      s.send(NamesMessage.ReleasedPointer()).expectNone()
      s.send(NamesMessage.EnteredCell({ row: 1, col: 0 })).expectNone()
      assert.deepStrictEqual(s.model.active, { row: 2, col: 1 })
      s.send(NamesMessage.PressedRowHeader({ row: 1, shift: false, cols: 2 })).expectNone()
      assert.deepStrictEqual(s.model.anchor, { row: 1, col: 1 })
      assert.deepStrictEqual(s.model.active, { row: 1, col: 0 })
      s.send(NamesMessage.EnteredRowHeader({ row: 2 })).expectNone()
      assert.deepStrictEqual(s.model.active, { row: 2, col: 0 })
      s.send(NamesMessage.ReleasedPointer()).expectNone()
      s.send(NamesMessage.PressedRowHeader({ row: 0, shift: true, cols: 2 })).expectNone()
      assert.deepStrictEqual(s.model.anchor, { row: 1, col: 1 })
      assert.deepStrictEqual(s.model.active, { row: 0, col: 0 })
      s.send(NamesMessage.ReleasedPointer()).expectNone()
      s.send(NamesMessage.PressedGridSpace()).expectNone()
      assert.deepStrictEqual(s.model.anchor, { row: 0, col: 0 })
      assert.deepStrictEqual(s.model.active, { row: 0, col: 0 })
    }))

  it.effect("a column edge drag sets a width, and a double-click drops it", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(NamesMessage.DraggedColumnEdge({ col: 1, width: 240 })).expectNone()
      s.send(NamesMessage.DraggedColumnEdge({ col: 0, width: 300 })).expectNone()
      assert.deepStrictEqual(s.model.widths, { 0: 300, 1: 240 })
      s.send(NamesMessage.DoubleClickedColumnEdge({ col: 1 })).expectNone()
      assert.deepStrictEqual(s.model.widths, { 0: 300 })
    }))

  it.effect("a located row clears the view and becomes the active cell", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(NamesNoDeps, props))
      s.send(NamesMessage.ClickedFilter({ filter: "bound" })).keepPending("pages")
      s.send(NamesMessage.RequestedLocate({ index: 2 })).keepPending("pages")
      assert.strictEqual(s.model.filter, "all")
      assert.deepStrictEqual(s.model.active, { row: 2, col: 0 })
    }))
})

const grid = HtmlLocator.role("grid", { name: "Name rows" })
const cell = (text: string) => HtmlLocator.role("gridcell", { name: text })
const editor = HtmlLocator.role("textbox", { name: "Edit name on row 1" })

const shown = <S extends { expectMount: (mount: any) => S; loaded: (...args: Array<any>) => S }>(s: S, grid: GridInfo = info): S =>
  ready(s, grid).expectMount(FocusGrid()).expectMount(ResizeColumn({ col: 0, min: 60 })).expectMount(ResizeColumn({ col: 1, min: 60 }))

describe("NamesView scene", () => {
  it.effect("shows rows with status, counts per filter and the active cell", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(NamesNoDeps, props))
      s.expect(grid).toHaveAttributes({ "aria-rowcount": "4", "aria-colcount": "5", "aria-activedescendant": "nc-0-0" })
        .expect(cell("door_1")).toHaveAttributes({ "aria-selected": "true" })
        .expect(HtmlLocator.role("gridcell", { name: "More than one element" })).toExist()
        .expect(HtmlLocator.role("button", { name: "Missing, 1" })).toHaveAttributes({ "aria-pressed": "false" })
        .expect(HtmlLocator.role("button", { name: "Show 2 elements named wall on the canvas" })).toExist()
        .expect(HtmlLocator.role("button", { name: "Columns" })).toHaveAttributes({ disabled: "" })
    }))

  it.effect("a far scroll keeps the row count while the pages there load", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(NamesNoDeps, props))
        .loaded("pages", { ...query, page: 0 }, { ...page, total: 5000 })
        .loaded("pages", { ...query, page: 1 }, { ...empty, total: 5000 })
      s.expect(grid).toHaveAttributes({ "aria-rowcount": "5001" })
        .childEmit(VirtualList, { _tag: "Scrolled", first: 3000, last: 3020, atStart: false, atEnd: false, offset: 90000, height: 600, length: 150000, scrolling: true })
        .keepPending("pages")
        .expect(grid).toHaveAttributes({ "aria-rowcount": "5001" })
    }))

  it.effect("typing on the grid opens an editor at the end of the text, and Enter writes", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(NamesNoDeps, props))
      s.keydown(grid, "d")
      assert.isTrue(s.defaultPrevented)
      s.expect(editor).toHaveValue("d")
        .expectMount(FocusEnd())
        .type(editor, "door_9")
        .keydown(editor, "Enter")
        .expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("edit", range(0, 0, 0, 0), "door_9"))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
        .expectMount(FocusGrid())
        .expect(editor).toBeAbsent()
    }))

  it.effect("a paste on the grid writes the clipboard block", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(NamesNoDeps, props))
      s.fire(grid, "paste", { text: "x\ty" }).expectExact(RunGridOp)
      assert.deepStrictEqual(s.pending[0]!.command.args, op("paste", range(0, 0, 0, 0), "x\ty"))
      s.resolve(RunGridOp, NamesMessage.FinishedGridOp({ row: -1 }))
    }))

  it.effect("a grid limit shows an alert that can be dismissed", () =>
    Effect.gen(function*() {
      const s = shown((yield* HtmlScene.make(NamesNoDeps, props)).expectMount(ResizeColumn({ col: 0, min: 60 })), { ...info, problem: "cells" })
      s.expect(HtmlLocator.role("alert")).toHaveText(problemText.cells)
        .click(HtmlLocator.role("button", { name: "Dismiss" }))
        .expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.ClearGridProblem() })
      s.resolve(RunNamesAction, Component.noop)
    }))

  it.effect("the side list adds the elements without a row as rows", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(NamesNoDeps, props))
      s.click(HtmlLocator.role("button", { name: "Elements without a row, 2" }))
        .expectMount(AwaitExit({ open: true }))
        .loaded("unboundRows", {
          generation: 1,
          total: 2,
          start: 0,
          rows: [
            { id: "e3", name: "stair", type: "rect", issues: [], visible: true, locked: false, selected: false, bind: "unbound" },
            { id: "e4", name: "lift", type: "rect", issues: [], visible: true, locked: false, selected: false, bind: "unbound" }
          ]
        })
        .expect(HtmlLocator.role("complementary", { name: "Elements without a row" })).toExist()
        .expect(HtmlLocator.role("button", { name: "Show stair on canvas" })).toExist()
        .click(HtmlLocator.role("button", { name: "Add as rows" }))
        .expectExact(RunNamesAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.AddElementRows({ ids: null }) })
      s.resolve(RunNamesAction, Component.noop)
    }))
})
