import { Story } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { AppMessage, AppNoDeps, CheckExportNames, HoldBoot, OpenFile, OpenWorkspace, WaitBeforeDismissal } from "./App.ts"
import { makeElements } from "./domain/demo.ts"
import { moveBy } from "./engine/edits.ts"
import { project } from "./engine/testing.ts"
import { EngineInstance } from "./engine/service.ts"
import { stores } from "./persistence/format/records.ts"
import { Persistence } from "./persistence/service.ts"
import { type Fault, tab, world } from "./persistence/testing.ts"
import { snapshotProject, writeProjectFile } from "./transfer/projectFile.ts"
import type { DocInfo, SelectionInfo } from "./queries/views.ts"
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

  it("opening a file that cannot save the open project keeps that project open", async () => {
    const fault: { on: Fault | null } = { on: null }
    const owner = await tab(world(fault))
    const id = await owner.run(owner.persistence.create(project(makeElements(20, 2))))
    const written = await Effect.runPromise(writeProjectFile(snapshotProject(owner.core.document, null), () => Effect.succeed(null)))
    owner.core.select({ kind: "set", ids: ["e1"] })
    owner.core.run(moveBy(3, 3))
    fault.on = (store) => store === stores.pages
    const message = await owner.run(OpenFile.make({ file: new File([written.blob], "copy.mappd"), token: 7 }).effect.pipe(
      Effect.provide(OpenFile.layer),
      Effect.provideService(Persistence, owner.persistence),
      Effect.provideService(EngineInstance, owner.core)
    ))
    assert.strictEqual(message._tag, "FailedOpenFile")
    assert.deepInclude(owner.persistence.status(), { project: id, dirty: true })
  })
})
