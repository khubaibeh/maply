import { Effect, FileSystem } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clickStageCorner, rowCount } from "./ui.ts"

const settle = pause(200)

const writeClipboard = (tab: Tab, text: string) => tab.evaluate(`navigator.clipboard.writeText(${JSON.stringify(text)})`)

const openCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* clickStageCorner(tab)
    yield* tab.press("n")
    const opened = yield* Effect.isSuccess(tab.waitFor(
      "document.querySelector('#tab-names')?.getAttribute('aria-selected') === 'true' && document.activeElement?.classList.contains('names-grid') === true",
      3000
    ))
    const inert = yield* tab.flag("document.querySelector('#canvas-panel')?.hasAttribute('inert') === true")
    yield* check("N opens Names with the grid focused", `open ${opened}, canvas inert ${inert}`, opened && inert)
  })

const typedKeyCheck = (tab: Tab, before: number) =>
  Effect.gen(function*() {
    yield* tab.use("click Row", (page) => page.getByRole("button", { name: "Row", exact: true }).click())
    yield* tab.waitFor(`Number(document.querySelector('.names-grid')?.getAttribute('aria-rowcount') ?? 0) - 1 === ${before + 1}`, 3000)
    yield* tab.clickOn(".names-cell.active")
    yield* tab.press("n")
    yield* tab.waitFor("document.activeElement?.classList.contains('names-input') === true", 3000)
    yield* tab.type("ames_probe")
    yield* tab.press("Enter")
    yield* settle
    const typed = yield* tab.text(
      "Array.from(document.querySelectorAll('.names-row.missing .names-cell.key')).map((cell) => cell.textContent).join(',')"
    )
    const refocused = yield* tab.flag("document.activeElement?.classList.contains('names-grid') === true")
    yield* check("a typed key makes a missing row and gives focus back", `${typed}, grid focus ${refocused}`, typed.includes("names_probe") && refocused)
  })

const copyPasteChecks = (tab: Tab, before: number) =>
  Effect.gen(function*() {
    yield* tab.press("ArrowUp")
    yield* tab.press("Control+c")
    yield* settle
    const copied = yield* tab.text("navigator.clipboard.readText()")
    yield* writeClipboard(tab, "paste_a\tx\npaste_b\ty")
    yield* tab.press("Control+ArrowDown")
    yield* tab.press("Home")
    yield* tab.press("Control+v")
    yield* settle
    const pasted = yield* tab.text("Array.from(document.querySelectorAll('.names-row .names-cell')).map((cell) => cell.textContent).join(',')")
    const grown = yield* rowCount(tab)
    yield* check(
      "copy and paste in the name grid",
      `copied "${copied}", rows ${before} to ${grown}`,
      copied === "names_probe" && pasted.includes("paste_a,x") && pasted.includes("paste_b,y") && grown >= before + 1
    )

    for (let i = 0; i < 3; i++) yield* tab.press("Control+z")
    yield* settle
    const undone = yield* rowCount(tab)
    yield* check("undo walks the grid back", `${undone} rows, was ${before}`, undone === before)
  })

const mappingBytes = (tab: Tab) =>
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const file = yield* tab.after(
      "wait for the mapping download",
      (page) => page.waitForEvent("download", { timeout: 5000 }).then((download) => download.path(), () => null),
      tab.use("click Download mapping", (page) => page.getByRole("button", { name: "Download mapping" }).click())
    )
    return file === null ? new Uint8Array() : yield* fs.readFile(file)
  })

const importChecks = (tab: Tab, before: number) =>
  Effect.gen(function*() {
    yield* tab.use("click Import", (page) => page.getByRole("button", { name: "Import", exact: true }).click())
    yield* writeClipboard(tab, "Code,Floor\nimport_a,1\nimport_b,2")
    yield* tab.use("focus Paste rows", (page) => page.getByLabel("Paste rows").focus())
    yield* tab.press("Control+v")
    yield* tab.use("apply the import", async (page) => {
      const apply = page.locator("dialog.import-dialog .confirm-actions button.solid")
      await apply.waitFor({ state: "visible", timeout: 5000 }).catch(() => 0)
      await apply.click()
    })
    yield* tab.waitFor("document.querySelector('dialog.import-dialog') === null", 5000).pipe(Effect.ignore)
    yield* settle
    const imported = yield* rowCount(tab)
    const headers = yield* tab.text(
      "Array.from(document.querySelectorAll('.names-header .names-head-text')).map((cell) => cell.textContent).join(',')"
    )
    const bytes = yield* mappingBytes(tab)
    const firstLine = new TextDecoder().decode(bytes).split("\r\n")[0] ?? ""
    const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    yield* tab.use("focus the name grid", (page) => page.locator(".names-grid").focus())
    yield* tab.press("Control+z")
    yield* settle
    const reverted = yield* rowCount(tab)
    yield* check(
      "pasted rows import in one undo step",
      `rows ${before} to ${imported} and back to ${reverted}, headers ${headers}`,
      imported === before + 2 && headers.includes("Floor") && reverted === before
    )
    yield* check(
      "Download mapping writes a CSV",
      `BOM ${bom}, header "${firstLine.replace("﻿", "")}"`,
      bom && firstLine.endsWith(",Status,Elements")
    )
  })

const canvasCheck = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.use("click the Canvas tab", (page) => page.getByRole("tab", { name: "Canvas" }).click())
    yield* settle
    const back = yield* tab.flag(
      "document.querySelector('.names-panel') === null && document.querySelector('#canvas-panel')?.hasAttribute('inert') === false"
    )
    yield* check("the Canvas tab brings the canvas back", back ? "canvas shown" : "names still shown", back)
  })

export const namesChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* openCheck(tab)
    const before = yield* rowCount(tab)
    yield* typedKeyCheck(tab, before)
    yield* copyPasteChecks(tab, before)
    yield* importChecks(tab, before)
    yield* canvasCheck(tab)
  })
