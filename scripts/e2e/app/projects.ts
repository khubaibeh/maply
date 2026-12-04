import { Effect, Option } from "effect"
import { check } from "../report.ts"
import type { Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { counts, openMenu, ready, stageOf, Strings } from "./ui.ts"

const settle = pause(200)

const dialogOpen = "document.querySelector('.projects-dialog')?.open === true"

const undoText = "document.querySelector(\".top [aria-label^='Undo']\")?.getAttribute('aria-label') ?? ''"

const rows = (tab: Tab) =>
  tab.decode(Strings, "Array.from(document.querySelectorAll('.projects-dialog .project-title')).map((node) => node.textContent ?? '')")

const title = (tab: Tab) => tab.text("document.querySelector('.top .project-name')?.textContent ?? ''")

const titled = (name: string) =>
  `${dialogOpen} && Array.from(document.querySelectorAll('.projects-dialog .project-title')).some((node) => node.textContent === ${JSON.stringify(name)})`

const allProjects = (tab: Tab) => openMenu(tab, /All projects/)

const confirmDelete = (tab: Tab) =>
  tab.use("confirm the delete", (page) =>
    page.locator(".projects-dialog .confirm-actions").getByRole("button", { name: "Delete", exact: true }).click())

const openFromList = (tab: Tab, name: string) =>
  Effect.gen(function*() {
    if (!(yield* tab.flag(dialogOpen))) yield* allProjects(tab)
    yield* tab.clickOn(`[aria-label='Open ${name}']`)
    yield* tab.waitFor(`${ready} && (document.querySelector('.top .project-name')?.textContent ?? '') === ${JSON.stringify(name)}`, 10_000)
      .pipe(Effect.ignore)
    yield* settle
    return { name: yield* title(tab), shut: !(yield* tab.flag(dialogOpen)) }
  })

const listChecks = (tab: Tab, ownName: string) =>
  Effect.gen(function*() {
    yield* allProjects(tab)
    yield* tab.waitFor("document.querySelectorAll('.projects-dialog .project-row').length >= 2", 5000).pipe(Effect.ignore)
    const listed = yield* rows(tab)
    const meta = yield* tab.text("document.querySelector('.projects-dialog .project-meta')?.textContent ?? ''")
    const other = listed.find((name) => name !== ownName) ?? ""
    yield* tab.fill("[aria-label='Search projects']", other)
    yield* settle
    const found = yield* rows(tab)
    const tally = yield* tab.text("document.querySelector('.projects-dialog .projects-count')?.textContent ?? ''")
    const pencil = yield* tab.flag(
      `document.querySelector("[aria-label='Rename ${other}'] path")?.getAttribute("d")?.startsWith("M5 19l1.2") ?? false`
    )
    yield* check(
      "all projects lists and searches",
      `${listed.length} listed, meta "${meta}", search "${other}" shows ${found.join(", ")}, "${tally}", pencil ${pencil}`,
      listed.length >= 2 && listed.includes(ownName) && /shape/.test(meta) && found.length === 1 && found[0] === other &&
        tally === `1 of ${listed.length} projects` && pencil
    )

    const away = yield* openFromList(tab, other)
    const back = yield* openFromList(tab, ownName)
    yield* check(
      "open from all projects closes the dialog",
      `${away.name} closed ${away.shut}, ${back.name} closed ${back.shut}`,
      away.name === other && away.shut && back.name === ownName && back.shut
    )
    return other
  })

const switchCheck = (tab: Tab, ownName: string) =>
  Effect.gen(function*() {
    const kept = yield* counts(tab)
    const { at } = yield* stageOf(tab)
    yield* tab.press("p")
    yield* tab.click(at(300, 300))
    yield* tab.click(at(400, 340))
    yield* settle
    yield* openMenu(tab, /New project/)
    yield* tab.waitFor(`${ready} && (document.querySelector('.top .project-name')?.textContent ?? '') !== ${JSON.stringify(ownName)}`, 10_000)
      .pipe(Effect.ignore)
    yield* settle
    const fresh = yield* title(tab)
    const freshUndo = yield* tab.text(undoText)
    const returned = yield* openFromList(tab, ownName)
    const after = yield* counts(tab)
    const oldUndo = yield* tab.text(undoText)
    yield* check(
      "a project switch drops the pen draft",
      `new "${fresh}" undo "${freshUndo}", back to ${returned.name}: ${kept.total} → ${after.total} shapes, undo "${oldUndo}"`,
      fresh !== ownName && returned.name === ownName && after.total === kept.total && freshUndo === "Undo" && oldUndo === "Undo"
    )
  })

const renameChecks = (tab: Tab, ownName: string, other: string) =>
  Effect.gen(function*() {
    yield* allProjects(tab)
    yield* tab.waitFor(titled(ownName), 5000).pipe(Effect.ignore)
    yield* tab.clickOn(`[aria-label='Rename ${ownName}']`)
    yield* tab.fill(`[aria-label='New name for ${ownName}']`, "live_name")
    yield* tab.press("Enter")
    const live = yield* tab.waitFor(titled("live_name"), 500).pipe(Effect.option)
    const top = yield* title(tab)
    if (Option.isNone(live)) {
      yield* tab.press("Escape")
      yield* settle
      yield* allProjects(tab)
      yield* tab.waitFor(titled("live_name"), 5000).pipe(Effect.ignore)
    }
    yield* tab.clickOn("[aria-label='Rename live_name']")
    yield* tab.fill("[aria-label='New name for live_name']", ownName)
    yield* tab.press("Enter")
    const restored = yield* tab.waitFor(titled(ownName), 2000).pipe(Effect.option)
    yield* check(
      "rename the open project in the list",
      `row in ${Option.match(live, { onNone: () => "over 500", onSome: (ms) => ms.toFixed(0) })} ms, top "${top}", back ${
        Option.isSome(restored) ? ownName : "no"
      }`,
      Option.isSome(live) && top === "live_name" && Option.isSome(restored)
    )
    yield* tab.fill("[aria-label='Search projects']", other)
    yield* settle

    yield* tab.clickOn(`[aria-label='Rename ${other}']`)
    yield* tab.fill(`[aria-label='New name for ${other}']`, "renamed_project")
    yield* tab.press("Enter")
    yield* tab.fill("[aria-label='Search projects']", "")
    yield* tab.waitFor(
      "Array.from(document.querySelectorAll('.projects-dialog .project-title')).some((node) => node.textContent === 'renamed_project')",
      5000
    ).pipe(Effect.ignore)
    const renamed = yield* rows(tab)
    yield* check("rename a closed project from the list", renamed.join(", "), renamed.includes("renamed_project") && !renamed.includes(other))
  })

const deleteChecks = (tab: Tab, ownName: string) =>
  Effect.gen(function*() {
    yield* tab.clickOn("[aria-label='Delete renamed_project']")
    const asked = yield* tab.text("document.querySelector('.projects-dialog h2')?.textContent ?? ''")
    yield* confirmDelete(tab)
    yield* tab.waitFor(
      `(() => { const names = Array.from(document.querySelectorAll('.projects-dialog .project-title')).map((node) => node.textContent); return names.includes(${
        JSON.stringify(ownName)
      }) && !names.includes('renamed_project') })()`,
      5000
    ).pipe(Effect.ignore)
    const left = yield* rows(tab)
    yield* check(
      "delete a project from the list",
      `asked "${asked}", left ${left.join(", ")}`,
      asked.includes("renamed_project") && left.includes(ownName) && !left.includes("renamed_project")
    )
    yield* tab.press("Escape")
    yield* settle
    const closed = yield* tab.flag("document.querySelector('.projects-dialog')?.open === false")

    yield* openMenu(tab, /Delete project/)
    yield* settle
    const confirm = yield* tab.text("document.querySelector('.projects-dialog h2')?.textContent ?? ''")
    const warned = yield* tab.text("document.querySelector('.projects-dialog .confirm-text')?.textContent ?? ''")
    yield* confirmDelete(tab)
    yield* tab.waitFor(`${ready} && (document.querySelector('.toast')?.textContent ?? '').includes('Deleted')`, 10_000).pipe(Effect.ignore)
    yield* settle
    const next = yield* title(tab)
    const editable = yield* tab.flag("document.querySelector(\"[aria-label='Rectangle (R)']\")?.disabled === false")
    yield* check(
      "delete the open project and open another",
      `closed ${closed}, asked "${confirm}", warns ${warned.includes("cannot undo")}, now "${next}", editable ${editable}`,
      closed && confirm.includes(ownName) && warned.includes("cannot undo") && next !== "" && next !== "Opening…" && editable
    )
  })

export const projectChecks = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.bringToFront
    yield* tab.press("Escape")
    const ownName = yield* title(tab)
    const other = yield* listChecks(tab, ownName)
    yield* switchCheck(tab, ownName)
    yield* renameChecks(tab, ownName, other)
    yield* deleteChecks(tab, ownName)
  })
