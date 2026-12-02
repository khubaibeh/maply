import { Component } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import type { DocInfo, RowInfo, RowsPage } from "../../queries/views.ts"
import { EngineAction } from "../engineAction.ts"
import { LeftPanelEvents, LeftPanelMessage, LeftPanelNoDeps, rowMenuGroups, RunListAction } from "./LeftPanel.ts"
import { FocusInput, PlaceUnder, RowMenu } from "../mounts.ts"
import { RowDrag } from "./rowDrag.ts"

const doc: DocInfo = {
  generation: 1,
  name: "Test",
  total: 2,
  types: { rect: 2, circle: 0, path: 0, text: 0, image: 0 },
  issueCount: 0,
  unbound: 0,
  canvas: { x: 0, y: 0, width: 1000, height: 800, color: "#ffffff" },
  minWidth: 0,
  minHeight: 0,
  undo: null,
  redo: null,
  mode: "ready",
  snap: false
}

const rows: ReadonlyArray<RowInfo> = [
  { id: "e1", name: "door_1", type: "rect", issues: [], visible: true, locked: false, selected: false, bind: "unbound" },
  { id: "e2", name: "wall", type: "rect", issues: [], visible: false, locked: true, selected: true, bind: "off" }
]

const page = (n: number): RowsPage => ({ generation: 1, total: rows.length, start: n * 64, rows: n === 0 ? rows : [] })
const filter = { search: "", types: [], issuesOnly: false, unboundOnly: false } as const

const ready = <S extends { loaded: (...args: Array<any>) => S }>(s: S): S =>
  s.loaded("doc", doc)
    .loaded("selected", { revision: 1, index: 1, errors: 0, size: 1 })
    .loaded("pages", { ...filter, page: 0 }, page(0))
    .loaded("pages", { ...filter, page: 1 }, page(1))

const shown = <S extends { expectMount: (mount: any) => S; loaded: (...args: Array<any>) => S }>(s: S, readOnly = false): S =>
  ready(s).expectMount(RowDrag({ frozen: readOnly }))

const state = (row: RowInfo) => ({ id: row.id, name: row.name, selected: row.selected, visible: row.visible, locked: row.locked, bind: row.bind })

const pointer = { button: 2, x: 40, y: 120, shift: false, ctrl: false, alt: false, meta: false, pointerId: 1, pointerType: "mouse" }
const door = HtmlLocator.role("button", { name: "door_1, Rectangle" })
const wall = HtmlLocator.role("button", { name: "wall, Rectangle, hidden, locked, not bindable" })
const menuOf = (name: string) => HtmlLocator.role("menu", { name: `Actions for ${name}` })
const item = (name: string) => HtmlLocator.role("menuitem", { name })
const field = HtmlLocator.role("combobox", { name: "New name for door_1" })

describe("LeftPanel story", () => {
  it.effect("right-click on an unselected row selects it, then opens the menu", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.OpenedRowMenu({ ...state(rows[0]!), x: 40, y: 120 })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.SelectSet({ ids: ["e1"] }) })
      s.emitted(LeftPanelEvents.OpenedMenu()).resolve(RunListAction, Component.noop)
      assert.deepStrictEqual(s.model.menu, { id: "e1", name: "door_1", visible: true, locked: false, bind: "unbound", x: 40, y: 120, fromKey: false })
    }))

  it.effect("right-click on a selected row keeps the selection", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.OpenedRowMenu({ ...state(rows[1]!), x: 10, y: 10 })).expectNone().emitted(LeftPanelEvents.OpenedMenu())
      assert.strictEqual(s.model.menu?.id, "e2")
    }))

  it.effect("Show and Unlock act on the selection with the row's opposite state", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "hide" })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: null, patch: { visible: true }, label: "Show" })
      })
      s.resolve(RunListAction, Component.noop)
      assert.isNull(s.model.menu)
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "lock" })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: null, patch: { locked: false }, label: "Unlock" })
      })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("Focus on canvas asks the app to frame the selection", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "focus" })).expectNone().emitted(LeftPanelEvents.RequestedFocusSelection())
      assert.isNull(s.model.menu)
    }))

  it.effect("Focus in sidebar clears a filter that hides the selection", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.UpdatedSearch({ value: "zzz" })).loaded("selected", { revision: 1, index: -1, errors: 0, size: 1 }).keepPending("pages")
      s.send(LeftPanelMessage.ChangedReveal({ id: 4 })).expectNone().emitted(LeftPanelEvents.Revealed())
        .keepPending("selected").keepPending("pages")
      assert.strictEqual(s.model.search, "")
      assert.strictEqual(s.model.revealed, 4)
      assert.isTrue(s.model.focusing)
    }))

  it.effect("Focus in sidebar keeps a filter that shows the selection", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.UpdatedSearch({ value: "wa" })).loaded("selected", { revision: 1, index: 0, errors: 0, size: 1 }).keepPending("pages")
      s.send(LeftPanelMessage.ChangedReveal({ id: 2 })).expectNone().emitted(LeftPanelEvents.Revealed())
      assert.strictEqual(s.model.search, "wa")
      assert.isTrue(s.model.focusing)
      s.send(LeftPanelMessage.FocusedRevealedRow())
      assert.isFalse(s.model.focusing)
    }))

  it.effect("Select all in the menu and Ctrl+A on a row select the listed rows", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: true, reveal: null, issues: null }))
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "selectAll" })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.SelectListed(filter) })
      s.resolve(RunListAction, Component.noop)
      assert.isNull(s.model.menu)
      s.send(LeftPanelMessage.PressedSelectAllKey()).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.SelectListed(filter) })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("a type chip picks one kind, and a second click goes back to all", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.ClickedKind({ kind: "rect" })).keepPending("selected").keepPending("pages")
      assert.deepStrictEqual(s.model.types, ["rect"])
      s.send(LeftPanelMessage.ClickedKind({ kind: "circle" })).keepPending("selected").keepPending("pages")
      assert.deepStrictEqual(s.model.types, ["circle"])
      s.send(LeftPanelMessage.ClickedKind({ kind: "circle" })).keepPending("pages")
      assert.deepStrictEqual(s.model.types, [])
    }))

  it.effect("the Unbound chip lists bindable elements without a row, and select all keeps that filter", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.ToggledUnbound()).keepPending("selected").keepPending("pages")
      assert.isTrue(s.model.unboundOnly)
      s.send(LeftPanelMessage.PressedSelectAllKey()).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.SelectListed({ ...filter, unboundOnly: true }) })
      s.resolve(RunListAction, Component.noop)
      s.send(LeftPanelMessage.ClickedRow({ id: "e1", shift: true, mod: false })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.SelectRange({ to: "e1", search: "", types: [], issuesOnly: false, unboundOnly: true })
      })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("a rename trims the draft, and an empty or unchanged draft keeps the name", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.send(LeftPanelMessage.DoubleClickedRow({ id: "e1", name: "door_1" })).expectExact(RunListAction).resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
      s.send(LeftPanelMessage.UpdatedRenameDraft({ value: "   " })).loaded("keyOptions", { keys: [] }).send(LeftPanelMessage.BlurredRename()).expectNone()
      assert.isNull(s.model.renaming)
      s.send(LeftPanelMessage.DoubleClickedRow({ id: "e1", name: "door_1" })).resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
      s.send(LeftPanelMessage.PressedRenameKey({ key: "Enter" })).expectNone()
      s.send(LeftPanelMessage.DoubleClickedRow({ id: "e1", name: "door_1" })).resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
      s.send(LeftPanelMessage.UpdatedRenameDraft({ value: "  door_2 " })).loaded("suggestion", { name: null })
        .loaded("keyOptions", { keys: [] })
        .send(LeftPanelMessage.BlurredRename()).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: ["e1"], patch: { name: "door_2" }, label: "Rename" })
      })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("a read-only panel neither renames nor edits from the menu", () =>
    Effect.gen(function*() {
      const s = ready(yield* Story.make(LeftPanelNoDeps, { readOnly: true, reveal: null, issues: null }))
      s.send(LeftPanelMessage.DoubleClickedRow({ id: "e1", name: "door_1" })).expectExact(RunListAction).resolve(RunListAction, Component.noop)
      assert.isNull(s.model.renaming)
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "delete" })).expectNone()
      assert.isNull(s.model.menu)
    }))
})

describe("LeftPanel scene", () => {
  it.effect("a bound row shows the bound mark, and the Unbound chip shows its count", () =>
    Effect.gen(function*() {
      const s = yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null })
      s.loaded("doc", { ...doc, unbound: 1 })
        .loaded("selected", { revision: 1, index: 1, errors: 0, size: 1 })
        .loaded("pages", { ...filter, page: 0 }, { ...page(0), rows: [{ ...rows[0]!, bind: "bound" }, rows[1]!] })
        .loaded("pages", { ...filter, page: 1 }, page(1))
        .expectMount(RowDrag({ frozen: false }))
        .expect(HtmlLocator.role("button", { name: "door_1, Rectangle, bound" })).toExist()
        .expect(HtmlLocator.role("button", { name: "Only bindable elements without a row, 1" })).toHaveAttributes({ "aria-pressed": "false" })
    }))

  it.effect("right-click on a row opens its menu at the pointer, and an item runs and closes it", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.fire(door, "contextmenu", pointer)
        .expectExact(RunListAction)
        .emitted(LeftPanelEvents.OpenedMenu())
        .resolve(RunListAction, Component.noop)
        .expect(menuOf("door_1")).toExist()
        .expectMount(RowMenu({ x: 40, y: 120, row: "e1", fromKey: false }))
        .expect(item("Hide")).toExist()
        .expect(item("Lock")).toExist()
        .click(item("Bring forward"))
        .expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.Reorder({ where: "forward" }) })
      s.resolve(RunListAction, Component.noop).expect(menuOf("door_1")).toBeAbsent()
    }))

  it.effect("Escape and an outside press close the menu", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.fire(wall, "contextmenu", pointer)
        .emitted(LeftPanelEvents.OpenedMenu())
        .expectMount(RowMenu({ x: 40, y: 120, row: "e2", fromKey: false }))
        .keydown(menuOf("wall"), "Escape")
      assert.isTrue(s.defaultPrevented)
      s.expect(menuOf("wall")).toBeAbsent()
        .fire(wall, "contextmenu", pointer)
        .emitted(LeftPanelEvents.OpenedMenu())
        .expectMount(RowMenu({ x: 40, y: 120, row: "e2", fromKey: false }))
        .mounted(RowMenu, "outside")
        .expect(menuOf("wall")).toBeAbsent()
    }))

  it.effect("the ContextMenu key and Shift+F10 open the menu under the focused row", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.keydown(wall, "ContextMenu")
      assert.isTrue(s.defaultPrevented)
      s.emitted(LeftPanelEvents.OpenedMenu())
        .expect(menuOf("wall")).toExist()
        .expectMount(RowMenu({ x: 0, y: 0, row: "e2", fromKey: true }))
        .expect(item("Show")).toExist()
        .expect(item("Unlock")).toExist()
        .keydown(menuOf("wall"), "Escape")
        .keydown(door, "F10", { shift: true })
        .expectExact(RunListAction)
        .emitted(LeftPanelEvents.OpenedMenu())
        .resolve(RunListAction, Component.noop)
        .expect(menuOf("door_1")).toExist()
        .expectMount(RowMenu({ x: 0, y: 0, row: "e1", fromKey: true }))
    }))

  it.effect("double-click renames in place: Enter commits and Escape cancels", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.fire(door, "dblclick", { ...pointer, button: 0 })
        .expectExact(RunListAction)
        .resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
        .expect(field).toHaveValue("door_1")
        .expectMount(FocusInput())
        .type(field, "door 2")
        .loaded("suggestion", { name: "door-2" })
        .loaded("keyOptions", { keys: [] })
        .expect(field).toHaveAttributes({ "aria-invalid": "true", "data-tip": "Name has spaces\nSuggested: door-2" })
        .expect(HtmlLocator.role("button", { name: "Rename to door-2" })).toExist()
        .type(field, "wall")
        .loaded("suggestion", { name: "wall_1" })
        .loaded("keyOptions", { keys: [] })
        .expect(field).toHaveAttributes({ "aria-invalid": "true", "data-tip": "Another element has this name\nSuggested: wall_1" })
        .type(field, "door_2")
        .loaded("suggestion", { name: null })
        .loaded("keyOptions", { keys: [] })
        .expect(field).toHaveAttributes({ "aria-invalid": "false" })
        .expect(HtmlLocator.role("button", { name: "Rename to door-2" })).toBeAbsent()
        .keydown(field, "Enter")
        .expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: ["e1"], patch: { name: "door_2" }, label: "Rename" })
      })
      s.resolve(RunListAction, Component.noop)
        .expect(field).toBeAbsent()
        .fire(door, "dblclick", { ...pointer, button: 0 })
        .resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
        .expectMount(FocusInput())
        .type(field, "gate")
        .loaded("suggestion", { name: null })
        .loaded("keyOptions", { keys: [] })
        .keydown(field, "Escape")
        .expectNone()
        .expect(field).toBeAbsent()
        .expect(door).toExist()
    }))

  it.effect("the rename field lists free keys, and Enter on one renames to it", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.fire(door, "dblclick", { ...pointer, button: 0 })
        .expectExact(RunListAction)
        .resolve(RunListAction, Component.noop)
        .loaded("suggestion", { name: null })
        .expectMount(FocusInput())
        .type(field, "door")
        .loaded("suggestion", { name: null })
        .loaded("keyOptions", { keys: ["door_7", "door_8"] })
        .expectMount(PlaceUnder({ anchor: "rename-input" }))
        .expect(HtmlLocator.role("option", { name: "door_7" })).toExist()
        .expect(field).toHaveAttributes({ "aria-expanded": "true" })
        .keydown(field, "ArrowDown")
        .keydown(field, "ArrowDown")
        .expect(field).toHaveAttributes({ "aria-activedescendant": "rename-keys-1" })
        .keydown(field, "Enter")
        .expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.RenameTo({ id: "e1", name: "door_8" }) })
      s.resolve(RunListAction, Component.noop).expect(field).toBeAbsent()
    }))

  it.effect("Rename in the menu opens the field, and blur commits it", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.fire(door, "contextmenu", pointer)
        .emitted(LeftPanelEvents.OpenedMenu())
        .resolve(RunListAction, Component.noop)
        .expectMount(RowMenu({ x: 40, y: 120, row: "e1", fromKey: false }))
        .click(item("Rename"))
        .loaded("suggestion", { name: null })
        .expect(menuOf("door_1")).toBeAbsent()
        .expectMount(FocusInput())
        .type(field, "door_3")
        .loaded("suggestion", { name: null })
        .loaded("keyOptions", { keys: [] })
        .blur(field)
        .expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: ["e1"], patch: { name: "door_3" }, label: "Rename" })
      })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("a read-only menu offers only Focus on canvas", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: true, reveal: null, issues: null }), true)
      s.fire(wall, "contextmenu", pointer)
        .emitted(LeftPanelEvents.OpenedMenu())
        .expectMount(RowMenu({ x: 40, y: 120, row: "e2", fromKey: false }))
        .expect(item("Focus on canvas")).toBeDisabled(false)
        .expect(item("Rename")).toBeDisabled()
        .expect(item("Delete")).toBeDisabled()
        .expect(item("Send to back")).toBeDisabled()
    }))

  it.effect("type chips show only the kinds on the canvas", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.expect(HtmlLocator.role("button", { name: "Rectangle, 2" })).toExist()
        .expect(HtmlLocator.role("button", { name: "Circle, 0" })).toBeAbsent()
        .expect(HtmlLocator.role("button", { name: "Image, 0" })).toBeAbsent()
    }))

  it.effect("row tools carry tooltips instead of native titles", () =>
    Effect.gen(function*() {
      const s = shown(yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null }))
      s.expect(HtmlLocator.role("button", { name: "Hide door_1" })).toHaveAttributes({ "data-tip": "Hide", title: false })
        .expect(HtmlLocator.role("button", { name: "Unlock wall" })).toHaveAttributes({ "data-tip": "Unlock", title: false })
    }))

  it.effect("an error mark opens a fix menu whose suggestion renames the element", () =>
    Effect.gen(function*() {
      const badRows: ReadonlyArray<RowInfo> = [
        { ...rows[0]!, name: "door 1", issues: ["spaces"] },
        { ...rows[1]!, name: "1wall", issues: ["starts-with-number"] }
      ]
      const s = yield* HtmlScene.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null })
      s.loaded("doc", { ...doc, issueCount: 1 })
        .loaded("selected", { revision: 1, index: 1, errors: 0, size: 1 })
        .loaded("pages", { ...filter, page: 0 }, { ...page(0), rows: badRows })
        .loaded("pages", { ...filter, page: 1 }, page(1))
        .expectMount(RowDrag({ frozen: false }))
        .expect(HtmlLocator.role("button", { name: "Fix name of 1wall" })).toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Fix name of door 1" }))
        .emitted(LeftPanelEvents.OpenedMenu())
        .loaded("suggestion", { name: "door-1" })
        .expectMount(RowMenu({ x: 0, y: 0, row: "e1", fromKey: true }))
        .expect(HtmlLocator.role("menu", { name: "Name issues for door 1" })).toExist()
        .click(item("Rename to door-1"))
        .expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.ApplySuggestion({ id: "e1", draft: null }) })
      s.resolve(RunListAction, Component.noop).expect(HtmlLocator.role("menu", { name: "Name issues for door 1" })).toBeAbsent()
    }))

  it.effect("Issues only shows a Fix names button, and the menu offers Fix names for a selection with errors", () =>
    Effect.gen(function*() {
      const s = yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null })
      s.loaded("doc", { ...doc, issueCount: 3 })
        .loaded("selected", { revision: 1, index: 1, errors: 2, size: 2 })
        .loaded("pages", { ...filter, page: 0 }, page(0))
        .loaded("pages", { ...filter, page: 1 }, page(1))
      s.send(LeftPanelMessage.ClickedFixNames()).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.FixNames({ scope: "all" }) })
      s.resolve(RunListAction, Component.noop)
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "fixNames" })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, { action: EngineAction.FixNames({ scope: "selection" }) })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("the layer menu turns binding on or off for the clicked row's state", () =>
    Effect.gen(function*() {
      const labels = (bind: RowInfo["bind"]) => rowMenuGroups({ visible: true, locked: false, bind }).flat().map((entry) => entry.label)
      assert.include(labels("off"), "Make bindable")
      assert.include(labels("bound"), "Make not bindable")
      assert.notInclude(labels("none"), "Make bindable")
      assert.notInclude(labels("none"), "Make not bindable")
      assert.deepStrictEqual(rowMenuGroups({ visible: true, locked: false, bind: "off" })[1]!.map((entry) => entry.label), ["Make bindable"])
      const s = yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null })
      s.loaded("doc", doc)
        .loaded("selected", { revision: 1, index: 1, errors: 0, size: 1 })
        .loaded("pages", { ...filter, page: 0 }, page(0))
        .loaded("pages", { ...filter, page: 1 }, page(1))
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "bindable" })).expectExact(RunListAction)
      assert.deepStrictEqual(s.pending[0]!.command.args, {
        action: EngineAction.Patch({ ids: null, patch: { bindable: true }, label: "Bindable" })
      })
      s.resolve(RunListAction, Component.noop)
    }))

  it.effect("a multi selection offers Assign keys in the layer menu", () =>
    Effect.gen(function*() {
      const labels = (selected: number, bind: RowInfo["bind"]) =>
        rowMenuGroups({ visible: true, locked: false, bind }, 0, selected).flat().map((entry) => entry.label)
      assert.include(labels(2, "off"), "Assign keys…")
      assert.notInclude(labels(1, "off"), "Assign keys…")
      assert.notInclude(labels(2, "none"), "Assign keys…")
      const s = yield* Story.make(LeftPanelNoDeps, { readOnly: false, reveal: null, issues: null })
      s.loaded("doc", doc)
        .loaded("selected", { revision: 1, index: 1, errors: 0, size: 2 })
        .loaded("pages", { ...filter, page: 0 }, page(0))
        .loaded("pages", { ...filter, page: 1 }, page(1))
      s.send(LeftPanelMessage.PressedRowMenuKey(state(rows[1]!))).emitted(LeftPanelEvents.OpenedMenu())
      s.send(LeftPanelMessage.ClickedMenuItem({ item: "assignKeys" })).emitted(LeftPanelEvents.RequestedAssignKeys())
      assert.isNull(s.model.menu)
    }))
})
