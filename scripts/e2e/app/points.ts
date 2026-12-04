import { Effect, Schema } from "effect"
import { check } from "../report.ts"
import { DriverError, type Point, type Tab } from "../tab.ts"
import { chipText, counts, dragTo, pointsNote, pressedTool, Strings, toastText } from "./ui.ts"

type At = (x: number, y: number) => Point

type Settle = Effect.Effect<void, DriverError>

export const curveChecks = (tab: Tab, at: At, settle: Settle) =>
  Effect.gen(function*() {
    const start = yield* counts(tab)
    yield* tab.press("p")
    yield* tab.click(at(300, 420))
    yield* dragTo(tab, at(400, 420), at(400, 480))
    yield* tab.click(at(500, 420))
    yield* tab.press("Enter")
    yield* settle
    const drawn = yield* counts(tab)
    const height = drawn.selected === 1 ? yield* tab.field("Height") : 0
    const width = drawn.selected === 1 ? yield* tab.field("Width") : 0
    yield* check(
      "pen drag makes a curve through knots on one line",
      `${drawn.total - start.total} new, H ${height}`,
      drawn.total === start.total + 1 && drawn.selected === 1 && height > 1 && (yield* pressedTool(tab, "Path (P)"))
    )

    yield* tab.press("v")
    yield* settle
    yield* tab.press("Enter")
    yield* settle
    yield* tab.click(at(500, 420))
    yield* settle
    const picked = yield* pointsNote(tab)
    const pointX = yield* tab.field("Point X").pipe(Effect.orElseSucceed(() => NaN))
    yield* dragTo(tab, at(500, 420), at(540, 420))
    yield* settle
    const movedX = yield* tab.field("Point X").pipe(Effect.orElseSucceed(() => NaN))
    const movedW = yield* tab.field("Width")
    yield* tab.press("Control+z")
    yield* settle
    const undoneW = yield* tab.field("Width")
    yield* check(
      "point mode drags an anchor and one undo puts it back",
      `${picked}, X ${pointX} to ${movedX}, W ${width} to ${movedW} to ${undoneW}`,
      picked.startsWith("1 point") && movedX > pointX && movedW > width && undoneW === width
    )

    yield* tab.click(at(500, 420))
    yield* settle
    yield* tab.use("click Continue path", (page) => page.getByRole("button", { name: "Continue path" }).click())
    yield* settle
    const penOn = yield* pressedTool(tab, "Path (P)")
    yield* tab.click(at(560, 380))
    yield* tab.press("Enter")
    yield* settle
    const continued = yield* counts(tab)
    const grownW = continued.selected === 1 ? yield* tab.field("Width") : 0
    yield* check(
      "Continue path adds to the same path",
      `pen ${penOn}, ${continued.total - start.total} new, W ${width} to ${grownW}`,
      penOn && continued.total === start.total + 1 && continued.selected === 1 && grownW > width
    )

    yield* tab.press("v")
    yield* settle
    yield* tab.press("Enter")
    yield* settle
    const inPoints = (yield* pointsNote(tab)) !== ""
    yield* tab.press("Escape")
    yield* settle
    const leftPoints = (yield* pointsNote(tab)) === ""
    yield* tab.press("Delete")
    yield* settle
    const cleared = yield* counts(tab)
    yield* check("Escape leaves point mode", `entered ${inPoints}, left ${leftPoints}`, inPoints && leftPoints && cleared.total === start.total)
  })

const FitState = Schema.Struct({
  apply: Schema.String,
  done: Schema.Boolean,
  ghost: Schema.Boolean,
  field: Schema.Boolean,
  panel: Strings
})

const fitScript = `JSON.stringify({
    apply: document.querySelector('.stage-points-fit button.stage-points-done')?.textContent ?? '',
    done: document.querySelector('.stage-points > .stage-points-done')?.hidden === true,
    ghost: (document.querySelector('.ov-pt-ghost')?.getAttribute('d') ?? '').length > 0,
    field: document.querySelector("[aria-label='Point X']") !== null,
    panel: Array.from(document.querySelectorAll("[aria-label='Points'] button")).map((node) => node.textContent ?? '')
  })`

const decodeJson = <A>(schema: Schema.Decoder<A>) => Schema.decodeUnknownEffect(Schema.fromJsonString(schema))

export const pointKeyChecks = (tab: Tab, at: At, settle: Settle) =>
  Effect.gen(function*() {
    const start = yield* counts(tab)
    yield* tab.press("p")
    yield* tab.click(at(300, 420))
    yield* dragTo(tab, at(400, 420), at(400, 480))
    yield* tab.click(at(500, 420))
    yield* tab.click(at(600, 420))
    yield* tab.press("Enter")
    yield* settle
    yield* tab.press("p")
    yield* settle
    const handles = yield* tab.text(
      "Array.from(document.querySelectorAll('.ov-handle')).filter((n) => n.getAttribute('visibility') === 'visible').length"
    )
    yield* check("pen hides the resize handles of the selected path", `${handles} visible`, handles === "0")
    yield* tab.press("Escape")
    yield* settle
    yield* tab.press("Enter")
    yield* settle

    const left = yield* tab.field("X position")
    yield* tab.click(at(300, 420))
    yield* settle
    yield* tab.move(at(400, 420))
    yield* tab.down
    yield* tab.move(at(400, 440), 6)
    yield* tab.up
    yield* tab.press("ArrowRight")
    yield* settle
    const afterArrow = { left: yield* tab.field("X position"), note: yield* pointsNote(tab), total: (yield* counts(tab)).total }
    yield* tab.move(at(400, 440))
    yield* tab.down
    yield* tab.move(at(400, 460), 6)
    yield* tab.up
    yield* tab.press("Delete")
    yield* settle
    const afterDelete = { note: yield* pointsNote(tab), total: (yield* counts(tab)).total }
    yield* check(
      "keys right after a point drag stay point commands",
      `X ${left} to ${afterArrow.left}, "${afterArrow.note}", then "${afterDelete.note}", ${afterDelete.total - start.total} new`,
      afterArrow.left === left && afterArrow.note.startsWith("1 point") && afterArrow.total === start.total + 1 &&
        afterDelete.note !== "" && afterDelete.total === start.total + 1
    )

    yield* tab.click(at(500, 420))
    yield* settle
    yield* tab.press("Shift+Delete")
    yield* settle
    const fitChip = yield* chipText(tab)
    const fitState = yield* tab.text(fitScript)
    const fit = yield* decodeJson(FitState)(fitState).pipe(
      Effect.mapError((cause) => new DriverError({ message: `read the fit preview: ${cause.message}`, cause }))
    )
    yield* tab.press("Escape")
    yield* settle
    const afterFit = yield* chipText(tab)
    yield* check(
      "fit preview reads as its own state",
      `"${fitChip}", ${fitState}, then "${afterFit}"`,
      fitChip.includes("Enter to apply") && fit.apply === "Apply" && fit.done && fit.ghost && !fit.field &&
        fit.panel.join(",") === "Apply,Cancel" && afterFit.startsWith("Editing points")
    )

    yield* tab.press("Tab")
    yield* settle
    const ring = yield* tab.text("document.querySelectorAll('.ov-pt-rings > *').length")
    const handleX = yield* tab.field("Handle X").pipe(Effect.orElseSucceed(() => NaN))
    yield* tab.press("ArrowRight")
    yield* settle
    const handleMoved = yield* tab.field("Handle X").pipe(Effect.orElseSucceed(() => NaN))
    yield* check(
      "a focused handle shows a ring and takes the arrows",
      `${ring} ring parts, handle X ${handleX} to ${handleMoved}`,
      Number(ring) > 0 && Number.isFinite(handleX) && handleMoved === handleX + 1
    )

    yield* tab.click(at(640, 640))
    yield* settle
    yield* tab.click(at(500, 420))
    yield* settle
    const width = yield* tab.field("Width")
    const leftNow = yield* tab.field("X position")
    yield* tab.use("click Corner", (page) => page.locator("[aria-label='Point type'] button", { hasText: /^Corner$/ }).click())
    yield* settle
    yield* tab.press("ArrowRight")
    yield* settle
    const nudged = { left: yield* tab.field("X position"), width: yield* tab.field("Width") }
    yield* tab.press("Delete")
    yield* settle
    const deleted = { note: yield* pointsNote(tab), total: (yield* counts(tab)).total }
    const bend = tab.use("click Bend one span", (page) =>
      page.locator("[aria-label='Point options'] button", { hasText: /^Bend one span$/ }).click())
    yield* bend
    yield* bend
    yield* tab.press("Control+a")
    yield* settle
    const all = yield* pointsNote(tab)
    yield* check(
      "keys from a Points panel button stay point commands",
      `X ${leftNow} to ${nudged.left}, W ${width} to ${nudged.width}, "${deleted.note}", ${deleted.total - start.total} new, "${all}"`,
      nudged.left === leftNow && nudged.width === width && deleted.note !== "" && deleted.total === start.total + 1 &&
        all.startsWith("2 points")
    )

    yield* tab.click(at(640, 640))
    yield* settle
    const cleared = yield* pointsNote(tab)
    yield* tab.click(at(640, 640))
    yield* settle
    const exited = yield* pointsNote(tab)
    yield* check("empty clicks clear the points, then leave point mode", `"${cleared}", then "${exited}"`, cleared.startsWith("No points") && exited === "")

    yield* tab.use("click the first row", (page) => page.locator(".row-main").first().click())
    yield* settle
    const rowLeft = yield* tab.field("X position")
    yield* tab.use("click Edit points", (page) => page.locator("button", { hasText: /^Edit points$/ }).click())
    yield* settle
    const claimed = yield* tab.text("document.activeElement?.className ?? ''")
    yield* tab.press("ArrowLeft")
    yield* settle
    const afterLeft = { left: yield* tab.field("X position"), note: yield* pointsNote(tab) }
    yield* tab.use("focus the first row", (page) => page.locator(".row-main").first().focus())
    yield* tab.press("Control+a")
    yield* tab.press("Delete")
    yield* settle
    const rowDelete = { note: yield* pointsNote(tab), total: (yield* counts(tab)).total }
    yield* check(
      "keys after Edit points and from a list row stay point commands",
      `focus "${claimed}", X ${rowLeft} to ${afterLeft.left}, "${afterLeft.note}", then ${rowDelete.total - start.total} new`,
      claimed.split(" ").includes("stage") && afterLeft.left === rowLeft && afterLeft.note !== "" &&
        rowDelete.total === start.total
    )
    yield* tab.press("Control+z")
    yield* settle

    yield* tab.click(at(300, 420))
    yield* settle
    yield* tab.press("Enter")
    yield* tab.press("Control+a")
    yield* settle
    const taps = yield* Effect.scoped(Effect.gen(function*() {
      const cdp = yield* tab.cdp
      const tap = (point: Point) =>
        Effect.gen(function*() {
          yield* cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: point.x, y: point.y }] })
          yield* cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
          yield* settle
        })
      const all = yield* pointsNote(tab)
      yield* tap(at(640, 640))
      const cleared = yield* pointsNote(tab)
      yield* tap(at(640, 640))
      const exited = yield* pointsNote(tab)
      return { all, cleared, exited }
    }))
    yield* check(
      "taps on empty space clear the points, then leave point mode",
      `"${taps.all}", "${taps.cleared}", then "${taps.exited}"`,
      taps.all.startsWith("2 points") && taps.cleared.startsWith("No points") && taps.exited === ""
    )
    yield* tab.click(at(300, 420))
    yield* settle
    yield* tab.press("Delete")
    yield* settle
  })

const Glyphs = Schema.Struct({ plain: Schema.String, on: Schema.String, sel: Schema.String })

export const pointEntryChecks = (tab: Tab, at: At, settle: Settle) =>
  Effect.gen(function*() {
    const start = yield* counts(tab)
    const draw = (y: number) =>
      Effect.gen(function*() {
        yield* tab.press("p")
        yield* tab.click(at(300, y))
        yield* tab.click(at(400, y))
        yield* tab.click(at(500, y))
        yield* tab.press("Enter")
        yield* settle
        yield* tab.press("v")
        yield* settle
      })
    const selectedName = tab.text("document.querySelector('.row.selected .row-name')?.textContent ?? ''")
    yield* draw(300)
    const first = yield* selectedName
    yield* draw(500)
    yield* tab.press("Enter")
    yield* settle
    const entered = yield* pointsNote(tab)
    yield* tab.move(at(370, 470))
    yield* tab.down
    yield* tab.move(at(430, 530), 6)
    yield* tab.up
    yield* settle
    const swept = yield* pointsNote(tab)
    yield* tab.click(at(640, 640))
    yield* settle
    const cleared = yield* pointsNote(tab)
    yield* tab.click(at(640, 640))
    yield* settle
    const left = yield* pointsNote(tab)
    yield* check(
      "drag from empty space with no points selected stays in point mode",
      `"${entered}", "${swept}", "${cleared}", then "${left}"`,
      entered.startsWith("No points") && swept.startsWith("1 point") && cleared.startsWith("No points") && left === ""
    )

    yield* tab.click(at(450, 500))
    yield* settle
    yield* tab.press("Enter")
    yield* settle
    yield* tab.doubleClick(at(450, 300))
    yield* settle
    const other = yield* pointsNote(tab)
    const name = yield* selectedName
    yield* check(
      "double click on another path while editing points enters it",
      `"${other}", selected ${name}, first path ${first}`,
      other !== "" && name === first && first !== ""
    )

    const menuItems = tab.text(
      "JSON.stringify(Array.from(document.querySelectorAll('.stage-menu .menu-item')).map((node) => node.textContent ?? ''))"
    )
    yield* tab.rightClick(at(640, 640))
    yield* settle
    const emptyNote = yield* pointsNote(tab)
    const emptyMenu = yield* menuItems
    yield* tab.press("Escape")
    yield* settle
    yield* tab.rightClick(at(450, 500))
    yield* settle
    const otherNote = yield* pointsNote(tab)
    const otherMenu = yield* menuItems
    yield* tab.press("Escape")
    yield* settle
    const stays = (yield* pointsNote(tab)) !== ""
    yield* check(
      "right-click in point mode shows point actions and stays",
      `empty "${emptyNote}" ${emptyMenu}, other path "${otherNote}" ${otherMenu}, after Esc ${stays}`,
      emptyNote !== "" && otherNote !== "" && stays && emptyMenu.includes("Done") && otherMenu.includes("Done") &&
        emptyMenu.includes("Make corner") && !emptyMenu.includes("Fit canvas") && !otherMenu.includes("Paste")
    )

    const heard = tab.text("document.querySelector('.stage-points-live')?.textContent ?? ''")
    yield* tab.press("Tab")
    yield* settle
    const anchorSaid = yield* heard
    yield* tab.press("Tab")
    yield* settle
    const segmentSaid = yield* heard
    yield* tab.press("Shift+Enter")
    yield* settle
    const toggled = yield* heard
    const toggledNote = yield* pointsNote(tab)
    yield* check(
      "Tab focus is spoken and Shift+Enter selects a focused segment",
      `"${anchorSaid}", "${segmentSaid}", "${toggled}" (${toggledNote})`,
      anchorSaid === "Point 1 of 3, Corner" && segmentSaid === "Segment 1" && toggled === "Segment 1, selected" &&
        toggledNote.startsWith("1 segment")
    )

    yield* tab.evaluate("document.documentElement.dataset.theme = 'dark'")
    yield* tab.press("Control+a")
    yield* tab.click(at(300, 300))
    yield* settle
    const fills = yield* tab.text(`JSON.stringify({
    plain: getComputedStyle(document.querySelector('.ov-pt-anchor:not(.on)')).fill,
    on: getComputedStyle(document.querySelector('.ov-pt-anchor.on')).fill,
    sel: getComputedStyle(document.documentElement).getPropertyValue('--sel').trim()
  })`)
    yield* tab.evaluate("delete document.documentElement.dataset.theme")
    const glyph = yield* decodeJson(Glyphs)(fills).pipe(
      Effect.mapError((cause) => new DriverError({ message: `read the point glyph fills: ${cause.message}`, cause }))
    )
    yield* check(
      "dark theme glyphs: white unselected, accent selected",
      fills,
      glyph.plain === "rgb(255, 255, 255)" && glyph.on !== glyph.plain && glyph.sel !== ""
    )
    yield* tab.press("Escape")
    yield* settle
    const blockedNotice = (key: string, text: string) =>
      Effect.gen(function*() {
        yield* tab.click(at(450, 300))
        yield* settle
        yield* tab.press(key)
        yield* settle
        yield* tab.press("Enter")
        const shown = yield* Effect.isSuccess(tab.waitFor(`(${toastText}).includes(${JSON.stringify(text)})`, 3000))
        const note = yield* pointsNote(tab)
        yield* tab.press(key)
        yield* settle
        return { shown, note }
      })
    const lockedTry = yield* blockedNotice("Control+Shift+L", "Unlock the path to edit points")
    const hiddenTry = yield* blockedNotice("Control+Shift+H", "Show the path to edit points")
    yield* check(
      "Enter on a locked or hidden path says why it cannot edit points",
      `locked ${lockedTry.shown} "${lockedTry.note}", hidden ${hiddenTry.shown} "${hiddenTry.note}"`,
      lockedTry.shown && hiddenTry.shown && lockedTry.note === "" && hiddenTry.note === ""
    )
    for (const y of [300, 500]) {
      yield* tab.click(at(450, y))
      yield* settle
      yield* tab.press("Delete")
      yield* settle
    }
    const end = yield* counts(tab)
    yield* check("point entry checks leave no shapes behind", `${end.total - start.total} new`, end.total === start.total)
  })
