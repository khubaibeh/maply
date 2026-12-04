import { Duration, Effect } from "effect"
import type { Session } from "../browser.ts"
import { check } from "../report.ts"
import type { Box, Tab } from "../tab.ts"
import { pause } from "../time.ts"
import { clearAll, clickStageCorner, counts, countsText, cursorAt, openMenu, ready, stageOf, Strings, toastText } from "./ui.ts"

const settle = pause(120)

const names = (tab: Tab) =>
  tab.decode(Strings, "Array.from(document.querySelectorAll('.panel-left .row .row-name')).map((node) => node.textContent ?? '')")

const toastShows = (tab: Tab, text: string, timeout: number) =>
  Effect.isSuccess(tab.waitFor(`(${toastText}).includes(${JSON.stringify(text)})`, timeout))

const copySource = (tab: Tab) =>
  Effect.gen(function*() {
    yield* tab.bringToFront
    const { at } = yield* stageOf(tab)
    yield* clearAll(tab)
    yield* tab.press("r")
    yield* tab.move(at(80, 80))
    yield* tab.down
    yield* tab.move(at(200, 160), 6)
    yield* tab.up
    yield* settle
    const source = (yield* names(tab))[0] ?? ""
    yield* tab.press("Control+c")
    yield* settle
    const html = yield* tab.text(`navigator.clipboard.read().then(async (items) => {
    const item = items.find((entry) => entry.types.includes("text/html"))
    return item === undefined ? "" : await (await item.getType("text/html")).text()
  }, () => "")`)
    return { source, html }
  })

const pasteChecks = (other: Tab, box: Box, copied: { readonly source: string; readonly html: string }) =>
  Effect.gen(function*() {
    yield* clickStageCorner(other)
    yield* other.press("Control+v")
    yield* other.waitFor(`(${countsText}).startsWith("1 ")`, 5000).pipe(Effect.ignore)
    yield* other.press("Control+v")
    yield* other.waitFor(`(${countsText}).startsWith("2 ")`, 5000).pipe(Effect.ignore)
    const pasted = yield* names(other)
    const after = yield* counts(other)
    yield* check(
      "paste in another tab with fresh names",
      `html ${copied.html.includes("data-mappd-clip")}, ${copied.source} to ${pasted.join(", ")}, ${after.selected} selected`,
      copied.html.includes("data-mappd-clip") && after.total === 2 && after.selected === 1 && new Set(pasted).size === 2 &&
        pasted.every((name) => name !== "")
    )

    yield* other.rightClick({ x: box.x + 300, y: box.y + 300 })
    yield* other.use("click Paste", (page) => page.getByRole("menuitem", { name: /^Paste/ }).click())
    yield* other.waitFor(`(${countsText}).startsWith("3 ")`, 5000).pipe(Effect.ignore)
    yield* check("canvas menu pastes from the system clipboard", String((yield* counts(other)).total), (yield* counts(other)).total === 3)

    const lines = "first line\nsecond line"
    yield* other.evaluate(`navigator.clipboard.writeText(${JSON.stringify(lines)})`)
    yield* other.move({ x: box.x + 400, y: box.y + 200 })
    yield* settle
    yield* other.press("Control+v")
    yield* other.waitFor(`(${countsText}).startsWith("4 ")`, 5000).pipe(Effect.ignore)
    const textCounts = yield* counts(other)
    yield* other.press("Enter")
    yield* settle
    const typed = yield* other.text("document.querySelector('.stage-text')?.value ?? ''")
    yield* other.press("Escape")
    yield* settle
    yield* check(
      "plain text pastes as a selected text shape",
      `${textCounts.total} shapes, ${textCounts.selected} selected, text ${JSON.stringify(typed)}`,
      textCounts.total === 4 && textCounts.selected === 1 && typed === lines
    )

    yield* other.evaluate("navigator.clipboard.writeText('')")
    yield* other.rightClick({ x: box.x + 500, y: box.y + 400 })
    const enabled = yield* other.use("check Paste", (page) => page.getByRole("menuitem", { name: /^Paste/ }).isEnabled())
    yield* other.use("click Paste", (page) => page.getByRole("menuitem", { name: /^Paste/ }).click())
    const toast = yield* toastShows(other, "Nothing to paste", 3000)
    yield* check("empty paste says so", `enabled ${enabled}, toast ${toast}`, enabled && toast && (yield* counts(other)).total === 4)
  })

const badClipChecks = (other: Tab) =>
  Effect.gen(function*() {
    yield* other.press("Escape")
    yield* clickStageCorner(other)
    yield* other.press("Control+a")
    yield* settle
    const good = yield* other.text(`(() => {
    const dt = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", { clipboardData: dt, bubbles: true, cancelable: true }))
    return dt.getData("application/x-mappd+json")
  })()`)
    yield* other.press("Escape")
    yield* settle
    const badPaste = (change: string, expect: string) =>
      Effect.gen(function*() {
        yield* other.evaluate(`(() => {
      const value = JSON.parse(${JSON.stringify(good)})
      ${change}
      const dt = new DataTransfer()
      dt.setData("application/x-mappd+json", JSON.stringify(value))
      dt.setData("text/plain", "path_1")
      document.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }))
    })()`)
        const shown = yield* toastShows(other, expect, 3000)
        const text = yield* other.text(toastText)
        return { shown, text, total: (yield* counts(other)).total }
      })
    const broken = yield* badPaste("value.elements[0].x = 'ten'", "could not be read")
    const newer = yield* badPaste("value.version = 4", "newer version")
    yield* check(
      "a clip that does not decode never pastes its names",
      `clip ${good.length > 0}, broken "${broken.text}" ${broken.total}, newer "${newer.text}" ${newer.total}`,
      good.length > 0 && broken.shown && newer.shown && broken.total === 4 && newer.total === 4 &&
        !broken.text.includes("path_1")
    )
  })

const pointerChecks = (other: Tab, box: Box) =>
  Effect.gen(function*() {
    yield* clickStageCorner(other)
    yield* other.press("Escape")
    yield* other.move({ x: box.x + 300, y: box.y + 300 })
    yield* settle
    const still = yield* cursorAt(other)
    yield* other.wheel(0, 200)
    yield* pause(250)
    const wheeled = yield* cursorAt(other)
    yield* other.evaluate("navigator.clipboard.writeText('Hi')")
    yield* other.press("Control+v")
    yield* settle
    const hi = {
      x: yield* other.field("X position"),
      y: yield* other.field("Y position"),
      w: yield* other.field("Width"),
      h: yield* other.field("Height")
    }
    const hiCentre = { x: hi.x + hi.w / 2, y: hi.y + hi.h / 2 }
    yield* check(
      "pointer follows a wheel pan",
      `${still.x},${still.y} to ${wheeled.x},${wheeled.y}; text centre ${hiCentre.x},${hiCentre.y}`,
      wheeled.y > still.y + 100 && Math.abs(wheeled.x - still.x) <= 1 && Math.abs(hiCentre.x - wheeled.x) <= 2 &&
        Math.abs(hiCentre.y - wheeled.y) <= 2
    )
    yield* other.press("Delete")
    yield* other.evaluate("navigator.clipboard.writeText('line of text\\n'.repeat(5000))")
    const [elapsed, cutToast] = yield* Effect.timed(
      other.press("Control+v").pipe(Effect.andThen(toastShows(other, "first 50,000", 5000)))
    )
    const longMs = Duration.toMillis(elapsed)
    yield* settle
    const top = { x: yield* other.field("X position"), y: yield* other.field("Y position") }
    yield* check(
      "huge text paste is cut and starts at the pointer, on the canvas",
      `toast ${cutToast}, top-left ${top.x},${top.y} at pointer ${wheeled.x},${wheeled.y}, ${longMs.toFixed(0)} ms`,
      cutToast && Math.abs(top.x - wheeled.x) <= 1 && top.y >= 0 && top.y <= wheeled.y
    )
    yield* other.press("Delete")
    yield* settle
  })

const cameraCheck = (other: Tab, box: Box) =>
  Effect.gen(function*() {
    yield* clickStageCorner(other)
    yield* other.press("Escape")
    yield* other.press("=")
    yield* other.press("=")
    yield* other.keyDown("Space")
    yield* other.move({ x: box.x + 300, y: box.y + 300 })
    yield* other.down
    yield* other.move({ x: box.x + 240, y: box.y + 270 }, 5)
    yield* other.up
    yield* other.keyUp("Space")
    yield* other.move({ x: box.x + 350, y: box.y + 350 })
    yield* settle
    const zoomText = other.text("document.querySelector('.zoom-value')?.textContent ?? ''")
    const kept = { zoom: yield* zoomText, at: yield* cursorAt(other) }
    yield* pause(700)
    yield* other.reload
    yield* other.waitFor(ready, 30_000)
    yield* pause(300)
    yield* other.move({ x: box.x + 351, y: box.y + 351 })
    yield* other.move({ x: box.x + 350, y: box.y + 350 })
    yield* settle
    const back = { zoom: yield* zoomText, at: yield* cursorAt(other) }
    yield* check(
      "camera comes back after a reload",
      `${kept.zoom} at ${kept.at.x},${kept.at.y} then ${back.zoom} at ${back.at.x},${back.at.y}`,
      kept.zoom !== "" && back.zoom === kept.zoom && Math.abs(back.at.x - kept.at.x) <= 1 && Math.abs(back.at.y - kept.at.y) <= 1
    )
  })

export const clipboardChecks = (session: Session, tab: Tab, url: string) =>
  Effect.gen(function*() {
    const copied = yield* copySource(tab)
    yield* Effect.scoped(Effect.gen(function*() {
      const other = yield* session.open(url, "second tab")
      yield* other.waitFor(ready, 30_000)
      yield* openMenu(other, /New project/)
      yield* other.waitFor(
        `${ready} && (${countsText}).startsWith("0 ") && document.querySelector("[aria-label='Rectangle (R)']")?.disabled === false`,
        30_000
      )
      const fresh = yield* other.text("document.querySelector('.top .project-name')?.textContent ?? ''")
      yield* check("a new project gets a numbered name", fresh, /^Untitled \d+$/.test(fresh))
      const box = yield* other.box(".stage")
      yield* pasteChecks(other, box, copied)
      yield* badClipChecks(other)
      yield* pointerChecks(other, box)
      yield* cameraCheck(other, box)
      yield* other.close
    }))
    yield* tab.bringToFront
  })
