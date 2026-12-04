import { Component } from "@effect/ui"
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { AppMessage, AppNoDeps, CheckExportNames, HoldBoot, OpenFile, OpenWorkspace, SavePanel, WaitBeforeDismissal } from "./App.ts"
import { TrackMenuAnchor } from "./components/mounts.ts"
import { TopStrip } from "./components/TopStrip.ts"
import type { DocInfo, SelectionInfo } from "./queries/views.ts"
import { DrawStage } from "./stage/DrawStage.ts"
import { storageText } from "./ui/text.ts"

const doc: DocInfo = {
  generation: 1,
  name: "Test",
  total: 0,
  types: { rect: 0, circle: 0, path: 0, text: 0, image: 0 },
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

const selection: SelectionInfo = {
  generation: 1,
  revision: 1,
  size: 0,
  primary: null,
  types: [],
  box: null,
  angle: null,
  own: null,
  locked: false,
  fields: {},
  asset: null,
  bindable: 0,
  rowless: 0
}

const opened = <S extends { resolve: (...args: Array<any>) => S; loaded: (...args: Array<any>) => S; keepPending: (name: any) => S }>(s: S): S =>
  s.loaded("doc", doc)
    .loaded("selection", selection)
    .loaded("project", { lock: "owner", updating: false, id: "p1" })
    .keepPending("points")
    .resolve(OpenWorkspace, AppMessage.SucceededOpenWorkspace({ name: "Test", total: 0, repaired: 0, notes: [] }))
    .resolve(HoldBoot, AppMessage.HeldBoot())

const stage = (tool: "select" | "image", pick: { readonly id: number } | null) =>
  DrawStage({ tool, hint: tool === "select", view: { kind: "open", id: 1 }, replace: null, paste: null, pen: null, drop: null, pick, file: null })

const imageTool = HtmlLocator.role("button", { name: "Image (I)" })

describe("App story", () => {
  it.effect("SVG export checks names first, and asks before it drops ids", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.send(AppMessage.RequestedExportSvg()).send(AppMessage.ClickedExportSvg()).expectExact(CheckExportNames)
      s.resolve(CheckExportNames, AppMessage.CheckedExportNames({ names: [] }))
      assert.strictEqual(s.model.file?.kind, "export-svg")
      assert.isTrue(s.model.exporting === null)
      s.send(AppMessage.RequestedExportSvg()).send(AppMessage.ClickedExportSvg())
      s.resolve(CheckExportNames, AppMessage.CheckedExportNames({ names: [{ name: "dup", count: 2 }] }))
      assert.deepStrictEqual(s.model.exporting?.warn, [{ name: "dup", count: 2 }])
      s.send(AppMessage.ClickedShowNameIssues())
      assert.isNull(s.model.exporting)
      assert.isNotNull(s.model.issues)
      s.send(AppMessage.RequestedExportSvg()).send(AppMessage.ClickedExportSvg())
      s.resolve(CheckExportNames, AppMessage.CheckedExportNames({ names: [{ name: "two words", count: 1 }] }))
      const before = s.model.file?.id
      s.send(AppMessage.ClickedExportAnyway())
      assert.strictEqual(s.model.file?.kind, "export-svg")
      assert.notStrictEqual(s.model.file?.id, before)
    }))

  it.effect("double-click on the image tool asks the stage for a file, and the stage ends the tool", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.send(AppMessage.RequestedImageFile())
      assert.strictEqual(s.model.tool, "image")
      assert.isFalse(s.model.toolLock)
      assert.deepStrictEqual(s.model.pick, { id: 2 })
      s.send(AppMessage.RequestedImageFile())
      assert.deepStrictEqual(s.model.pick, { id: 3 })
      s.send(AppMessage.FinishedTool())
      assert.strictEqual(s.model.tool, "select")
    }))

  it.effect("the panel toggle saves its state, and a saved closed panel starts closed", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      assert.isTrue(s.model.panel)
      s.send(AppMessage.RequestedPanel({ open: false })).expectExact(SavePanel)
      assert.isFalse(s.model.panel)
      s.resolve(SavePanel, Component.noop)
      s.send(AppMessage.RequestedPanel({ open: true })).expectExact(SavePanel)
      assert.isTrue(s.model.panel)
      s.resolve(SavePanel, Component.noop)
      const closed = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: false, demo: null }))
      assert.isFalse(closed.model.panel)
    }))

  it.effect("a page load keeps the cover up for a short hold, and later opens skip it", () =>
    Effect.gen(function*() {
      const s = (yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
        .loaded("doc", doc)
        .loaded("selection", selection)
        .loaded("project", { lock: "owner", updating: false, id: "p1" })
        .keepPending("points")
      assert.isTrue(s.model.booting)
      s.resolve(OpenWorkspace, AppMessage.SucceededOpenWorkspace({ name: "Test", total: 0, repaired: 0, notes: [] }))
      assert.strictEqual(s.model.phase, "ready")
      assert.isTrue(s.model.booting)
      s.resolve(HoldBoot, AppMessage.HeldBoot())
      assert.isFalse(s.model.booting)
      s.send(AppMessage.RequestedNewProject({ kind: "blank" })).expectExact(OpenWorkspace)
      s.resolve(OpenWorkspace, AppMessage.SucceededOpenWorkspace({ name: "New", total: 0, repaired: 0, notes: [] }))
      assert.strictEqual(s.model.phase, "ready")
      assert.isFalse(s.model.booting)
    }))

  it.effect("a page load that fails to open drops the cover at once", () =>
    Effect.gen(function*() {
      const s = (yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
        .loaded("doc", doc)
        .loaded("selection", selection)
        .loaded("project", { lock: "owner", updating: false, id: "p1" })
        .keepPending("points")
      s.resolve(OpenWorkspace, AppMessage.FailedOpenWorkspace({ reason: "Storage is not available." }))
      assert.strictEqual(s.model.phase, "failed")
      assert.isFalse(s.model.booting)
    }))

  it.effect("a new project that cannot save the open one keeps it open and says so", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.send(AppMessage.RequestedNewProject({ kind: "blank" }))
      assert.strictEqual(s.model.phase, "opening")
      s.resolve(OpenWorkspace, AppMessage.KeptOpenProject({ reason: storageText.unsaved }))
      assert.strictEqual(s.model.phase, "ready")
      assert.isNull(s.model.error)
      assert.strictEqual(s.model.toast?.text, "Could not save this project. It stays open.")
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ id: 3 }))
      assert.isNull(s.model.toast)
    }))

  it.effect("an opened file shows the new project, and a cancelled one drops its late result", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      const file = new File(["x"], "plan.mappd")
      s.send(AppMessage.PickedOpenFile({ files: [file] }))
      const first = s.model.importing
      assert.strictEqual(first?.name, "plan.mappd")
      s.resolve(OpenFile, AppMessage.SucceededOpenFile({ token: first!.token, name: "Plan", total: 3, repaired: 2, notes: [] }))
      assert.isNull(s.model.importing)
      assert.strictEqual(s.model.view?.kind, "open")
      assert.strictEqual(s.model.toast?.text, "Fixed 2 point types that did not match their handles")
      s.send(AppMessage.DroppedProjectFile({ file }))
      const second = s.model.importing!.token
      s.send(AppMessage.ClickedCancelOpenFile())
      assert.isNull(s.model.importing)
      const view = s.model.view
      s.send(AppMessage.SucceededOpenFile({ token: second, name: "Plan", total: 3, repaired: 0, notes: [] }))
      s.send(AppMessage.FailedOpenFile({ token: second, reason: "late" }))
      assert.deepStrictEqual(s.model.view, view)
      assert.notStrictEqual(s.model.toast?.text, "late")
      s.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ id: 4 }))
      assert.isNull(s.model.toast)
    }))

  it.effect("opening the list menu closes the canvas menu", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.send(AppMessage.OpenedStageMenu({ x: 10, y: 10, width: 800, height: 600 }))
      assert.isNotNull(s.model.menu)
      s.send(AppMessage.OpenedListMenu())
      assert.isNull(s.model.menu)
    }))

  it.effect("the screen tabs switch views, a row request opens Names and shown elements go back to the canvas", () =>
    Effect.gen(function*() {
      const s = opened(yield* Story.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.send(AppMessage.ToggledScreen())
      assert.strictEqual(s.model.screen, "names")
      s.send(AppMessage.PressedEscape())
      assert.strictEqual(s.model.screen, "names")
      s.send(AppMessage.RequestedScreen({ screen: "canvas" }))
      assert.strictEqual(s.model.screen, "canvas")
      s.send(AppMessage.RequestedRow({ index: 7 }))
      assert.strictEqual(s.model.screen, "names")
      assert.strictEqual(s.model.locate?.index, 7)
      s.send(AppMessage.ShowedElements())
      assert.strictEqual(s.model.screen, "canvas")
      assert.strictEqual(s.model.view?.kind, "selection")
    }))
})

describe("App scene", () => {
  it.effect("the image tool's double-click hands the stage a pick request, and the stage's tool-done picks Select again", () =>
    Effect.gen(function*() {
      const s = opened(yield* HtmlScene.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.expectMount(stage("select", null))
        .fire(imageTool, "dblclick", { button: 0, x: 0, y: 0, shift: false, ctrl: false, alt: false, meta: false, pointerId: 1, pointerType: "mouse" })
        .expect(imageTool).toHaveAttributes({ "aria-pressed": "true" })
        .expectMount(stage("image", { id: 2 }))
        .mounted(DrawStage, { kind: "tool-done" })
        .expect(imageTool).toHaveAttributes({ "aria-pressed": "false" })
    }))

  it.effect("the selection bar shows on the canvas tab only", () =>
    Effect.gen(function*() {
      const bar = HtmlLocator.role("toolbar", { name: "Selection" })
      const s = opened(yield* HtmlScene.make(AppNoDeps, { initialTheme: "light", initialPanel: true, demo: null }))
      s.expectMount(stage("select", null))
        .loaded("selection", { ...selection, size: 1, primary: "e3", types: ["rect"] })
        .expectMount(TrackMenuAnchor())
        .expect(bar).toExist()
        .childEmit(TopStrip, { _tag: "RequestedScreen", screen: "names" })
        .expect(bar).toBeAbsent()
        .childEmit(TopStrip, { _tag: "RequestedScreen", screen: "canvas" })
        .expectMount(TrackMenuAnchor())
        .expect(bar).toExist()
    }))
})
