import { Effect, FileSystem } from "effect"
import { Browser } from "../browser.ts"
import { check } from "../report.ts"
import { AppServer } from "../server.ts"
import type { FilePayload, Tab } from "../tab.ts"
import { openMenu, ready, stageOf, toastText } from "./ui.ts"

const shapes = "Number(document.querySelector('.bottom .counts .num').textContent.replace(/,/g, ''))"

const shownShapes = "Number(document.querySelector('.bottom .counts .num').textContent)"

const loadFile = (tab: Tab, item: string, file: FilePayload) => tab.chooseFile(openMenu(tab, item), file)

const readBuffer = (path: string) =>
  FileSystem.FileSystem.use((fs) => fs.readFile(path)).pipe(Effect.map((bytes) => Buffer.from(bytes)))

export const fileMenuChecks = Effect.scoped(Effect.gen(function*() {
  const browser = yield* Browser
  const server = yield* AppServer
  const session = yield* browser.session({ viewport: { width: 1280, height: 800 }, acceptDownloads: true })
  yield* session.addInitScript("delete window.showSaveFilePicker")
  const tab = yield* session.open(server.url("/"), "file page")
  yield* tab.waitFor(ready, 30_000)

  for (const [x, y] of [[200, 200], [400, 300]] as const) {
    yield* tab.press("r")
    const { at } = yield* stageOf(tab)
    yield* tab.move(at(x, y))
    yield* tab.down
    yield* tab.move(at(x + 80, y + 60), 4)
    yield* tab.up
  }
  const drawn = yield* tab.number(shapes)
  const project = yield* tab.download(openMenu(tab, "Download project"))
  const svg = yield* tab.download(
    openMenu(tab, "Export SVG").pipe(Effect.andThen(tab.clickOn("dialog.export-dialog button:has-text('Export')")))
  )

  yield* loadFile(tab, "Open file", { name: "round.mappd", mimeType: "application/zip", buffer: yield* readBuffer(project) })
  yield* tab.waitFor(`${ready} && ${shownShapes} === ${drawn}`, 15_000).pipe(Effect.ignore)
  const opened = yield* tab.number(shapes)

  yield* loadFile(tab, "Import SVG", { name: "round.svg", mimeType: "image/svg+xml", buffer: yield* readBuffer(svg) })
  yield* tab.waitFor(`${shownShapes} === ${drawn * 2}`, 15_000).pipe(Effect.ignore)
  const imported = yield* tab.number(shapes)

  yield* loadFile(tab, "Import SVG", {
    name: "other.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")
  })
  yield* tab.waitFor("document.querySelector('.toast')?.textContent.includes('not exported from mappd') === true", 5000).pipe(Effect.ignore)
  const foreign = yield* tab.text(toastText)
  yield* check(
    "file menu: download, open, import svg",
    `drew ${drawn}, opened ${opened}, after import ${imported}`,
    drawn > 0 && opened === drawn && imported === drawn * 2
  )
  yield* check(
    "file menu: foreign svg message",
    foreign.includes("not exported from mappd") ? "shown" : `"${foreign}"`,
    foreign.includes("not exported from mappd")
  )
}))
